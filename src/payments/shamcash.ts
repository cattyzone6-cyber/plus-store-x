import type { AppCtx, Env } from '../env';
import type { AppSettings } from '../lib/settings';
import type { DepositRow } from '../types';
import type { CheckResult, DepositInstructions, PaymentGateway, PaymentVariant } from './types';
import { getEmojiResolver } from '../lib/emoji';
import { escapeHtml, raw, t } from '../lib/i18n';
import { round2 } from '../lib/money';
import { db, must } from '../lib/db';
import { moneyForUser, sypRate } from '../lib/markets';
import { GatewayError, grossAmount, fmtAmount, minutesLeft, patchDeposit, type GatewayInput } from './util';
import {
  amountSteps, claimTransfer, cleanTxId, createInvoice, getInvoice, ghcashKey, invoiceVerdict, madeInTime,
  receivingWallet, walletTransfers, type ShamCurrency,
} from './ghcash';

// ShamCash. The wallet is always credited in USD; the customer transfers dollars or pounds
// (converted at payments.shamcash.syp_per_usd), or chooses ('both').
//  - verify 'manual': the customer sends a screenshot / transaction number and an admin approves it.
//  - verify 'ghcash': an invoice at sham.ghawi.app (GH-Cash) confirms the transfer by itself;
//    a pasted transaction number is claimed there; anything that does not add up waits for an admin.

/** The currencies a customer may transfer in, the default first. SYP needs a rate. */
export function shamcashCurrencies(s: AppSettings): ShamCurrency[] {
  const c = s.payments.shamcash.currency;
  const rate = sypRate(s);
  if (c === 'both') return rate ? ['SYP', 'USD'] : ['USD'];
  if (c === 'SYP' && rate) return ['SYP'];
  return ['USD'];
}

/**
 * What the customer transfers for `grossUsd` (credit + fee). Pounds are whole and rounded UP
 * (never short at the rate); `step5` rounds them up to a multiple of 5 (GH-Cash invoices).
 */
export function shamcashAmount(s: AppSettings, grossUsd: number, pick?: string | null, step5 = false): { amount: number; currency: ShamCurrency } {
  const options = shamcashCurrencies(s);
  const currency = pick && (options as string[]).includes(pick) ? (pick as ShamCurrency) : options[0];
  if (currency === 'SYP') {
    const exact = Math.round(grossUsd * 100 * sypRate(s)) / 100;
    let pounds = Math.ceil(exact - 1e-9);
    if (step5) pounds = Math.ceil(pounds / 5) * 5;
    return { amount: Math.max(1, pounds), currency };
  }
  return { amount: round2(grossUsd), currency: 'USD' };
}

const ghcashMode = (s: AppSettings): boolean => s.payments.shamcash.verify === 'ghcash';

function shownAmount(amount: number, currency: string): string {
  return currency === 'SYP' ? amount.toLocaleString('en-US') : fmtAmount(amount);
}

/** First figure no other open ShamCash invoice in this currency holds. */
async function freeAmount(env: Env, plain: number, currency: ShamCurrency, selfId: string): Promise<number> {
  const open = must(
    await db(env).from('deposits').select('id,pay_amount,meta').eq('method', 'shamcash').eq('pay_currency', currency).in('status', ['pending', 'confirming']),
    'open shamcash deposits',
  ) as { id: string; pay_amount: number | null; meta: Record<string, unknown> | null }[];
  const taken = new Set(open.filter((r) => r.id !== selfId && r.meta?.ghcash_invoice).map((r) => Math.round(Number(r.pay_amount) * 100)));
  const free = amountSteps(plain, currency).find((a) => !taken.has(Math.round(a * 100)));
  if (free == null) throw new GatewayError('GH-Cash: too many open top-ups of this amount, try another amount');
  return free;
}

