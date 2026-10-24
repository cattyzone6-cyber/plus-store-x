import type { BotContext } from '../context';
import { answer, plain, setState, show, tr } from '../context';
import { backHomeRow, btn, cb } from '../ui';
import { groupButton, productButton } from './shop';
import { bestSellers } from '../../services/best-sellers';
import { timeLeft } from '../../services/flash-sales';
import { ratingSummary, saveRating, saveRatingComment } from '../../services/ratings';
import { fmtUsd } from '../../lib/money';
import type { ProductView } from '../../services/catalog';
import type { InlineKeyboard } from '../../lib/telegram';
import type { DiscountLevel } from '../../lib/settings';
import type { UserRow } from '../../types';

// Customer-facing sales screens: rating prompts, best sellers, the flash-sale / rating lines on
// product screens and the level progress in the profile.

// ── ratings ──────────────────────────────────────────────────────────────────

/** "rt:<orderId>:<stars>" from the rating prompt, "rt:skip" from the comment prompt. */
export async function onRateCallback(ctx: BotContext, a: string, b: string): Promise<void> {
  if (a === 'skip') {
    await setState(ctx, null);
    await answer(ctx);
    try { await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } }); } catch { /* old message */ }
    return;
  }
  const orderId = Number(a);
  const stars = Number(b);
  const res = await saveRating(ctx.st.app, ctx.st.user.id, orderId, stars);
  if (!res) return void (await answer(ctx, plain(tr(ctx, 'rate_not_found')), true));
  await answer(ctx, `${'⭐'.repeat(stars)}`);
  await setState(ctx, { kind: 'await_rating_comment', data: { orderId } });
  const kb: InlineKeyboard = [[btn(ctx, 'btn_rate_skip', 'rt:skip')]];
  await show(ctx, `${tr(ctx, 'rate_thanks', { stars })}\n\n${tr(ctx, 'rate_comment_prompt')}`, kb);
}

/** Free text while the comment prompt is open. */
export async function onRatingComment(ctx: BotContext, text: string, data: Record<string, unknown>): Promise<void> {
  await saveRatingComment(ctx.st.app, ctx.st.user.id, Number(data.orderId), text);
  await setState(ctx, null);
  await ctx.reply(tr(ctx, 'rate_comment_saved'), { parse_mode: 'HTML' });
}

/** "⭐ 4.8 (23 ratings)" for a pack or a product group, '' under 3 ratings. */
export async function ratingLine(ctx: BotContext, productId: string | null, groupId: string | null): Promise<string> {
  const r = await ratingSummary(ctx.st.env, productId, groupId);
  return r.count >= 3 ? tr(ctx, 'rating_line', { avg: r.avg.toFixed(1), count: r.count }) : '';
}

// ── flash sales ──────────────────────────────────────────────────────────────

/** "🔥 −20% · ends in 3h 20m" while a scheduled sale lowers this pack's price. */
export function flashLine(ctx: BotContext, v: ProductView): string {
  const p = v.pricing;
  if (!p.flashSale || !p.flashEndsAt || p.soldOut) return '';
  return tr(ctx, 'flash_line', { p: Math.round(p.salePercent), left: timeLeft(p.flashEndsAt, ctx.st.user.lang) });
}

// ── best sellers ─────────────────────────────────────────────────────────────

export async function showBestSellers(ctx: BotContext): Promise<void> {
  const { env, s, user } = ctx.st;
  const res = await bestSellers(env, s, user);
  const kb: InlineKeyboard = [...res.groups.map((g) => [groupButton(ctx, g)]), ...res.packs.map((v) => [productButton(ctx, v)])];
  const empty = !kb.length;
  kb.push(backHomeRow(ctx, 'shop'));
  const title = tr(ctx, res.featured ? 'best_sellers_featured' : 'best_sellers_title');
  await show(ctx, empty ? `${title}\n\n${tr(ctx, 'best_sellers_empty')}` : title, kb);
}

/** The "🔥 Best sellers" button at the top of the shop ('' when turned off). */
export function bestSellersButton(ctx: BotContext): ReturnType<typeof btn> | null {
  return ctx.st.s.sales.best_sellers ? btn(ctx, 'btn_best_sellers', cb('bs'), undefined, 'danger') : null;
}

// ── levels (profile) ─────────────────────────────────────────────────────────

export function levelName(ctx: BotContext, level: DiscountLevel, index: number): string {
  const own = ctx.st.user.lang === 'ar' ? level.name_ar || level.name_en : level.name_en || level.name_ar;
  return own || tr(ctx, `vip_level_${Math.min(index + 1, 4)}`);
}

/** Text bar "▰▰▰▱▱▱▱▱▱▱ 30%". */
export function progressBar(fraction: number, width = 10): string {
  const f = Math.min(Math.max(fraction, 0), 1);
  const full = Math.round(f * width);
  return `${'▰'.repeat(full)}${'▱'.repeat(width - full)} ${Math.round(f * 100)}%`;
}

/** Current level + progress to the next one; '' when levels are off or none are set. */
export function levelBlock(ctx: BotContext, u: Pick<UserRow, 'total_spent'>): string {
  const { s } = ctx.st;
  const levels = [...(s.pricing.discount_levels ?? [])].filter((l) => l.percent > 0).sort((a, b) => a.min_spent - b.min_spent);
  if (!s.features.discount_levels || !levels.length) return '';
  const spent = Number(u.total_spent) || 0;
  let current = -1;
  levels.forEach((l, i) => { if (spent >= l.min_spent) current = i; });
  const lines: string[] = [];
  if (current >= 0) lines.push(tr(ctx, 'vip_line', { level: levelName(ctx, levels[current], current), percent: levels[current].percent }));
  const next = levels[current + 1];
  if (next) {
    const from = current >= 0 ? levels[current].min_spent : 0;
    const fraction = next.min_spent > from ? (spent - from) / (next.min_spent - from) : 1;
    lines.push(tr(ctx, 'vip_next', { amount: fmtUsd(Math.max(next.min_spent - spent, 0)), level: levelName(ctx, next, current + 1), percent: next.percent, bar: progressBar(fraction) }));
  } else if (current >= 0) {
    lines.push(tr(ctx, 'vip_top'));
  }
  return lines.join('\n');
}
