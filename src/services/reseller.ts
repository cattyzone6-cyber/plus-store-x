import type { AppSettings } from '../lib/settings';
import type { ProductRow } from '../types';
import { applyRounding } from '../lib/money';

// Reseller prices (pure, unit tested). A reseller pays the reseller markup on markup-priced
// packs and a % off manual-priced packs — never below cost × (1 + minimum margin) and never
// above the normal price.

export function resellerBase(
  product: Pick<ProductRow, 'pricing_mode' | 'markup_fixed'>,
  normalBase: number | null,
  pricingCost: number | null,
  minMarginPercent: number,
  fixed: number,
  s: AppSettings,
): number | null {
  if (normalBase == null) return null;
  const floor = pricingCost != null ? pricingCost * (1 + minMarginPercent / 100) : 0;
  let price: number;
  if (product.pricing_mode === 'manual' || pricingCost == null) {
    const off = Math.min(Math.max(Number(s.pricing.reseller_discount_percent) || 0, 0), 90);
    price = normalBase * (1 - off / 100);
  } else {
    const pct = Number(s.pricing.reseller_markup_percent ?? 0);
    price = pricingCost * (1 + pct / 100) + fixed;
  }
  return Math.min(normalBase, applyRounding(Math.max(price, floor), s.pricing.rounding));
}
