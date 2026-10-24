import { Hono } from 'hono';
import { z } from 'zod';
import type { ProductRow } from '../../types';
import { db } from '../../lib/db';
import { getSettings } from '../../lib/settings';
import { viewProducts } from '../../services/catalog';
import { requiredInputs } from '../../services/pricing';
import { loadBundles } from '../../services/bundles';
import { body, check, fail, likePattern, log, requireOwner, type AdminEnv } from './util';

// Bundles (owner): several packs sold together at a discount. Prices shown here are the public prices.
export const bundleRoutes = new Hono<AdminEnv>();

const bundleSchema = z.object({
  name_en: z.string().min(1).max(120),
  name_ar: z.string().max(120).nullable().optional(),
  description_en: z.string().max(4000).nullable().optional(),
  description_ar: z.string().max(4000).nullable().optional(),
  emoji: z.string().max(16).nullable().optional(),
  image_url: z.string().url().max(1000).nullable().optional().or(z.literal('').transform(() => null)),
  category_id: z.string().uuid().nullable().optional(),
  discount_percent: z.number().min(0).max(90),
  is_active: z.boolean().optional(),
  sort: z.number().int().optional(),
  items: z.array(z.object({ product_id: z.string().uuid(), qty: z.number().int().min(1).max(100) })).min(2).max(10),
});

bundleRoutes.get('/bundles', async (c) => {
  requireOwner(c);
  const s = await getSettings(c.env);
  const list = await loadBundles(c.env, s, { activeOnly: false }, null);
  return c.json({
    ok: true,
    bundles: list.map((b) => ({
      ...b.bundle,
      price: b.price,
      unavailable: b.unavailable,
      items: b.lines.map((l) => ({
        product_id: l.productId,
        qty: l.qty,
        name: l.view?.product.name_en ?? null,
        unit_price: l.view?.pricing.unitPrice ?? null,
        sold_out: !l.view || l.view.pricing.soldOut,
        needs_input: l.view ? requiredInputs(l.view.product, l.view.pricing.route).ask.length > 0 : false,
        active: !!l.view?.product.is_active,
      })),
    })),
  });
});

/** Packs to pick from (public price, whether the pack asks the customer for input). */
bundleRoutes.get('/bundles/packs', async (c) => {
  requireOwner(c);
  const q = (c.req.query('q') ?? '').trim();
  let query = db(c.env).from('products').select('*').eq('is_active', true).order('name_en').limit(30);
  if (q) query = query.ilike('name_en', likePattern(q));
  const rows = check(await query) as ProductRow[];
  const s = await getSettings(c.env);
  const views = await viewProducts(c.env, s, rows, null);
  return c.json({
    ok: true,
    packs: views.map((v) => ({
      id: v.product.id,
      name: v.product.name_en,
      price: v.pricing.unitPrice,
      sold_out: v.pricing.soldOut,
      needs_input: requiredInputs(v.product, v.pricing.route).ask.length > 0,
    })),
  });
});

async function saveItems(c: Parameters<typeof requireOwner>[0], bundleId: string, items: { product_id: string; qty: number }[]): Promise<void> {
  const unique = [...new Map(items.map((i) => [i.product_id, i])).values()];
  if (unique.length < 2) fail(422, 'A bundle needs at least two different packs');
  check(await db(c.env).from('bundle_items').delete().eq('bundle_id', bundleId));
  check(await db(c.env).from('bundle_items').insert(unique.map((i, idx) => ({ bundle_id: bundleId, product_id: i.product_id, qty: i.qty, sort: idx }))));
}

bundleRoutes.post('/bundles', async (c) => {
  requireOwner(c);
  const { items, ...b } = await body(c, bundleSchema);
  const row = check(await db(c.env).from('bundles').insert(b).select('*').single()) as { id: string; name_en: string };
  try {
    await saveItems(c, row.id, items);
  } catch (e) {
    await db(c.env).from('bundles').delete().eq('id', row.id); // all or nothing
    throw e;
  }
  await log(c, 'bundle.create', 'bundle', row.id, { name: row.name_en, items: items.length });
  return c.json({ ok: true, bundle: row });
});

bundleRoutes.patch('/bundles/:id', async (c) => {
  requireOwner(c);
  const id = c.req.param('id');
  const { items, ...b } = await body(c, bundleSchema.partial());
  if (Object.keys(b).length) check(await db(c.env).from('bundles').update(b).eq('id', id));
  if (items) await saveItems(c, id, items);
  await log(c, 'bundle.update', 'bundle', id, { ...b, items: items?.length });
  return c.json({ ok: true });
});

bundleRoutes.delete('/bundles/:id', async (c) => {
  requireOwner(c);
  const id = c.req.param('id');
  check(await db(c.env).from('bundles').delete().eq('id', id)); // orders keep their packs; bundle_id becomes null
  await log(c, 'bundle.delete', 'bundle', id);
  return c.json({ ok: true });
});
