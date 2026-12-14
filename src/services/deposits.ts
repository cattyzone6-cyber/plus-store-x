import type { AppCtx, Env } from '../env';
import type { DepositMethod, DepositRow, Lang } from '../types';
import type { CheckResult, CreateDepositInput, DepositInstructions } from '../payments/types';
import { getSettings, type AppSettings } from '../lib/settings';
import { marketAllowsMethod, moneyForUser, userMarket } from '../lib/markets';
import { db, must, rpc } from '../lib/db';
import { randomCode } from '../lib/crypto';
import { fmtUsd, round2 } from '../lib/money';
import { enqueue } from '../lib/jobs';
import { getEmojiResolver, type EmojiResolver } from '../lib/emoji';
import { escapeHtml, t } from '../lib/i18n';
import { button, sendFileAcrossBots, sendMessage, sendPhoto, type InlineKeyboard } from '../lib/telegram';
import { autoMethods, getGateway } from '../payments';
import { checkWithRecords, fetchInternalDeposits } from '../payments/bybitUid';
import { customConfig, customIdOf } from '../payments/custom';
import { fetchPayTransactions, checkWithHistory } from '../payments/binanceId';
import { GatewayError, fmtAmount, patchDeposit } from '../payments/util';
import { audit, notifyAdmins, notifyUser } from './notify';
import { cancelPendingOrder, getOrder, payOrderWithWallet } from './orders';
import { getUser } from './users';
import { depositWarnings, flagFirstBigTopUp, markProof } from './payment-risk';

export type DepositErrorCode = 'METHOD_DISABLED' | 'BELOW_MIN' | 'ABOVE_MAX' | 'NOT_CONFIGURED' | 'GATEWAY_ERROR' | 'GATEWAY_MIN' | 'NOT_FOUND';

export class DepositError extends Error {
  constructor(public readonly code: DepositErrorCode, public readonly vars: Record<string, unknown> = {}, message?: string) {
    super(message ?? code);
  }
}

const ERROR_TEXT: Record<DepositErrorCode, string> = {
  METHOD_DISABLED: 'pay_method_disabled',
  BELOW_MIN: 'pay_below_min',
  ABOVE_MAX: 'pay_above_max',
  NOT_CONFIGURED: 'pay_not_configured',
  GATEWAY_ERROR: 'pay_gateway_error',
  GATEWAY_MIN: 'pay_gateway_min',
  NOT_FOUND: 'pay_method_disabled',
};

/** Customer-facing text for a DepositError. */
export function depositErrorText(s: AppSettings, lang: Lang, err: DepositError, em?: EmojiResolver): string {
  return t(s, lang, ERROR_TEXT[err.code], err.vars, em);
}

function feePercent(s: AppSettings, method: DepositMethod): number {
  switch (method) {
    case 'binance_pay': return s.payments.binance_pay.fee_percent;
    case 'binance_id': return s.payments.binance_id.fee_percent;
    case 'bybit_uid': return s.payments.bybit_uid.fee_percent;
    case 'nowpayments': return s.payments.nowpayments.fee_percent;
    case 'shamcash': return s.payments.shamcash.fee_percent;
    default: {
      const id = customIdOf(method);
      return id ? Number(customConfig(s, id)?.fee_percent ?? 0) : 0;
    }
  }
}

