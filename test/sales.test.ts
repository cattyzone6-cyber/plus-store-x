import { describe, expect, it } from 'vitest';
import { buildOption, firstOrderPercent, priceProduct } from '../src/services/pricing';
import { flashFor, timeLeft, type FlashSaleRow } from '../src/services/flash-sales';
import { progressBar } from '../src/bot/handlers/sales';
import { DEFAULT_SETTINGS, type AppSettings } from '../src/lib/settings';
import { salesEn } from '../src/lib/i18n/sales_en';
import { salesAr } from '../src/lib/i18n/sales_ar';
import type { ProductRow, ProductSourceRow, ProviderProductRow, ProviderRow } from '../src/types';

const product = (extra: Partial<ProductRow> = {}) => ({
  id: 'prod', group_id: 'grp', category_id: 'cat', pricing_mode: 'markup', markup_percent: null, markup_fixed: null, manual_price: null,
  base_cost: null, compare_at_price: null, sale_percent: 0, routing: 'priority', fulfillment: 'auto', qty_discounts: [], is_active: true, ...extra,
}) as unknown as ProductRow;
const prov = { id: 'pv', enabled: true, rate_limited_until: null, import_markup_percent: 50 } as unknown as ProviderRow;
const pp = { id: 'a', provider_id: 'pv', cost: 10, stock: 5, is_available: true, is_removed: false, requirements: {} } as unknown as ProviderProductRow;
const src = { id: 'a', product_id: 'prod', kind: 'provider', provider_product_id: 'a', priority: 0, is_enabled: true } as ProductSourceRow;
const opts = (p: ProductRow) => [buildOption(src, pp, prov, 0, p)];
const withSales = (sales: Partial<AppSettings['sales']>, levels: AppSettings['pricing']['discount_levels'] = []) =>
  ({ ...DEFAULT_SETTINGS, sales: { ...DEFAULT_SETTINGS.sales, ...sales }, pricing: { ...DEFAULT_SETTINGS.pricing, discount_levels: levels } }) as AppSettings;

const hour = 3600_000;
const sale = (extra: Partial<FlashSaleRow>): FlashSaleRow => ({
  id: 's', scope: 'all', target_id: null, percent: 10, active: true, title_en: null, title_ar: null, created_at: '',
  starts_at: new Date(Date.now() - hour).toISOString(), ends_at: new Date(Date.now() + hour).toISOString(), ...extra,
});

describe('flash sales', () => {
  it('picks the biggest live sale that matches the pack', () => {
    const p = product();
    const sales = [
      sale({ id: 'a', percent: 10 }),
      sale({ id: 'b', scope: 'group', target_id: 'grp', percent: 25 }),
      sale({ id: 'c', scope: 'product', target_id: 'other', percent: 50 }), // another pack
      sale({ id: 'd', scope: 'category', target_id: 'cat', percent: 40, starts_at: new Date(Date.now() + hour).toISOString() }), // not started
      sale({ id: 'e', percent: 60, active: false }), // stopped
    ];
    expect(flashFor(sales, p)?.percent).toBe(25);
    expect(flashFor([], p)).toBeNull();
  });

  it('lowers the price but never below cost + the minimum margin', () => {
    const p = product();
    const f = (percent: number) => ({ flash: { percent, ends_at: new Date(Date.now() + hour).toISOString() } });
    const r = priceProduct(p, opts(p), DEFAULT_SETTINGS, null, f(20)); // 15 × 0.8
    expect(r.unitPrice).toBe(12);
    expect(r.originalUnitPrice).toBe(15);
    expect(r.flashSale).toBe(true);
    const deep = priceProduct(p, opts(p), DEFAULT_SETTINGS, null, f(90)); // floor: 10 × 1.05
    expect(deep.unitPrice).toBe(10.5);
    expect(deep.flashSale).toBe(true);
    // a bigger own sale wins and is not a flash sale
    const own = priceProduct(product({ sale_percent: 30 }), opts(p), DEFAULT_SETTINGS, null, f(20));
    expect(own.unitPrice).toBe(10.5);
    expect(own.flashSale).toBe(false);
  });

  it('formats the time left', () => {
    const now = Date.UTC(2026, 9, 24, 12, 0);
    expect(timeLeft(new Date(now + 200 * 60_000).toISOString(), 'en', now)).toBe('3h 20m');
    expect(timeLeft(new Date(now + 26 * 3600_000).toISOString(), 'en', now)).toBe('1d 2h');
    expect(timeLeft(new Date(now + 5 * 60_000).toISOString(), 'ar', now)).toBe('5 د');
  });
});

describe('first-order discount', () => {
  it('only for customers without a paid order', () => {
    const s = withSales({ first_order_percent: 10 });
    expect(firstOrderPercent(s, { orders_count: 0 })).toBe(10);
    expect(firstOrderPercent(s, { orders_count: 2 })).toBe(0);
    expect(firstOrderPercent(s, null)).toBe(0);
    expect(firstOrderPercent(withSales({ first_order_percent: 0 }), { orders_count: 0 })).toBe(0);
  });

  it('the bigger of the level discount and the first-order discount applies, never both', () => {
    const p = product();
    const s = withSales({ first_order_percent: 10 }, [{ min_spent: 0, percent: 5 }]);
    const first = priceProduct(p, opts(p), s, { discount_percent: 0, total_spent: 0, orders_count: 0 });
    expect(first.unitPrice).toBe(13.5); // 15 − 10%
    expect(first.firstOrder).toBe(true);
    const bigLevel = priceProduct(p, opts(p), withSales({ first_order_percent: 10 }, [{ min_spent: 0, percent: 20 }]), { discount_percent: 0, total_spent: 0, orders_count: 0 });
    expect(bigLevel.unitPrice).toBe(12); // level 20% wins
    expect(bigLevel.firstOrder).toBe(false);
    const repeat = priceProduct(p, opts(p), s, { discount_percent: 0, total_spent: 0, orders_count: 1 });
    expect(repeat.unitPrice).toBe(14.25); // level 5% only
  });
});

describe('levels and texts', () => {
  it('draws the progress bar', () => {
    expect(progressBar(0.3)).toBe('▰▰▰▱▱▱▱▱▱▱ 30%');
    expect(progressBar(2)).toBe('▰▰▰▰▰▰▰▰▰▰ 100%');
  });

  it('arabic sales texts have the same keys and placeholders as english', () => {
    expect(Object.keys(salesAr).sort()).toEqual(Object.keys(salesEn).sort());
    const ph = (v: string) => [...v.matchAll(/\{([a-z_:]+)\}/g)].map((m) => m[1]).sort();
    for (const k of Object.keys(salesEn)) expect(ph(salesAr[k])).toEqual(ph(salesEn[k]));
  });
});
