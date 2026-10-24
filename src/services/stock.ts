import type { Env } from '../env';
import { db, must } from '../lib/db';
import { markRestocked } from './alerts';

export interface StockAddResult {
  added: number;
  skipped: number;
}

/**
 * Add own-stock items to a pack (admin panel upload and the admin bot): trims lines, drops
 * duplicates (in the upload and already in stock), makes sure the pack has a stock source,
 * and marks it restocked when it was empty (customers get the "back in stock" alert).
 */
export async function addStockItems(
  env: Env,
  productId: string,
  lines: string[],
  opts: { adminId?: string | null; batch?: string | null; skipDuplicates?: boolean } = {},
): Promise<StockAddResult> {
  let items = lines.map((s) => s.replace(/\r/g, '').trim()).filter(Boolean);
  let skipped = 0;
  if (opts.skipDuplicates !== false) {
    const unique = [...new Set(items)];
    skipped += items.length - unique.length;
    items = unique;
    const existing = must(await db(env).from('stock_items').select('content').eq('product_id', productId).in('content', items.slice(0, 1000)), 'stock dupes') as { content: string }[];
    const have = new Set(existing.map((e) => e.content));
    const before = items.length;
    items = items.filter((i) => !have.has(i));
    skipped += before - items.length;
  }
  const { count: availableBefore } = await db(env).from('stock_items').select('id', { count: 'exact', head: true }).eq('product_id', productId).eq('status', 'available');
  for (let i = 0; i < items.length; i += 500) {
    must(await db(env).from('stock_items').insert(items.slice(i, i + 500).map((content) => ({
      product_id: productId, content, batch: opts.batch ?? null, created_by: opts.adminId ?? null,
    }))), 'stock insert');
  }
  const existingStock = must(await db(env).from('product_sources').select('id').eq('product_id', productId).eq('kind', 'stock'), 'stock source') as { id: string }[];
  if (!existingStock.length) must(await db(env).from('product_sources').insert({ product_id: productId, kind: 'stock', priority: 0 }), 'stock source insert');
  if (items.length && !availableBefore) await markRestocked(env, [productId]);
  return { added: items.length, skipped };
}
