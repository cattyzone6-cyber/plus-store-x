import type { Env } from '../env';
import type { ProductRow } from '../types';
import { db, must } from '../lib/db';

// Scheduled flash sales: a % off for everything, a category, a product group or one pack,
// between starts_at and ends_at. The live list is read at most once a minute per isolate.

export interface FlashSaleRow {
  id: string;
  scope: 'all' | 'category' | 'group' | 'product';
  target_id: string | null;
  percent: number;
  starts_at: string;
  ends_at: string;
  active: boolean;
  title_en: string | null;
  title_ar: string | null;
  created_at: string;
}

const TTL_MS = 60_000;
let cache: { at: number; rows: FlashSaleRow[] } | null = null;

export function invalidateFlashSales(): void {
  cache = null;
}

/** Sales that are active and not over yet (future ones included; flashFor checks the start). */
export async function activeFlashSales(env: Env): Promise<FlashSaleRow[]> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.rows;
  try {
    const rows = must(
      await db(env).from('flash_sales').select('*').eq('active', true).gt('ends_at', new Date().toISOString()).order('ends_at').limit(200),
      'flash sales',
    ) as FlashSaleRow[];
    cache = { at: Date.now(), rows };
  } catch (e) {
    // table missing (migration not applied yet) or a hiccup: no sale rather than no shop
    console.error('flash sales load failed', (e as Error).message);
    cache = { at: Date.now(), rows: [] };
  }
  return cache.rows;
}

/** The biggest live sale for a pack (ties: the one ending last), or null. */
export function flashFor(
  sales: FlashSaleRow[],
  product: Pick<ProductRow, 'id' | 'group_id' | 'category_id'>,
  now = Date.now(),
): { percent: number; ends_at: string; title_en: string | null; title_ar: string | null } | null {
  let best: FlashSaleRow | null = null;
  for (const s of sales) {
    if (!s.active) continue;
    if (new Date(s.starts_at).getTime() > now || new Date(s.ends_at).getTime() <= now) continue;
    const hit =
      s.scope === 'all' ||
      (s.scope === 'product' && s.target_id === product.id) ||
      (s.scope === 'group' && !!product.group_id && s.target_id === product.group_id) ||
      (s.scope === 'category' && !!product.category_id && s.target_id === product.category_id);
    if (!hit) continue;
    const p = Number(s.percent);
    if (!best || p > Number(best.percent) || (p === Number(best.percent) && s.ends_at > best.ends_at)) best = s;
  }
  return best ? { percent: Number(best.percent), ends_at: best.ends_at, title_en: best.title_en, title_ar: best.title_ar } : null;
}

/** "3h 20m" / "2d 5h" / "12m" (Arabic: "3 س 20 د") until the given time. */
export function timeLeft(endsAt: string, lang: 'en' | 'ar' = 'en', now = Date.now()): string {
  const min = Math.max(1, Math.round((new Date(endsAt).getTime() - now) / 60_000));
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  const m = min % 60;
  const [D, H, M] = lang === 'ar' ? [' يوم', ' س', ' د'] : ['d', 'h', 'm'];
  if (d > 0) return `${d}${D} ${h}${H}`;
  if (h > 0) return `${h}${H} ${m}${M}`;
  return `${m}${M}`;
}