export async function getDeposit(env: Env, id: string): Promise<DepositRow | null> {
  return must(await db(env).from('deposits').select('*').eq('id', id).maybeSingle(), 'deposit') as DepositRow | null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Create
// ─────────────────────────────────────────────────────────────────────────────

/** Validate limits, insert the deposit and ask the gateway for payment instructions. */
export async function createDeposit(app: AppCtx, method: DepositMethod, input: CreateDepositInput): Promise<DepositInstructions> {
  const { env } = app;
  const s = await getSettings(env);
  const gw = getGateway(method);
  if (!gw.isEnabled(s)) throw new DepositError('METHOD_DISABLED');
  // each market allows its own methods (e.g. ShamCash only in Syria): enforced here, not only in the menus
  const market = userMarket(s, input.user);
  if (!marketAllowsMethod(market, method)) throw new DepositError('METHOD_DISABLED');

  const amount = round2(input.amountUsd);
  const min = gw.minAmount(s);
  if (!(amount >= min)) throw new DepositError('BELOW_MIN', { min: fmtUsd(min) });
  if (amount > s.payments.max_deposit) throw new DepositError('ABOVE_MAX', { max: fmtUsd(s.payments.max_deposit) });

  const fee = round2((amount * Math.max(0, feePercent(s, method))) / 100);
  const deposit = must(
    await db(env).from('deposits').insert({
      user_id: input.user.id,
      method,
      amount_usd: amount,
      fee_usd: fee,
      status: 'pending',
      reference: `D${randomCode(9)}`,
      order_id: input.orderId ?? null,
      market: market.slug,
      expires_at: new Date(Date.now() + s.payments.deposit_expire_minutes * 60_000).toISOString(),
    }).select('*').single(),
    'deposit insert',
  ) as DepositRow;

  try {
    const ins = await gw.create(app, s, { ...input, deposit } as CreateDepositInput);
    // big first top-up: flag + alert admins (auto methods still credit on their own)
    app.waitUntil(flagFirstBigTopUp(app, s, ins.deposit, input.user).catch((e) => console.error('risk flag failed', e)));
    return ins;
  } catch (e) {
    const notConfigured = e instanceof GatewayError && e.message === 'NOT_CONFIGURED';
    await patchDeposit(env, deposit.id, { status: 'failed', meta: { ...deposit.meta, error: (e as Error).message.slice(0, 500) } });
    if (!notConfigured) console.error('deposit create failed', method, e);
    // the gateway's own minimum for the coin / network is higher than the store minimum
    const belowGatewayMin = e instanceof GatewayError && /minimal|minimum|too small/i.test(e.message);
    throw new DepositError(notConfigured ? 'NOT_CONFIGURED' : belowGatewayMin ? 'GATEWAY_MIN' : 'GATEWAY_ERROR', {}, (e as Error).message);
  }
}

/** Customer cancels a pending deposit (and its linked pending order). */
export async function cancelDeposit(env: Env, depositId: string, userId?: number): Promise<boolean> {
  let q = db(env).from('deposits').update({ status: 'cancelled' }).eq('id', depositId).eq('status', 'pending');
  if (userId) q = q.eq('user_id', userId);
  const rows = must(await q.select('*'), 'deposit cancel') as DepositRow[];
  if (!rows.length) return false;
  if (rows[0].order_id) await cancelPendingOrder(env, rows[0].order_id);
  return true;
}

// ─────────────────────────────────────────────────────────────────────────────
// Credit
// ─────────────────────────────────────────────────────────────────────────────

/** Credit a deposit exactly once (SQL deposit_credit is idempotent). Returns true when credited now. */
export async function creditDeposit(
  app: AppCtx,
  depositId: string,
  creditUsd: number,
  opts: { externalId?: string | null; meta?: Record<string, unknown>; reviewedBy?: string | null } = {},
): Promise<boolean> {
  const s = await getSettings(app.env);
  let res: { credited: boolean };
  try {
    res = await rpc<{ credited: boolean }>(app.env, 'deposit_credit', {
      p_deposit_id: depositId,
      p_credit: round2(creditUsd),
      p_external_id: opts.externalId ?? null,
      p_meta: opts.meta ?? {},
      p_ref_percent: s.features.referrals ? s.referral.percent : 0,
      p_reviewed_by: opts.reviewedBy ?? null,
    });
  } catch (e) {
    // unique (method, external_id): this transaction was already used for another deposit
    if (/duplicate key|deposits_external_idx/i.test((e as Error).message)) {
      console.error('deposit external id reused', depositId, opts.externalId);
      return false;
    }
    throw e;
  }
  if (res.credited) await enqueue(app, { type: 'deposit_credited', depositId });
  return res.credited;
}

/** Job after a deposit was credited: messages + auto-pay the linked order. */
export async function onDepositCredited(app: AppCtx, depositId: string): Promise<void> {
  const { env } = app;
  const d = await getDeposit(env, depositId);
  if (!d || d.status !== 'paid') return;
  const [s, user] = await Promise.all([getSettings(env), getUser(env, d.user_id)]);
  if (!user) return;
  const em = await getEmojiResolver(env, s);
  const home = (lang: Lang): InlineKeyboard => [[button({ text: t(s, lang, 'btn_home'), emoji: 'home', data: 'home' }, em)]];

  const money = moneyForUser(s, user);
  await notifyUser(env, user.id, t(s, user.lang, 'pay_deposit_credited', {
    amount: money(d.credited_amount ?? d.amount_usd),
    balance: money(user.balance),
  }, em), home(user.lang));

  // referral bonus message
  const bonus = must(
    await db(env).from('wallet_ledger').select('user_id,amount').eq('type', 'referral').eq('ref_type', 'deposit').eq('ref_id', d.id).maybeSingle(),
    'referral ledger',
  ) as { user_id: number; amount: number } | null;
  if (bonus) {
    const ref = await getUser(env, bonus.user_id);
    if (ref) await notifyUser(env, ref.id, t(s, ref.lang, 'pay_referral_bonus', { amount: moneyForUser(s, ref)(bonus.amount) }, em));
  }

  await notifyAdmins(env, 'deposit_paid',
    `💰 <b>Deposit ${fmtUsd(d.credited_amount ?? d.amount_usd)}</b> via ${methodLabel(d.method)}\n` +
    `User: <code>${user.id}</code>${user.username ? ` @${escapeHtml(user.username)}` : ''}\nRef: <code>${d.reference ?? ''}</code>` +
    (bonus ? `\nReferral bonus: ${fmtUsd(bonus.amount)} → <code>${bonus.user_id}</code>` : ''));

  if (d.order_id) {
    const order = await getOrder(env, d.order_id);
    if (!order) return;
    const res = await payOrderWithWallet(app, d.order_id);
    if (res.ok) {
      await notifyUser(env, user.id, t(s, user.lang, 'pay_order_paid_after_deposit', { code: order.code }, em));
    } else if (res.code === 'INSUFFICIENT_BALANCE') {
      await notifyUser(env, user.id, t(s, user.lang, 'pay_order_still_insufficient', { code: order.code, missing: money(res.missing ?? 0) }, em), home(user.lang));
    } else if (res.code === 'ORDER_NOT_PENDING' || res.code === 'FIRST_ORDER_USED') {
      // FIRST_ORDER_USED cancelled the order: the deposit stays in the wallet
      if (order.status === 'cancelled' || res.code === 'FIRST_ORDER_USED') await notifyUser(env, user.id, t(s, user.lang, 'pay_order_not_pending', { code: order.code }, em), home(user.lang));
    } else {
      console.error('auto-pay after deposit failed', d.id, res.code);
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Check / poll / expire
// ─────────────────────────────────────────────────────────────────────────────

async function applyCheckResult(app: AppCtx, s: AppSettings, d: DepositRow, res: CheckResult): Promise<DepositRow> {
  const { env } = app;
  switch (res.status) {
    case 'paid':
      await creditDeposit(app, d.id, res.creditUsd ?? Number(d.amount_usd), { externalId: res.externalId ?? null, meta: res.meta ?? {} });
      break;
    case 'expired':
      if (d.status === 'pending') await expireOne(app, s, d);
      break;
    case 'failed':
      await db(env).from('deposits').update({ status: 'failed', meta: { ...d.meta, ...(res.meta ?? {}) } }).eq('id', d.id).in('status', ['pending', 'confirming']);
      if (d.order_id) await cancelPendingOrder(env, d.order_id);
      break;
    case 'pending':
      if (res.meta?.partial && !d.meta?.partial) {
        await patchDeposit(env, d.id, { status: 'confirming', meta: { ...d.meta, ...res.meta } });
        const user = await getUser(env, d.user_id);
        const em = await getEmojiResolver(env, s);
        if (user) await notifyUser(env, user.id, t(s, user.lang, 'pay_partial_review', { reference: d.reference ?? '' }, em));
        const title = REVIEW_TITLES[String(res.meta.review_reason ?? 'partial')] ?? REVIEW_TITLES.partial;
        const suggested = Number(res.meta.suggested_credit ?? 0);
        await notifyAdmins(env, 'deposit_review',
          `⚠️ <b>${title}</b> — ${methodLabel(d.method)}\nRef <code>${d.reference}</code>, expected ${fmtAmount(d.pay_amount)} ${d.pay_currency ?? ''}, received ${fmtAmount(Number(res.meta.received ?? res.meta.actually_paid ?? 0))}\n` +
          (suggested > 0 ? `Credit for what arrived: ${fmtUsd(suggested)}\n` : '') +
          `User: <code>${d.user_id}</code>\nApprove with a custom amount in the admin panel → Deposits.`,
          reviewKeyboard(d.id));
      }
      break;
  }
  return (await getDeposit(env, d.id)) ?? d;
}

const REVIEW_TITLES: Record<string, string> = {
  partial: 'Partial payment',
  short: 'Less than asked arrived',
  other_amount: 'Another amount than asked (claimed by its number)',
  before_request: 'Transfer made before this top-up was asked for',
  unreadable: 'Paid, but the figures do not add up',
  mismatch: 'Payment does not match this deposit',
  unknown_amount: 'Paid, but the provider gave no amount',
};

/** Closed deposits a provider may still confirm as paid (the money arrived late). Never 'rejected'. */
const LATE_CREDIT_STATUSES = ['expired', 'cancelled', 'failed'];

/**
 * A signed provider webhook named this deposit. The body is only a nudge: we ask the provider's API
 * again (gateway.check) and act on that answer alone, so a forged, stale or replayed body credits
 * nothing it should not. Crediting stays idempotent (deposit_credit locks the row and skips paid ones).
 * Throws when the provider cannot be asked, so the webhook fails and the provider retries.
 */
export async function verifyDepositFromWebhook(app: AppCtx, depositId: string, hint?: { externalId?: string | null }): Promise<DepositRow> {
  const d = await getDeposit(app.env, depositId);
  if (!d) throw new DepositError('NOT_FOUND');
  if (d.status === 'paid') return d; // replayed webhook
  const open = d.status === 'pending' || d.status === 'confirming';
  if (!open && !LATE_CREDIT_STATUSES.includes(d.status)) return d;
  const gw = getGateway(d.method);
  if (!gw.check) return d;
  const s = await getSettings(app.env);
  const res = await gw.check(app, s, d, hint);
  // a closed deposit only reopens for money the provider confirms (in full, or partly → admin review)
  if (!open && res.status !== 'paid' && !res.meta?.partial) return d;
  return applyCheckResult(app, s, d, res);
}

/** Verify a pending deposit now ("I've paid" button). Returns the latest row. */
export async function checkDeposit(app: AppCtx, depositId: string): Promise<DepositRow> {
  const d = await getDeposit(app.env, depositId);
  if (!d) throw new DepositError('NOT_FOUND');
  if (!['pending', 'confirming'].includes(d.status)) return d;
  const gw = getGateway(d.method);
  if (!gw.check) return d;
  const s = await getSettings(app.env);
  let res: CheckResult;
  try {
    res = await gw.check(app, s, d);
  } catch (e) {
    console.error('deposit check failed', d.id, (e as Error).message);
    return d;
  }
  return applyCheckResult(app, s, d, res);
}

/** Cron: verify open auto-method deposits from the last 24h. */
export async function pollPendingDeposits(app: AppCtx): Promise<void> {
  const { env } = app;
  const s = await getSettings(env);
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const rows = (must(
    await db(env).from('deposits').select('*').in('status', ['pending', 'confirming']).in('method', autoMethods(s))
      .gte('created_at', since).order('created_at', { ascending: true }).limit(40),
    'pending deposits',
  ) as DepositRow[]).filter((d) => !d.meta?.partial && !d.meta?.duplicate_of); // flagged proofs wait for an admin

  // Binance Pay ID: one history call shared by every open deposit
  const bid = rows.filter((d) => d.method === 'binance_id');
  if (bid.length && s.payments.binance_id.enabled && s.payments.binance_id.verify === 'auto') {
    try {
      const start = Math.min(...bid.map((d) => new Date(d.created_at).getTime())) - 5 * 60_000;
      const txs = await fetchPayTransactions(env, start);
      for (const d of bid) await applyCheckResult(app, s, d, await checkWithHistory(env, s, d, txs));
    } catch (e) {
      if (!(e instanceof GatewayError && e.message === 'NOT_CONFIGURED')) console.error('binance_id poll failed', (e as Error).message);
    }
  }

  // Bybit UID: one internal-deposit list shared by every open deposit
  const byb = rows.filter((d) => d.method === 'bybit_uid');
  if (byb.length && s.payments.bybit_uid.enabled && s.payments.bybit_uid.verify === 'auto') {
    try {
      const start = Math.min(...byb.map((d) => new Date(d.created_at).getTime())) - 5 * 60_000;
      const recs = await fetchInternalDeposits(env, start);
      for (const d of byb) await applyCheckResult(app, s, d, await checkWithRecords(env, s, d, recs));
    } catch (e) {
      if (!(e instanceof GatewayError && e.message === 'NOT_CONFIGURED')) console.error('bybit_uid poll failed', (e as Error).message);
    }
  }

  for (const d of rows.filter((x) => x.method !== 'binance_id' && x.method !== 'bybit_uid').slice(0, 5)) { // Free plan budget
    await checkDeposit(app, d.id);
  }
}

async function expireOne(app: AppCtx, s: AppSettings, d: DepositRow): Promise<void> {
  const { env } = app;
  const rows = must(await db(env).from('deposits').update({ status: 'expired' }).eq('id', d.id).eq('status', 'pending').select('id'), 'expire') as { id: string }[];
  if (!rows.length) return;
  if (d.order_id) await cancelPendingOrder(env, d.order_id);
  const user = await getUser(env, d.user_id);
  if (user) {
    const em = await getEmojiResolver(env, s);
    await notifyUser(env, user.id, t(s, user.lang, 'pay_deposit_expired', { reference: d.reference ?? '', amount: moneyForUser(s, user)(d.amount_usd) }, em));
  }
}

/** Cron: expire unpaid deposits (10 min grace after expires_at; deposits under review are kept). */
export async function expireDeposits(app: AppCtx): Promise<void> {
  const { env } = app;
  const s = await getSettings(env);
  const cutoff = new Date(Date.now() - 10 * 60_000).toISOString();
  const rows = must(
    await db(env).from('deposits').select('*').eq('status', 'pending').lt('expires_at', cutoff).limit(50),
    'expired deposits',
  ) as DepositRow[];
  for (const d of rows) await expireOne(app, s, d);
}

/**
 * Cron: one reminder for a payment the customer opened but has not paid, sent halfway to its
 * expiry (e.g. after 10 of 20 minutes). Deposits under review, admin credits and windows shorter
 * than 4 minutes are skipped.
 */
export async function remindPendingDeposits(app: AppCtx): Promise<void> {
  const { env } = app;
  const s = await getSettings(env);
  if (!s.payments.payment_reminder) return;
  const now = Date.now();
  const rows = must(
    await db(env).from('deposits').select('*').eq('status', 'pending').neq('method', 'admin').is('reminded_at', null)
      .gt('expires_at', new Date(now).toISOString()).order('created_at', { ascending: true }).limit(40),
    'deposits to remind',
  ) as DepositRow[];
  const due = rows.filter((d) => reminderDue(d, now)).slice(0, 10); // Free plan budget: 3 subrequests each
  if (!due.length) return;
  const em = await getEmojiResolver(env, s);
  for (const d of due) {
    // claim first so two overlapping ticks never send it twice
    const claimed = must(await db(env).from('deposits').update({ reminded_at: new Date().toISOString() }).eq('id', d.id).is('reminded_at', null).eq('status', 'pending').select('id'), 'claim reminder') as { id: string }[];
    if (!claimed.length) continue;
    const user = await getUser(env, d.user_id);
    if (!user || user.is_banned || user.blocked_bot) continue;
    const minutes = Math.max(1, Math.round((new Date(d.expires_at!).getTime() - Date.now()) / 60_000));
    const order = d.order_id ? await getOrder(env, d.order_id) : null;
    const html = t(s, user.lang, order ? 'pay_reminder_order' : 'pay_reminder', {
      reference: d.reference ?? '', amount: moneyForUser(s, user)(d.amount_usd), minutes, code: order?.code ?? '',
    }, em);
    await notifyUser(env, user.id, html, reminderKeyboard(s, user.lang, d, em));
  }
}

/** Halfway to expiry, and the payment window is at least 4 minutes long. */
export function reminderDue(d: Pick<DepositRow, 'created_at' | 'expires_at'>, now: number): boolean {
  if (!d.expires_at) return false;
  const start = new Date(d.created_at).getTime();
  const end = new Date(d.expires_at).getTime();
  return end - start >= 4 * 60_000 && now >= start + (end - start) / 2 && now < end;
}

function reminderKeyboard(s: AppSettings, lang: Lang, d: DepositRow, em: EmojiResolver): InlineKeyboard {
  const kb: InlineKeyboard = [];
  if (d.pay_url) kb.push([button({ text: t(s, lang, 'btn_open_payment'), emoji: 'link', url: d.pay_url, style: 'primary' }, em)]);
  const manual = (d.method === 'shamcash' && !d.meta?.ghcash_invoice)
    || (d.method === 'binance_id' && s.payments.binance_id.verify !== 'auto')
    || (d.method === 'bybit_uid' && s.payments.bybit_uid.verify !== 'auto');
  if (manual) kb.push([button({ text: t(s, lang, 'btn_send_proof'), emoji: 'download', data: `dep:proof:${d.id}`, style: 'success' }, em)]);
  else kb.push([button({ text: t(s, lang, 'btn_check_payment'), emoji: 'confirm', data: `dep:check:${d.id}`, style: 'success' }, em)]);
  kb.push([button({ text: t(s, lang, 'btn_cancel_deposit'), emoji: 'cancel', data: `dep:x:${d.id}`, style: 'danger' }, em)]);
  return kb;
}

// ─────────────────────────────────────────────────────────────────────────────
// Manual review (ShamCash / unmatched Binance transfers)
// ─────────────────────────────────────────────────────────────────────────────

const METHOD_LABELS: Record<string, string> = { binance_pay: 'Binance Pay', binance_id: 'Binance Pay ID', bybit_uid: 'Bybit UID', nowpayments: 'USDT (NOWPayments)', shamcash: 'ShamCash', admin: 'Admin' };

function methodLabel(m: DepositMethod): string {
  const custom = customIdOf(m);
  return METHOD_LABELS[m] ?? (custom ? `Custom (${custom})` : m);
}

function reviewKeyboard(depositId: string): InlineKeyboard {
  return [[
    { text: '✅ Approve', callback_data: `adm:dep_ok:${depositId}`, style: 'success' },
    { text: '❌ Reject', callback_data: `adm:dep_no:${depositId}`, style: 'danger' },
  ]];
}

async function adminTargets(env: Env, s: AppSettings): Promise<(string | number)[]> {
  if (s.notifications.chat_id) return [s.notifications.chat_id];
  const admins = must(await db(env).from('admins').select('telegram_id').not('telegram_id', 'is', null), 'admins') as { telegram_id: number }[];
  return admins.map((a) => a.telegram_id);
}

/** Customer sends a screenshot / transaction id. Moves the deposit to review and alerts admins. */
export async function attachProof(app: AppCtx, depositId: string, proof: { fileId?: string | null; fileUniqueId?: string | null; text?: string | null }): Promise<DepositRow> {
  const { env } = app;
  let d = await getDeposit(env, depositId);
  if (!d) throw new DepositError('NOT_FOUND');
  if (!['pending', 'confirming'].includes(d.status)) return d;

  d = await patchDeposit(env, d.id, {
    proof_file_id: proof.fileId ?? d.proof_file_id,
    proof_text: proof.text?.trim().slice(0, 500) || d.proof_text,
  });
  // the same transaction id / picture used by another deposit → flagged, never auto-approved
  d = await markProof(env, d, { text: proof.text, fileUniqueId: proof.fileUniqueId });

  // Binance Pay ID: a pasted Order ID may match automatically; ShamCash via GH-Cash: a transaction number is claimed
  const pre = await getSettings(env);
  const autoProof = (d.method === 'binance_id' && pre.payments.binance_id.verify === 'auto')
    || (d.method === 'bybit_uid' && pre.payments.bybit_uid.verify === 'auto')
    || (d.method === 'shamcash' && !!d.meta?.ghcash_invoice);
  if (autoProof && proof.text && !d.meta?.duplicate_of) {
    d = await checkDeposit(app, d.id);
    if (d.status === 'paid') return d;
  }

  const s = await getSettings(env);
  d = await patchDeposit(env, d.id, { status: 'confirming' });
  const user = await getUser(env, d.user_id);

  if (s.notifications.events.deposit_review) {
    const caption =
      `💳 <b>Deposit review</b> — ${methodLabel(d.method)}\n` +
      `Credit: <b>${fmtUsd(d.amount_usd)}</b>${Number(d.fee_usd) > 0 ? ` (+fee ${fmtUsd(d.fee_usd)})` : ''}\n` +
      `Customer must send: <b>${fmtAmount(d.pay_amount)} ${d.pay_currency ?? ''}</b>\n` +
      `Ref: <code>${d.reference ?? ''}</code>\n` +
      `User: <code>${d.user_id}</code>${user?.username ? ` @${escapeHtml(user.username)}` : ''}${user?.first_name ? ` (${escapeHtml(user.first_name)})` : ''}` +
      (d.proof_text ? `\nProof: <code>${escapeHtml(d.proof_text)}</code>` : '') +
      depositWarnings(d).map((w) => `\n<b>${escapeHtml(w)}</b>`).join('');
    const kb = reviewKeyboard(d.id);
    for (const chat of await adminTargets(env, s)) {
      try {
        if (d.proof_file_id) await sendFileAcrossBots(env, chat, d.proof_file_id, { userId: d.user_id }, caption, { keyboard: kb });
        else await sendMessage(env, chat, caption, { keyboard: kb });
      } catch (e) {
        // proof may be a document rather than a photo: fall back to text
        await sendMessage(env, chat, `${caption}\n<i>(proof attached as file in the bot chat)</i>`, { keyboard: kb }).catch((err) => console.error('review notify failed', chat, err));
      }
    }
  }

  if (user) {
    const em = await getEmojiResolver(env, s);
    await notifyUser(env, user.id, t(s, user.lang, 'pay_proof_received', { reference: d.reference ?? '' }, em));
  }
  return d;
}

/** Admin approves a manual deposit (optionally with a different credit amount). */
export async function approveManualDeposit(app: AppCtx, depositId: string, adminId: string | null, creditUsd?: number): Promise<DepositRow> {
  const d = await getDeposit(app.env, depositId);
  if (!d) throw new DepositError('NOT_FOUND');
  if (d.status === 'paid') return d;
  // rejected/cancelled/failed deposits stay closed; expired ones can still be approved (late payment)
  if (!['pending', 'confirming', 'expired'].includes(d.status)) throw new DepositError('NOT_FOUND', {}, `Deposit is ${d.status}`);
  const credit = creditUsd != null && creditUsd > 0 ? creditUsd : Number(d.amount_usd);
  await creditDeposit(app, d.id, credit, { reviewedBy: adminId, meta: { approved_manually: true } });
  await audit(app.env, { admin_id: adminId, action: 'deposit.approve', entity: 'deposit', entity_id: d.id, data: { credit } });
  return (await getDeposit(app.env, d.id)) ?? d;
}

/** Admin rejects a deposit; the customer is told and a linked pending order is cancelled. */
export async function rejectDeposit(app: AppCtx, depositId: string, adminId: string | null, note?: string): Promise<DepositRow> {
  const { env } = app;
  const rows = must(
    await db(env).from('deposits').update({ status: 'rejected', reviewed_by: adminId, review_note: note ?? null })
      .eq('id', depositId).in('status', ['pending', 'confirming']).select('*'),
    'deposit reject',
  ) as DepositRow[];
  const d = rows[0] ?? (await getDeposit(env, depositId));
  if (!d) throw new DepositError('NOT_FOUND');
  if (!rows.length) return d;

  if (d.order_id) await cancelPendingOrder(env, d.order_id);
  await audit(env, { admin_id: adminId, action: 'deposit.reject', entity: 'deposit', entity_id: d.id, data: { note } });
  const [s, user] = await Promise.all([getSettings(env), getUser(env, d.user_id)]);
  if (user) {
    const em = await getEmojiResolver(env, s);
    await notifyUser(env, user.id, t(s, user.lang, 'pay_deposit_rejected', {
      reference: d.reference ?? '',
      amount: moneyForUser(s, user)(d.amount_usd),
      note: note ? `\n${note}` : '',
    }, em));
  }
  return d;
}

export async function listUserDeposits(env: Env, userId: number, limit = 10): Promise<DepositRow[]> {
  return must(
    await db(env).from('deposits').select('*').eq('user_id', userId).neq('status', 'failed')
      .order('created_at', { ascending: false }).limit(limit),
    'user deposits',
  ) as DepositRow[];
}
