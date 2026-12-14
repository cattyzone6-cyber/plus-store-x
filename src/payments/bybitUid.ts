import type { AppCtx, Env } from '../env';
import type { AppSettings } from '../lib/settings';
import type { DepositRow } from '../types';
import type { CheckResult, DepositInstructions, PaymentGateway } from './types';
import { getSecret } from '../lib/settings';
import { hmacSha256Hex } from '../lib/crypto';
import { db, must } from '../lib/db';
import { getEmojiResolver } from '../lib/emoji';
import { escapeHtml, raw, t } from '../lib/i18n';
import { round2 } from '../lib/money';
import { moneyForUser } from '../lib/markets';
import { fetchJson, GatewayError, grossAmount, fmtAmount, minutesLeft, patchDeposit, type GatewayInput } from './util';

// Personal Bybit transfers to the store's UID (Bybit → Send → to a Bybit user, free and instant).
// With a read-only API key the transfer is found in the internal deposit records
// (GET /v5/asset/deposit/query-internal-record), matched by the transaction id the customer
// pastes or by a unique amount (random cents). Without a key an admin approves the proof.

const API = 'https://api.bybit.com';
const RECV_WINDOW = '10000';
/** Dollar stablecoins accepted 1:1. */
export const BYBIT_COINS = ['USDT', 'USDC'];

/** One internal (off-chain) deposit as Bybit lists it. */
export interface BybitInternalDeposit {
  id: string;
  txID?: string;
  coin: string;
  amount: string;
  /** 1 processing, 2 success, 3 failed */
  status: number;
  /** sender's email / phone / UID */
  address?: string;
  createdTime: string | number;
}

async function credentials(env: Env): Promise<{ apiKey: string; secret: string } | null> {
  const [apiKey, secret] = await Promise.all([getSecret(env, 'bybit_api_key'), getSecret(env, 'bybit_api_secret')]);
  return apiKey && secret ? { apiKey, secret } : null;
}

/** Bybit V5 signature: hex HMAC-SHA256(secret, timestamp + apiKey + recvWindow + query). */
export function bybitSignPayload(timestamp: string, apiKey: string, query: string): string {
  return `${timestamp}${apiKey}${RECV_WINDOW}${query}`;
}

/** Signed GET of the internal deposit records since `startTime` (max 7 days back is plenty). */
export async function fetchInternalDeposits(env: Env, startTime: number): Promise<BybitInternalDeposit[]> {
  const creds = await credentials(env);
  if (!creds) throw new GatewayError('NOT_CONFIGURED');
  const start = Math.max(Math.floor(startTime), Date.now() - 7 * 24 * 3600_000);
  const query = new URLSearchParams({ startTime: String(start), endTime: String(Date.now() + 60_000), limit: '50' }).toString();
  const timestamp = String(Date.now());
  const sign = await hmacSha256Hex(creds.secret, bybitSignPayload(timestamp, creds.apiKey, query));
  const res = await fetchJson<{ retCode: number; retMsg?: string; result?: { rows?: BybitInternalDeposit[] } }>(
    `${API}/v5/asset/deposit/query-internal-record?${query}`,
    { headers: { 'X-BAPI-API-KEY': creds.apiKey, 'X-BAPI-SIGN': sign, 'X-BAPI-SIGN-TYPE': '2', 'X-BAPI-TIMESTAMP': timestamp, 'X-BAPI-RECV-WINDOW': RECV_WINDOW } },
  );
  if (res.retCode !== 0) throw new GatewayError(`Bybit internal deposits: ${res.retMsg ?? res.retCode}`, undefined, res);
  return res.result?.rows ?? [];
}

/** The record's value in USD: USDT / USDC amount, NaN for anything else. */
export function recordUsd(r: Pick<BybitInternalDeposit, 'coin' | 'amount'>): number {
  return BYBIT_COINS.includes(String(r.coin ?? '').toUpperCase()) ? Number(r.amount) : NaN;
}

export type BybitMatch =
  | { kind: 'paid'; rec: BybitInternalDeposit; received: number }
  | { kind: 'partial'; rec: BybitInternalDeposit; received: number }
  | null;

/**
 * Pure: find the transfer for a deposit. 1. the id the customer pasted, 2. the exact
 * (unique) amount when unique amounts are on. Only successful transfers made after the
 * top-up was asked for (5 min slack), not already used by another deposit.
 */
export function matchInternalDeposit(
  deposit: Pick<DepositRow, 'pay_amount' | 'proof_text' | 'created_at'>,
  recs: BybitInternalDeposit[],
  usedIds: Set<string>,
  opts: { trustAmount: boolean },
): BybitMatch {
  const since = new Date(deposit.created_at).getTime() - 5 * 60_000;
  const expected = Number(deposit.pay_amount ?? 0);
  const ids = (r: BybitInternalDeposit) => [String(r.id), r.txID ? String(r.txID) : ''].filter(Boolean);
  const candidates = recs.filter((r) => {
    const amt = recordUsd(r);
    return Number(r.status) === 2 && !ids(r).some((x) => usedIds.has(x)) && isFinite(amt) && amt > 0 && Number(r.createdTime) >= since;
  });
  const result = (rec: BybitInternalDeposit): BybitMatch => {
    const received = recordUsd(rec);
    return received + 1e-6 >= expected ? { kind: 'paid', rec, received } : { kind: 'partial', rec, received };
  };
  const proof = deposit.proof_text?.replace(/\s+/g, '');
  if (proof) {
    const rec = candidates.find((r) => ids(r).includes(proof));
    if (rec) return result(rec);
  }
  if (opts.trustAmount && expected > 0) {
    const rec = candidates.find((r) => Math.abs(recordUsd(r) - expected) < 1e-6);
    if (rec) return { kind: 'paid', rec, received: recordUsd(rec) };
  }
  return null;
}

