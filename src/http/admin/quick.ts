import { Hono } from 'hono';
import { z } from 'zod';
import type { CategoryRow, MarketPrice, ProductGroupRow, ProductRow, ProviderProductRow, ProviderRow } from '../../types';
import { db } from '../../lib/db';
import { getSettings, saveSettingsSection, type AppSettings, type MarketConfig } from '../../lib/settings';
import { DEFAULT_MARKET, getMarket, hiddenInMarket, marketList, marketPriceOf, withMarketPrice, withSoldIn } from '../../lib/markets';
import { loadOptions } from '../../services/catalog';
import { priceProduct } from '../../services/pricing';
import { SYNCABLE_FIELDS } from '../../services/sync-fields';
import { marketSiteUrl } from '../../web/hosts';
import { signEdit } from '../../web/editToken';
import { imageLibrary, uploadImage } from './config';
import { body, check, fail, likePattern, log, requireOwner, type AdminEnv } from './util';

// "My store" (admin → /easy): one simple page to edit a store's sections, products, packs and
// prices for one market at a time. Everything here is also in the full catalog pages.
export const quickRoutes = new Hono<AdminEnv>();

const ownerOnly = async (c: Parameters<typeof requireOwner>[0], next: () => Promise<void>) => { requireOwner(c); await next(); };
quickRoutes.use('/quick/*', ownerOnly);
quickRoutes.use('/quick', ownerOnly);

const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,19}$/);
const lang = z.enum(['en', 'ar']).default('ar');
const name = z.string().trim().min(1).max(200);
const price = z.number().min(0).max(100_000);

function marketOf(s: AppSettings, m: string | undefined): MarketConfig {
  const market = getMarket(s, m);
  if (m && market.slug !== m) fail(400, 'Unknown market');
  return market;
}

/** Every market other than `m` that sells products unless told not to (no own catalog). */
const openMarkets = (s: AppSettings, m: MarketConfig) => marketList(s).filter((x) => x.slug !== m.slug && !x.own_catalog);

/** Something added from one store stays out of the other open stores until the owner adds it there. */
function onlyIn(s: AppSettings, m: MarketConfig, mp: Record<string, MarketPrice> | null | undefined): Record<string, MarketPrice> {
  let next = withSoldIn(mp, m, true);
  for (const x of openMarkets(s, m)) next = withSoldIn(next, x, false);
  return next;
}

/** Names typed in one language: the other language keeps its own text unless it was the same. */
function renamed(row: { name_en: string; name_ar: string | null }, value: string, l: 'en' | 'ar') {
  if (l === 'ar') return row.name_en === (row.name_ar ?? row.name_en) ? { name_ar: value, name_en: value } : { name_ar: value };
  return (row.name_ar ?? row.name_en) === row.name_en ? { name_en: value, name_ar: row.name_ar ? value : null } : { name_en: value };
}

const fresh = (l: 'en' | 'ar', value: string) => ({ name_en: value, name_ar: l === 'ar' || /[؀-ۿ]/.test(value) ? value : null });

// ─────────────────────────────────────────────────────────────────────────────
// Read: the whole store of one market
// ─────────────────────────────────────────────────────────────────────────────

