import type { AppCtx, Env } from '../env';
import { moneyForUser } from '../lib/markets';
import type { AppSettings } from '../lib/settings';
import type { DepositRow } from '../types';
import type { CheckResult, DepositInstructions, PaymentGateway } from './types';
import { baseUrl, getSecret } from '../lib/settings';
import { hmacSha512Hex, safeEqual } from '../lib/crypto';
import { getEmojiResolver } from '../lib/emoji';
import { raw, t } from '../lib/i18n';
import { fmtUsd, round2 } from '../lib/money';
import { fetchJson, GatewayError, grossAmount, fmtAmount, minutesLeft, patchDeposit, type GatewayInput } from './util';

// NOWPayments crypto invoices (USDT BEP20 = pay_currency 'usdtbsc' by default).
// Docs: https://documenter.getpostman.com/view/7907941/2s93JusNJt

export function apiBase(s: AppSettings): string {
  return s.payments.nowpayments.sandbox ? 'https://api-sandbox.nowpayments.io/v1' : 'https://api.nowpayments.io/v1';
}

const COIN_ALIASES: Record<string, string> = {
  usdtbep20: 'usdtbsc', usdtbnb: 'usdtbsc', bep20: 'usdtbsc', trc20: 'usdttrc20', usdttron: 'usdttrc20',
  usdcbep20: 'usdcbsc', usdcerc20: 'usdc', usdcpolygon: 'usdcmatic',
};

/** NOWPayments coin code: lowercase letters/digits only ("USDT BSC" → "usdtbsc"); empty → USDT BEP20. */
export function payCurrency(s: AppSettings): string {
  return normaliseCoin(s.payments.nowpayments.pay_currency) || 'usdtbsc';
}

export function normaliseCoin(raw: string | null | undefined): string {
  const code = (raw ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return COIN_ALIASES[code] ?? code;
}

/** Customer-facing names of the coins offered in the panel. */
export const COIN_LABELS: Record<string, string> = {
  usdtbsc: 'USDT · BEP20 (BNB Smart Chain)', usdttrc20: 'USDT · TRC20 (Tron)', usdtton: 'USDT · TON',
  usdtsol: 'USDT · Solana', usdtmatic: 'USDT · Polygon', usdterc20: 'USDT · ERC20 (Ethereum)',
  usdcbsc: 'USDC · BEP20 (BNB Smart Chain)', usdcsol: 'USDC · Solana', usdcmatic: 'USDC · Polygon', usdc: 'USDC · ERC20 (Ethereum)',
};

/** Coins the customer can pick, first = default; falls back to the legacy single coin. */
export function enabledCoins(s: AppSettings): string[] {
  const list = (s.payments.nowpayments.coins ?? []).map(normaliseCoin).filter(Boolean);
  const unique = [...new Set(list)];
  return unique.length ? unique : [payCurrency(s)];
}

/** Recursively sort object keys (NOWPayments signs the key-sorted JSON). */
export function sortKeysDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeysDeep);
  if (v && typeof v === 'object') {
    return Object.keys(v as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((acc, k) => {
        acc[k] = sortKeysDeep((v as Record<string, unknown>)[k]);
        return acc;
      }, {});
  }
  return v;
}

export async function nowpaymentsSignature(ipnSecret: string, body: unknown): Promise<string> {
  return hmacSha512Hex(ipnSecret, JSON.stringify(sortKeysDeep(body)));
}

/** Verify header x-nowpayments-sig. Also accepts the legacy top-level-keys-only format. */
export async function verifyNowpaymentsSignature(ipnSecret: string, body: Record<string, unknown>, sig: string | null): Promise<boolean> {
  if (!sig) return false;
  const s = sig.trim().toLowerCase();
  if (safeEqual(await nowpaymentsSignature(ipnSecret, body), s)) return true;
  const legacy = await hmacSha512Hex(ipnSecret, JSON.stringify(body, Object.keys(body).sort()));
  return safeEqual(legacy, s);
}

