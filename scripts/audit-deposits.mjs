#!/usr/bin/env node
// READ-ONLY audit: compare every NOWPayments / Binance Pay deposit in the database with the
// provider's own record, and list the ones where what we credited differs from what was paid.
//
// It never writes: Supabase is only read with GET, NOWPayments only with GET /payment/:id,
// Binance Pay only with the order *query* endpoint. Nothing is credited, changed or refunded.
//
// Usage (keys come from the environment, never from arguments or files in the repo):
//   SUPABASE_URL=https://<project>.supabase.co \
//   SUPABASE_KEY=<service role key, or a read-only key that can select deposits> \
//   NOWPAYMENTS_API_KEY=<key>            # optional: skip NOWPayments if unset
//   BINANCE_PAY_API_KEY=<key> BINANCE_PAY_SECRET=<secret>   # optional: skip Binance Pay if unset
//   node scripts/audit-deposits.mjs [--since 2026-01-01] [--sandbox] > audit.csv
//
// Output: CSV on stdout (one row per deposit), summary on stderr. `verdict` is one of
//   ok            credited amount matches what the provider says arrived (±$0.01)
//   over_credited we credited more than arrived, or credited a payment the provider does not show as finished/PAID
//   under_credited the provider shows more money arrived than we credited (customer may be owed)
//   unpaid_ok     not credited, provider agrees it is not paid
//   owed          not credited, but the provider shows it finished/PAID (customer is owed)
//   review        provider shows a partial payment / no amount — needs a human look
//   error         the provider could not be asked (see note)

import { createHmac, randomBytes } from 'node:crypto';

const args = process.argv.slice(2);
const since = args.includes('--since') ? args[args.indexOf('--since') + 1] : null;
const sandbox = args.includes('--sandbox');

