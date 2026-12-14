import type { AppCtx, Env } from '../env';
import type { AppSettings } from '../lib/settings';
import type { Lang, ProductRow, UserRow } from '../types';
import { db, must } from '../lib/db';
import { getSettings } from '../lib/settings';
import { fmtUsd } from '../lib/money';
import { t } from '../lib/i18n';
import { getEmojiResolver } from '../lib/emoji';
import { button } from '../lib/telegram';
import { viewProducts, type ProductView } from './catalog';
import { DEFAULT_MARKET, getMarket, moneyFor, multiMarket } from '../lib/markets';
import { notifyUser } from './notify';

// Customer favorites. Saving remembers the public price; a cron step messages the customer
// when the price drops by settings.alerts.favorite_drop_percent, then remembers the new price.
// Saving a sold-out pack also turns on "notify me when available" (stock_alerts).

interface FavoriteRow { user_id: number; product_id: string; price_at_add: number | null; checked_at: string | null }

export async function isFavorite(env: Env, userId: number, productId: string): Promise<boolean> {
  const { count } = await db(env).from('user_favorites').select('product_id', { count: 'exact', head: true }).eq('user_id', userId).eq('product_id', productId);
  return (count ?? 0) > 0;
}

/** Toggle; returns the new state. `publicPrice` = price without personal discounts. */
export async function toggleFavorite(env: Env, userId: number, productId: string, publicPrice: number | null, soldOut: boolean): Promise<boolean> {
  if (await isFavorite(env, userId, productId)) {
    must(await db(env).from('user_favorites').delete().eq('user_id', userId).eq('product_id', productId), 'favorite remove');
    return false;
  }
  must(await db(env).from('user_favorites').upsert({ user_id: userId, product_id: productId, price_at_add: publicPrice, checked_at: new Date().toISOString() }), 'favorite add');
  if (soldOut) must(await db(env).from('stock_alerts').upsert({ user_id: userId, product_id: productId }), 'favorite stock alert');
  return true;
}

/** The customer's favorites, priced for them (newest first). */
export async function listFavorites(env: Env, s: AppSettings, user: UserRow, limit = 30): Promise<ProductView[]> {
  const favs = must(await db(env).from('user_favorites').select('product_id').eq('user_id', user.id).order('created_at', { ascending: false }).limit(limit), 'favorites') as { product_id: string }[];
  if (!favs.length) return [];
  const products = must(await db(env).from('products').select('*').in('id', favs.map((f) => f.product_id)).eq('is_active', true), 'favorite packs') as ProductRow[];
  const order = new Map(favs.map((f, i) => [f.product_id, i]));
  const views = await viewProducts(env, s, products, user);
  return views.filter((v) => v.pricing.unitPrice != null).sort((a, b) => (order.get(a.product.id) ?? 0) - (order.get(b.product.id) ?? 0));
}

/** Price drop of at least `pct` % (pure). */
export function isPriceDrop(old: number | null, now: number | null, pct: number): boolean {
  if (old == null || now == null || !(pct > 0) || !(old > 0)) return false;
  return now <= old * (1 - pct / 100) + 1e-9;
}

/** Cron: check the least recently checked favorites (small batches, Free plan budget). */
export async function runFavoriteAlerts(app: AppCtx): Promise<void> {
  const { env } = app;
  const s = await getSettings(env);
  const pct = Number(s.alerts.favorite_drop_percent) || 0;
  if (pct <= 0) return;
  const favs = must(await db(env).from('user_favorites').select('*').order('checked_at', { ascending: true, nullsFirst: true }).limit(40), 'favorites to check') as FavoriteRow[];
  if (!favs.length) return;

  const productIds = [...new Set(favs.map((f) => f.product_id))];
  const products = must(
    await db(env).from('products')
      .select('id,category_id,group_id,name_en,name_ar,fulfillment,pricing_mode,markup_percent,markup_fixed,manual_price,base_cost,compare_at_price,sale_percent,min_margin_percent,cost_basis,paused_reason,routing,is_active,market_prices')
      .in('id', productIds).eq('is_active', true),
    'favorite packs',
  ) as ProductRow[];
  // public price in each customer's own market (docs/MARKETS.md)
  const userMarkets = new Map<number, string>();
  if (multiMarket(s)) {
    const rows = must(await db(env).from('users').select('id,market').in('id', [...new Set(favs.map((f) => f.user_id))]), 'favorite markets') as { id: number; market: string | null }[];
    for (const r of rows) userMarkets.set(r.id, r.market || DEFAULT_MARKET);
  }
  const priced = new Map<string, Map<string, ProductView>>();
  for (const slug of new Set(favs.map((f) => userMarkets.get(f.user_id) ?? DEFAULT_MARKET))) {
    const views = await viewProducts(env, s, products, null, { market: getMarket(s, slug) });
    priced.set(slug, new Map(views.map((v) => [v.product.id, v])));
  }
  const priceOf = (f: Pick<FavoriteRow, 'user_id' | 'product_id'>) => priced.get(userMarkets.get(f.user_id) ?? DEFAULT_MARKET)?.get(f.product_id);

  const drops = favs.filter((f) => {
    const v = priceOf(f);
    return v && !v.pricing.soldOut && isPriceDrop(f.price_at_add == null ? null : Number(f.price_at_add), v.pricing.unitPrice, pct);
  }).slice(0, 10); // at most 10 messages per run
  const now = new Date().toISOString();

  if (drops.length) {
    const users = must(await db(env).from('users').select('id,lang,blocked_bot,is_banned').in('id', [...new Set(drops.map((d) => d.user_id))]), 'favorite users') as Pick<UserRow, 'id' | 'lang' | 'blocked_bot' | 'is_banned'>[];
    const byId = new Map(users.map((u) => [u.id, u]));
    const em = await getEmojiResolver(env, s);
    for (const f of drops) {
      const u = byId.get(f.user_id);
      const v = priceOf(f)!;
      if (!u || u.blocked_bot || u.is_banned) continue;
      const lang: Lang = u.lang;
      const name = (lang === 'ar' && v.product.name_ar) || v.product.name_en;
      const money = moneyFor(s, getMarket(s, userMarkets.get(f.user_id) ?? DEFAULT_MARKET));
      await notifyUser(env, u.id, t(s, lang, 'favorite_drop', { name, price: money(v.pricing.unitPrice!), old: money(Number(f.price_at_add)) }, em),
        [[button({ text: t(s, lang, 'btn_open_product'), fallbackEmoji: '🛒', data: `p:${v.product.id}`, style: 'success' }, em)]]);
    }
  }

  // Updates only (never upsert): a favorite removed by the customer while this run was busy must
  // not come back. One bulk "checked" stamp (it may also touch other favorites of the same users
  // and packs, which only moves them back in the queue), then the new price after each drop
  // (one alert per drop) or for favorites saved without a price.
  must(await db(env).from('user_favorites').update({ checked_at: now })
    .in('user_id', [...new Set(favs.map((f) => f.user_id))]).in('product_id', productIds), 'favorites checked');
  const dropped = new Set(drops.map((d) => `${d.user_id}:${d.product_id}`));
  const repriced = favs.filter((f) => dropped.has(`${f.user_id}:${f.product_id}`) || (f.price_at_add == null && priceOf(f)?.pricing.unitPrice != null)).slice(0, 15);
  for (const f of repriced) {
    must(await db(env).from('user_favorites').update({ price_at_add: priceOf(f)!.pricing.unitPrice })
      .eq('user_id', f.user_id).eq('product_id', f.product_id), 'favorite price');
  }
}
