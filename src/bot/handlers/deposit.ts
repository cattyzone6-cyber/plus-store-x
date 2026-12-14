import type { BotContext } from '../context';
import { money, moneyFmt } from '../context';
import { answer, plain, setState, show, tr } from '../context';
import { backHomeRow, btn, cb, fmtDate, homeRow } from '../ui';
import { errorText, methodButton } from './checkout';
import { methodName } from '../../payments/custom';
import { enabledGateways, getGateway, methodVariants } from '../../payments';
import { attachProof, cancelDeposit, checkDeposit, createDeposit, getDeposit, listUserDeposits } from '../../services/deposits';
import type { DepositInstructions } from '../../payments/types';
import { getUser } from '../../services/users';
import { displayToUsd, round2 } from '../../lib/money';
import { displayCurrency, sypRate, userMarket } from '../../lib/markets';
import { raw } from '../../lib/i18n';
import { button, grid, type InlineKeyboard } from '../../lib/telegram';
import type { DepositMethod, DepositRow } from '../../types';

const STATUS_ICON: Record<DepositRow['status'], string> = {
  pending: '🕓', confirming: '⏳', paid: '✅', expired: '⌛', rejected: '❌', cancelled: '✖️', failed: '⚠️',
};

export async function showDepositMenu(ctx: BotContext): Promise<void> {
  const { env } = ctx.st;
  await setState(ctx, null);
  const user = (await getUser(env, ctx.st.user.id)) ?? ctx.st.user;
  const deposits = await listUserDeposits(env, user.id, 3).catch(() => [] as DepositRow[]);
  const activity = deposits.length
    ? deposits.map((d) => `${STATUS_ICON[d.status]} +${money(ctx, d.credited_amount ?? d.amount_usd)} · ${methodName(ctx.st.s, user.lang, d.method)} · ${fmtDate(d.created_at, user.lang)}`).join('\n')
    : tr(ctx, 'deposit_no_activity');
  const html = tr(ctx, 'deposit_menu', { balance: money(ctx, user.balance), activity: raw(activity) });
  await show(ctx, html, [
    [btn(ctx, 'btn_deposit_funds', 'dep:f', 'deposit', 'primary')],
    backHomeRow(ctx, 'prof'),
  ]);
}

export async function showMethods(ctx: BotContext): Promise<void> {
  const gws = enabledGateways(ctx.st.s, userMarket(ctx.st.s, ctx.st.user));
  if (!gws.length) {
    await show(ctx, tr(ctx, 'deposit_no_methods'), [backHomeRow(ctx, 'dep')]);
    return;
  }
  const kb: InlineKeyboard = gws.map((g) => [methodButton(ctx, 'method', g.method, cb('dep', 'm', g.method))]);
  kb.push(backHomeRow(ctx, 'dep'));
  await show(ctx, tr(ctx, 'deposit_choose_method'), kb);
}

function methodMin(ctx: BotContext, method: DepositMethod): number {
  return Math.max(getGateway(method).minAmount(ctx.st.s), ctx.st.s.payments.min_deposit);
}

export async function showAmounts(ctx: BotContext, method: DepositMethod, coin?: string): Promise<void> {
  const { s, em } = ctx.st;
  // several networks (NOWPayments) or currencies (ShamCash): ask which one first
  const variants = methodVariants(s, method);
  if (variants.length > 1 && !(coin && variants.some((v) => v.id === coin)) && getGateway(method).isEnabled(s)) return showVariants(ctx, method);
  const coinPart = coin ? [coin] : [];
  let min: number;
  try {
    if (!getGateway(method).isEnabled(s)) throw new Error('disabled');
    min = methodMin(ctx, method);
  } catch {
    await answer(ctx, tr(ctx, 'err_METHOD_DISABLED'), true);
    return;
  }
  const presets = s.payments.deposit_presets.filter((a) => a >= min && a <= s.payments.max_deposit);
  const kb = grid(presets.map((a) => button({ text: money(ctx, a), data: cb('dep', 'a', method, a, ...coinPart) }, em)), 3);
  kb.push([btn(ctx, 'btn_custom_amount', cb('dep', 'c', method, ...coinPart), 'quantity')]);
  kb.push(backHomeRow(ctx, coin && variants.length > 1 ? cb('dep', 'm', method) : 'dep:f'));
  await show(ctx, tr(ctx, 'deposit_choose_amount', { method: methodName(s, ctx.st.user.lang, method), min: money(ctx, min) }), kb);
}

