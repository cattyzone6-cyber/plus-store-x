import { describe, expect, it } from 'vitest';
import { buildOption, priceProduct } from '../src/services/pricing';
import { bundlePrice, splitBundle } from '../src/services/bundles';
import { isPriceDrop } from '../src/services/favorites';
import { DEFAULT_SETTINGS } from '../src/lib/settings';
import type { ProductRow, ProductSourceRow, ProviderProductRow, ProviderRow } from '../src/types';

const product = (extra: Partial<ProductRow> = {}) => ({
  id: 'prod', pricing_mode: 'markup', markup_percent: null, markup_fixed: null, manual_price: null, base_cost: null,
  compare_at_price: null, sale_percent: 0, routing: 'priority', fulfillment: 'auto', qty_discounts: [], is_active: true, ...extra,
}) as unknown as ProductRow;
const prov = { id: 'pv', enabled: true, rate_limited_until: null, import_markup_percent: 50 } as unknown as ProviderRow;
const pp = { id: 'a', provider_id: 'pv', cost: 10, stock: 5, is_available: true, is_removed: false, requirements: {} } as unknown as ProviderProductRow;
const src = { id: 'a', product_id: 'prod', kind: 'provider', provider_product_id: 'a', priority: 0, is_enabled: true } as ProductSourceRow;
const opts = (p: ProductRow) => [buildOption(src, pp, prov, 0, p)];
const customer = { discount_percent: 10, total_spent: 0 };
const reseller = { discount_percent: 10, total_spent: 0, is_reseller: true };

describe('reseller prices', () => {
  it('uses the reseller margin instead of the provider margin, and ignores personal discounts', () => {
    const p = product();
    expect(priceProduct(p, opts(p), DEFAULT_SETTINGS, null).unitPrice).toBe(15); // cost 10 + 50%
    expect(priceProduct(p, opts(p), DEFAULT_SETTINGS, customer).unitPrice).toBe(13.5); // 10% personal discount
    const r = priceProduct(p, opts(p), DEFAULT_SETTINGS, reseller);
    expect(r.unitPrice).toBe(12.5); // cost 10 + 25%
    expect(r.reseller).toBe(true);
    expect(r.originalUnitPrice).toBe(15); // the normal price is the "was" price
  });

  it('never goes below the minimum margin nor above the normal price', () => {
    const p = product();
    const low = { ...DEFAULT_SETTINGS, pricing: { ...DEFAULT_SETTINGS.pricing, reseller_markup_percent: 1, min_margin_percent: 5 } };
    expect(priceProduct(p, opts(p), low, reseller).unitPrice).toBe(10.5);
    const high = { ...DEFAULT_SETTINGS, pricing: { ...DEFAULT_SETTINGS.pricing, reseller_markup_percent: 80 } };
    expect(priceProduct(p, opts(p), high, reseller).unitPrice).toBe(15);
  });

  it('takes the reseller % off manual prices', () => {
    const p = product({ pricing_mode: 'manual', manual_price: 20 } as Partial<ProductRow>);
    expect(priceProduct(p, opts(p), DEFAULT_SETTINGS, reseller).unitPrice).toBe(18); // 10% off
  });
});

describe('bundles', () => {
  it('sums the packs and applies the discount', () => {
    const r = bundlePrice([{ unitPrice: 5, qty: 2, soldOut: false }, { unitPrice: 7.5, qty: 1, soldOut: false }], 10);
    expect(r).toEqual({ normal: 17.5, price: 15.75, savePercent: 10, soldOut: false });
  });

  it('is sold out when one pack is sold out or has too little stock, unpriced when a price is missing', () => {
    expect(bundlePrice([{ unitPrice: 5, qty: 1, soldOut: true }, { unitPrice: 5, qty: 1, soldOut: false }], 10).soldOut).toBe(true);
    expect(bundlePrice([{ unitPrice: 5, qty: 3, soldOut: false, available: 2 }, { unitPrice: 5, qty: 1, soldOut: false }], 10).soldOut).toBe(true);
    expect(bundlePrice([{ unitPrice: null, qty: 1, soldOut: false }], 10).price).toBeNull();
  });

  it('splits the price over the packs so the shares add up exactly', () => {
    const shares = splitBundle([10, 10, 10], 25);
    expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(25, 10);
    expect(shares[0]).toBe(8.33);
    expect(splitBundle([7.5, 2.5], 9)).toEqual([6.75, 2.25]);
  });
});

describe('favorite price drops', () => {
  it('needs at least the configured drop', () => {
    expect(isPriceDrop(10, 9.5, 5)).toBe(true);
    expect(isPriceDrop(10, 9.6, 5)).toBe(false);
    expect(isPriceDrop(null, 5, 5)).toBe(false);
    expect(isPriceDrop(10, 5, 0)).toBe(false);
  });
});
