import type { AppSettings } from '../lib/settings';
import type { DepositMethod } from '../types';
import type { PaymentGateway } from './types';
import { binancePay } from './binancePay';
import { binanceId } from './binanceId';
import { nowpayments } from './nowpayments';
import { shamcash } from './shamcash';
import { customGateway, customIdOf, pollableCustomMethods } from './custom';

/** All built-in gateways, in the order shown to customers (custom gateways follow them). */
export const GATEWAYS: PaymentGateway[] = [binancePay, binanceId, nowpayments, shamcash];

export function getGateway(method: DepositMethod): PaymentGateway {
  const customId = customIdOf(method);
  if (customId) return customGateway(customId);
  const g = GATEWAYS.find((x) => x.method === method);
  if (!g) throw new Error(`Unknown payment method: ${method}`);
  return g;
}

export function enabledGateways(s: AppSettings): PaymentGateway[] {
  const custom = (s.payments.custom ?? []).map((c) => customGateway(c.id));
  return [...GATEWAYS, ...custom].filter((g) => g.isEnabled(s));
}

/** Built-in methods confirmed automatically (polled by the cron). */
export const AUTO_METHODS: DepositMethod[] = ['binance_pay', 'binance_id', 'nowpayments'];

/** Every polled method, custom gateways with a status endpoint included. */
export function autoMethods(s: AppSettings): DepositMethod[] {
  return [...AUTO_METHODS, ...pollableCustomMethods(s)];
}
