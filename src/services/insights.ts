import type { Env } from '../env';
import { db } from '../lib/db';
import { searchWords } from './search';

// Small counters the owner reads later: searches that found nothing, and the product funnel
// (views → checkouts → paid per day). One RPC each, never awaited on the customer's path.

/** Key a missed search is counted under: its search words in order ("CapCut  PRO!" → "capcut pro"). */
export function missKey(query: string): string | null {
  const words = searchWords(query);
  return words.length ? words.join(' ').slice(0, 80) : null;
}

/** Count a search that returned nothing. Inline queries pass `minLength` to skip half-typed words. */
export async function recordSearchMiss(env: Env, query: string, minLength = 2): Promise<void> {
  const key = missKey(query);
  if (!key || key.length < minLength) return;
  const { error } = await db(env).rpc('search_miss_hit', { p_query: key });
  if (error) console.error('search miss', error.message);
}

export type ProductEvent = 'view' | 'checkout' | 'paid';

export async function trackProductEvent(env: Env, productId: string | null | undefined, kind: ProductEvent): Promise<void> {
  if (!productId) return;
  const { error } = await db(env).rpc('product_event', { p_product_id: productId, p_kind: kind });
  if (error) console.error('product event', kind, error.message);
}