async function createAuto(app: AppCtx, s: AppSettings, input: GatewayInput): Promise<DepositInstructions> {
  const { env } = app;
  const cfg = s.payments.shamcash;
  const d = input.deposit;
  const plain = shamcashAmount(s, grossAmount(d), input.coin, true);
  const wallet = await receivingWallet(env, s);
  if (wallet.status && wallet.status !== 'active') throw new GatewayError(`GH-Cash: the wallet is not readable right now (${wallet.status})`);
  const amount = await freeAmount(env, plain.amount, plain.currency, d.id);
  const inv = await createInvoice(env, s, { walletId: wallet.id, amount, currency: plain.currency, depositId: d.id });
  const address = inv.walletAddress && /^[0-9a-f]{32}$/.test(inv.walletAddress) ? inv.walletAddress : wallet.address;
  const deposit = await patchDeposit(env, d.id, {
    pay_amount: amount,
    pay_currency: plain.currency,
    qr_url: cfg.qr_image_url || null,
    meta: { ...d.meta, ghcash_invoice: inv.id, ghcash_wallet: inv.walletId ?? wallet.id, ghcash_address: address, syp_per_usd: plain.currency === 'SYP' ? sypRate(s) : null },
  });

  const em = await getEmojiResolver(env, s);
  const lang = input.lang;
  const money = moneyForUser(s, input.user);
  const instr = (lang === 'ar' ? cfg.instructions_ar : cfg.instructions_en) || cfg.instructions_en;
  const html = t(s, lang, 'pay_shamcash_auto_instructions', {
    credit: money(deposit.amount_usd),
    fee_line: raw(Number(deposit.fee_usd) > 0 ? t(s, lang, 'pay_fee_line', { fee: money(deposit.fee_usd) }, em) : ''),
    amount: shownAmount(amount, plain.currency),
    currency: plain.currency,
    address,
    account_name: cfg.account_name || '—',
    instructions: raw(instr ? `${escapeHtml(instr)}\n\n` : ''),
    minutes: minutesLeft(deposit.expires_at),
    reference: deposit.reference ?? '',
  }, em);
  return {
    deposit,
    html,
    imageUrl: cfg.qr_image_url || undefined,
    copyValues: [
      { label: t(s, lang, 'pay_label_address'), value: address },
      { label: t(s, lang, 'pay_label_amount'), value: String(amount) },
    ],
    canCheck: true,
    // a transfer not matched by itself: the customer pastes its transaction number
    needsProof: true,
  };
}

async function createManual(app: AppCtx, s: AppSettings, input: GatewayInput): Promise<DepositInstructions> {
  const cfg = s.payments.shamcash;
  if (!cfg.account_number) throw new GatewayError('NOT_CONFIGURED');
  const d = input.deposit;
  const { amount, currency } = shamcashAmount(s, grossAmount(d), input.coin);
  const deposit = await patchDeposit(app.env, d.id, {
    pay_amount: amount,
    pay_currency: currency,
    qr_url: cfg.qr_image_url || null,
    ...(currency === 'SYP' ? { meta: { ...d.meta, syp_per_usd: sypRate(s) } } : {}),
  });

  const em = await getEmojiResolver(app.env, s);
  const lang = input.lang;
  const money = moneyForUser(s, input.user);
  const instr = (lang === 'ar' ? cfg.instructions_ar : cfg.instructions_en) || cfg.instructions_en;
  const html = t(s, lang, 'pay_shamcash_instructions', {
    credit: money(deposit.amount_usd),
    fee_line: raw(Number(deposit.fee_usd) > 0 ? t(s, lang, 'pay_fee_line', { fee: money(deposit.fee_usd) }, em) : ''),
    amount: shownAmount(amount, currency),
    currency,
    account_name: cfg.account_name || '—',
    account_number: cfg.account_number,
    reference: deposit.reference ?? '',
    instructions: raw(instr ? `${escapeHtml(instr)}\n\n` : ''),
  }, em);

  return {
    deposit,
    html,
    imageUrl: cfg.qr_image_url || undefined,
    copyValues: [
      { label: t(s, lang, 'pay_label_account'), value: cfg.account_number },
      { label: t(s, lang, 'pay_label_amount'), value: String(amount) },
    ],
    needsProof: true,
  };
}