/** "USD", "USDT" or "SYP": what this customer types amounts in. */
function shownCurrency(ctx: BotContext): string {
  return displayCurrency(ctx.st.s, userMarket(ctx.st.s, ctx.st.user));
}

/** dep:v:<method>:<variant> buttons: a network (NOWPayments) or a currency (ShamCash). */
export async function showVariants(ctx: BotContext, method: DepositMethod): Promise<void> {
  const ar = ctx.st.user.lang === 'ar';
  const kb: InlineKeyboard = methodVariants(ctx.st.s, method).map((v) => [button({ text: ar ? v.label_ar : v.label_en, data: cb('dep', 'v', method, v.id), style: 'primary' }, ctx.st.em)]);
  kb.push(backHomeRow(ctx, 'dep:f'));
  await show(ctx, tr(ctx, method === 'nowpayments' ? 'deposit_choose_network' : 'deposit_choose_variant'), kb);
}

export async function askCustomAmount(ctx: BotContext, method: DepositMethod, coin?: string): Promise<void> {
  await setState(ctx, { kind: 'await_deposit_amount', data: { method, ...(coin ? { coin } : {}) } });
  await show(ctx, tr(ctx, 'deposit_custom_prompt', { currency: shownCurrency(ctx), min: money(ctx, methodMin(ctx, method)), max: money(ctx, ctx.st.s.payments.max_deposit) }), [backHomeRow(ctx, cb('dep', 'm', method))]);
}

export async function onDepositAmountText(ctx: BotContext, text: string, data: Record<string, unknown>): Promise<void> {
  const method = String(data.method) as DepositMethod;
  // typed in the market's display currency (pounds in Syria): the wallet is credited in USD
  // Arabic-Indic digits (١٥٧٠) and thousands separators ("1,570", "1 570") are fine
  const latin = text.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/٫/g, '.').replace(/٬/g, ',');
  const typed = Number(latin.replace(/[,\s](?=\d{3}\b)/g, '').replace(',', '.').replace(/[^0-9.]/g, ''));
  const s = ctx.st.s;
  const amount = round2(displayToUsd(typed, displayCurrency(s, userMarket(s, ctx.st.user)), sypRate(s)));
  const min = methodMin(ctx, method);
  if (!isFinite(amount) || amount < min || amount > ctx.st.s.payments.max_deposit) {
    await ctx.reply(tr(ctx, 'deposit_amount_invalid', { min: money(ctx, min), max: money(ctx, ctx.st.s.payments.max_deposit) }), { parse_mode: 'HTML' });
    return;
  }
  await setState(ctx, null);
  await startDeposit(ctx, method, amount, data.coin ? String(data.coin) : undefined);
}

export async function startDeposit(ctx: BotContext, method: DepositMethod, amount: number, coin?: string): Promise<void> {
  const { s } = ctx.st;
  const min = methodMin(ctx, method);
  if (amount < min || amount > s.payments.max_deposit) {
    await answer(ctx, plain(tr(ctx, 'deposit_amount_invalid', { min: money(ctx, min), max: money(ctx, s.payments.max_deposit) })), true);
    return;
  }
  try {
    const user = (await getUser(ctx.st.env, ctx.st.user.id)) ?? ctx.st.user;
    const ins = await createDeposit(ctx.st.app, method, { user, amountUsd: amount, orderId: null, lang: user.lang, coin: coin ?? null });
    await answer(ctx);
    await renderDepositInstructions(ctx, ins);
  } catch (e) {
    const msg = errorText(ctx, e);
    if (ctx.callbackQuery) await answer(ctx, plain(msg), true);
    else await ctx.reply(msg, { parse_mode: 'HTML' });
  }
}