export interface NowPayment {
  payment_id: number | string;
  payment_status: string;
  pay_address?: string;
  payin_extra_id?: string | null;
  price_amount?: number;
  price_currency?: string;
  pay_amount?: number;
  actually_paid?: number;
  pay_currency?: string;
  order_id?: string;
  network?: string;
  expiration_estimate_date?: string;
  outcome_amount?: number;
  outcome_currency?: string;
}

async function apiKey(env: Env): Promise<string> {
  const key = await getSecret(env, 'nowpayments_api_key');
  if (!key) throw new GatewayError('NOT_CONFIGURED');
  return key;
}

const NETWORK_NAMES: Record<string, string> = { bsc: 'BEP20 (BNB Smart Chain)', trx: 'TRC20 (Tron)', eth: 'ERC20 (Ethereum)', ton: 'TON', sol: 'Solana', matic: 'Polygon' };

async function create(app: AppCtx, s: AppSettings, input: GatewayInput): Promise<DepositInstructions> {
  const { env } = app;
  const d = input.deposit;
  const key = await apiKey(env);
  const hook = baseUrl(s);
  const gross = grossAmount(d);
  const coins = enabledCoins(s);
  const picked = normaliseCoin(input.coin);
  const coin = picked && coins.includes(picked) ? picked : coins[0];

  const p = await fetchJson<NowPayment>(`${apiBase(s)}/payment`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key },
    body: JSON.stringify({
      price_amount: gross,
      price_currency: 'usd',
      pay_currency: coin,
      order_id: d.reference ?? d.id,
      order_description: `${s.brand.name} wallet top-up ${fmtUsd(d.amount_usd)}`,
      ...(hook ? { ipn_callback_url: `${hook}/webhook/nowpayments` } : {}),
    }),
  });
  if (!p.pay_address || p.pay_amount == null) throw new GatewayError('NOWPayments returned no address', undefined, p);

  const expires = p.expiration_estimate_date ? new Date(p.expiration_estimate_date) : null;
  const deposit = await patchDeposit(env, d.id, {
    external_id: String(p.payment_id),
    pay_address: p.pay_address,
    pay_amount: Number(p.pay_amount),
    pay_currency: (p.pay_currency ?? coin).toUpperCase(),
    ...(expires && !isNaN(expires.getTime()) && d.expires_at && expires < new Date(d.expires_at) ? { expires_at: expires.toISOString() } : {}),
    meta: { ...d.meta, coin, network: p.network ?? null, payin_extra_id: p.payin_extra_id ?? null },
  });

  const em = await getEmojiResolver(env, s);
  const lang = input.lang;
  const code = (p.pay_currency ?? coin).toLowerCase();
  const currency = code.startsWith('usdt') ? 'USDT' : code.startsWith('usdc') ? 'USDC' : code.toUpperCase();
  const html = t(s, lang, 'pay_nowpayments_instructions', {
    credit: moneyForUser(s, input.user)(deposit.amount_usd),
    fee_line: raw(Number(deposit.fee_usd) > 0 ? t(s, lang, 'pay_fee_line', { fee: moneyForUser(s, input.user)(deposit.fee_usd) }, em) : ''),
    amount: fmtAmount(p.pay_amount),
    currency,
    address: p.pay_address,
    network: NETWORK_NAMES[p.network ?? ''] ?? (p.network ? p.network.toUpperCase() : 'BEP20 (BNB Smart Chain)'),
    minutes: minutesLeft(deposit.expires_at),
    reference: deposit.reference ?? '',
  }, em);

  return {
    deposit,
    html,
    copyValues: [
      { label: t(s, lang, 'pay_label_address'), value: p.pay_address },
      { label: t(s, lang, 'pay_label_amount'), value: fmtAmount(p.pay_amount) },
    ],
    canCheck: true,
  };
}

type NowDeposit = Pick<DepositRow, 'amount_usd' | 'pay_amount' | 'pay_currency' | 'reference'>;

