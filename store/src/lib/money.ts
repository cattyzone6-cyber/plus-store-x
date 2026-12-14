import type { Currency } from './api';

/** Same rules as the server (src/lib/money.ts fmtMoney): whole pounds rounded up, USDT / $ to cents. */
export function fmtMoney(usd: number, currency: Currency, rate: number): string {
  if (currency === 'SYP' && rate > 0) {
    const pounds = Math.ceil(Math.round(usd * rate * 100) / 100 - 1e-9);
    return `${pounds.toLocaleString('en-US')} SYP`;
  }
  if (currency === 'USDT') return `${usd.toFixed(2)} USDT`;
  return `$${usd.toFixed(2)}`;
}

/** The unit price after a quantity discount (server-side quote() is what is charged). */
export function qtyDiscount(tiers: { min_qty: number; percent: number }[], qty: number): number {
  return tiers.filter((d) => qty >= d.min_qty).reduce((best, d) => Math.max(best, d.percent), 0);
}
