import type { Env } from '../env';
import type { MarketPrice, ProductRow, UserRow } from '../types';
import type { AppSettings, MarketConfig } from './settings';
import { getSecret, getSettings, peekSettings } from './settings';
import { applyRounding, fmtMoney, round2, type DisplayCurrency } from './money';

// Markets (docs/MARKETS.md): regions with their own bot, prices and payment methods.
// 'global' always exists and uses the main bot; with markets off everyone is in it.

export const DEFAULT_MARKET = 'global';
export const MARKET_SLUG = /^[a-z0-9][a-z0-9-]{0,19}$/;

const FALLBACK: MarketConfig = {
  slug: DEFAULT_MARKET, name_en: 'Global', name_ar: 'عالمي', bot_username: '', hosts: [],
  markup_percent: 0, markup_fixed: 0, payment_methods: [], default_lang: '', active: true,
};

/** All markets, 'global' first (added when missing). Only 'global' when markets are off. */
export function marketList(s: AppSettings): MarketConfig[] {
  const list = (s.markets?.list ?? []).filter((m) => m && MARKET_SLUG.test(m.slug));
  const global = list.find((m) => m.slug === DEFAULT_MARKET) ?? FALLBACK;
  if (!s.markets?.enabled) return [global];
  return [global, ...list.filter((m) => m.slug !== DEFAULT_MARKET)];
}

export function multiMarket(s: AppSettings): boolean {
  return marketList(s).length > 1;
}

/** The market config for a slug; unknown / off → 'global'. */
export function getMarket(s: AppSettings, slug: string | null | undefined): MarketConfig {
  const list = marketList(s);
  return list.find((m) => m.slug === (slug || DEFAULT_MARKET)) ?? list[0];
}

export function userMarket(s: AppSettings, user: Pick<UserRow, 'market'> | null | undefined): MarketConfig {
  return getMarket(s, user?.market);
}

/** A market served by the main bot: 'global', and markets set to use it instead of a bot of their own. */
export function usesMainBot(m: Pick<MarketConfig, 'slug' | 'main_bot'>): boolean {
  return m.slug === DEFAULT_MARKET || !!m.main_bot;
}

/** Regions a new customer of the main bot can pick from ('global' first); one = nothing to pick. */
export function regionChoices(s: AppSettings): MarketConfig[] {
  return marketList(s).filter((m) => usesMainBot(m) && (m.active !== false || m.slug === DEFAULT_MARKET));
}

export function needsRegionPick(s: AppSettings): boolean {
  return regionChoices(s).length > 1;
}

/**
 * The market an update is served in: the bot's own market, except that in the main bot a customer
 * of a market without its own bot shops in their market (its prices, currency, payment methods).
 */
export function marketOfUpdate(s: AppSettings, botMarket: string, userMarketSlug: string | null | undefined): MarketConfig {
  if (botMarket === DEFAULT_MARKET && userMarketSlug && userMarketSlug !== DEFAULT_MARKET) {
    const m = marketList(s).find((x) => x.slug === userMarketSlug);
    if (m && usesMainBot(m)) return m;
  }
  return getMarket(s, botMarket);
}

/** Website hostname → market (phase 3). Unknown hosts open 'global'. */
export function marketForHost(s: AppSettings, host: string): MarketConfig {
  const h = host.toLowerCase().replace(/:\d+$/, '');
  return marketList(s).find((m) => (m.hosts ?? []).some((x) => x.toLowerCase() === h)) ?? getMarket(s, DEFAULT_MARKET);
}

/** Is this deposit method allowed in the market? (empty list = all enabled methods) */
export function marketAllowsMethod(m: MarketConfig, method: string): boolean {
  return !m.payment_methods?.length || m.payment_methods.includes(method);
}

// ─────────────────────────────────────────────────────────────────────────────
// Showing money (the wallet is USD; each market shows it its own way)
// ─────────────────────────────────────────────────────────────────────────────

