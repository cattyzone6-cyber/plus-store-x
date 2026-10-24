import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../../lib/db';
import { invalidateFlashSales } from '../../services/flash-sales';
import { body, check, fail, log, paging, requireOwner, type AdminEnv } from './util';

// Reviews (ratings after delivery) and scheduled flash sales.
export const salesRoutes = new Hono<AdminEnv>();

// ── reviews ──────────────────────────────────────────────────────────────────

salesRoutes.get('/reviews', async (c) => {
  const { from, to } = paging(c, 30);
  const filter = c.req.query('filter') ?? 'all';
  let q = db(c.env).from('order_ratings')
    .select('id,order_id,user_id,product_id,group_id,stars,comment,approved,created_at,users(first_name,username),orders(code,product_name)', { count: 'exact' })
    .order('created_at', { ascending: false }).range(from, to);
  if (filter === 'approved') q = q.eq('approved', true);
  if (filter === 'pending') q = q.eq('approved', false).gte('stars', 4);
  if (filter === 'low') q = q.lte('stars', 2);
  const res = await q;
  const rows = check(res);
  const sums = check(await db(c.env).from('order_ratings').select('stars')) as { stars: number }[];
  const avg = sums.length ? Math.round((sums.reduce((a, r) => a + r.stars, 0) / sums.length) * 10) / 10 : 0;
  return c.json({ ok: true, reviews: rows, total: res.count ?? 0, summary: { avg, count: sums.length } });
});

salesRoutes.patch('/reviews/:id', async (c) => {
  requireOwner(c);
  const b = await body(c, z.object({ approved: z.boolean() }));
  const id = Number(c.req.param('id'));
  const rows = check(await db(c.env).from('order_ratings').update({ approved: b.approved }).eq('id', id).select('id')) as unknown[];
  if (!rows.length) fail(404, 'Review not found');
  await log(c, b.approved ? 'review.approve' : 'review.hide', 'review', id);
  return c.json({ ok: true });
});

// ── flash sales ──────────────────────────────────────────────────────────────

salesRoutes.get('/flash-sales', async (c) => {
  const rows = check(await db(c.env).from('flash_sales').select('*').order('active', { ascending: false }).order('ends_at', { ascending: false }).limit(100));
  return c.json({ ok: true, sales: rows });
});

const saleSchema = z.object({
  scope: z.enum(['all', 'category', 'group', 'product']),
  target_id: z.string().uuid().nullable().optional(),
  percent: z.number().min(1).max(90),
  starts_at: z.string().datetime({ offset: true }).optional(),
  ends_at: z.string().datetime({ offset: true }),
  title_en: z.string().max(80).nullable().optional(),
  title_ar: z.string().max(80).nullable().optional(),
});

salesRoutes.post('/flash-sales', async (c) => {
  requireOwner(c);
  const b = await body(c, saleSchema);
  if (b.scope !== 'all' && !b.target_id) fail(422, 'Choose what the sale is for');
  const starts = b.starts_at ? new Date(b.starts_at) : new Date();
  const ends = new Date(b.ends_at);
  if (!(ends > starts)) fail(422, 'The end must be after the start');
  if (ends.getTime() - starts.getTime() > 60 * 86400_000) fail(422, 'A flash sale can last up to 60 days');
  const row = check(await db(c.env).from('flash_sales').insert({
    scope: b.scope,
    target_id: b.scope === 'all' ? null : b.target_id,
    percent: b.percent,
    starts_at: starts.toISOString(),
    ends_at: ends.toISOString(),
    title_en: b.title_en || null,
    title_ar: b.title_ar || null,
  }).select('*').single()) as { id: string };
  invalidateFlashSales();
  await log(c, 'flash_sale.create', 'flash_sale', row.id, b);
  return c.json({ ok: true, sale: row });
});

salesRoutes.patch('/flash-sales/:id', async (c) => {
  requireOwner(c);
  const b = await body(c, z.object({ active: z.boolean() }));
  const id = c.req.param('id');
  check(await db(c.env).from('flash_sales').update({ active: b.active }).eq('id', id));
  invalidateFlashSales();
  await log(c, b.active ? 'flash_sale.resume' : 'flash_sale.stop', 'flash_sale', id);
  return c.json({ ok: true });
});