quickRoutes.get('/quick', async (c) => {
  const s = await getSettings(c.env);
  const m = marketOf(s, c.req.query('market') || DEFAULT_MARKET);
  const [cats, groups, packs] = await Promise.all([
    db(c.env).from('categories').select('*').order('sort').order('name_en'),
    db(c.env).from('product_groups').select('*').order('sort').order('name_en'),
    db(c.env).from('products').select('*').order('sort').order('name_en'),
  ]);
  const rows = check(packs) as ProductRow[];
  const options = await loadOptions(c.env, rows);
  return c.json({
    ok: true,
    market: { slug: m.slug, name_en: m.name_en, name_ar: m.name_ar, own_catalog: !!m.own_catalog, url: marketSiteUrl(m) },
    markets: marketList(s).map((x) => ({ slug: x.slug, name_en: x.name_en, name_ar: x.name_ar, url: marketSiteUrl(x) })),
    categories: (check(cats) as CategoryRow[]).map((r) => ({ id: r.id, name_en: r.name_en, name_ar: r.name_ar, emoji: r.emoji, image_url: r.image_url, is_active: r.is_active })),
    groups: (check(groups) as ProductGroupRow[]).map((g) => ({ id: g.id, category_id: g.category_id, name_en: g.name_en, name_ar: g.name_ar, emoji: g.emoji, image_url: g.image_url, is_active: g.is_active })),
    packs: rows.map((p) => {
      const opts = options.get(p.id) ?? [];
      const pr = priceProduct(p, opts, s, null, { market: m });
      const set = m.slug === DEFAULT_MARKET
        ? (p.pricing_mode === 'manual' ? p.manual_price : null)
        : marketPriceOf(p, m.slug)?.price ?? null;
      const provider = opts.find((o) => o.source.kind === 'provider')?.provider?.name ?? null;
      const stock = opts.some((o) => o.source.kind === 'stock');
      const manual = p.fulfillment === 'manual' || opts.some((o) => o.source.kind === 'manual');
      // a supplier pack whose supplier no longer has it (or that lost its link): it cannot be sold
      const gone = !manual && !stock && !opts.some((o) => o.providerProduct && !o.providerProduct.is_removed);
      return {
        id: p.id,
        group_id: p.group_id,
        category_id: p.category_id,
        name_en: p.name_en,
        name_ar: p.name_ar,
        image_url: p.image_url,
        is_active: p.is_active,
        here: !hiddenInMarket(p, m),
        manual,
        gone,
        provider,
        stock,
        cost: pr.referenceCost,
        price: pr.unitPrice,
        set_price: set != null && Number(set) > 0 ? Number(set) : null,
        available: pr.available,
        sold_out: pr.soldOut && !pr.hiddenInMarket,
        paused: !!p.paused_reason,
      };
    }),
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Sections
// ─────────────────────────────────────────────────────────────────────────────

quickRoutes.post('/quick/categories', async (c) => {
  const b = await body(c, z.object({ name, emoji: z.string().trim().max(16).nullable().optional(), lang }));
  const last = check(await db(c.env).from('categories').select('sort').order('sort', { ascending: false }).limit(1)) as { sort: number }[];
  const row = check(await db(c.env).from('categories').insert({ ...fresh(b.lang, b.name), emoji: b.emoji || null, sort: (last[0]?.sort ?? 0) + 1 }).select('*').single()) as CategoryRow;
  await log(c, 'category.create', 'category', row.id, { name: row.name_en, via: 'quick' });
  return c.json({ ok: true, category: row });
});

quickRoutes.patch('/quick/categories/:id', async (c) => {
  const id = c.req.param('id');
  const b = await body(c, z.object({ name: name.optional(), emoji: z.string().trim().max(16).nullable().optional(), is_active: z.boolean().optional(), lang }));
  const cur = check(await db(c.env).from('categories').select('*').eq('id', id).maybeSingle()) as CategoryRow | null;
  if (!cur) fail(404, 'Section not found');
  const patch = {
    ...(b.name ? renamed(cur, b.name, b.lang) : {}),
    ...(b.emoji !== undefined ? { emoji: b.emoji || null } : {}),
    ...(b.is_active !== undefined ? { is_active: b.is_active } : {}),
  };
  const row = check(await db(c.env).from('categories').update(patch).eq('id', id).select('*').single()) as CategoryRow;
  await log(c, 'category.update', 'category', id, { ...patch, via: 'quick' });
  return c.json({ ok: true, category: row });
});

// ─────────────────────────────────────────────────────────────────────────────
// Products (groups) and their packs
// ─────────────────────────────────────────────────────────────────────────────

const packInput = z.object({ name, price: price.nullable() });

/** A new hand-delivered pack at a set price, sold only in market m. */
function newPack(s: AppSettings, m: MarketConfig, l: 'en' | 'ar', p: z.infer<typeof packInput>, extra: Partial<ProductRow>, sort: number) {
  let mp = onlyIn(s, m, null);
  if (m.slug !== DEFAULT_MARKET) mp = withMarketPrice(mp, m.slug, p.price);
  return {
    ...fresh(l, p.name),
    ...extra,
    fulfillment: 'manual' as const,
    pricing_mode: 'manual' as const,
    manual_price: p.price,
    market_prices: mp,
    is_active: true,
    sort,
  };
}

quickRoutes.post('/quick/products', async (c) => {
  const b = await body(c, z.object({
    market: slug,
    category_id: z.string().uuid().nullable(),
    name,
    image_url: z.string().url().max(1000).nullable().optional(),
    packs: z.array(packInput).min(1).max(30),
    lang,
  }));
  const s = await getSettings(c.env);
  const m = marketOf(s, b.market);
  const g = check(await db(c.env).from('product_groups').insert({ ...fresh(b.lang, b.name), category_id: b.category_id, image_url: b.image_url ?? null, is_active: true }).select('*').single()) as ProductGroupRow;
  const rows = b.packs.map((p, i) => newPack(s, m, b.lang, p, { group_id: g.id, category_id: b.category_id }, i));
  check(await db(c.env).from('products').insert(rows));
  await log(c, 'group.create', 'group', g.id, { name: g.name_en, packs: rows.length, market: m.slug, via: 'quick' });
  return c.json({ ok: true, group: g });
});

quickRoutes.patch('/quick/products/:id', async (c) => {
  const id = c.req.param('id');
  const b = await body(c, z.object({ name: name.optional(), image_url: z.string().url().max(1000).nullable().optional(), is_active: z.boolean().optional(), category_id: z.string().uuid().nullable().optional(), lang }));
  const cur = check(await db(c.env).from('product_groups').select('*').eq('id', id).maybeSingle()) as ProductGroupRow | null;
  if (!cur) fail(404, 'Product not found');
  const patch = {
    ...(b.name ? renamed(cur, b.name, b.lang) : {}),
    ...(b.image_url !== undefined ? { image_url: b.image_url } : {}),
    ...(b.is_active !== undefined ? { is_active: b.is_active } : {}),
    ...(b.category_id !== undefined ? { category_id: b.category_id } : {}),
  };
  const g = check(await db(c.env).from('product_groups').update(patch).eq('id', id).select('*').single()) as ProductGroupRow;
  if (b.category_id !== undefined) check(await db(c.env).from('products').update({ category_id: g.category_id }).eq('group_id', id));
  await log(c, 'group.update', 'group', id, { ...patch, via: 'quick' });
  return c.json({ ok: true, group: g });
});

quickRoutes.post('/quick/products/:id/packs', async (c) => {
  const id = c.req.param('id');
  const b = await body(c, packInput.extend({ market: slug, lang }));
  const s = await getSettings(c.env);
  const m = marketOf(s, b.market);
  const g = check(await db(c.env).from('product_groups').select('id,category_id').eq('id', id).maybeSingle()) as { id: string; category_id: string | null } | null;
  if (!g) fail(404, 'Product not found');
  const last = check(await db(c.env).from('products').select('sort').eq('group_id', id).order('sort', { ascending: false }).limit(1)) as { sort: number }[];
  const row = check(await db(c.env).from('products').insert(newPack(s, m, b.lang, b, { group_id: id, category_id: g.category_id }, (last[0]?.sort ?? 0) + 1)).select('*').single()) as ProductRow;
  await log(c, 'product.create', 'product', row.id, { name: row.name_en, market: m.slug, via: 'quick' });
  return c.json({ ok: true, product: row });
});

/**
 * One pack in one market: its name, its price there, on/off (shown to customers) and whether this
 * store sells it. Adding a pack that was off everywhere keeps it out of the other open stores.
 */
quickRoutes.patch('/quick/packs/:id', async (c) => {
  const id = c.req.param('id');
  const b = await body(c, z.object({
    market: slug,
    name: name.optional(),
    price: price.nullable().optional(),
    is_active: z.boolean().optional(),
    here: z.boolean().optional(),
    image_url: z.string().url().max(1000).nullable().optional(),
    lang,
  }));
  const s = await getSettings(c.env);
  const m = marketOf(s, b.market);
  const cur = check(await db(c.env).from('products').select('*').eq('id', id).maybeSingle()) as ProductRow | null;
  if (!cur) fail(404, 'Pack not found');

  const patch: Partial<ProductRow> = {};
  let mp = cur.market_prices ?? {};
  if (b.name) Object.assign(patch, renamed(cur, b.name, b.lang));
  if (b.price !== undefined) {
    if (m.slug !== DEFAULT_MARKET) mp = withMarketPrice(mp, m.slug, b.price);
    else if (b.price != null && b.price > 0) Object.assign(patch, { pricing_mode: 'manual', manual_price: b.price });
    else if (cur.fulfillment === 'manual') fail(400, 'A hand-delivered pack needs a price');
    else Object.assign(patch, { pricing_mode: 'markup' });
  }
  if (b.here !== undefined) {
    mp = b.here && !cur.is_active ? onlyIn(s, m, mp) : withSoldIn(mp, m, b.here);
    if (b.here && !cur.is_active && b.is_active === undefined) patch.is_active = true;
  }
  if (b.is_active !== undefined) patch.is_active = b.is_active;
  if (b.image_url !== undefined) patch.image_url = b.image_url;
  if (mp !== (cur.market_prices ?? {})) patch.market_prices = mp;

  // an edited name is kept when the provider catalog syncs
  const locked = new Set(cur.locked_fields ?? []);
  for (const f of SYNCABLE_FIELDS) if (f in patch) locked.add(f);
  const row = check(await db(c.env).from('products').update({ ...patch, locked_fields: [...locked] }).eq('id', id).select('*').single()) as ProductRow;
  // a pack put on sale shows only when its product (group) is on too
  if (row.is_active && row.group_id && (b.here || b.is_active)) {
    check(await db(c.env).from('product_groups').update({ is_active: true }).eq('id', row.group_id).eq('is_active', false));
  }
  await log(c, 'product.update', 'product', id, { ...patch, market: m.slug, via: 'quick' });
  return c.json({ ok: true, product: row });
});

// ─────────────────────────────────────────────────────────────────────────────
// Take something out of one store (it stays in the catalog and in the other stores)
// ─────────────────────────────────────────────────────────────────────────────

/** Every pack of these rows stops selling in market m. */
async function soldOutOf(c: Parameters<typeof log>[0], m: MarketConfig, packs: ProductRow[]): Promise<number> {
  let n = 0;
  for (const p of packs) {
    if (hiddenInMarket(p, m)) continue;
    check(await db(c.env).from('products').update({ market_prices: withSoldIn(p.market_prices, m, false) }).eq('id', p.id));
    n++;
  }
  return n;
}

quickRoutes.post('/quick/products/:id/remove', async (c) => {
  const id = c.req.param('id');
  const b = await body(c, z.object({ market: slug }));
  const s = await getSettings(c.env);
  const m = marketOf(s, b.market);
  const packs = check(await db(c.env).from('products').select('*').eq('group_id', id)) as ProductRow[];
  const n = await soldOutOf(c, m, packs);
  await log(c, 'group.remove_from_market', 'group', id, { market: m.slug, packs: n, via: 'quick' });
  return c.json({ ok: true, removed: n });
});

quickRoutes.post('/quick/categories/:id/remove', async (c) => {
  const id = c.req.param('id');
  const b = await body(c, z.object({ market: slug }));
  const s = await getSettings(c.env);
  const m = marketOf(s, b.market);
  // the section and the sections inside it
  const cats = check(await db(c.env).from('categories').select('id,parent_id')) as { id: string; parent_id: string | null }[];
  const ids = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const x of cats) if (x.parent_id && ids.has(x.parent_id) && !ids.has(x.id)) { ids.add(x.id); grew = true; }
  }
  const list = [...ids];
  const groups = check(await db(c.env).from('product_groups').select('id').in('category_id', list)) as { id: string }[];
  const [direct, inGroups] = await Promise.all([
    db(c.env).from('products').select('*').in('category_id', list),
    groups.length ? db(c.env).from('products').select('*').in('group_id', groups.map((g) => g.id)) : Promise.resolve({ data: [], error: null }),
  ]);
  const seen = new Set<string>();
  const packs = [...(check(direct) as ProductRow[]), ...(check(inGroups) as ProductRow[])].filter((p) => !seen.has(p.id) && !!seen.add(p.id));
  const n = await soldOutOf(c, m, packs);
  await log(c, 'category.remove_from_market', 'category', id, { market: m.slug, packs: n, via: 'quick' });
  return c.json({ ok: true, removed: n });
});

// ─────────────────────────────────────────────────────────────────────────────
// The store's own words: hero lines and questions (Settings → Landing page, Branding)
// ─────────────────────────────────────────────────────────────────────────────

const both = (l: 'en' | 'ar', en: string | undefined, ar: string | undefined) => (l === 'ar' ? ar || en : en || ar) ?? '';

function siteText(s: AppSettings, l: 'en' | 'ar') {
  const faq = s.landing.faq?.length ? s.landing.faq : s.support.faq ?? [];
  return {
    tagline: both(l, s.brand.tagline_en, s.brand.tagline_ar),
    title: both(l, s.landing.title_en, s.landing.title_ar),
    subtitle: both(l, s.landing.subtitle_en, s.landing.subtitle_ar),
    // the same order and filter as the store's catalog (src/web/api.ts), with each one's place in the list
    faq: faq.map((f, i) => ({ i, q: both(l, f.q_en, f.q_ar), a: both(l, f.a_en, f.a_ar) })).filter((f) => f.q && f.a).slice(0, 8),
  };
}

quickRoutes.get('/quick/site', async (c) => {
  const l = c.req.query('lang') === 'en' ? 'en' : 'ar';
  return c.json({ ok: true, ...siteText(await getSettings(c.env, true), l) });
});

const line = z.string().trim().max(300);
const faqOp = z.discriminatedUnion('op', [
  z.object({ op: z.literal('add'), q: z.string().trim().min(1).max(300), a: z.string().trim().min(1).max(3000) }),
  z.object({ op: z.literal('set'), i: z.number().int().min(0), q: z.string().trim().min(1).max(300), a: z.string().trim().min(1).max(3000) }),
  z.object({ op: z.literal('remove'), i: z.number().int().min(0) }),
]);

/** Text typed in one language: the other keeps its own words unless they were the same. */
function setText<T extends Record<string, unknown>>(row: T, field: string, l: 'en' | 'ar', value: string): T {
  const en = String(row[`${field}_en`] ?? '');
  const ar = String(row[`${field}_ar`] ?? '');
  const same = en === ar || !(l === 'ar' ? en : ar);
  return { ...row, [`${field}_${l}`]: value, ...(same ? { [`${field}_${l === 'ar' ? 'en' : 'ar'}`]: l === 'ar' && !en ? '' : value } : {}) };
}

quickRoutes.patch('/quick/site', async (c) => {
  const b = await body(c, z.object({ lang, tagline: line.optional(), title: line.optional(), subtitle: z.string().trim().max(1000).optional(), faq: faqOp.optional() }));
  const s = await getSettings(c.env, true);
  const l = b.lang;
  if (b.tagline !== undefined) {
    await saveSettingsSection(c.env, 'brand', setText(s.brand as unknown as Record<string, unknown>, 'tagline', l, b.tagline) as unknown as AppSettings['brand']);
  }
  let landing = s.landing as unknown as Record<string, unknown>;
  if (b.title !== undefined) landing = setText(landing, 'title', l, b.title);
  if (b.subtitle !== undefined) landing = setText(landing, 'subtitle', l, b.subtitle);
  if (b.faq) {
    // the store shows the bot's questions until it has its own: editing starts from those
    const faq = [...(s.landing.faq?.length ? s.landing.faq : s.support.faq ?? [])].map((f) => ({ ...f }));
    const op = b.faq;
    if (op.op === 'add') faq.push({ q_en: l === 'en' ? op.q : '', a_en: l === 'en' ? op.a : '', q_ar: l === 'ar' ? op.q : '', a_ar: l === 'ar' ? op.a : '' });
    else if (!faq[op.i]) fail(404, 'Question not found');
    else if (op.op === 'remove') faq.splice(op.i, 1);
    else faq[op.i] = setText(setText(faq[op.i] as unknown as Record<string, unknown>, 'q', l, op.q), 'a', l, op.a) as unknown as typeof faq[number];
    landing = { ...landing, faq };
  }
  if (landing !== (s.landing as unknown)) await saveSettingsSection(c.env, 'landing', landing as unknown as AppSettings['landing']);
  await log(c, 'settings.update', 'settings', 'site_text', { ...b, via: 'quick' });
  return c.json({ ok: true, ...siteText(await getSettings(c.env, true), l) });
});

// ─────────────────────────────────────────────────────────────────────────────
// Pictures, and the link that opens a store's site in edit mode
// ─────────────────────────────────────────────────────────────────────────────

quickRoutes.post('/quick/upload', uploadImage);
quickRoutes.get('/quick/images', imageLibrary);

quickRoutes.post('/quick/edit-link', async (c) => {
  const b = await body(c, z.object({ market: slug }));
  const s = await getSettings(c.env);
  const m = marketOf(s, b.market);
  const site = marketSiteUrl(m);
  if (!s.website?.enabled || !site) fail(400, 'This store has no website');
  const code = await signEdit(c.env, 'link', { a: c.get('admin').user_id, m: m.slug });
  // in the #fragment: browsers never send it to a server or keep it in referrers
  return c.json({ ok: true, url: `${site}/#edit=${code}` });
});

// ─────────────────────────────────────────────────────────────────────────────
// Suppliers' catalogs: find anything a supplier sells and put it on sale here
// ─────────────────────────────────────────────────────────────────────────────

const SUPPLIER_COLUMNS = 'id,provider_id,name,description,image_url,emoji,cost,stock,is_available,is_removed,warranty_days';

/** The lowest price a store may ask for a supplier item: its cost plus the minimum margin. */
const floorOf = (s: AppSettings, cost: number | null, prov: Pick<ProviderRow, 'import_min_margin_percent'> | undefined) =>
  cost == null ? null : Math.ceil(cost * (1 + Number(prov?.import_min_margin_percent ?? s.pricing.min_margin_percent ?? 0) / 100) * 100) / 100;

quickRoutes.get('/quick/supplier', async (c) => {
  const s = await getSettings(c.env);
  const m = marketOf(s, c.req.query('market') || DEFAULT_MARKET);
  const words = (c.req.query('q') ?? '').trim().split(/\s+/).filter((w) => w.length > 0).slice(0, 5);
  let query = db(c.env).from('provider_products').select(SUPPLIER_COLUMNS).eq('is_removed', false);
  for (const w of words) query = query.ilike('name', likePattern(w));
  // what can be sold now first
  const rows = check(await query.order('is_available', { ascending: false }).order('stock', { ascending: false, nullsFirst: false }).order('name').limit(80)) as ProviderProductRow[];
  const [providers, links] = await Promise.all([
    db(c.env).from('providers').select('id,name,enabled,import_min_margin_percent'),
    rows.length ? db(c.env).from('product_sources').select('product_id,provider_product_id').in('provider_product_id', rows.map((r) => r.id)) : Promise.resolve({ data: [], error: null }),
  ]);
  const provs = new Map((check(providers) as Pick<ProviderRow, 'id' | 'name' | 'enabled' | 'import_min_margin_percent'>[]).map((p) => [p.id, p]));
  const linkRows = check(links) as { product_id: string; provider_product_id: string }[];
  const packs = linkRows.length
    ? check(await db(c.env).from('products').select('id,is_active,market_prices,fulfillment').in('id', [...new Set(linkRows.map((l) => l.product_id))])) as Pick<ProductRow, 'id' | 'is_active' | 'market_prices' | 'fulfillment'>[]
    : [];
  const packOf = new Map(packs.map((p) => [p.id, p]));
  const items = rows
    .filter((r) => provs.get(r.provider_id)?.enabled !== false)
    .map((r) => {
      const prov = provs.get(r.provider_id);
      const linked = linkRows.filter((l) => l.provider_product_id === r.id).map((l) => packOf.get(l.product_id)).filter((p): p is NonNullable<typeof p> => !!p);
      const cost = r.cost == null ? null : Number(r.cost);
      return {
        id: r.id,
        name: r.name,
        image_url: r.image_url,
        provider: prov?.name?.trim() ?? '',
        cost,
        stock: r.stock == null ? null : Number(r.stock),
        available: r.is_available && (r.stock == null || Number(r.stock) > 0),
        warranty_days: r.warranty_days ?? 0,
        min_price: floorOf(s, cost, prov),
        /** already on sale in this store */
        here: linked.some((p) => p.is_active && !hiddenInMarket(p as ProductRow, m)),
      };
    });
  return c.json({ ok: true, items });
});

quickRoutes.post('/quick/supplier/add', async (c) => {
  const b = await body(c, z.object({
    market: slug,
    provider_product_id: z.string().uuid(),
    price: price.nullable().optional(),
    category_id: z.string().uuid().nullable().optional(),
    name: name.optional(),
    lang,
  }));
  const s = await getSettings(c.env);
  const m = marketOf(s, b.market);
  // a store of its own sells at set prices: it needs one (the main store may follow the markup)
  if (m.slug !== DEFAULT_MARKET && !(b.price && b.price > 0)) fail(422, 'Set a price for this store');
  const pp = check(await db(c.env).from('provider_products').select(SUPPLIER_COLUMNS).eq('id', b.provider_product_id).maybeSingle()) as ProviderProductRow | null;
  if (!pp || pp.is_removed) fail(404, 'The supplier no longer sells this');

  // already in the catalog: put that pack on sale here
  const link = check(await db(c.env).from('product_sources').select('product_id').eq('provider_product_id', pp.id).limit(1)) as { product_id: string }[];
  let cur = link[0] ? check(await db(c.env).from('products').select('*').eq('id', link[0].product_id).maybeSingle()) as ProductRow | null : null;
  if (!cur) {
    const row = {
      ...(b.name ? fresh(b.lang, b.name) : { name_en: pp.name, name_ar: null }),
      category_id: b.category_id ?? null,
      description_en: pp.description,
      image_url: pp.image_url,
      warranty_days: pp.warranty_days ?? 0,
      fulfillment: 'auto' as const,
      pricing_mode: 'markup' as const,
      auto_sync_info: true,
      locked_fields: b.name ? ['name_en'] : [],
      is_active: false,
      market_prices: {},
    };
    cur = check(await db(c.env).from('products').insert(row).select('*').single()) as ProductRow;
    try {
      check(await db(c.env).from('product_sources').insert({ product_id: cur.id, kind: 'provider', provider_product_id: pp.id, priority: 0 }));
    } catch (e) {
      await db(c.env).from('products').delete().eq('id', cur.id);
      throw e;
    }
    await log(c, 'catalog.import', 'products', cur.id, { provider_product_id: pp.id, via: 'quick' });
  }

  const patch: Partial<ProductRow> = { is_active: true };
  let mp = cur.is_active ? withSoldIn(cur.market_prices, m, true) : onlyIn(s, m, cur.market_prices);
  if (m.slug !== DEFAULT_MARKET) mp = withMarketPrice(mp, m.slug, b.price ?? null);
  else if (b.price && b.price > 0) Object.assign(patch, { pricing_mode: 'manual', manual_price: b.price });
  patch.market_prices = mp;
  if (!cur.category_id && b.category_id && !cur.group_id) patch.category_id = b.category_id;
  const row = check(await db(c.env).from('products').update(patch).eq('id', cur.id).select('*').single()) as ProductRow;
  if (row.group_id) {
    const g = check(await db(c.env).from('product_groups').select('id,category_id,is_active').eq('id', row.group_id).maybeSingle()) as Pick<ProductGroupRow, 'id' | 'category_id' | 'is_active'> | null;
    if (g && (!g.is_active || (!g.category_id && b.category_id))) {
      check(await db(c.env).from('product_groups').update({ is_active: true, ...(!g.category_id && b.category_id ? { category_id: b.category_id } : {}) }).eq('id', g.id));
    }
  }
  await log(c, 'product.update', 'product', row.id, { market: m.slug, here: true, price: b.price ?? null, via: 'quick' });
  const prov = check(await db(c.env).from('providers').select('import_min_margin_percent').eq('id', pp.provider_id).maybeSingle()) as Pick<ProviderRow, 'import_min_margin_percent'> | null;
  return c.json({ ok: true, product: row, min_price: floorOf(s, pp.cost == null ? null : Number(pp.cost), prov ?? undefined) });
});
