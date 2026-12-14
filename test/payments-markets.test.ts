import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type AppSettings, type MarketConfig } from '../src/lib/settings';
import { displayToUsd, fmtMoney } from '../src/lib/money';
import { displayCurrency, moneyFor, sypRate } from '../src/lib/markets';
import { shamcash, shamcashAmount, shamcashCurrencies } from '../src/payments/shamcash';
import { amountSteps, cleanTxId, invoiceVerdict, madeInTime, toInvoice, type GhInvoice } from '../src/payments/ghcash';
import { bybitSignPayload, matchInternalDeposit, recordUsd, type BybitInternalDeposit } from '../src/payments/bybitUid';
import { txAmountUsdt, type PayTransaction } from '../src/payments/binanceId';
import { autoMethods, methodVariants } from '../src/payments';

// Phase 2: prices shown as SYP / USDT per market, ShamCash in SYP or USD (GH-Cash), Bybit UID, USDC.

const SY: MarketConfig = {
  slug: 'sy', name_en: 'Syria', name_ar: 'سوريا', bot_username: '', hosts: [], markup_percent: 15, markup_fixed: 0,
  payment_methods: [], default_lang: 'ar', active: true, display_currency: 'SYP',
};
const GLOBAL: MarketConfig = { ...DEFAULT_SETTINGS.markets.list[0], display_currency: 'USDT' };

function settings(sham: Partial<AppSettings['payments']['shamcash']> = {}, extra: Partial<AppSettings['payments']> = {}): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    payments: {
      ...DEFAULT_SETTINGS.payments,
      shamcash: { ...DEFAULT_SETTINGS.payments.shamcash, enabled: true, account_number: '123', syp_per_usd: 157, ...sham },
      ...extra,
    },
  } as AppSettings;
}

describe('money in the market currency', () => {
  it('formats USD, USDT and whole SYP rounded up', () => {
    expect(fmtMoney(12, 'USD')).toBe('$12.00');
    expect(fmtMoney(12, 'USDT')).toBe('12.00 USDT');
    expect(fmtMoney(10, 'SYP', 157)).toBe('1,570 SYP');
    expect(fmtMoney(10.01, 'SYP', 157)).toBe('1,572 SYP'); // 1571.57 → never short
    expect(fmtMoney(0.1, 'SYP', 157)).toBe('16 SYP');
    expect(fmtMoney(5, 'SYP', 0)).toBe('$5.00'); // no rate: dollars
  });

  it('turns a typed amount back into USD, never more than typed', () => {
    expect(displayToUsd(1570, 'SYP', 157)).toBe(10);
    expect(displayToUsd(1000, 'SYP', 157)).toBe(6.36);
    expect(displayToUsd(12.345, 'USDT')).toBe(12.35);
  });

  it('uses each market\'s display currency, SYP only with a rate', () => {
    const s = settings();
    expect(sypRate(s)).toBe(157);
    expect(displayCurrency(s, SY)).toBe('SYP');
    expect(displayCurrency(s, GLOBAL)).toBe('USDT');
    expect(displayCurrency(settings({ syp_per_usd: 0 }), SY)).toBe('USD');
    expect(displayCurrency(s, { ...SY, display_currency: undefined })).toBe('USD');
    expect(moneyFor(s, SY)(20)).toBe('3,140 SYP');
    expect(moneyFor(s, GLOBAL)(20)).toBe('20.00 USDT');
  });
});

