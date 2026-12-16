import { afterEach, describe, expect, it, vi } from 'vitest';

// settings + db are mocked so the bot-token routing can be tested without a database
const state = vi.hoisted(() => ({ settings: null as unknown, userMarket: 'global', secrets: {} as Record<string, string> }));
vi.mock('../src/lib/settings', async (orig) => {
  const real = await orig<typeof import('../src/lib/settings')>();
  return {
    ...real,
    getSettings: vi.fn(async () => state.settings ?? real.DEFAULT_SETTINGS),
    peekSettings: vi.fn(() => null),
    getSecret: vi.fn(async (_env: unknown, key: string) => state.secrets[key] ?? null),
  };
});
vi.mock('../src/lib/db', async (orig) => {
  const real = await orig<typeof import('../src/lib/db')>();
  const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: { market: state.userMarket }, error: null }) };
  return { ...real, db: () => ({ from: () => chain }) };
});

import { DEFAULT_SETTINGS, type AppSettings, type MarketConfig } from '../src/lib/settings';
import {
  applyMarketPrice, asShopper, getMarket, hiddenInMarket, marketAllowsMethod, marketBotLink, marketBotToken, marketEnv, marketForHost, marketList, marketOfUpdate, marketWebhookSecret, multiMarket,
  needsRegionPick, regionChoices, shoppingMarket, userMarket, withMarketPrice, withSoldIn,
} from '../src/lib/markets';
import { nameArt } from '../store/src/lib/nameArt';
import { packLabel } from '../store/src/lib/packName';
import { botUsernameOf } from '../src/web/hosts';
import { applyRounding } from '../src/lib/money';
import { buildOption, priceProduct } from '../src/services/pricing';
import { enabledGateways } from '../src/payments';
import { botTokenFor, rememberUserMarket } from '../src/lib/telegram';
import type { Env } from '../src/env';
import type { ProductRow, ProductSourceRow, ProviderProductRow, ProviderRow } from '../src/types';

const SY: MarketConfig = {
  slug: 'sy', name_en: 'Syria', name_ar: 'سوريا', bot_username: 'plus_sy_bot', hosts: ['sy.plustorex.store'],
  markup_percent: 15, markup_fixed: 0, payment_methods: ['shamcash', 'binance_id'], default_lang: 'ar', active: true,
};
const GLOBAL = { ...DEFAULT_SETTINGS.markets.list[0], hosts: ['plustorex.store'], payment_methods: ['binance_id', 'nowpayments'] };

function settings(enabled = true): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    markets: { enabled, list: [GLOBAL, SY] },
    payments: {
      ...DEFAULT_SETTINGS.payments,
      shamcash: { ...DEFAULT_SETTINGS.payments.shamcash, enabled: true, account_number: '123', syp_per_usd: 157 },
      binance_id: { ...DEFAULT_SETTINGS.payments.binance_id, enabled: true, pay_id: '42' },
      nowpayments: { ...DEFAULT_SETTINGS.payments.nowpayments, enabled: true },
    },
  } as AppSettings;
}

const env = { TELEGRAM_BOT_TOKEN: 'MAIN', TELEGRAM_WEBHOOK_SECRET: 'whsec', SUPABASE_URL: 'x', SUPABASE_SERVICE_ROLE_KEY: 'y' } as unknown as Env;

afterEach(() => {
  state.settings = null;
  state.userMarket = 'global';
  state.secrets = {};
});

