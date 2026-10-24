import type { AppCtx, Env } from '../env';
import type { OrderRow } from '../types';
import { db, must, rpc } from '../lib/db';
import { getSettings } from '../lib/settings';
import { getEmojiResolver } from '../lib/emoji';
import { escapeHtml, t } from '../lib/i18n';
import { button, type InlineKeyboard } from '../lib/telegram';
import { notifyAdmins, notifyUser } from './notify';
import { getUser } from './users';

// Ratings: one "how was it?" message per delivered order, sent rating_delay_hours after
// delivery. 1–2 stars alert the admins; the owner approves 4–5 star reviews for the landing page.

export interface RatingRow {
  id: number;
  order_id: number;
  user_id: number;
  product_id: string | null;
  group_id: string | null;
  stars: number;
  comment: string | null;
  approved: boolean;
  created_at: string;
  updated_at: string;
}

export interface RatingSummary { avg: number; count: number }

/** Average stars of a pack, or of every pack of a product group. */
export async function ratingSummary(env: Env, productId: string | null, groupId: string | null): Promise<RatingSummary> {
  try {
    const r = await rpc<RatingSummary>(env, 'rating_summary', { p_product_id: productId, p_group_id: groupId });
    return { avg: Number(r?.avg) || 0, count: Number(r?.count) || 0 };
  } catch {
    return { avg: 0, count: 0 };
  }
}

const BATCH = 12; // Free plan budget: ~3 subrequests per order

/** Cron: send the rating prompt for orders delivered rating_delay_hours ago (looks back 3 days). */
export async function askForRatings(app: AppCtx): Promise<void> {
  const { env } = app;
  const s = await getSettings(env);
  if (!s.sales.ratings_enabled) return;
  const delay = Math.max(0, Number(s.sales.rating_delay_hours) || 0) * 3600_000;
  const to = new Date(Date.now() - delay).toISOString();
  const from = new Date(Date.now() - delay - 72 * 3600_000).toISOString();
  const orders = must(
    await db(env).from('orders').select('id,code,user_id,product_name').eq('status', 'delivered').is('rating_asked_at', null)
      .gte('delivered_at', from).lte('delivered_at', to).order('delivered_at', { ascending: true }).limit(BATCH),
    'orders to rate',
  ) as Pick<OrderRow, 'id' | 'code' | 'user_id' | 'product_name'>[];
  if (!orders.length) return;
  const em = await getEmojiResolver(env, s);
  for (const o of orders) {
    // claim first so overlapping ticks never ask twice
    const claimed = must(await db(env).from('orders').update({ rating_asked_at: new Date().toISOString() }).eq('id', o.id).is('rating_asked_at', null).select('id'), 'claim rating') as { id: number }[];
    if (!claimed.length) continue;
    const user = await getUser(env, o.user_id);
    if (!user || user.is_banned || user.blocked_bot) continue;
    const stars: InlineKeyboard = [[1, 2, 3, 4, 5].map((n) => button({ text: `${n}⭐`, data: `rt:${o.id}:${n}`, style: n >= 4 ? 'success' : n <= 2 ? 'danger' : 'primary' }, em))];
    await notifyUser(env, user.id, t(s, user.lang, 'rate_ask', { product: o.product_name, code: o.code }, em), stars);
  }
}

/** Save the customer's stars (they may change their mind: same order → updated). */
export async function saveRating(app: AppCtx, userId: number, orderId: number, stars: number): Promise<{ order: OrderRow; rating: RatingRow } | null> {
  const { env } = app;
  if (!(stars >= 1 && stars <= 5)) return null;
  const order = must(await db(env).from('orders').select('*').eq('id', orderId).eq('user_id', userId).maybeSingle(), 'rate order') as OrderRow | null;
  if (!order || !['delivered', 'partially_delivered'].includes(order.status)) return null;
  const groupId = order.product_id
    ? (must(await db(env).from('products').select('group_id').eq('id', order.product_id).maybeSingle(), 'rate product') as { group_id: string | null } | null)?.group_id ?? null
    : null;
  const rating = must(
    // any change goes back to the owner: an approved public review is never rewritten unseen
    await db(env).from('order_ratings').upsert({ order_id: order.id, user_id: userId, product_id: order.product_id, group_id: groupId, stars, approved: false }, { onConflict: 'order_id' }).select('*').single(),
    'rating upsert',
  ) as RatingRow;
  if (stars <= 2) {
    const user = await getUser(env, userId);
    const who = user ? `${escapeHtml(user.first_name ?? '')}${user.username ? ` @${escapeHtml(user.username)}` : ''} <code>${user.id}</code>` : `<code>${userId}</code>`;
    app.waitUntil(notifyAdmins(env, 'system',
      `⭐ <b>Low rating</b> ${stars}/5\n${escapeHtml(order.product_name)} · <code>${order.code}</code>\n${who}`,
      [[{ text: '🧾 Order', callback_data: `ad:o:${order.id}` } as never]]).catch(() => undefined));
  }
  return { order, rating };
}

export async function saveRatingComment(app: AppCtx, userId: number, orderId: number, comment: string): Promise<RatingRow | null> {
  const { env } = app;
  const text = comment.trim().slice(0, 600);
  if (!text) return null;
  const rows = must(
    await db(env).from('order_ratings').update({ comment: text, approved: false }).eq('order_id', orderId).eq('user_id', userId).select('*'),
    'rating comment',
  ) as RatingRow[];
  const r = rows[0] ?? null;
  if (r && r.stars <= 2) {
    app.waitUntil(notifyAdmins(env, 'system', `💬 <b>Low rating comment</b> (${r.stars}/5, order #${orderId})\n<blockquote>${escapeHtml(text)}</blockquote>`).catch(() => undefined));
  }
  return r;
}

export interface PublicReview { name: string; product: string; product_ar: string | null; stars: number; comment: string | null; created_at: string }

/** Approved 4–5 star reviews for the landing page (first name + product only). */
export async function publicReviews(env: Env, limit = 6): Promise<PublicReview[]> {
  try {
    const rows = must(
      await db(env).from('order_ratings')
        .select('stars,comment,created_at,users(first_name),orders(product_name),product_groups(name_en,name_ar),products(name_ar)')
        .eq('approved', true).gte('stars', 4).order('created_at', { ascending: false }).limit(limit),
      'public reviews',
    ) as unknown as {
      stars: number; comment: string | null; created_at: string;
      users: { first_name: string | null } | null; orders: { product_name: string } | null;
      product_groups: { name_en: string; name_ar: string | null } | null; products: { name_ar: string | null } | null;
    }[];
    return rows.map((r) => ({
      name: (r.users?.first_name ?? '').trim().split(/\s+/)[0] || '—',
      product: r.product_groups?.name_en ?? r.orders?.product_name ?? '',
      product_ar: r.product_groups?.name_ar ?? r.products?.name_ar ?? null,
      stars: r.stars,
      comment: r.comment,
      created_at: r.created_at,
    }));
  } catch {
    return [];
  }
}