describe('ShamCash in SYP or USD', () => {
  it('offers the currencies the settings allow', () => {
    expect(shamcashCurrencies(settings({ currency: 'USD' }))).toEqual(['USD']);
    expect(shamcashCurrencies(settings({ currency: 'SYP' }))).toEqual(['SYP']);
    expect(shamcashCurrencies(settings({ currency: 'both' }))).toEqual(['SYP', 'USD']);
    expect(shamcashCurrencies(settings({ currency: 'both', syp_per_usd: 0 }))).toEqual(['USD']);
    expect(shamcashCurrencies(settings({ currency: 'SYP', syp_per_usd: 0 }))).toEqual(['USD']);
  });

  it('asks the customer only when there is a choice', () => {
    expect(methodVariants(settings({ currency: 'both' }), 'shamcash').map((v) => v.id)).toEqual(['SYP', 'USD']);
    expect(methodVariants(settings({ currency: 'SYP' }), 'shamcash')).toEqual([]);
    expect(shamcash.variants?.(settings({ currency: 'both' }))[0].label_ar).toContain('الليرة');
  });

  it('converts the gross amount: whole pounds rounded up, a multiple of 5 for GH-Cash', () => {
    const s = settings({ currency: 'both' });
    expect(shamcashAmount(s, 10)).toEqual({ amount: 1570, currency: 'SYP' });
    expect(shamcashAmount(s, 10, 'USD')).toEqual({ amount: 10, currency: 'USD' });
    expect(shamcashAmount(s, 10.01, 'SYP')).toEqual({ amount: 1572, currency: 'SYP' });
    expect(shamcashAmount(s, 10.01, 'SYP', true)).toEqual({ amount: 1575, currency: 'SYP' });
    expect(shamcashAmount(s, 10, 'EUR')).toEqual({ amount: 1570, currency: 'SYP' }); // unknown pick → default
  });

  it('is enabled without an account number only in GH-Cash mode', () => {
    expect(shamcash.isEnabled(settings({ account_number: '' }))).toBe(false);
    expect(shamcash.isEnabled(settings({ account_number: '', verify: 'ghcash' }))).toBe(true);
  });

  it('is polled only in GH-Cash mode', () => {
    expect(autoMethods(settings())).not.toContain('shamcash');
    expect(autoMethods(settings({ verify: 'ghcash' }))).toContain('shamcash');
  });
});

describe('GH-Cash invoices (sham.ghawi.app)', () => {
  const inv = (p: Partial<GhInvoice>): GhInvoice => ({
    id: 'inv1', status: 'paid', amount: 1575, currency: 'SYP', paidAmount: 1575, transactionId: 'T123', walletId: '7', walletAddress: null, ...p,
  });
  const exp = { amount: 1575, currency: 'SYP' };

  it('pays only the exact invoiced figure in its own currency', () => {
    expect(invoiceVerdict(inv({}), exp)).toEqual({ kind: 'paid', txId: 'T123' });
    expect(invoiceVerdict(inv({ status: 'pending' }), exp)).toEqual({ kind: 'pending' });
    expect(invoiceVerdict(inv({ status: 'expired' }), exp)).toEqual({ kind: 'expired' });
  });

  it('sends anything that does not add up to an admin', () => {
    expect(invoiceVerdict(inv({ paidAmount: 1500 }), exp)).toMatchObject({ kind: 'review', reason: 'short' });
    expect(invoiceVerdict(inv({ paidAmount: 2000 }), exp)).toMatchObject({ kind: 'review', reason: 'other_amount' });
    expect(invoiceVerdict(inv({ currency: 'USD' }), exp)).toMatchObject({ kind: 'review', reason: 'unreadable' });
    expect(invoiceVerdict(inv({ amount: 1580 }), exp)).toMatchObject({ kind: 'review', reason: 'unreadable' });
    expect(invoiceVerdict(inv({ paidAmount: null }), exp)).toMatchObject({ kind: 'review', reason: 'unreadable' });
  });

  it('reads GH-Cash JSON', () => {
    const i = toInvoice({ id: 'x', status: 'PAID', amount: '10.5', currency: 'usd', paid_amount: 10.5, transaction_id: 99, wallet_id: 3 });
    expect(i).toMatchObject({ id: 'x', status: 'paid', amount: 10.5, currency: 'USD', paidAmount: 10.5, transactionId: '99', walletId: '3' });
  });

  it('steps amounts so two open invoices never share one', () => {
    expect(amountSteps(1575, 'SYP', 2)).toEqual([1575, 1580, 1585]);
    expect(amountSteps(10, 'USD', 2)).toEqual([10, 10.01, 10.02]);
  });

  it('accepts only usable transaction numbers made after the top-up', () => {
    expect(cleanTxId('#12345')).toBe('12345');
    expect(cleanTxId(' 12 34 ')).toBeNull();
    expect(cleanTxId('<script>')).toBeNull();
    const created = '2026-12-14T10:00:00Z';
    expect(madeInTime({ atMs: Date.parse('2026-12-14T10:01:00Z') }, created)).toBe(true);
    expect(madeInTime({ atMs: Date.parse('2026-12-14T09:57:00Z') }, created)).toBe(true); // clock slack
    expect(madeInTime({ atMs: Date.parse('2026-12-14T09:00:00Z') }, created)).toBe(false);
    expect(madeInTime({ atMs: null }, created)).toBe(false);
  });
});

