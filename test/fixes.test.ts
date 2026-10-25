import { describe, expect, it } from 'vitest';
import { bundlePayKey, bundlePrice, lineFloor, splitBundle } from '../src/services/bundles';
import { firstOrderPercent } from '../src/services/pricing';
import { inlineMissAllowed } from '../src/bot/handlers/search';
import { DEFAULT_SETTINGS, type AppSettings } from '../src/lib/settings';

describe('bundle cost floor', () => {
  it('floor = cost × (1 + margin) × qty, rounded up to cents', () => {
    expect(lineFloor(1, 5, 2)).toBe(2.1);
    expect(lineFloor(1.333, 0, 1)).toBe(1.34);
    expect(lineFloor(null, 5, 1)).toBe(0);
  });
  it('the bundle discount never goes below the sum of floors', () => {
    const p = bundlePrice([{ unitPrice: 10, qty: 1, soldOut: false, floor: 9.5 }, { unitPrice: 10, qty: 1, soldOut: false, floor: 9.5 }], 20);
    expect(p.normal).toBe(20);
    expect(p.price).toBe(19);
    expect(p.savePercent).toBe(5);
  });
  it('a normal discount is unchanged when floors are low', () => {
    expect(bundlePrice([{ unitPrice: 10, qty: 2, soldOut: false, floor: 5 }], 15).price).toBe(17);
  });
  it('every share stays at or above its floor and the shares add up', () => {
    const shares = splitBundle([10, 30], 32, [9.5, 18]);
    expect(Math.round((shares[0] + shares[1]) * 100)).toBe(3200);
    expect(shares[0]).toBeGreaterThanOrEqual(9.5);
    expect(shares[1]).toBeGreaterThanOrEqual(18);
    const s3 = splitBundle([3.33, 3.33, 3.34], 9.01, [3, 3, 3]);
    expect(Math.round(s3.reduce((a, b) => a + b, 0) * 100)).toBe(901);
    s3.forEach((x) => expect(x).toBeGreaterThanOrEqual(3));
  });
});

describe('bundle pay idempotency key', () => {
  it('needs a nonce from the Pay button', () => {
    expect(bundlePayKey(42, 'a1b2c3d4')).toBe('bundle:42:a1b2c3d4');
    expect(bundlePayKey(42, '')).toBeNull();
    expect(bundlePayKey(42, 'bad:key')).toBeNull();
  });
});

describe('first-order discount eligibility', () => {
  const s = { ...DEFAULT_SETTINGS, sales: { ...DEFAULT_SETTINGS.sales, first_order_percent: 10 } } as AppSettings;
  it('only before the first paid order, and only once', () => {
    expect(firstOrderPercent(s, { orders_count: 0 })).toBe(10);
    expect(firstOrderPercent(s, { orders_count: 1 })).toBe(0);
    expect(firstOrderPercent(s, { orders_count: 0, first_order_used_at: '2026-10-25T00:00:00Z' })).toBe(0);
    expect(firstOrderPercent(s, null)).toBe(0);
  });
});

describe('inline search-miss throttle', () => {
  it('one recorded miss per user per minute', () => {
    const t0 = 1_000_000_000;
    expect(inlineMissAllowed(777, t0)).toBe(true);
    expect(inlineMissAllowed(777, t0 + 30_000)).toBe(false);
    expect(inlineMissAllowed(778, t0 + 30_000)).toBe(true);
    expect(inlineMissAllowed(777, t0 + 61_000)).toBe(true);
  });
});