describe('market config', () => {
  it('is one global market when off', () => {
    const s = settings(false);
    expect(marketList(s).map((m) => m.slug)).toEqual(['global']);
    expect(multiMarket(s)).toBe(false);
    expect(userMarket(s, { market: 'sy' }).slug).toBe('global');
  });

  it('resolves markets, hosts and payment methods when on', () => {
    const s = settings();
    expect(marketList(s).map((m) => m.slug)).toEqual(['global', 'sy']);
    expect(getMarket(s, 'sy').name_en).toBe('Syria');
    expect(getMarket(s, 'nope').slug).toBe('global');
    expect(marketForHost(s, 'SY.plustorex.store:443').slug).toBe('sy');
    expect(marketForHost(s, 'plustorex.store').slug).toBe('global');
    expect(marketForHost(s, 'unknown.example').slug).toBe('global');
    expect(marketAllowsMethod(SY, 'shamcash')).toBe(true);
    expect(marketAllowsMethod(GLOBAL, 'shamcash')).toBe(false);
    expect(marketAllowsMethod({ ...SY, payment_methods: [] }, 'anything')).toBe(true);
  });

  it('shows only the market\'s payment methods', () => {
    const s = settings();
    expect(enabledGateways(s, SY).map((g) => g.method)).toEqual(['binance_id', 'shamcash']);
    expect(enabledGateways(s, getMarket(s, 'global')).map((g) => g.method)).toEqual(['binance_id', 'nowpayments']);
    expect(enabledGateways(s).length).toBe(3);
  });

  it('derives a separate webhook secret per market bot', async () => {
    expect(await marketWebhookSecret(env, 'global')).toBe('whsec');
    const sy = await marketWebhookSecret(env, 'sy');
    expect(sy).toMatch(/^[0-9a-f]{64}$/);
    expect(sy).toBe(await marketWebhookSecret(env, 'sy'));
    expect(sy).not.toBe(await marketWebhookSecret(env, 'eg'));
  });
});

describe('market prices', () => {
  const s = settings();
  const product = {
    id: 'prod', pricing_mode: 'markup', markup_percent: null, markup_fixed: null, manual_price: null, base_cost: null,
    compare_at_price: null, sale_percent: 0, routing: 'priority', fulfillment: 'auto', qty_discounts: [], is_active: true, market_prices: {},
  } as unknown as ProductRow;
  const prov = { id: 'pv', enabled: true, rate_limited_until: null } as unknown as ProviderRow;
  const pp = { id: 'a', provider_id: 'pv', cost: 10, stock: 5, is_available: true, is_removed: false, requirements: {} } as unknown as ProviderProductRow;
  const src = { id: 'a', product_id: 'prod', kind: 'provider', provider_product_id: 'a', priority: 0, is_enabled: true } as ProductSourceRow;
  const opts = (p: ProductRow) => [buildOption(src, pp, prov, 0, p)];

  it('global is the normal price, Syria adds its markup', () => {
    const global = priceProduct(product, opts(product), s, null, { market: getMarket(s, 'global') });
    const sy = priceProduct(product, opts(product), s, null, { market: SY });
    expect(global.unitPrice).toBe(12);
    expect(sy.unitPrice).toBe(applyRounding(13.8, s.pricing.rounding));
    expect(sy.unitPrice!).toBeGreaterThan(global.unitPrice!);
  });

  it('a set market price wins, but never below cost + minimum margin', () => {
    const set = { ...product, market_prices: { sy: { price: 14.5 } } } as ProductRow;
    expect(priceProduct(set, opts(set), s, null, { market: SY }).unitPrice).toBe(14.5);
    expect(priceProduct(set, opts(set), s, null, { market: getMarket(s, 'global') }).unitPrice).toBe(12);
    const low = { ...product, market_prices: { sy: { price: 1 } } } as ProductRow;
    expect(priceProduct(low, opts(low), s, null, { market: SY }).unitPrice).toBe(10.5); // cost 10 + 5% minimum margin
  });

  it('a product hidden in a market is not sold there', () => {
    const hidden = { ...product, market_prices: { sy: { hidden: true } } } as ProductRow;
    const sy = priceProduct(hidden, opts(hidden), s, null, { market: SY });
    expect(sy.hiddenInMarket).toBe(true);
    expect(sy.soldOut).toBe(true);
    expect(priceProduct(hidden, opts(hidden), s, null, { market: getMarket(s, 'global') }).soldOut).toBe(false);
  });

  it('applyMarketPrice keeps the base without a market or markup', () => {
    expect(applyMarketPrice(12, product, null, s)).toBe(12);
    expect(applyMarketPrice(12, product, { ...SY, markup_percent: 0 }, s)).toBe(12);
    expect(applyMarketPrice(null, product, SY, s)).toBeNull();
  });
});

