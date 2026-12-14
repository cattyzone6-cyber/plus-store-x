import type { Env } from '../env';
import type { AppSettings } from '../lib/settings';
import { getSecret } from '../lib/settings';
import { GatewayError } from './util';

// GH-Cash (sham.ghawi.app): reads the store's linked ShamCash wallet and matches incoming
// transfers to invoices by exact amount + currency. Read only: it cannot send money.
// Reference: https://sham.ghawi.app/llms.txt
//
// Safety rules (same as the coder's own store):
//  - "paid" only when GH-Cash says paid AND the paid figure is the invoiced figure, in the
//    invoice's currency. Less = short payment, more = a transfer claimed by its number:
//    both wait for an admin.
//  - a transfer claimed by its transaction number must have been made after the top-up was
//    asked for (GH-Cash accepts any unused transfer of the last week of that amount or more).
//  - two open invoices never share one amount (GH-Cash could not tell them apart).

export const GHCASH_BASE_URL = 'https://sham.ghawi.app';
/** How long GH-Cash keeps an invoice open (longer than the customer's window). */
export const GHCASH_INVOICE_TTL_MINUTES = 30;
/** A claimed transfer may be stamped this long before the top-up (clocks differ). */
const CLAIM_SLACK_MS = 5 * 60_000;
/** A ShamCash wallet address: 32 hexadecimal characters. */
export const SHAMCASH_ADDRESS = /^[0-9a-f]{32}$/;

export type ShamCurrency = 'USD' | 'SYP';

export interface GhInvoice {
  id: string;
  status: string;
  amount: number | null;
  currency: string | null;
  paidAmount: number | null;
  transactionId: string | null;
  walletId: string | null;
  walletAddress: string | null;
}

export interface GhTransfer {
  id: string | null;
  direction: 'in' | 'out' | null;
  amount: number | null;
  currency: string;
  atMs: number | null;
  name: string | null;
  invoiceId: string | null;
}

/** What an invoice means for the deposit. Only GH-Cash's own figures count. */
export type GhVerdict =
  | { kind: 'paid'; txId: string | null }
  | { kind: 'pending' }
  | { kind: 'expired' }
  | { kind: 'review'; reason: 'short' | 'other_amount' | 'before_request' | 'unreadable'; txId: string | null; received: number | null };

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : null);
const numOf = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** Amounts compared in hundredths, so 1575 and 1575.00 are the same figure. */
const cents = (n: number): number => Math.round(n * 100);

export function toInvoice(json: unknown, fallbackId = ''): GhInvoice {
  if (!isObj(json)) throw new GatewayError('GH-Cash returned an unreadable invoice');
  return {
    id: str(json.id) ?? fallbackId,
    status: (str(json.status) ?? 'pending').toLowerCase(),
    amount: numOf(json.amount),
    currency: str(json.currency)?.toUpperCase() ?? null,
    paidAmount: numOf(json.paid_amount),
    transactionId: str(json.transaction_id),
    walletId: str(json.wallet_id),
    walletAddress: str(json.wallet_address),
  };
}

/** Pure: an invoice → what to do with the deposit. Fails closed. */
export function invoiceVerdict(inv: GhInvoice, expected: { amount: number; currency: string }): GhVerdict {
  if (inv.status === 'expired') return { kind: 'expired' };
  if (inv.status !== 'paid') return { kind: 'pending' };
  const txId = inv.transactionId;
  // the invoice must be the one we asked for: same currency and figure
  if (inv.currency !== expected.currency || inv.amount == null || cents(inv.amount) !== cents(expected.amount)) {
    return { kind: 'review', reason: 'unreadable', txId, received: inv.paidAmount };
  }
  if (inv.paidAmount == null || inv.paidAmount <= 0) return { kind: 'review', reason: 'unreadable', txId, received: null };
  if (cents(inv.paidAmount) < cents(inv.amount)) return { kind: 'review', reason: 'short', txId, received: inv.paidAmount };
  // GH-Cash matches by itself only the exact amount: more = claimed by number, maybe someone else's
  if (cents(inv.paidAmount) > cents(inv.amount)) return { kind: 'review', reason: 'other_amount', txId, received: inv.paidAmount };
  return { kind: 'paid', txId };
}

/** Pure: whether a claimed transfer was made for this top-up (not before it was asked for). */
export function madeInTime(t: Pick<GhTransfer, 'atMs'>, createdAt: string): boolean {
  const asked = Date.parse(createdAt);
  return Number.isFinite(asked) && t.atMs != null && t.atMs >= asked - CLAIM_SLACK_MS;
}

/**
 * Figures a request may be invoiced as, the plain one first, each next a step above
 * (a cent in dollars, 5 pounds in pounds): the first one no open invoice holds is used.
 */
export function amountSteps(plain: number, currency: ShamCurrency, count = 50): number[] {
  const out: number[] = [];
  for (let i = 0; i <= count; i++) out.push(currency === 'USD' ? Math.round((plain + i / 100) * 100) / 100 : plain + i * 5);
  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// HTTP
// ─────────────────────────────────────────────────────────────────────────────

interface Res { ok: boolean; status: number; json: unknown }

export async function ghcashKey(env: Env): Promise<string | null> {
  return getSecret(env, 'ghcash_api_key');
}

async function call(env: Env, s: AppSettings, method: 'GET' | 'POST', path: string, body?: unknown, timeoutMs = 15_000): Promise<Res> {
  const key = await ghcashKey(env);
  if (!key) throw new GatewayError('NOT_CONFIGURED');
  const base = (s.payments.shamcash.ghcash_base_url || GHCASH_BASE_URL).replace(/\/+$/, '');
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      method,
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new GatewayError(`GH-Cash network error: ${(e as Error).message}`);
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, json };
}

