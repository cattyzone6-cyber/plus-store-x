import type { AppCtx, Env } from '../env';
import type { AppSettings } from '../lib/settings';
import type { OrderRow, ProductRow, UserRow } from '../types';
import { db, dbErrorCode, must, rpc } from '../lib/db';
import { round2 } from '../lib/money';
import { enqueue } from '../lib/jobs';
import { viewProducts, type ProductView } from './catalog';
import { fixedQuantity, requiredInputs } from './pricing';

// Bundles: several packs bought together at a discount. Each pack becomes its own paid
// order (bundle_pay: one wallet debit), so fulfilment, refunds and warranty work as usual.

export interface BundleRow {
  id: string;
  name_en: string;
  name_ar: string | null;
  description_en: string | null;
  description_ar: string | null;
  emoji: string | null;
  image_url: string | null;
  category_id: string | null;
  discount_percent: number;
  is_active: boolean;
  sort: number;
}

export interface BundleItemRow { bundle_id: string; product_id: string; qty: number; sort: number }

export interface BundleLine { view: ProductView | null; productId: string; qty: number }

export interface BundlePrice {
  /** sum of the packs bought one by one */
  normal: number | null;
  /** bundle price after its discount */
  price: number | null;
  savePercent: number;
  soldOut: boolean;
}

export interface BundleView {
  bundle: BundleRow;
  lines: BundleLine[];
  price: BundlePrice;
  /** some pack needs customer input (email…) or a fixed quantity that does not match → not buyable from the bot */
  unavailable: boolean;
}

/** Lowest price a pack line may be sold at: cost × (1 + minimum margin) × qty, rounded up to cents (0 = unknown cost). */
export function lineFloor(referenceCost: number | null, minMarginPercent: number, qty: number): number {
  if (referenceCost == null || !(referenceCost > 0)) return 0;
  return Math.ceil(referenceCost * (1 + (Number(minMarginPercent) || 0) / 100) * qty * 100 - 1e-6) / 100;
}

/**
 * Price math (pure). A missing / unpriced / sold-out pack makes the bundle sold out.
 * The bundle discount never takes the bundle below the sum of the packs' floors
 * (`floor` per line = lineFloor); savePercent is the real saving after that.
 */
export function bundlePrice(items: { unitPrice: number | null; qty: number; soldOut: boolean; available?: number | null; floor?: number }[], discountPercent: number): BundlePrice {
  const d = Math.min(Math.max(Number(discountPercent) || 0, 0), 90);
  if (!items.length) return { normal: null, price: null, savePercent: d, soldOut: true };
  let normal = 0;
  let floors = 0;
  let soldOut = false;
  for (const it of items) {
    if (it.unitPrice == null) return { normal: null, price: null, savePercent: d, soldOut: true };
    if (it.soldOut || (it.available != null && it.available < it.qty)) soldOut = true;
    normal += it.unitPrice * it.qty;
    floors += it.floor ?? 0;
  }
  normal = round2(normal);
  const price = Math.min(normal, Math.max(round2(normal * (1 - d / 100)), round2(floors)));
  const savePercent = normal > 0 ? Math.max(0, Math.round((1 - price / normal) * 100)) : 0;
  return { normal, price, savePercent, soldOut };
}

/**
 * Split the bundle price over its packs (pure). Each share keeps at least its floor; what is
 * left above the floors is spread in proportion to each pack's room above its floor. Shares
 * are cents and always add up to `price`.
 */
export function splitBundle(subtotals: number[], price: number, floors: number[] = []): number[] {
  const n = subtotals.length;
  const sum = subtotals.reduce((a, b) => a + b, 0);
  if (!n || sum <= 0) return subtotals.map(() => 0);
  const fl = subtotals.map((_, i) => Math.min(floors[i] ?? 0, subtotals[i]));
  const floorSum = fl.reduce((a, b) => a + b, 0);
  const room = subtotals.map((st, i) => Math.max(st - fl[i], 0));
  const roomSum = room.reduce((a, b) => a + b, 0);
  const extra = Math.max(price - floorSum, 0);
  const shares = subtotals.map((st, i) => round2(roomSum > 0 ? fl[i] + (extra * room[i]) / roomSum : (st / sum) * price));
  // cents: the share with the most room absorbs the remainder (stays at or above its floor)
  const diff = round2(price - shares.reduce((a, b) => a + b, 0));
  if (diff !== 0) {
    let k = n - 1;
    for (let i = 0; i < n; i++) if (shares[i] - fl[i] > shares[k] - fl[k]) k = i;
    shares[k] = round2(shares[k] + diff);
  }
  return shares;
}

/** Idempotency key for one bundle confirm screen (the nonce travels in the Pay button). */
export function bundlePayKey(userId: number, nonce: string): string | null {
  return /^[a-z0-9]{6,16}$/i.test(nonce) ? `bundle:${userId}:${nonce}` : null;
}

function lineUnavailable(l: BundleLine): boolean {
  if (!l.view || !l.view.product.is_active) return true;
  const { ask } = requiredInputs(l.view.product, l.view.pricing.route);
  if (ask.length) return true;
  const forced = fixedQuantity(l.view.pricing.route);
  if (forced && forced !== l.qty) return true;
  return l.qty < l.view.product.min_qty || l.qty > l.view.product.max_qty;
}