describe('Bybit UID transfers', () => {
  const created = '2026-12-14T10:00:00Z';
  const at = (min: number) => String(Date.parse(created) + min * 60_000);
  const rec = (p: Partial<BybitInternalDeposit>): BybitInternalDeposit => ({ id: '1', txID: 'TX1', coin: 'USDT', amount: '10.37', status: 2, createdTime: at(2), ...p });
  const dep = { pay_amount: 10.37, proof_text: null, created_at: created };

  it('matches the unique amount in USDT or USDC', () => {
    expect(matchInternalDeposit(dep, [rec({})], new Set(), { trustAmount: true })?.kind).toBe('paid');
    expect(matchInternalDeposit(dep, [rec({ coin: 'USDC' })], new Set(), { trustAmount: true })?.kind).toBe('paid');
    expect(matchInternalDeposit(dep, [rec({ coin: 'BTC' })], new Set(), { trustAmount: true })).toBeNull();
    expect(matchInternalDeposit(dep, [rec({})], new Set(), { trustAmount: false })).toBeNull();
  });

  it('ignores unfinished, old and already used transfers', () => {
    expect(matchInternalDeposit(dep, [rec({ status: 1 })], new Set(), { trustAmount: true })).toBeNull();
    expect(matchInternalDeposit(dep, [rec({ createdTime: at(-30) })], new Set(), { trustAmount: true })).toBeNull();
    expect(matchInternalDeposit(dep, [rec({})], new Set(['TX1']), { trustAmount: true })).toBeNull();
  });

  it('matches a pasted transaction id, short amounts are partial', () => {
    const m = matchInternalDeposit({ ...dep, proof_text: ' TX9 ' }, [rec({ txID: 'TX9', amount: '5' })], new Set(), { trustAmount: false });
    expect(m).toMatchObject({ kind: 'partial', received: 5 });
    expect(recordUsd({ coin: 'usdc', amount: '3.5' })).toBe(3.5);
  });

  it('signs timestamp + key + recv window + query', () => {
    expect(bybitSignPayload('1700000000000', 'KEY', 'a=1&b=2')).toBe('1700000000000KEY10000a=1&b=2');
  });

  it('is polled only with automatic confirmation', () => {
    const on = { ...DEFAULT_SETTINGS.payments.bybit_uid, enabled: true, uid: '123', verify: 'auto' as const };
    expect(autoMethods(settings({}, { bybit_uid: on }))).toContain('bybit_uid');
    expect(autoMethods(settings({}, { bybit_uid: { ...on, verify: 'manual' } }))).not.toContain('bybit_uid');
  });
});

describe('USDC', () => {
  it('Binance Pay ID counts USDC 1:1 like USDT', () => {
    const tx = (currency: string, amount = '7'): PayTransaction => ({ transactionId: '1', transactionTime: 0, amount, currency });
    expect(txAmountUsdt(tx('USDT'))).toBe(7);
    expect(txAmountUsdt(tx('USDC'))).toBe(7);
    expect(txAmountUsdt(tx('BNB'))).toBeNaN();
    expect(txAmountUsdt({ ...tx('BNB'), fundsDetail: [{ currency: 'USDC', amount: '4' }] })).toBe(4);
  });

  it('NOWPayments offers USDC networks', () => {
    const s = settings({}, { nowpayments: { ...DEFAULT_SETTINGS.payments.nowpayments, enabled: true, coins: ['usdttrc20', 'usdcbep20', 'usdcsol'] } });
    expect(methodVariants(s, 'nowpayments').map((v) => [v.id, v.label_en])).toEqual([
      ['usdttrc20', 'USDT · TRC20 (Tron)'], ['usdcbsc', 'USDC · BEP20 (BNB Smart Chain)'], ['usdcsol', 'USDC · Solana'],
    ]);
  });
});