/** The store's rate: new Syrian pounds per 1 USD (Payments → ShamCash). 0 = not set. */
export function sypRate(s: AppSettings): number {
  const r = Number(s.payments?.shamcash?.syp_per_usd) || 0;
  return r > 0 && Number.isFinite(r) ? r : 0;
}

/** Display currency of a market; SYP needs a rate, else USD. */
export function displayCurrency(s: AppSettings, m: MarketConfig | null | undefined): DisplayCurrency {
  const c = m?.display_currency ?? 'USD';
  if (c === 'SYP' && !sypRate(s)) return 'USD';
  return c;
}

/** Formatter for amounts shown to a market's customers. */
export function moneyFor(s: AppSettings, m: MarketConfig | null | undefined): (usd: number | string | null | undefined) => string {
  const cur = displayCurrency(s, m);
  const rate = sypRate(s);
  return (usd) => fmtMoney(usd, cur, rate);
}

/** Formatter for messages to one customer (their market's currency). */
export function moneyForUser(s: AppSettings, user: Pick<UserRow, 'market'> | null | undefined): (usd: number | string | null | undefined) => string {
  return moneyFor(s, userMarket(s, user));
}

// ─────────────────────────────────────────────────────────────────────────────
// Prices
// ─────────────────────────────────────────────────────────────────────────────

export function marketPriceOf(product: Pick<ProductRow, 'market_prices'>, slug: string) {
  const v = product.market_prices?.[slug];
  return v && typeof v === 'object' ? v : null;
}

/** Not sold in this market: hidden there, or not listed in a market with its own catalog. */
export function hiddenInMarket(product: Pick<ProductRow, 'market_prices'>, m: MarketConfig | null | undefined): boolean {
  if (!m) return false;
  const mp = marketPriceOf(product, m.slug);
  if (mp?.hidden) return true;
  return !!m.own_catalog && !mp?.listed;
}

type MarketPrices = Record<string, MarketPrice>;

function tidy(next: MarketPrices, slug: string, cur: MarketPrice): MarketPrices {
  if (Object.keys(cur).length) next[slug] = cur;
  else delete next[slug];
  return next;
}

/** market_prices with a set price in this market (null or 0 = back to the market markup). */
export function withMarketPrice(mp: MarketPrices | null | undefined, slug: string, price: number | null): MarketPrices {
  const next = { ...(mp ?? {}) };
  const cur = { ...(next[slug] ?? {}) };
  if (price != null && isFinite(price) && price > 0) cur.price = round2(price);
  else delete cur.price;
  return tidy(next, slug, cur);
}

/** market_prices with the product sold (or not) in market m: listed in a market with its own catalog, else not hidden. */
export function withSoldIn(mp: MarketPrices | null | undefined, m: Pick<MarketConfig, 'slug' | 'own_catalog'>, on: boolean): MarketPrices {
  const next = { ...(mp ?? {}) };
  const cur = { ...(next[m.slug] ?? {}) };
  if (on) {
    delete cur.hidden;
    if (m.own_catalog) cur.listed = true;
  } else if (m.own_catalog) {
    delete cur.listed;
  } else {
    cur.hidden = true;
  }
  return tidy(next, m.slug, cur);
}

/**
 * The market a customer shops in at a bot or site of market `here`: their own market, or `here`
 * when they may use every market (UserRow.all_markets).
 */
export function shoppingMarket(s: AppSettings, user: Pick<UserRow, 'market' | 'all_markets'>, here: MarketConfig): MarketConfig {
  return user.all_markets && multiMarket(s) ? here : userMarket(s, user);
}

/**
 * The customer as seen inside one bot update or site request: a customer of every market gets the
 * market they are shopping in, so prices, payment methods, orders and top-ups follow it. Never saved.
 */
export function asShopper<T extends Pick<UserRow, 'market' | 'all_markets'>>(s: AppSettings, user: T, here: MarketConfig): T {
  const m = shoppingMarket(s, user, here);
  return m.slug === (user.market || DEFAULT_MARKET) ? user : { ...user, market: m.slug };
}

/**
 * The market price from the normal (global) price: a set price for this market wins,
 * else the market markup (% then fixed) with the store rounding. The set price never goes
 * below `floor` (cost + minimum margin) when the cost is known.
 */
