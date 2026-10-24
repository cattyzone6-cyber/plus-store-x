import type { Env } from '../env';
import type { AppSettings } from '../lib/settings';
import type { ProductGroupRow, ProductRow, UserRow } from '../types';
import { db, must, rpc } from '../lib/db';
import { groupViews, viewProducts, type GroupView, type ProductView } from './catalog';

// "Best sellers": product groups and loose packs ranked by delivered quantity over the last
// N days. The ranking (ids only) is cached for 10 minutes; prices are computed per customer.
// With no sales yet, featured products are shown instead.

const TTL_MS = 10 * 60_000;
let cache: { at: number; days: number; rows: { kind: 'group' | 'pack'; id: string }[] } | null = null;

async function ranking(env: Env, days: number): Promise<{ kind: 'group' | 'pack'; id: string }[]> {
  if (cache && cache.days === days && Date.now() - cache.at < TTL_MS) return cache.rows;
  let rows: { kind: 'group' | 'pack'; id: string }[] = [];
  try {
    rows = (await rpc<{ kind: 'group' | 'pack'; id: string; qty: number }[]>(env, 'best_sellers', { p_days: days, p_limit: 10 })) ?? [];
  } catch (e) {
    console.error('best sellers failed', (e as Error).message);
  }
  cache = { at: Date.now(), days, rows };
  return rows;
}

export interface BestSellers { groups: GroupView[]; packs: ProductView[]; featured: boolean }

export async function bestSellers(env: Env, s: AppSettings, user: UserRow | null): Promise<BestSellers> {
  const rows = await ranking(env, Math.max(1, Number(s.sales.best_sellers_days) || 30));
  let groupIds = rows.filter((r) => r.kind === 'group').map((r) => r.id);
  let packIds = rows.filter((r) => r.kind === 'pack').map((r) => r.id);
  let featured = false;

  if (!groupIds.length && !packIds.length) {
    featured = true;
    const [g, p] = await Promise.all([
      db(env).from('product_groups').select('id').eq('is_active', true).eq('is_featured', true).order('sort').limit(10),
      db(env).from('products').select('id').eq('is_active', true).eq('is_featured', true).is('group_id', null).order('sort').limit(10),
    ]);
    groupIds = (must(g, 'featured groups') as { id: string }[]).map((r) => r.id);
    packIds = (must(p, 'featured packs') as { id: string }[]).map((r) => r.id);
  }

  const [groups, packs] = await Promise.all([
    groupIds.length ? db(env).from('product_groups').select('*').in('id', groupIds).eq('is_active', true).then((r) => must(r, 'bs groups') as ProductGroupRow[]) : Promise.resolve([]),
    packIds.length ? db(env).from('products').select('*').in('id', packIds).eq('is_active', true).then((r) => must(r, 'bs packs') as ProductRow[]) : Promise.resolve([]),
  ]);
  const order = (ids: string[]) => (a: { id: string }, b: { id: string }) => ids.indexOf(a.id) - ids.indexOf(b.id);
  const [gv, pv] = await Promise.all([
    groupViews(env, s, groups.sort(order(groupIds)), user),
    viewProducts(env, s, packs.sort(order(packIds)), user),
  ]);
  return {
    groups: gv,
    packs: pv.filter((v) => v.pricing.unitPrice != null && (s.bot.show_sold_out || !v.pricing.soldOut)),
    featured,
  };
}