describe('bot routing', () => {
  it('answers the customer of an update through the bot that received it', async () => {
    const syEnv = marketEnv(env, 'sy', 'SYTOKEN', 777);
    expect(await botTokenFor(syEnv, 777)).toBe('SYTOKEN');
    expect(await botTokenFor(syEnv, -100123)).toBe('MAIN'); // groups: the main bot
  });

  it('reaches other customers through their own market bot', async () => {
    state.settings = settings();
    state.secrets['market:sy:bot_token'] = 'SYTOKEN';
    state.userMarket = 'sy';
    expect(await botTokenFor(env, 5001)).toBe('SYTOKEN');
    rememberUserMarket(5002, 'global');
    expect(await botTokenFor(env, 5002)).toBe('MAIN');
    // from inside the Syria bot, a global admin is still reached through the main bot
    expect(await botTokenFor(marketEnv(env, 'sy', 'SYTOKEN', 777), 5002)).toBe('MAIN');
  });

  it('calls without a chat (getMe, setWebhook, commands) go to the Env\'s own bot', async () => {
    // a Syria Env must never reach the main bot here: setWebhook would take the main bot away from Global
    expect(await botTokenFor(marketEnv(env, 'sy', 'SYTOKEN'), undefined)).toBe('SYTOKEN');
    expect(await botTokenFor(marketEnv(env, 'sy', 'SYTOKEN', 777), null)).toBe('SYTOKEN');
    expect(await botTokenFor(env, undefined)).toBe('MAIN');
    // channels by @username still go through the main bot
    expect(await botTokenFor(marketEnv(env, 'sy', 'SYTOKEN'), '@plusstorex')).toBe('MAIN');
  });

  it('uses the main bot when markets are off', async () => {
    state.settings = settings(false);
    state.userMarket = 'sy';
    expect(await botTokenFor(env, 6001)).toBe('MAIN');
  });
});

describe('a market on the main bot', () => {
  const shared = (): AppSettings => {
    const base = settings();
    return { ...base, brand: { ...base.brand, bot_username: 'PlusStoreXbot' }, markets: { enabled: true, list: [GLOBAL, { ...SY, main_bot: true }] } } as AppSettings;
  };

  it('asks new customers of the main bot for their region', () => {
    expect(needsRegionPick(settings())).toBe(false); // Syria has its own bot
    expect(regionChoices(shared()).map((m) => m.slug)).toEqual(['global', 'sy']);
    expect(needsRegionPick(shared())).toBe(true);
    expect(needsRegionPick({ ...shared(), markets: { enabled: true, list: [GLOBAL, { ...SY, main_bot: true, active: false }] } } as AppSettings)).toBe(false);
    expect(needsRegionPick({ ...shared(), markets: { ...shared().markets, enabled: false } } as AppSettings)).toBe(false);
  });

  it('serves a Syria customer in the main bot at Syria prices', () => {
    expect(marketOfUpdate(shared(), 'global', 'sy').slug).toBe('sy');
    expect(marketOfUpdate(shared(), 'global', 'global').slug).toBe('global');
    expect(marketOfUpdate(settings(), 'global', 'sy').slug).toBe('global'); // own bot: sent to it instead
  });

  it('uses the main bot for sends, links and the website sign-in', async () => {
    state.settings = shared();
    state.secrets['market:sy:bot_token'] = 'OLD_SY';
    expect(await marketBotToken(env, 'sy')).toBe('MAIN');
    state.userMarket = 'sy';
    expect(await botTokenFor(env, 7001)).toBe('MAIN');
    const sy = getMarket(shared(), 'sy');
    expect(marketBotLink(shared(), sy)).toBe('https://t.me/PlusStoreXbot');
    expect(botUsernameOf(shared(), sy)).toBe('PlusStoreXbot');
  });
});