/** The transfer's id as stored in deposits.external_id. */
const recordId = (r: BybitInternalDeposit): string => String(r.txID || r.id);

async function usedIds(env: Env, recs: BybitInternalDeposit[]): Promise<Set<string>> {
  const ids = [...new Set(recs.flatMap((r) => [String(r.id), r.txID ? String(r.txID) : ''].filter(Boolean)))];
  if (!ids.length) return new Set();
  const rows = must(await db(env).from('deposits').select('external_id').eq('method', 'bybit_uid').in('external_id', ids), 'used bybit tx') as { external_id: string }[];
  return new Set(rows.map((r) => r.external_id));
}

/** A pay amount whose cents make it unique among open bybit_uid deposits. */
async function uniqueAmount(env: Env, gross: number): Promise<number> {
  const open = must(
    await db(env).from('deposits').select('pay_amount').eq('method', 'bybit_uid').in('status', ['pending', 'confirming']),
    'open bybit deposits',
  ) as { pay_amount: number | null }[];
  const taken = new Set(open.map((r) => Number(r.pay_amount).toFixed(2)));
  const base = Math.floor(gross * 100) / 100;
  for (let i = 0; i < 40; i++) {
    const v = round2(base + (1 + Math.floor(Math.random() * 99)) / 100);
    if (!taken.has(v.toFixed(2))) return v;
  }
  for (let c = 1; c < 100; c++) {
    const v = round2(base + c / 100);
    if (!taken.has(v.toFixed(2))) return v;
  }
  throw new GatewayError('Too many open Bybit top-ups, try again in a few minutes');
}

const isAuto = async (env: Env, s: AppSettings): Promise<boolean> => s.payments.bybit_uid.verify === 'auto' && !!(await credentials(env));

async function create(app: AppCtx, s: AppSettings, input: GatewayInput): Promise<DepositInstructions> {
  const { env } = app;
  const cfg = s.payments.bybit_uid;
  if (!cfg.uid) throw new GatewayError('NOT_CONFIGURED');
  const d = input.deposit;
  const gross = grossAmount(d);
  const payAmount = cfg.unique_amount ? await uniqueAmount(env, gross) : gross;
  const deposit = await patchDeposit(env, d.id, { pay_amount: payAmount, pay_currency: 'USDT' });

  const auto = await isAuto(env, s);
  const em = await getEmojiResolver(env, s);
  const lang = input.lang;
  const money = moneyForUser(s, input.user);
  const instr = (lang === 'ar' ? cfg.instructions_ar : cfg.instructions_en) || cfg.instructions_en;
  const html = t(s, lang, auto ? 'pay_bybit_uid_instructions' : 'pay_bybit_uid_manual_instructions', {
    credit: money(deposit.amount_usd),
    fee_line: raw(Number(deposit.fee_usd) > 0 ? t(s, lang, 'pay_fee_line', { fee: money(deposit.fee_usd) }, em) : ''),
    amount: fmtAmount(payAmount),
    uid: cfg.uid,
    receiver_line: raw(cfg.receiver_name ? t(s, lang, 'pay_receiver_line', { name: cfg.receiver_name }, em) : ''),
    reference: deposit.reference ?? '',
    instructions: raw(instr ? `${escapeHtml(instr)}\n` : ''),
    minutes: minutesLeft(deposit.expires_at),
  }, em);

  return {
    deposit,
    html,
    copyValues: [
      { label: 'UID', value: cfg.uid },
      { label: t(s, lang, 'pay_label_amount'), value: fmtAmount(payAmount) },
    ],
    canCheck: auto,
    needsProof: true,
  };
}

/** Check one deposit against a fetched list (the cron shares one list between deposits). */
export async function checkWithRecords(env: Env, s: AppSettings, deposit: DepositRow, recs: BybitInternalDeposit[]): Promise<CheckResult> {
  const m = matchInternalDeposit(deposit, recs, await usedIds(env, recs), { trustAmount: s.payments.bybit_uid.unique_amount });
  if (!m) {
    if (deposit.expires_at && new Date(deposit.expires_at).getTime() + 10 * 60_000 < Date.now() && deposit.status === 'pending') return { status: 'expired' };
    return { status: 'pending' };
  }
  const meta = { transactionId: recordId(m.rec), coin: m.rec.coin, received: m.received, sender: m.rec.address ?? null };
  if (m.kind === 'partial') return { status: 'pending', externalId: recordId(m.rec), meta: { ...meta, partial: true } };
  return { status: 'paid', creditUsd: Number(deposit.amount_usd), externalId: recordId(m.rec), meta };
}

async function check(app: AppCtx, s: AppSettings, deposit: DepositRow): Promise<CheckResult> {
  if (s.payments.bybit_uid.verify !== 'auto') return { status: 'pending' };
  const recs = await fetchInternalDeposits(app.env, new Date(deposit.created_at).getTime() - 5 * 60_000);
  return checkWithRecords(app.env, s, deposit, recs);
}

export const bybitUid: PaymentGateway = {
  method: 'bybit_uid',
  isEnabled: (s) => !!s.payments.bybit_uid?.enabled && !!s.payments.bybit_uid.uid,
  minAmount: (s) => s.payments.min_deposit,
  create: create as PaymentGateway['create'],
  check,
};
