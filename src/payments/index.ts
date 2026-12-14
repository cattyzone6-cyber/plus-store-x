import type { AppSettings, MarketConfig } from '../lib/settings';
import { marketAllowsMethod } from '../lib/markets';
import type { DepositMethod } from '../types';
import type { PaymentGateway, PaymentVariant } from './types';
import { binancePay } from './binancePay';
import { binanceId } from './binanceId';
import { bybitUid } from './bybitUid';
import { nowpayments } from './nowpayments';
import { shamcash } from './shamcash';
import { customGateway, customIdOf, pollableCustomMethods } from './custom';

/** All built-in gateways, in the order shown to customers (custom gateways follow them). */
export const GATEWAYS: PaymentGateway[] = [binancePay, binanceId, bybitUid, nowpayments, shamcash];

export function getGateway(method: DepositMethod): PaymentGateway {
  const customId = customIdOf(method);
  if (customId) return customGateway(customId);
  const g = GATEWAYS.find((x) => x.method === method);
  if (!g) throw new Error(`Unknown payment method: ${method}`);
  return g;
}

/** Enabled gateways, limited to the methods of a market when given (docs/MARKETS.md). */
export function enabledGateways(s: AppSettings, market?: MarketConfig | null): PaymentGateway[] {
  const custom = (s.payments.custom ?? []).map((c) => customGateway(c.id));
  return [...GATEWAYS, ...custom].filter((g) => g.isEnabled(s) && (!market || marketAllowsMethod(market, g.method)));
}

/** The choices a method asks for before the amount (empty or one = nothing to ask). */
export function methodVariants(s: AppSettings, method: DepositMethod): PaymentVariant[] {
  try {
    return getGateway(method).variants?.(s) ?? [];
  } catch {
    return [];
  }
}

/** Built-in methods confirmed automatically (polled by the cron). */
export const AUTO_METHODS: DepositMethod[] = ['binance_pay', 'binance_id', 'nowpayments'];

/** Every polled method, custom gateways with a status endpoint included. */
export function autoMethods(s: AppSettings): DepositMethod[] {
  const extra: DepositMethod[] = [
    ...(s.payments.shamcash.verify === 'ghcash' ? ['shamcash' as const] : []),
    ...(s.payments.bybit_uid?.verify === 'auto' ? ['bybit_uid' as const] : []),
  ];
  return [...AUTO_METHODS, ...extra, ...pollableCustomMethods(s)];
}
