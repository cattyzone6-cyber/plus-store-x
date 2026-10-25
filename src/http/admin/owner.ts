import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../../lib/db';
import { body, check, fail, log, requireOwner, type AdminEnv } from './util';
import { requirePerm } from './perm';

// Owner tools: bulk markup on packs, searches that found nothing, the product funnel.
export const ownerRoutes = new Hono<AdminEnv>();

const DAY = 86400_000;

/**
 * Bulk markup: action 'set' (markup %), 'adjust' (effective markup ± value) or 'clear' (back to
 * the provider's / store default) — on the selected packs, or every pack of a category / provider.
 * Packs with a manual price are not touched (reported as skipped_manual).
 */
ownerRoutes.post('/pricing/bulk', async (c) => {
  requireOwner(c);
  const b = await body(c, z.object({
    ids: z.array(z.string().uuid()).max(5000).optional(),
    category_id: z.string().uuid().optional(),
    provider_id: z.string().uuid().optional(),
    action: z.enum(['set', 'adjust', 'clear']),
    value: z.number().min(-1000).max(1000).optional(),
  }));
  if (b.action !== 'clear' && b.value == null) fail(422, 'value is required');
  let ids = b.ids ?? [];
  // PostgREST returns at most 1000 rows per request: page through (max 10 000 packs)
  const PAGE = 1000;
  if (!ids.length && b.category_id) {
    for (let from = 0; from < 10_000; from += PAGE) {
      const page = (check(await db(c.env).from('products').select('id').eq('category_id', b.category_id).order('id').range(from, from + PAGE - 1)) as { id: string }[]).map((r) => r.id);
      ids.push(...page);
      if (page.length < PAGE) break;
    }
  } else if (!ids.length && b.provider_id) {
    const all: string[] = [];
    for (let from = 0; from < 10_000; from += PAGE) {
      const rows = check(await db(c.env).from('product_sources').select('id,product_id,provider_products!inner(provider_id)')
        .eq('kind', 'provider').eq('provider_products.provider_id', b.provider_id).order('id').range(from, from + PAGE - 1)) as { product_id: string }[];
      all.push(...rows.map((r) => r.product_id));
      if (rows.length < PAGE) break;
    }
    ids = [...new Set(all)];
  }
  if (!ids.length) fail(422, 'No packs selected');
  let updated = 0;
  let skipped = 0;
  for (let i = 0; i < ids.length; i += 500) {
    const res = check(await db(c.env).rpc('admin_bulk_markup', { p_ids: ids.slice(i, i + 500), p_action: b.action, p_value: b.value ?? 0 })) as { updated: number; skipped_manual: number };
    updated += res.updated;
    skipped += res.skipped_manual;
  }
  await log(c, 'pricing.bulk_markup', 'products', `${updated}`, { action: b.action, value: b.value, category_id: b.category_id, provider_id: b.provider_id, count: ids.length });
  return c.json({ ok: true, updated, skipped_manual: skipped });
});

/** Searches that found nothing (top 50 in the last N days). */
ownerRoutes.get('/search-misses', async (c) => {
  requirePerm(c, 'catalog'); // owner, or support allowed to edit the catalog (clearing stays owner-only)
  const days = Math.min(Math.max(Number(c.req.query('days') ?? 30) || 30, 1), 365);
  const rows = check(await db(c.env).from('search_misses').select('query,hits,first_at,last_at')
    .gte('last_at', new Date(Date.now() - days * DAY).toISOString()).order('hits', { ascending: false }).limit(50));
  return c.json({ ok: true, items: rows });
});

ownerRoutes.delete('/search-misses', async (c) => {
  requireOwner(c);
  const q = c.req.query('query');
  const del = db(c.env).from('search_misses').delete();
  check(await (q ? del.eq('query', q) : del.gte('hits', 0)));
  await log(c, 'search_misses.clear', 'search_misses', q ?? 'all');
  return c.json({ ok: true });
});

/** Product funnel: views → checkouts → paid per pack (same range as the Profit page). */
ownerRoutes.get('/funnel', async (c) => {
  requireOwner(c);
  const to = Date.parse(c.req.query('to') ?? '') || Date.now();
  const from = Date.parse(c.req.query('from') ?? '') || to - 30 * DAY;
  if (from >= to) fail(422, 'from must be before to');
  if (to - from > 366 * DAY) fail(422, 'Range is limited to 366 days');
  const res = await db(c.env).rpc('admin_funnel', { p_from: new Date(from).toISOString(), p_to: new Date(to).toISOString() });
  return c.json({ ok: true, items: check(res) });
});