export function applyMarketPrice(
  base: number | null,
  product: Pick<ProductRow, 'market_prices'>,
  m: MarketConfig | null | undefined,
  s: AppSettings,
  floor: number | null = null,
): number | null {
  if (!m) return base;
  const set = Number(marketPriceOf(product, m.slug)?.price);
  if (isFinite(set) && set > 0) return floor != null ? Math.max(set, floor) : set;
  if (base == null) return null;
  const pct = Number(m.markup_percent) || 0;
  const fixed = Number(m.markup_fixed) || 0;
  if (!pct && !fixed) return base;
  return applyRounding(round2(base * (1 + pct / 100) + fixed), s.pricing.rounding);
}

// ─────────────────────────────────────────────────────────────────────────────
// Bots
// ─────────────────────────────────────────────────────────────────────────────

/** Marks an Env whose TELEGRAM_BOT_TOKEN is already the right bot (inside a market's update). */
const MARKET_TAG = Symbol.for('boti.market');
type TaggedEnv = Env & { [MARKET_TAG]?: string; __baseToken?: string; __chatUser?: number };

/** The main ('global') bot token, also from inside a market Env. */
export function baseBotToken(env: Env): string {
  return (env as TaggedEnv).__baseToken ?? env.TELEGRAM_BOT_TOKEN;
}

export function marketBotSecretKey(slug: string): `market:${string}:bot_token` {
  if (!MARKET_SLUG.test(slug) || slug === DEFAULT_MARKET) throw new Error('Invalid market');
  return `market:${slug}:bot_token`;
}

/** Bot token of a market: 'global' = TELEGRAM_BOT_TOKEN, others = the encrypted secret. */
export async function marketBotToken(env: Env, slug: string): Promise<string | null> {
  if (!slug || slug === DEFAULT_MARKET) return baseBotToken(env);
  if (!MARKET_SLUG.test(slug)) return null;
  const s = peekSettings() ?? (await getSettings(env));
  if ((s.markets?.list ?? []).some((m) => m.slug === slug && m.main_bot)) return baseBotToken(env);
  return getSecret(env, marketBotSecretKey(slug));
}

/** Webhook secret_token for a market's bot, derived from TELEGRAM_WEBHOOK_SECRET (nothing extra to store). */
export async function marketWebhookSecret(env: Env, slug: string): Promise<string> {
  if (!slug || slug === DEFAULT_MARKET) return env.TELEGRAM_WEBHOOK_SECRET;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.TELEGRAM_WEBHOOK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`market:${slug}`));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * An Env whose TELEGRAM_BOT_TOKEN is a market's bot (inside an update of that bot).
 * `chatUser`: the customer of the update; sends to them always use this bot. Sends to anyone
 * else still go through the bot of that person's market (see botTokenFor).
 */
export function marketEnv(env: Env, slug: string, token: string, chatUser?: number): Env {
  const out = { ...env, TELEGRAM_BOT_TOKEN: token, __baseToken: baseBotToken(env), __chatUser: chatUser } as TaggedEnv;
  out[MARKET_TAG] = slug;
  return out;
}

/** The customer whose update this market Env serves (see marketEnv). */
export function envChatUser(env: Env): number | null {
  return (env as TaggedEnv).__chatUser ?? null;
}

/** The market an Env is bound to, or null for the plain (main bot) Env. */
export function envMarket(env: Env): string | null {
  return (env as TaggedEnv)[MARKET_TAG] ?? null;
}

/** "Open the Syria bot" link for a market (null when its bot username is not set). */
export function marketBotLink(s: AppSettings, m: MarketConfig, start?: string): string | null {
  const main = getMarket(s, DEFAULT_MARKET).bot_username || s.brand.bot_username;
  const u = ((usesMainBot(m) ? main : m.bot_username) ?? '').replace(/^@/, '').trim();
  if (!/^\w{4,40}$/.test(u)) return null;
  return `https://t.me/${u}${start ? `?start=${encodeURIComponent(start)}` : ''}`;
}