/**
 * Map a NOWPayments payment (as returned by GET /payment/:id — never a webhook body) to our CheckResult.
 *
 * - Only `finished` is paid. `confirmed` means the coins are on-chain but NOWPayments has not settled
 *   them yet; it can still end as partially_paid / failed, so it stays pending.
 * - The credit is the share of the requested credit that was actually paid:
 *   amount_usd × actually_paid / pay_amount (so the fee stays proportional). Overpaid → more credit,
 *   underpaid `finished` → less credit. No `actually_paid` → admin review, never the requested amount.
 * - A payment whose order_id / coin is not this deposit's goes to admin review.
 */
export function mapNowStatus(p: NowPayment, deposit: NowDeposit): CheckResult {
  const expected = Number(p.pay_amount ?? deposit.pay_amount ?? 0);
  const paid = Number(p.actually_paid ?? 0);
  const ratio = expected > 0 && paid > 0 ? paid / expected : 0;
  const suggested = ratio > 0 ? round2(Number(deposit.amount_usd) * ratio) : 0;
  const meta: Record<string, unknown> = {
    now_status: p.payment_status, now_payment_id: String(p.payment_id), actually_paid: p.actually_paid ?? null,
    pay_amount: p.pay_amount ?? null, outcome_amount: p.outcome_amount ?? null,
  };
  const review = (reason: string): CheckResult => ({ status: 'pending', meta: { ...meta, partial: true, review_reason: reason, received: paid, suggested_credit: suggested } });

  const mismatch = (p.order_id != null && deposit.reference != null && String(p.order_id) !== deposit.reference)
    || (p.pay_currency != null && deposit.pay_currency != null && normaliseCoin(p.pay_currency) !== normaliseCoin(deposit.pay_currency));

  switch (p.payment_status) {
    case 'finished': {
      if (mismatch) return review('mismatch');
      if (!(ratio > 0)) return review('unknown_amount');
      const credit = suggested;
      if (!(credit > 0)) return review('unknown_amount');
      return {
        status: 'paid', creditUsd: credit, externalId: String(p.payment_id),
        meta: { ...meta, ...(ratio > 1.0001 ? { overpaid: true } : ratio < 0.9999 ? { underpaid: true } : {}) },
      };
    }
    case 'partially_paid':
      return review(mismatch ? 'mismatch' : 'partial');
    case 'expired':
      return { status: 'expired', meta };
    case 'failed':
    case 'refunded':
      return { status: 'failed', meta };
    default: // waiting, confirming, confirmed, sending
      return { status: 'pending', meta };
  }
}

/**
 * Ask NOWPayments for the payment's current state. `externalId` lets a webhook name a re-payment
 * NOWPayments created under a new payment_id; it must still carry this deposit's order_id.
 */
async function check(app: AppCtx, s: AppSettings, deposit: DepositRow, hint?: { externalId?: string | null }): Promise<CheckResult> {
  const id = hint?.externalId || deposit.external_id;
  if (!id) return { status: 'pending' };
  const p = await fetchJson<NowPayment>(`${apiBase(s)}/payment/${encodeURIComponent(id)}`, {
    headers: { 'x-api-key': await apiKey(app.env) },
  });
  if (!p || String(p.payment_id) !== String(id)) throw new GatewayError('NOWPayments returned another payment', undefined, p);
  // a payment id that is not the one we created must prove it belongs to this deposit
  if (id !== deposit.external_id && (!deposit.reference || String(p.order_id ?? '') !== deposit.reference)) {
    console.error('NOWPayments payment does not belong to deposit', deposit.id, id);
    return { status: 'pending' };
  }
  return mapNowStatus(p, deposit);
}

export const nowpayments: PaymentGateway = {
  variants: (s) => enabledCoins(s).map((c) => ({ id: c, label_en: COIN_LABELS[c] ?? c.toUpperCase(), label_ar: COIN_LABELS[c] ?? c.toUpperCase() })),
  method: 'nowpayments',
  isEnabled: (s) => s.payments.nowpayments.enabled,
  minAmount: (s) => Math.max(s.payments.min_deposit, s.payments.nowpayments.min_amount),
  create: create as PaymentGateway['create'],
  check,
};