const errorCode = (r: Res): string => (isObj(r.json) && typeof r.json.error === 'string' ? r.json.error.trim().toUpperCase().slice(0, 60) : '');

function fail(r: Res, what: string): never {
  const code = errorCode(r);
  throw new GatewayError(`GH-Cash ${what} failed (HTTP ${r.status}${code ? ` ${code}` : ''})`, r.status);
}

/** The wallet to invoice against: the configured id, else the first active one. */
export async function receivingWallet(env: Env, s: AppSettings): Promise<{ id: string; address: string; status: string | null }> {
  const r = await call(env, s, 'GET', '/v1/wallets');
  if (!r.ok) fail(r, 'GET /v1/wallets');
  const raw = Array.isArray(r.json) ? r.json : isObj(r.json) && Array.isArray(r.json.wallets) ? r.json.wallets : [];
  const wallets = raw.filter(isObj).map((w) => ({ id: str(w.id), address: str(w.address), status: str(w.status)?.toLowerCase() ?? null }));
  const want = s.payments.shamcash.ghcash_wallet_id?.trim();
  const w = want ? wallets.find((x) => x.id === want) : wallets.find((x) => x.status === 'active');
  if (!w?.id) throw new GatewayError(want ? 'GH-Cash: the wallet id is not in this account' : 'GH-Cash: no active ShamCash wallet is linked');
  if (!w.address || !SHAMCASH_ADDRESS.test(w.address)) throw new GatewayError('GH-Cash: the wallet has no valid receiving address');
  return { id: w.id, address: w.address, status: w.status };
}

export async function createInvoice(env: Env, s: AppSettings, input: { walletId: string; amount: number; currency: ShamCurrency; depositId: string }): Promise<GhInvoice> {
  const r = await call(env, s, 'POST', '/v1/invoices', {
    wallet_id: /^\d{1,15}$/.test(input.walletId) ? Number(input.walletId) : input.walletId,
    amount: input.amount,
    currency: input.currency,
    metadata: { payment_id: input.depositId },
    ttl_minutes: GHCASH_INVOICE_TTL_MINUTES,
  });
  if (!r.ok) fail(r, 'POST /v1/invoices');
  const inv = toInvoice(r.json);
  if (!inv.id) throw new GatewayError('GH-Cash returned an invoice without an id');
  // what the customer is shown must be exactly what GH-Cash looks for
  if (inv.currency !== input.currency || inv.amount == null || cents(inv.amount) !== cents(input.amount)) {
    throw new GatewayError('GH-Cash invoiced another amount than the one asked');
  }
  return inv;
}

export async function getInvoice(env: Env, s: AppSettings, id: string): Promise<GhInvoice> {
  const r = await call(env, s, 'GET', `/v1/invoices/${encodeURIComponent(id)}`);
  if (!r.ok) fail(r, 'GET /v1/invoices/{id}');
  return toInvoice(r.json, id);
}

export async function walletTransfers(env: Env, s: AppSettings, walletId: string): Promise<GhTransfer[]> {
  const r = await call(env, s, 'GET', `/v1/wallets/${encodeURIComponent(walletId)}/transactions`);
  if (!r.ok) fail(r, 'GET /v1/wallets/{id}/transactions');
  return (Array.isArray(r.json) ? r.json : []).filter(isObj).map((t) => ({
    id: str(t.transaction_id),
    direction: t.direction === 'in' ? 'in' : t.direction === 'out' ? 'out' : null,
    amount: numOf(t.amount),
    currency: str(t.currency)?.toUpperCase() ?? '',
    atMs: typeof t.at === 'number' ? t.at : null,
    name: str(t.name),
    invoiceId: str(t.invoice_id),
  }));
}

/** A ShamCash transaction number as GH-Cash reads it ("#123" → "123"); null when unusable. */
export function cleanTxId(raw: string | null | undefined): string | null {
  const ref = (raw ?? '').trim().replace(/^#+\s*/, '');
  return /^[0-9A-Za-z_]{4,64}$/.test(ref) ? ref : null;
}

/**
 * Ask GH-Cash to claim a transfer by its number for an invoice (POST /v1/invoices/{id}/verify).
 * Never retried: a claim that went through must not be asked twice. Returns the invoice as
 * GH-Cash has it afterwards, and its refusal code when it refused.
 */
export async function claimTransfer(env: Env, s: AppSettings, invoiceId: string, txId: string): Promise<{ invoice: GhInvoice; refused: string | null }> {
  const r = await call(env, s, 'POST', `/v1/invoices/${encodeURIComponent(invoiceId)}/verify`, { transaction_id: txId }, 25_000);
  if (r.ok) return { invoice: toInvoice(r.json, invoiceId), refused: null };
  const code = errorCode(r);
  const known = ['TX_NOT_FOUND', 'TX_USED', 'TX_MISMATCH', 'TX_TOO_OLD', 'EXPIRED'];
  if (!known.includes(code) && r.status !== 410) fail(r, 'POST /v1/invoices/{id}/verify');
  return { invoice: await getInvoice(env, s, invoiceId), refused: code || 'EXPIRED' };
}