async function create(app: AppCtx, s: AppSettings, input: GatewayInput): Promise<DepositInstructions> {
  if (ghcashMode(s) && (await ghcashKey(app.env))) {
    try {
      return await createAuto(app, s, input);
    } catch (e) {
      // GH-Cash down or not set up: with an account number the customer can still pay for review
      if (!s.payments.shamcash.account_number) throw e;
      console.error('ghcash invoice failed, manual review instead', (e as Error).message);
    }
  }
  return createManual(app, s, input);
}

/** GH-Cash: ask about the invoice (claiming a pasted transaction number once). Manual deposits stay pending. */
async function check(app: AppCtx, s: AppSettings, d: DepositRow): Promise<CheckResult> {
  const invoiceId = typeof d.meta?.ghcash_invoice === 'string' ? d.meta.ghcash_invoice : null;
  if (!invoiceId) return { status: 'pending' };
  const { env } = app;
  const expected = { amount: Number(d.pay_amount), currency: String(d.pay_currency ?? '') };

  let inv = await getInvoice(env, s, invoiceId);
  // the customer pasted a transaction number: claim it once (never twice for the same number)
  const txId = cleanTxId(d.proof_text);
  let claimed: string | null = null;
  if (inv.status !== 'paid' && txId && d.meta?.ghcash_claimed !== txId) {
    await patchDeposit(env, d.id, { meta: { ...d.meta, ghcash_claimed: txId } });
    const r = await claimTransfer(env, s, invoiceId, txId);
    inv = r.invoice;
    claimed = txId;
  } else if (txId && d.meta?.ghcash_claimed === txId) {
    claimed = txId;
  }

  const v = invoiceVerdict(inv, expected);
  if (v.kind === 'pending') return { status: 'pending' };
  if (v.kind === 'expired') {
    return d.expires_at && Date.parse(d.expires_at) < Date.now() && d.status === 'pending' ? { status: 'expired' } : { status: 'pending' };
  }
  const meta = { ghcash_invoice: inv.id, transactionId: v.txId, ...(claimed ? { ghcash_claimed: claimed } : {}) };
  if (v.kind === 'review') {
    return { status: 'pending', externalId: v.txId ?? undefined, meta: { ...meta, partial: true, review_reason: v.reason, received: v.received ?? 0 } };
  }
  // paid by a transfer claimed by its number: it must be one made for this top-up
  if (claimed && v.txId === claimed) {
    const seen = inv.walletId ? (await walletTransfers(env, s, inv.walletId).catch(() => [])).find((x) => x.id === claimed) : undefined;
    if (!seen || !madeInTime(seen, d.created_at)) {
      return { status: 'pending', externalId: v.txId ?? undefined, meta: { ...meta, partial: true, review_reason: 'before_request', received: expected.amount } };
    }
  }
  // the requested dollars are credited (not today's conversion of the pounds)
  return { status: 'paid', creditUsd: Number(d.amount_usd), externalId: v.txId ?? undefined, meta };
}

function variants(s: AppSettings): PaymentVariant[] {
  const list = shamcashCurrencies(s);
  if (list.length < 2) return [];
  return list.map((c) => c === 'SYP'
    ? { id: 'SYP', label_en: 'Pay in Syrian pounds (SYP)', label_ar: 'الدفع بالليرة السورية (ل.س)' }
    : { id: 'USD', label_en: 'Pay in US dollars (USD)', label_ar: 'الدفع بالدولار (USD)' });
}

export const shamcash: PaymentGateway = {
  method: 'shamcash',
  isEnabled: (s) => s.payments.shamcash.enabled && (!!s.payments.shamcash.account_number || ghcashMode(s)),
  minAmount: (s) => Math.max(s.payments.min_deposit, s.payments.shamcash.min_amount),
  variants,
  create: create as PaymentGateway['create'],
  check,
};