const SUPABASE_URL = process.env.SUPABASE_URL?.replace(/\/+$/, '');
const SUPABASE_KEY = process.env.SUPABASE_KEY;
const NOW_KEY = process.env.NOWPAYMENTS_API_KEY;
const BP_KEY = process.env.BINANCE_PAY_API_KEY;
const BP_SECRET = process.env.BINANCE_PAY_SECRET;
if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error('✖ set SUPABASE_URL and SUPABASE_KEY');
  process.exit(1);
}
const NOW_API = sandbox ? 'https://api-sandbox.nowpayments.io/v1' : 'https://api.nowpayments.io/v1';
const BP_API = 'https://bpay.binanceapi.com';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Supabase REST, GET only (this script must never write). */
async function selectDeposits() {
  const out = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const q = new URLSearchParams({
      select: 'id,user_id,method,status,amount_usd,fee_usd,pay_amount,pay_currency,credited_amount,external_id,reference,meta,created_at,paid_at',
      method: 'in.(nowpayments,binance_pay)',
      order: 'created_at.asc',
    });
    if (since) q.set('created_at', `gte.${since}`);
    const res = await fetch(`${SUPABASE_URL}/rest/v1/deposits?${q}`, {
      method: 'GET',
      headers: { apikey: SUPABASE_KEY, authorization: `Bearer ${SUPABASE_KEY}`, range: `${from}-${from + page - 1}`, 'range-unit': 'items' },
    });
    if (!res.ok) throw new Error(`Supabase ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const rows = await res.json();
    out.push(...rows);
    if (rows.length < page) return out;
  }
}

async function nowPayment(id) {
  const res = await fetch(`${NOW_API}/payment/${encodeURIComponent(id)}`, { method: 'GET', headers: { 'x-api-key': NOW_KEY } });
  if (!res.ok) throw new Error(`NOWPayments ${res.status}`);
  return res.json();
}

async function binanceOrder(d) {
  const body = JSON.stringify(d.external_id ? { prepayId: d.external_id } : { merchantTradeNo: d.meta?.merchantTradeNo ?? d.reference });
  const ts = String(Date.now());
  const nonce = randomBytes(16).toString('hex');
  const sig = createHmac('sha512', BP_SECRET).update(`${ts}\n${nonce}\n${body}\n`).digest('hex').toUpperCase();
  const res = await fetch(`${BP_API}/binancepay/openapi/v2/order/query`, {
    method: 'POST', // read-only query endpoint
    headers: { 'content-type': 'application/json', 'BinancePay-Timestamp': ts, 'BinancePay-Nonce': nonce, 'BinancePay-Certificate-SN': BP_KEY, 'BinancePay-Signature': sig },
    body,
  });
  const j = await res.json().catch(() => null);
  if (!res.ok || j?.status !== 'SUCCESS') throw new Error(`Binance Pay ${res.status} ${j?.code ?? ''} ${j?.errorMessage ?? ''}`.trim());
  return j.data;
}

/** What should have been credited, per the provider. null = needs a human (partial / no amount). */
function expectedFromNow(d, p) {
  if (p.payment_status !== 'finished') return { paid: false, expected: 0, status: p.payment_status, review: p.payment_status === 'partially_paid' };
  const asked = Number(p.pay_amount ?? d.pay_amount ?? 0);
  const got = Number(p.actually_paid ?? 0);
  if (!(asked > 0) || !(got > 0)) return { paid: true, expected: null, status: p.payment_status, review: true };
  return { paid: true, expected: round2(Number(d.amount_usd) * (got / asked)), status: p.payment_status, received: got };
}

function expectedFromBinance(d, o) {
  if (o.status !== 'PAID') return { paid: false, expected: 0, status: o.status };
  const asked = Number(d.pay_amount ?? Number(d.amount_usd) + Number(d.fee_usd ?? 0));
  const got = Number(o.orderAmount ?? 0);
  if (!(asked > 0) || !(got > 0)) return { paid: true, expected: null, status: o.status, review: true };
  return { paid: true, expected: round2(Number(d.amount_usd) * (got / asked)), status: o.status, received: got };
}

function verdict(d, e) {
  const credited = d.status === 'paid' ? Number(d.credited_amount ?? d.amount_usd) : 0;
  if (e.review) return 'review';
  if (!e.paid) return credited > 0 ? 'over_credited' : 'unpaid_ok';
  if (credited === 0) return 'owed';
  if (credited > e.expected + 0.01) return 'over_credited';
  if (credited < e.expected - 0.01) return 'under_credited';
  return 'ok';
}

const csv = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const deposits = await selectDeposits();
console.log(['deposit_id', 'user_id', 'method', 'created_at', 'reference', 'external_id', 'our_status', 'amount_usd', 'fee_usd', 'pay_amount', 'credited_usd',
  'provider_status', 'provider_received', 'expected_credit_usd', 'difference_usd', 'verdict', 'note'].join(','));
const counts = {};
let overUsd = 0;
let owedUsd = 0;
for (const d of deposits) {
  let e = null;
  let note = '';
  try {
    if (d.method === 'nowpayments') {
      if (!NOW_KEY) continue;
      if (!d.external_id) { e = { paid: false, expected: 0, status: '(no payment id)' }; } else { e = expectedFromNow(d, await nowPayment(d.external_id)); }
    } else {
      if (!BP_KEY || !BP_SECRET) continue;
      e = expectedFromBinance(d, await binanceOrder(d));
    }
  } catch (err) {
    note = err.message;
  }
  const credited = d.status === 'paid' ? Number(d.credited_amount ?? d.amount_usd) : 0;
  const v = e ? verdict(d, e) : 'error';
  const diff = e && e.expected != null ? round2(credited - e.expected) : '';
  if (v === 'over_credited') overUsd += e.paid ? Number(diff) : credited;
  if (v === 'owed' || v === 'under_credited') owedUsd += e.expected - credited;
  counts[v] = (counts[v] ?? 0) + 1;
  console.log([d.id, d.user_id, d.method, d.created_at, d.reference, d.external_id, d.status, d.amount_usd, d.fee_usd, d.pay_amount, credited,
    e?.status ?? '', e?.received ?? '', e?.expected ?? '', diff, v, note].map(csv).join(','));
  await sleep(300); // stay well under the providers' rate limits
}
console.error(`\nChecked ${Object.values(counts).reduce((a, b) => a + b, 0)} deposits:`, counts);
console.error(`Over-credited total: $${round2(overUsd).toFixed(2)}   Owed to customers: $${round2(owedUsd).toFixed(2)}`);
if (!NOW_KEY) console.error('(NOWPayments skipped: NOWPAYMENTS_API_KEY not set)');
if (!BP_KEY || !BP_SECRET) console.error('(Binance Pay skipped: BINANCE_PAY_API_KEY / BINANCE_PAY_SECRET not set)');
