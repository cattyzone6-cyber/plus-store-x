import { describe, expect, it } from 'vitest';
import { missKey } from '../src/services/insights';
import { buildDailySummary, type SummaryData } from '../src/services/dailySummary';
import { tagChoices } from '../src/bot/adminTools';
import { applyRounding } from '../src/lib/money';
import { DEFAULT_SETTINGS } from '../src/lib/settings';
import { ownerEn } from '../src/lib/i18n/owner_en';
import { ownerAr } from '../src/lib/i18n/owner_ar';

describe('missed searches', () => {
  it('counts the same search under one key', () => {
    expect(missKey('CapCut  PRO!')).toBe('capcut pro');
    expect(missKey('  capcut pro ')).toBe('capcut pro');
    expect(missKey('Netflix 4K, 1 month')).toBe('netflix 4k month');
  });
  it('skips queries without searchable words', () => {
    expect(missKey('a')).toBeNull();
    expect(missKey('%%_')).toBeNull();
  });
});

describe('price rounding', () => {
  it('.99 rounds up to the next price ending in .99', () => {
    expect(applyRounding(4.2, '0.99')).toBe(4.99);
    expect(applyRounding(4.99, '0.99')).toBe(4.99);
    expect(applyRounding(5.01, '0.99')).toBe(5.99);
  });
});

describe('customer tags', () => {
  it('offers the configured tags first, then custom ones the customer already has', () => {
    expect(tagChoices(['VIP', 'reseller'], ['reseller', 'friend'])).toEqual(['VIP', 'reseller', 'friend']);
  });
});

describe('daily summary', () => {
  const data: SummaryData = {
    today: { totals: { revenue: 12.5, profit: 4.2, net_profit: 4.1, orders: 3 }, by_product: [{ name: 'CapCut Pro', units: 2, profit: 3 }] },
    yesterday: { totals: { revenue: 8, profit: 2, orders: 2 }, by_product: [] },
    stats: { deposits: 20, deposits_count: 2, new_users: 5, by_status: { failed: 1, refunded: 0 } },
    waiting: 2,
    balances: [{ name: 'StoreBat ', balance: 0, enabled: true }],
    misses: [{ query: 'netflix <4k>', hits: 3 }],
  };
  it('lists sales, top products, balances and missed searches (escaped)', () => {
    const html = buildDailySummary(DEFAULT_SETTINGS, 'en', new Date('2026-10-24T21:00:00Z'), data);
    expect(html).toContain('2026-10-24');
    expect(html).toContain('$12.50');
    expect(html).toContain('CapCut Pro');
    expect(html).toContain('StoreBat: $0.00');
    expect(html).toContain('netflix &lt;4k&gt; ×3');
  });
  it('has the same texts in English and Arabic', () => {
    expect(Object.keys(ownerAr).sort()).toEqual(Object.keys(ownerEn).sort());
    for (const k of Object.keys(ownerEn)) {
      const vars = (s: string) => (s.match(/\{[a-z_]+\}/g) ?? []).sort();
      expect(vars(ownerAr[k])).toEqual(vars(ownerEn[k]));
    }
  });
});