describe('own catalog and every-market customers', () => {
  const own = { ...SY, own_catalog: true };
  const p = (mp?: ProductRow['market_prices']) => ({ market_prices: mp ?? null }) as unknown as ProductRow;

  it('a market with its own catalog sells only the products listed for it', () => {
    expect(hiddenInMarket(p(), own)).toBe(true);
    expect(hiddenInMarket(p({ sy: { listed: true } }), own)).toBe(false);
    expect(hiddenInMarket(p({ sy: { listed: true, hidden: true } }), own)).toBe(true);
    expect(hiddenInMarket(p({ sy: { price: 9 } }), own)).toBe(true);
    // other markets are unchanged: everything shows unless hidden there
    expect(hiddenInMarket(p({ sy: { listed: true } }), GLOBAL)).toBe(false);
    expect(hiddenInMarket(p({ global: { hidden: true } }), GLOBAL)).toBe(true);
    expect(hiddenInMarket(p(), SY)).toBe(false);
    expect(hiddenInMarket(p(), null)).toBe(false);
  });

  it('an every-market customer shops in the market they are in; others stay in their own', () => {
    const s = settings();
    const sy = getMarket(s, 'sy');
    const global = getMarket(s, 'global');
    expect(shoppingMarket(s, { market: 'global', all_markets: true }, sy).slug).toBe('sy');
    expect(shoppingMarket(s, { market: 'sy', all_markets: true }, global).slug).toBe('global');
    expect(shoppingMarket(s, { market: 'global', all_markets: false }, sy).slug).toBe('global');
    expect(shoppingMarket(s, { market: 'sy' }, global).slug).toBe('sy');
    // markets off: always Global
    expect(shoppingMarket(settings(false), { market: 'sy', all_markets: true }, sy).slug).toBe('global');
  });

  it('asShopper swaps in the shopping market and keeps the row when nothing changes', () => {
    const s = settings();
    const u = { id: 1, market: 'global', all_markets: true };
    expect(asShopper(s, u, getMarket(s, 'sy'))).toEqual({ id: 1, market: 'sy', all_markets: true });
    expect(asShopper(s, u, getMarket(s, 'global'))).toBe(u);
    const plain = { id: 2, market: 'sy', all_markets: false };
    expect(asShopper(s, plain, getMarket(s, 'global'))).toBe(plain);
  });
});

describe('name pictures', () => {
  it('skips the Arabic article in the tile letter', () => {
    expect(nameArt('التعليم').initial).toBe('ت');
    expect(nameArt('البطاقات الرقمية').initial).toBe('ب');
    expect(nameArt('ألعاب').initial).toBe('أ');
    expect(nameArt('ChatGPT Plus').initial).toBe('C');
  });
});

describe('package labels on a product page', () => {
  it('drop the product name the title already shows', () => {
    expect(packLabel('3 أشهر · YouTube Premium', 'YouTube Premium')).toBe('3 أشهر');
    expect(packLabel('CapCut Pro · 1 month', 'CapCut Pro')).toBe('1 month');
    expect(packLabel('Gemini Plus - 12 months', 'gemini plus')).toBe('12 months');
    expect(packLabel('Netflix Premium 1 Month (4K)', 'Netflix Premium')).toBe('1 Month (4K)');
  });
  it('keep the whole name when nothing else is left or it does not contain the product', () => {
    expect(packLabel('YouTube Premium', 'YouTube Premium')).toBe('YouTube Premium');
    expect(packLabel('Family plan', 'YouTube Premium')).toBe('Family plan');
    expect(packLabel('C++ Course (Udemy) · 1 year', 'C++ Course (Udemy)')).toBe('1 year');
    expect(packLabel('1 month', null)).toBe('1 month');
  });
});

describe('my store page: per-market price and listing', () => {
  it('sets and clears a market price without touching other markets', () => {
    const mp = { global: { hidden: true } };
    expect(withMarketPrice(mp, 'sy', 20)).toEqual({ global: { hidden: true }, sy: { price: 20 } });
    expect(withMarketPrice({ sy: { price: 20, listed: true } }, 'sy', null)).toEqual({ sy: { listed: true } });
    expect(withMarketPrice({ sy: { price: 20 } }, 'sy', 0)).toEqual({});
    expect(withMarketPrice(null, 'sy', 40.999)).toEqual({ sy: { price: 41 } });
    expect(mp).toEqual({ global: { hidden: true } });
  });

  it('lists in an own-catalog market and hides elsewhere', () => {
    const sy = { slug: 'sy', own_catalog: true };
    const global = { slug: 'global', own_catalog: false };
    expect(withSoldIn(null, sy, true)).toEqual({ sy: { listed: true } });
    expect(withSoldIn({ sy: { listed: true, price: 5 } }, sy, false)).toEqual({ sy: { price: 5 } });
    expect(withSoldIn({ sy: { hidden: true } }, sy, true)).toEqual({ sy: { listed: true } });
    expect(withSoldIn(null, global, false)).toEqual({ global: { hidden: true } });
    expect(withSoldIn({ global: { hidden: true } }, global, true)).toEqual({});
  });
});