/** Payment instructions screen for a freshly created deposit. */
export async function renderDepositInstructions(ctx: BotContext, ins: DepositInstructions, opts: { amountNote?: string } = {}): Promise<void> {
  const { em } = ctx.st;
  const d = ins.deposit;
  const kb: InlineKeyboard = [];
  if (ins.payUrl) kb.push([button({ text: tr(ctx, 'btn_open_payment'), emoji: 'link', url: ins.payUrl, style: 'primary' }, em)]);
  for (const c of ins.copyValues ?? []) {
    kb.push([button({ text: tr(ctx, 'btn_copy', { label: c.label }), copy: c.value }, em)]); // Telegram adds its own copy icon
  }
  if (ins.needsProof) kb.push([btn(ctx, 'btn_send_proof', cb('dep', 'proof', d.id), 'download', 'success')]);
  if (ins.canCheck) kb.push([btn(ctx, 'btn_check_payment', cb('dep', 'check', d.id), 'confirm', 'success')]);
  kb.push([btn(ctx, 'btn_cancel_deposit', cb('dep', 'x', d.id), 'cancel', 'danger')]);
  const html = (opts.amountNote ? `${opts.amountNote}\n\n` : '') + ins.html;
  await show(ctx, html, kb, { imageUrl: ins.imageUrl ?? null });
}

async function ownDeposit(ctx: BotContext, id: string): Promise<DepositRow | null> {
  const d = await getDeposit(ctx.st.env, id);
  return d && d.user_id === ctx.st.user.id ? d : null;
}

/** dep:check:<id> — "I've paid". */
export async function onCheckDeposit(ctx: BotContext, id: string): Promise<void> {
  const d = await ownDeposit(ctx, id);
  if (!d) return void (await answer(ctx, tr(ctx, 'err_generic'), true));
  if (d.status === 'paid') return void (await answer(ctx, plain(tr(ctx, 'deposit_check_paid')), true));
  try {
    const res = await checkDeposit(ctx.st.app, id);
    if (res.status === 'paid') {
      await answer(ctx, plain(tr(ctx, 'deposit_check_paid')), true);
      await show(ctx, tr(ctx, 'deposit_paid_screen', { amount: money(ctx, res.credited_amount ?? res.amount_usd) }), [homeRow(ctx)]);
    } else if (res.status === 'expired' || res.status === 'cancelled' || res.status === 'failed' || res.status === 'rejected') {
      await answer(ctx, plain(tr(ctx, 'deposit_expired')), true);
    } else {
      await answer(ctx, plain(tr(ctx, 'deposit_check_pending')), true);
    }
  } catch (e) {
    await answer(ctx, plain(errorText(ctx, e)), true);
  }
}

/** dep:x:<id> — cancel a pending deposit. */
export async function onCancelDeposit(ctx: BotContext, id: string): Promise<void> {
  await cancelDeposit(ctx.st.env, id, ctx.st.user.id);
  await setState(ctx, null);
  await answer(ctx, tr(ctx, 'deposit_cancelled'));
  await showDepositMenu(ctx);
}

/** dep:proof:<id> — ask for a screenshot / transaction id. */
export async function askProof(ctx: BotContext, id: string): Promise<void> {
  const d = await ownDeposit(ctx, id);
  if (!d || d.status !== 'pending') return void (await answer(ctx, tr(ctx, 'deposit_expired'), true));
  await setState(ctx, { kind: 'await_proof', data: { depositId: id } });
  await answer(ctx);
  await ctx.reply(tr(ctx, 'deposit_proof_prompt'), {
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: [[btn(ctx, 'btn_cancel_deposit', cb('dep', 'x', id), 'cancel', 'danger')]] } as never,
  });
}

/** Photo / document / text received while waiting for a proof. */
export async function onProof(ctx: BotContext, data: Record<string, unknown>, proof: { fileId?: string; fileUniqueId?: string; text?: string }): Promise<void> {
  const id = String(data.depositId);
  try {
    // attachProof tells the customer itself (pay_proof_received) or credits right away (Binance order id)
    const d = await attachProof(ctx.st.app, id, proof);
    await setState(ctx, null);
    if (d.status === 'paid') await ctx.reply(tr(ctx, 'deposit_paid_screen', { amount: money(ctx, d.credited_amount ?? d.amount_usd) }), { parse_mode: 'HTML', reply_markup: { inline_keyboard: [homeRow(ctx)] } as never });
  } catch (e) {
    await ctx.reply(errorText(ctx, e), { parse_mode: 'HTML' });
  }
}