/** Bundles with their packs priced for `user` (null = public price). */
export async function loadBundles(env: Env, s: AppSettings, filter: { id?: string; categoryId?: string | null; activeOnly?: boolean }, user: UserRow | null): Promise<BundleView[]> {
  let q = db(env).from('bundles').select('*').order('sort').order('name_en');
  if (filter.id) q = q.eq('id', filter.id);
  if (filter.categoryId !== undefined) q = filter.categoryId ? q.eq('category_id', filter.categoryId) : q.is('category_id', null);
  if (filter.activeOnly !== false) q = q.eq('is_active', true);
  const bundles = must(await q, 'bundles') as BundleRow[];
  if (!bundles.length) return [];

  const items = must(await db(env).from('bundle_items').select('*').in('bundle_id', bundles.map((b) => b.id)).order('sort'), 'bundle items') as BundleItemRow[];
  const productIds = [...new Set(items.map((i) => i.product_id))];
  const [products, hidden] = await Promise.all([
    productIds.length ? db(env).from('products').select('*').in('id', productIds).then((r) => must(r, 'bundle packs') as ProductRow[]) : Promise.resolve([] as ProductRow[]),
    db(env).from('product_groups').select('id').eq('is_active', false).then((r) => new Set((must(r, 'hidden groups') as { id: string }[]).map((g) => g.id))),
  ]);
  // a pack inside a hidden product is unavailable everywhere
  for (const p of products) if (p.group_id && hidden.has(p.group_id)) p.is_active = false;
  // bundles already carry their own discount: no first-order discount on top (priced as a returning customer)
  const buyer = user ? { ...user, orders_count: Math.max(1, Number(user.orders_count) || 0) } : null;
  const views = new Map((await viewProducts(env, s, products, buyer)).map((v) => [v.product.id, v]));

  return bundles.map((bundle) => {
    const lines: BundleLine[] = items.filter((i) => i.bundle_id === bundle.id).map((i) => ({ view: views.get(i.product_id) ?? null, productId: i.product_id, qty: i.qty }));
    const price = bundlePrice(lines.map((l) => ({
      unitPrice: l.view && l.view.product.is_active ? l.view.pricing.unitPrice : null,
      qty: l.qty,
      soldOut: !l.view || l.view.pricing.soldOut,
      available: l.view?.pricing.available ?? null,
      floor: l.view ? lineFloor(l.view.pricing.referenceCost, l.view.pricing.minMarginPercent, l.qty) : 0,
    })), bundle.discount_percent);
    return { bundle, lines, price, unavailable: !lines.length || lines.some(lineUnavailable) };
  });
}

export type BuyBundleResult =
  | { ok: true; orders: OrderRow[]; price: number }
  | { ok: false; code: 'SOLD_OUT' | 'UNAVAILABLE' | 'PRICE_CHANGED' | 'INSUFFICIENT_BALANCE' | 'FAILED'; missing?: number };

/**
 * Re-price the bundle for this user, pay it from the wallet in one go and start fulfilment of
 * every pack. `expectedPrice` (shown on the confirm screen) must still match.
 */
export async function buyBundle(app: AppCtx, s: AppSettings, user: UserRow, bundleId: string, expectedPrice: number | null, idemKey: string | null): Promise<BuyBundleResult> {
  const { env } = app;
  if (!idemKey) return { ok: false, code: 'PRICE_CHANGED' }; // an old Pay button: re-open the confirm screen
  const [bv] = await loadBundles(env, s, { id: bundleId }, user);
  if (!bv || bv.unavailable) return { ok: false, code: 'UNAVAILABLE' };
  if (bv.price.soldOut || bv.price.price == null) return { ok: false, code: 'SOLD_OUT' };
  if (expectedPrice != null && Math.abs(bv.price.price - expectedPrice) > 0.004) return { ok: false, code: 'PRICE_CHANGED' };

  const subtotals = bv.lines.map((l) => round2(l.view!.pricing.unitPrice! * l.qty));
  const floors = bv.lines.map((l) => lineFloor(l.view!.pricing.referenceCost, l.view!.pricing.minMarginPercent, l.qty));
  const shares = splitBundle(subtotals, bv.price.price, floors);
  const prefix = s.brand.order_prefix || 'PSX';
  const items = bv.lines.map((l, i) => {
    const v = l.view!;
    return {
      product_id: v.product.id,
      product_name: v.product.name_en,
      quantity: l.qty,
      unit_price: v.pricing.unitPrice,
      original_unit_price: v.pricing.originalUnitPrice ?? v.pricing.unitPrice,
      subtotal: subtotals[i],
      total: shares[i],
      warranty_days: v.product.warranty_days,
      user_discount_percent: v.pricing.userDiscountPercent,
      code: `${prefix}-${crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`,
      inputs: requiredInputs(v.product, v.pricing.route).fixed,
    };
  });

  let orders: OrderRow[];
  try {
    // same key again (double tap) = the first call's orders, charged once; fulfilment claims each order once
    orders = await rpc<OrderRow[]>(env, 'bundle_pay', { p_user_id: user.id, p_bundle_id: bundleId, p_items: items, p_key: idemKey });
  } catch (e) {
    const code = dbErrorCode(e);
    if (code === 'INSUFFICIENT_BALANCE') return { ok: false, code, missing: round2(bv.price.price - Number(user.balance)) };
    if (code === 'BUNDLE_NOT_FOUND') return { ok: false, code: 'UNAVAILABLE' };
    console.error('bundle_pay failed', bundleId, e);
    return { ok: false, code: 'FAILED' };
  }
  for (const o of orders) await enqueue(app, { type: 'fulfill_order', orderId: o.id });
  return { ok: true, orders, price: bv.price.price };
}
