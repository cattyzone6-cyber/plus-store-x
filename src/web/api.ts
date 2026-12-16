import { Hono, type Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import type { AppCtx, Env } from '../env';
import type { CategoryRow, DepositMethod, DepositRow, Lang, OrderRow, ProductGroupRow, ProductRow, UserRow } from '../types';
import { getSettings, type AppSettings, type MarketConfig } from '../lib/settings';
import { db, must } from '../lib/db';
import { DEFAULT_MARKET, asShopper, displayCurrency, getMarket, marketBotToken, moneyFor, shoppingMarket, sypRate, userMarket, usesMainBot } from '../lib/markets';
import { displayToUsd, round2 } from '../lib/money';
import { pick, t } from '../lib/i18n';
import {
  getCategory, getGroupView, getProductView, listCategories, listCategoryEntries, orderPacks, viewProducts,
  type GroupView, type ProductView,
} from '../services/catalog';
import { searchCatalog } from '../services/search';
import { fixedQuantity, quote, requiredInputs } from '../services/pricing';
import { cancelPendingOrder, createOrder, getOrderByCode, OrderError, payOrderWithWallet } from '../services/orders';
import {
  attachProof, cancelDeposit, checkDeposit, createDeposit, DepositError, depositErrorText, getDeposit, listUserDeposits,
} from '../services/deposits';
import { getOrCreateUser, getUser, langFromCode, setUserLang } from '../services/users';
import { enabledGateways, getGateway, methodVariants } from '../payments';
import { methodName } from '../payments/custom';
import { patchDeposit } from '../payments/util';
import { botUsernameOf, cleanHost, homeSiteFor, marketSiteUrl, storeHosts, storeMarketForHost } from './hosts';
import {
  endSession, LANG_COOKIE, peekPending, sessionUser, setPending, startSession, takePending, verifyTelegramLogin,
} from './session';
import {
  AuthError, authUserFromToken, createLink, customerForAuth, emailRecover, emailResend, emailSignIn, emailSignUp,
  LINK_PREFIX, LINK_TTL_S, normEmail, pollLink, setPassword, validEmail, validPassword,
} from './accounts';
import { isWebOnlyId } from '../lib/telegram';
import { isPolicySlug, policyBody, policyTitle } from './policies';

// JSON API of the store website (the React app in store/). Mounted at /api/store on every
// host, but it only answers on a store host (a market's site): the host decides the market
// for visitors, a signed-in customer always shops in their own market (docs/WEBSITE.md).

type Vars = { s: AppSettings; market: MarketConfig; user: UserRow | null; lang: Lang };
type HonoEnv = { Bindings: Env; Variables: Vars };
type C = Context<HonoEnv>;

export const storeApi = new Hono<HonoEnv>();

const appCtx = (c: C): AppCtx => ({ env: c.env, waitUntil: (p) => c.executionCtx.waitUntil(p) });

function fail(c: C, status: 400 | 401 | 403 | 404 | 409 | 429 | 503, error: string, message?: string, extra: Record<string, unknown> = {}) {
  return c.json({ ok: false, error, message: message ?? error, ...extra }, status);
}

/** A bot text as plain text for the website (no Telegram HTML, no custom emoji). */
export function plainText(html: string): string {
  return html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();
}

/** Telegram HTML (payment instructions) → the small HTML subset the website renders (sanitised again there). */
export function webHtml(html: string): string {
  return html
    .replace(/<tg-emoji[^>]*>([\s\S]*?)<\/tg-emoji>/g, '$1')
    .replace(/<tg-spoiler>([\s\S]*?)<\/tg-spoiler>/g, '$1')
    .replace(/<blockquote[^>]*>/g, '<blockquote>')
    .replace(/\n/g, '<br>');
}

function text(c: C, key: string, vars: Record<string, unknown> = {}): string {
  return plainText(t(c.get('s'), c.get('lang'), key, vars));
}

/** A text, or `fallback` when the dictionary has no such key. */
function textOr(c: C, key: string, fallback: string): string {
  const v = t(c.get('s'), c.get('lang'), key);
  return v === key ? fallback : plainText(v);
}

function errorMessage(c: C, e: unknown): { code: string; message: string } {
  if (e instanceof DepositError) return { code: e.code, message: plainText(depositErrorText(c.get('s'), c.get('lang'), e)) };
  const code = e instanceof OrderError ? e.code : e instanceof Error && /^[A-Z_]+$/.test(e.message) ? e.message : 'GENERIC';
  const key = `err_${code}`;
  const msg = t(c.get('s'), c.get('lang'), key);
  if (code === 'GENERIC' || msg === key) console.error('store api error', e);
  return { code, message: plainText(msg === key ? t(c.get('s'), c.get('lang'), 'err_generic') : msg) };
}

const loc = (row: object, field: string, lang: Lang) => pick(row as Record<string, unknown>, field, lang);
const httpUrl = (u: string | null | undefined): string | null => (u && /^https:\/\//i.test(u.trim()) ? u.trim() : null);

// ─────────────────────────────────────────────────────────────────────────────
// Host + session + language for every request
// ─────────────────────────────────────────────────────────────────────────────

storeApi.use('*', async (c, next) => {
  const s = await getSettings(c.env);
  const host = new URL(c.req.url).hostname;
  const siteMarket = storeMarketForHost(s, host);
  if (!siteMarket) return fail(c, 404, 'NOT_A_STORE', 'This address is not a store site');

  // writes: JSON only, from one of the store sites (no cross-site form posts)
  if (c.req.method !== 'GET') {
    const ct = c.req.header('content-type') ?? '';
    const origin = c.req.header('origin');
    const hosts = storeHosts(s);
    let originHost = '';
    try {
      originHost = origin ? cleanHost(new URL(origin).hostname) : '';
    } catch {
      originHost = '';
    }
    if (!ct.includes('application/json') || !originHost || !hosts.includes(originHost)) return fail(c, 403, 'BAD_ORIGIN');
  }

  const user = await sessionUser(c as unknown as Context<{ Bindings: Env }>);
  // a customer shops in their own market, or in this site's when they may use every market
  const market = user ? shoppingMarket(s, user, siteMarket) : siteMarket;
  const cookieLang = getCookie(c, LANG_COOKIE);
  const lang: Lang = user?.lang ?? (cookieLang === 'ar' || cookieLang === 'en' ? cookieLang
    : (siteMarket.default_lang || langFromCode(c.req.header('accept-language')?.slice(0, 2), s.bot.default_lang)) as Lang);
  c.set('s', s);
  c.set('market', market);
  c.set('user', user ? asShopper(s, user, siteMarket) : null);
  c.set('lang', lang);
  await next();
});

/** Signed-in customer on the right site, or an error response. */
function needUser(c: C): UserRow | Response {
  const user = c.get('user');
  if (!user) return fail(c, 401, 'SIGN_IN', text(c, 'web_sign_in_needed'));
  const here = storeMarketForHost(c.get('s'), new URL(c.req.url).hostname);
  const mine = userMarket(c.get('s'), user);
  if (here && here.slug !== mine.slug) {
    const home = homeSiteFor(c.get('s'), user);
    return fail(c, 409, 'WRONG_MARKET', text(c, 'web_wrong_market', { market: loc(mine, 'name', c.get('lang')) }), { redirect: home });
  }
  return user;
}

function moneyOf(c: C) {
  return moneyFor(c.get('s'), c.get('market'));
}

// ─────────────────────────────────────────────────────────────────────────────
// Boot: everything the app needs to draw the frame
// ─────────────────────────────────────────────────────────────────────────────

storeApi.get('/boot', async (c) => {
  const s = c.get('s');
  const lang = c.get('lang');
  const user = c.get('user');
  const market = c.get('market');
  const here = storeMarketForHost(s, new URL(c.req.url).hostname)!;
  const home = user ? homeSiteFor(s, user) : null;
  const wrongSite = !!(user && here.slug !== market.slug && home);
  const pending = user ? null : await peekPending(c as unknown as Context<{ Bindings: Env }>);
  // the region is picked only on the main (global) site; a market's own site is that region
  const sitesWithStore = here.slug === DEFAULT_MARKET ? regionSites(s) : [];
  return c.json({
    ok: true,
    lang,
    brand: {
      name: s.brand.name,
      tagline: lang === 'ar' ? s.brand.tagline_ar || s.brand.tagline_en : s.brand.tagline_en || s.brand.tagline_ar,
      logo: httpUrl(s.brand.logo_url) ?? '/assets/logo.jpg',
      accent: /^#[0-9a-f]{6}$/i.test(s.landing.accent_color) ? s.landing.accent_color : '#F5B301',
      support: s.brand.support_username ? `https://t.me/${s.brand.support_username.replace(/^@/, '')}` : null,
      channel: httpUrl(s.brand.channel_url),
      // the bot landing page is the main bot's: a market with its own bot links to that bot instead
      landing: usesMainBot(here) ? httpUrl(s.website.landing_url) : null,
    },
    // the store's own words from admin → Settings → Landing page (also on the bot landing page)
    hero: {
      title: (lang === 'ar' ? s.landing.title_ar || s.landing.title_en : s.landing.title_en || s.landing.title_ar) || null,
      subtitle: (lang === 'ar' ? s.landing.subtitle_ar || s.landing.subtitle_en : s.landing.subtitle_en || s.landing.subtitle_ar) || null,
      features: (s.landing.features ?? []).map((f) => ({ icon: f.icon || '', title: (lang === 'ar' ? f.title_ar || f.title_en : f.title_en || f.title_ar) || '' }))
        .filter((f) => f.title).slice(0, 4),
    },
    market: {
      slug: market.slug,
      name: loc(market, 'name', lang),
      currency: displayCurrency(s, market),
      rate: sypRate(s),
      bot: botUsernameOf(s, market) || null,
    },
    /** the bot whose sign-in widget works on this site (BotFather → /setdomain) */
    login_bot: botUsernameOf(s, here) || null,
    /** regions offered at sign-up: Global + every market with a site */
    regions: sitesWithStore.length > 1
      ? sitesWithStore.map((m) => ({ slug: m.slug, name: loc(m, 'name', lang), url: marketSiteUrl(m) }))
      : [],
    redirect: wrongSite ? home : null,
    signup_pending: pending ? { first_name: pending.first_name ?? '', username: pending.username ?? '' } : null,
    maintenance: !!s.bot.maintenance_mode,
    user: user ? {
      id: user.id,
      name: [user.first_name, user.last_name].filter(Boolean).join(' ') || (user.username ? `@${user.username}` : String(user.id)),
      username: user.username,
      email: user.email ?? null,
      /** false: an email-only account that can connect Telegram */
      telegram: !isWebOnlyId(user.id),
      balance: Number(user.balance),
      balance_label: moneyFor(s, market)(user.balance),
    } : null,
  });
});

storeApi.post('/lang', async (c) => {
  const body = await c.req.json().catch(() => ({})) as { lang?: string };
  const lang: Lang = body.lang === 'ar' ? 'ar' : 'en';
  setCookie(c, LANG_COOKIE, lang, { path: '/', secure: true, sameSite: 'Lax', maxAge: 365 * 86400 });
  const user = c.get('user');
  if (user) await setUserLang(c.env, user.id, lang);
  return c.json({ ok: true, lang });
});

// ─────────────────────────────────────────────────────────────────────────────
// Sign-in (Telegram Login Widget) and the region choice of a first sign-in
// ─────────────────────────────────────────────────────────────────────────────

/** Markets with a site of their own, offered as regions at a first sign-in on the main site. */
function regionSites(s: AppSettings): MarketConfig[] {
  return s.markets.enabled ? (s.markets.list ?? []).filter((m) => m.active !== false && marketSiteUrl(m)) : [];
}

storeApi.post('/auth/telegram', async (c) => {
  const s = c.get('s');
  const here = storeMarketForHost(s, new URL(c.req.url).hostname)!;
  const token = await marketBotToken(c.env, here.slug);
  if (!token) return fail(c, 503, 'LOGIN_UNAVAILABLE', text(c, 'web_login_unavailable'));
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  const login = body ? await verifyTelegramLogin(body, token) : null;
  if (!login) return fail(c, 401, 'LOGIN_INVALID', text(c, 'web_login_invalid'));

  const existing = await getUser(c.env, login.id);
  const cc = c as unknown as Context<{ Bindings: Env }>;
  if (existing) {
    if (existing.is_banned) return fail(c, 403, 'BANNED', text(c, 'web_banned'));
    await startSession(cc, s, existing.id);
    const home = homeSiteFor(s, existing);
    return c.json({ ok: true, status: 'signed_in', redirect: home && userMarket(s, existing).slug !== here.slug ? home : null });
  }
  // a new customer: one region choice on the main site when there is more than one site;
  // a market's own site (e.g. sy.…) signs them straight into that market
  if (here.slug === DEFAULT_MARKET && regionSites(s).length > 1) {
    await setPending(cc, s, login);
    return c.json({ ok: true, status: 'choose_region' });
  }
  const { user } = await getOrCreateUser(c.env, login, (here.default_lang || s.bot.default_lang) as Lang, here.slug);
  await startSession(cc, s, user.id);
  return c.json({ ok: true, status: 'signed_in', redirect: null });
});

storeApi.post('/auth/region', async (c) => {
  const s = c.get('s');
  const body = await c.req.json().catch(() => ({})) as { market?: string };
  const market = getMarket(s, String(body.market ?? ''));
  if (market.slug !== String(body.market ?? '') || market.active === false) return fail(c, 400, 'BAD_REGION');
  const cc = c as unknown as Context<{ Bindings: Env }>;
  const login = await takePending(cc, s);
  if (!login) return fail(c, 401, 'LOGIN_EXPIRED', text(c, 'web_login_expired'));
  // an account made meanwhile (e.g. through the bot) keeps its own market
  const { user } = await getOrCreateUser(c.env, login, (market.default_lang || s.bot.default_lang) as Lang, market.slug);
  await startSession(cc, s, user.id);
  const here = storeMarketForHost(s, new URL(c.req.url).hostname);
  const home = homeSiteFor(s, user);
  return c.json({ ok: true, redirect: home && userMarket(s, user).slug !== here?.slug ? home : null });
});

storeApi.post('/auth/logout', async (c) => {
  await endSession(c as unknown as Context<{ Bindings: Env }>, c.get('s'));
  return c.json({ ok: true });
});

// ─────────────────────────────────────────────────────────────────────────────
// Email sign-up / sign-in (Supabase Auth) — src/web/accounts.ts
// ─────────────────────────────────────────────────────────────────────────────

const authFail = (c: C, e: unknown) => {
  if (e instanceof AuthError) {
    const status = e.status === 429 ? 429 : e.status === 503 ? 503 : 400;
    return fail(c, status, e.code, textOr(c, `web_${e.code.toLowerCase()}`, text(c, 'web_auth_failed')));
  }
  throw e;
};

/** Where email links land: this site's /auth/callback. */
const callbackUrl = (c: C) => `https://${cleanHost(new URL(c.req.url).hostname)}/auth/callback`;

/** Sign the browser in as `user` (email login) and say where to go. */
async function signInAs(c: C, user: UserRow) {
  if (user.is_banned) return fail(c, 403, 'BANNED', text(c, 'web_banned'));
  await startSession(c as unknown as Context<{ Bindings: Env }>, c.get('s'), user.id);
  const here = storeMarketForHost(c.get('s'), new URL(c.req.url).hostname);
  const home = homeSiteFor(c.get('s'), user);
  return c.json({ ok: true, status: 'signed_in', redirect: home && userMarket(c.get('s'), user).slug !== here?.slug ? home : null });
}

const newCustomerMarket = (c: C) => storeMarketForHost(c.get('s'), new URL(c.req.url).hostname)!.slug;

storeApi.post('/auth/email/signup', async (c) => {
  const body = await c.req.json().catch(() => ({})) as { email?: string; password?: string; name?: string };
  const email = normEmail(body.email);
  if (!validEmail(email)) return fail(c, 400, 'AUTH_BAD_EMAIL', text(c, 'web_auth_bad_email'));
  if (!validPassword(body.password)) return fail(c, 400, 'AUTH_WEAK_PASSWORD', text(c, 'web_auth_weak_password'));
  try {
    const res = await emailSignUp(c.env, email, body.password, String(body.name ?? '').trim().slice(0, 64), callbackUrl(c));
    if (res.confirm || !res.user) return c.json({ ok: true, status: 'confirm_email' });
    return signInAs(c, await customerForAuth(c.env, res.user, c.get('lang'), newCustomerMarket(c)));
  } catch (e) {
    return authFail(c, e);
  }
});

storeApi.post('/auth/email/signin', async (c) => {
  const body = await c.req.json().catch(() => ({})) as { email?: string; password?: string };
  const email = normEmail(body.email);
  if (!validEmail(email) || typeof body.password !== 'string' || !body.password) return fail(c, 400, 'AUTH_BAD_LOGIN', text(c, 'web_auth_bad_login'));
  try {
    const auth = await emailSignIn(c.env, email, body.password.slice(0, 200));
    return signInAs(c, await customerForAuth(c.env, auth, c.get('lang'), newCustomerMarket(c)));
  } catch (e) {
    return authFail(c, e);
  }
});

/** Always "sent": whether an address has an account is not told. */
storeApi.post('/auth/email/recover', async (c) => {
  const body = await c.req.json().catch(() => ({})) as { email?: string };
  const email = normEmail(body.email);
  if (!validEmail(email)) return fail(c, 400, 'AUTH_BAD_EMAIL', text(c, 'web_auth_bad_email'));
  try {
    await emailRecover(c.env, email, callbackUrl(c));
  } catch (e) {
    if (e instanceof AuthError && (e.code === 'AUTH_RATE_LIMIT' || e.code === 'AUTH_UNAVAILABLE')) return authFail(c, e);
  }
  return c.json({ ok: true });
});

storeApi.post('/auth/email/resend', async (c) => {
  const body = await c.req.json().catch(() => ({})) as { email?: string };
  const email = normEmail(body.email);
  if (!validEmail(email)) return fail(c, 400, 'AUTH_BAD_EMAIL', text(c, 'web_auth_bad_email'));
  try {
    await emailResend(c.env, email, callbackUrl(c));
  } catch (e) {
    if (e instanceof AuthError && (e.code === 'AUTH_RATE_LIMIT' || e.code === 'AUTH_UNAVAILABLE')) return authFail(c, e);
  }
  return c.json({ ok: true });
});

/** The confirmation link landed on /auth/callback with an access token: sign in. */
storeApi.post('/auth/email/session', async (c) => {
  const body = await c.req.json().catch(() => ({})) as { access_token?: string };
  try {
    const auth = await authUserFromToken(c.env, String(body.access_token ?? ''));
    return signInAs(c, await customerForAuth(c.env, auth, c.get('lang'), newCustomerMarket(c)));
  } catch (e) {
    return authFail(c, e);
  }
});

/** A password-reset link: set the new password, then sign in. */
storeApi.post('/auth/email/password', async (c) => {
  const body = await c.req.json().catch(() => ({})) as { access_token?: string; password?: string };
  if (!validPassword(body.password)) return fail(c, 400, 'AUTH_WEAK_PASSWORD', text(c, 'web_auth_weak_password'));
  try {
    const token = String(body.access_token ?? '');
    await authUserFromToken(c.env, token);
    const auth = await setPassword(c.env, token, body.password);
    return signInAs(c, await customerForAuth(c.env, auth, c.get('lang'), newCustomerMarket(c)));
  } catch (e) {
    return authFail(c, e);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Telegram through the bot: sign in, or connect Telegram to an email account
// ─────────────────────────────────────────────────────────────────────────────

const TG_POLL_COOKIE = 'boti_tg';

storeApi.post('/auth/telegram/start', async (c) => {
  const s = c.get('s');
  const body = await c.req.json().catch(() => ({})) as { kind?: string };
  const kind = body.kind === 'link' ? 'link' : 'login';
  const user = c.get('user');
  const here = storeMarketForHost(s, new URL(c.req.url).hostname)!;
  if (kind === 'link' && (!user || !isWebOnlyId(user.id))) return fail(c, 400, 'LINK_NOT_NEEDED', text(c, 'web_tg_already_linked'));
  // the bot of the customer's market (a new visitor: this site's market)
  const market = user ? userMarket(s, user) : here;
  const bot = botUsernameOf(s, market);
  if (!bot) return fail(c, 503, 'LOGIN_UNAVAILABLE', text(c, 'web_login_unavailable'));
  const { code, poll } = await createLink(c.env, kind, { userId: kind === 'link' ? user!.id : undefined, market: market.slug });
  setCookie(c, TG_POLL_COOKIE, poll, { path: '/api/store/auth/telegram', httpOnly: true, secure: true, sameSite: 'Lax', maxAge: LINK_TTL_S });
  return c.json({ ok: true, url: `https://t.me/${bot}?start=${LINK_PREFIX}${code}`, expires_in: LINK_TTL_S });
});

storeApi.get('/auth/telegram/poll', async (c) => {
  const poll = getCookie(c, TG_POLL_COOKIE) ?? '';
  const res = await pollLink(c.env, poll);
  if (res.state !== 'done') return c.json({ ok: true, state: res.state });
  setCookie(c, TG_POLL_COOKIE, '', { path: '/api/store/auth/telegram', httpOnly: true, secure: true, sameSite: 'Lax', maxAge: 0 });
  if (res.kind === 'link') {
    // the merge moved this browser's session to the Telegram account
    return c.json({ ok: true, state: 'done', kind: 'link', redirect: null });
  }
  const user = await getUser(c.env, res.telegramId);
  if (!user) return fail(c, 401, 'LOGIN_EXPIRED', text(c, 'web_login_expired'));
  const out = await signInAs(c, user);
  const data = await out.clone().json() as Record<string, unknown>;
  return c.json({ ...data, state: data.ok ? 'done' : 'failed', kind: 'login' }, out.status as 200);
});

// ─────────────────────────────────────────────────────────────────────────────
// Catalog (public, priced for the visitor's market; signed-in customers get their discounts)
// ─────────────────────────────────────────────────────────────────────────────

function packJson(c: C, v: ProductView) {
  const lang = c.get('lang');
  const money = moneyOf(c);
  const p = v.product;
  const unit = v.pricing.unitPrice;
  const orig = v.pricing.originalUnitPrice != null && unit != null && v.pricing.originalUnitPrice - unit > 0.004 ? v.pricing.originalUnitPrice : null;
  const { ask } = requiredInputs(p, v.pricing.route);
  const fixed = fixedQuantity(v.pricing.route);
  return {
    id: p.id,
    group_id: p.group_id,
    category_id: p.category_id,
    name: loc(p, 'name', lang),
    description: loc(p, 'description', lang),
    image: httpUrl(p.image_url),
    emoji: p.emoji,
    price: unit,
    price_label: unit != null ? money(unit) : null,
    original: orig,
    original_label: orig != null ? money(orig) : null,
    sale_percent: v.pricing.salePercent || 0,
    flash_ends_at: v.pricing.flashSale ? v.pricing.flashEndsAt : null,
    sold_out: v.pricing.soldOut,
    stock: v.pricing.available,
    warranty_days: p.warranty_days || 0,
    // delivered by the store's team (manual queue), not right after payment
    manual: p.fulfillment === 'manual' || (v.pricing.route.length > 0 && v.pricing.route.every((o) => o.source.kind === 'manual')),
    eta_minutes: p.manual_eta_minutes ?? null,
    qty: { min: fixed ?? Math.max(1, p.min_qty), max: fixed ?? Math.max(1, p.max_qty), fixed: fixed ?? null },
    qty_discounts: (p.qty_discounts ?? []).filter((d) => d.min_qty > 1 && d.percent > 0),
    inputs: ask.map((f) => ({
      key: f.key,
      label: (lang === 'ar' ? f.label_ar || f.label_en : f.label_en || f.label_ar) || textOr(c, `web_input_${f.key}`, f.key),
      per_unit: !!f.per_unit,
      options: f.options?.map(String) ?? null,
    })),
  };
}

function groupJson(c: C, g: GroupView, withPacks: boolean) {
  const lang = c.get('lang');
  const money = moneyOf(c);
  return {
    id: g.group.id,
    category_id: g.group.category_id,
    name: loc(g.group, 'name', lang),
    description: loc(g.group, 'description', lang),
    image: httpUrl(g.group.image_url),
    emoji: g.group.emoji,
    from: g.fromPrice,
    from_label: g.fromPrice != null ? money(g.fromPrice) : null,
    in_stock: g.inStock,
    packs: withPacks ? g.packs.map((v) => packJson(c, v)) : undefined,
  };
}

/** A tile for lists: a product group, or a pack without a group. */
/** Sold-out products go to the end of a list; the rest keep their order (sort is stable). */
const stockFirst = <T extends { in_stock: boolean }>(items: T[]): T[] => [...items].sort((a, b) => Number(b.in_stock) - Number(a.in_stock));

function tileOfPack(c: C, v: ProductView) {
  const j = packJson(c, v);
  return { kind: 'pack' as const, id: j.id, name: j.name, image: j.image, emoji: j.emoji, price_label: j.price_label, original_label: j.original_label, in_stock: !j.sold_out, sale_percent: j.sale_percent };
}
function tileOfGroup(c: C, g: GroupView) {
  const j = groupJson(c, g, false);
  return { kind: 'group' as const, id: j.id, name: j.name, image: j.image, emoji: j.emoji, price_label: j.from_label, original_label: null, in_stock: j.in_stock, sale_percent: 0 };
}

function categoryJson(c: C, cat: CategoryRow) {
  const lang = c.get('lang');
  return { id: cat.id, name: loc(cat, 'name', lang), description: loc(cat, 'description', lang), image: httpUrl(cat.image_url), emoji: cat.emoji, parent_id: cat.parent_id };
}

// privacy / terms / refund pages: the owner's text from admin, else the built-in one
storeApi.get('/pages/:slug', (c) => {
  const slug = c.req.param('slug');
  if (!isPolicySlug(slug)) return fail(c, 404, 'NOT_FOUND');
  const s = c.get('s');
  const lang = c.get('lang');
  const handle = s.brand.support_username?.trim().replace(/^@/, '');
  const support = handle ? `@${handle}` : lang === 'ar' ? 'الدعم عبر البوت' : 'our support in the bot';
  return c.json({ ok: true, slug, title: policyTitle(slug, lang), body: policyBody(slug, lang, s.website.pages ?? {}, { brand: s.brand.name, support }) });
});

storeApi.get('/catalog', async (c) => {
  const { env } = c;
  const s = c.get('s');
  const user = c.get('user');
  const market = c.get('market');
  const [cats, groupRows, packRows] = await Promise.all([
    listCategories(env),
    db(env).from('product_groups').select('*').eq('is_active', true).order('sort').order('name_en').then((r) => must(r, 'groups') as ProductGroupRow[]),
    db(env).from('products').select('*').eq('is_active', true).order('sort').order('name_en').then((r) => must(r, 'products') as ProductRow[]),
  ]);
  const groups = new Map(groupRows.map((g) => [g.id, g]));
  const visible = packRows.filter((r) => !r.group_id || groups.has(r.group_id));
  const views = (await viewProducts(env, s, visible, user, { market })).filter((v) => v.pricing.unitPrice != null);

  // featured: groups by their cheapest in-stock pack, then single featured packs
  const byGroup = new Map<string, ProductView[]>();
  for (const v of views) if (v.product.group_id) byGroup.set(v.product.group_id, [...(byGroup.get(v.product.group_id) ?? []), v]);
  const groupView = (g: ProductGroupRow): GroupView | null => {
    const packs = orderPacks(byGroup.get(g.id) ?? []);
    if (!packs.length) return null;
    const live = packs.filter((v) => !v.pricing.soldOut);
    return { group: g, packs, fromPrice: Math.min(...(live.length ? live : packs).map((v) => v.pricing.unitPrice!)), inStock: live.length > 0 };
  };
  const featured = [
    ...groupRows.filter((g) => g.is_featured).map(groupView).filter((g): g is GroupView => !!g).map((g) => tileOfGroup(c, g)),
    ...views.filter((v) => v.product.is_featured && !v.product.group_id && !v.pricing.soldOut).map((v) => tileOfPack(c, v)),
  ].slice(0, 12);

  // categories with how many products they hold (sub-categories roll up)
  const allCats = must(await db(env).from('categories').select('id,parent_id').eq('is_active', true), 'all categories') as { id: string; parent_id: string | null }[];
  const parentOf = new Map(allCats.map((x) => [x.id, x.parent_id]));
  const rootOf = (id: string | null): string | null => {
    let cur = id;
    for (let i = 0; cur && parentOf.get(cur) && i < 5; i++) cur = parentOf.get(cur)!;
    return cur;
  };
  const counts = new Map<string, number>();
  const seenGroups = new Set<string>();
  for (const v of views) {
    const gid = v.product.group_id;
    if (gid) {
      if (seenGroups.has(gid)) continue;
      seenGroups.add(gid);
    }
    const root = rootOf(gid ? groups.get(gid)?.category_id ?? null : v.product.category_id);
    if (root) counts.set(root, (counts.get(root) ?? 0) + 1);
  }
  // every product with the top category it sits in, for one row per category on the home page
  const entries = [
    ...groupRows.map((g) => ({ g: groupView(g), root: rootOf(g.category_id) }))
      .filter((x): x is { g: GroupView; root: string | null } => !!x.g).map((x) => ({ tile: tileOfGroup(c, x.g), root: x.root })),
    ...views.filter((v) => !v.product.group_id).map((v) => ({ tile: tileOfPack(c, v), root: rootOf(v.product.category_id) })),
  ];
  const all = entries.map((e) => e.tile);
  const categories = cats.map((x) => ({ ...categoryJson(c, x), count: counts.get(x.id) ?? 0 })).filter((x) => x.count > 0);
  const lang = c.get('lang');
  const ar = lang === 'ar';
  return c.json({
    ok: true,
    categories,
    featured: featured.length ? stockFirst(featured) : all.filter((x) => x.in_stock).slice(0, 12),
    shelves: categories.slice(0, 8).map((cat) => ({
      category: cat,
      items: stockFirst(entries.filter((e) => e.root === cat.id).map((e) => e.tile)).slice(0, 10),
    })).filter((x) => x.items.length > 0),
    faq: (s.landing.faq?.length ? s.landing.faq : s.support.faq ?? [])
      .map((f) => ({ q: (ar ? f.q_ar || f.q_en : f.q_en || f.q_ar) ?? '', a: (ar ? f.a_ar || f.a_en : f.a_en || f.a_ar) ?? '' }))
      .filter((f) => f.q && f.a).slice(0, 8),
    pay_methods: enabledGateways(s, market).map((g) => methodName(s, lang, g.method)),
  });
});

storeApi.get('/categories/:id', async (c) => {
  const id = c.req.param('id');
  const cat = await getCategory(c.env, id);
  if (!cat || !cat.is_active) return fail(c, 404, 'NOT_FOUND');
  const [subs, entries] = await Promise.all([
    listCategories(c.env, id),
    listCategoryEntries(c.env, c.get('s'), id, c.get('user'), c.get('market')),
  ]);
  return c.json({
    ok: true,
    category: categoryJson(c, cat),
    subcategories: subs.map((x) => categoryJson(c, x)),
    items: stockFirst([...entries.groups.map((g) => tileOfGroup(c, g)), ...entries.packs.map((v) => tileOfPack(c, v))]),
  });
});

storeApi.get('/groups/:id', async (c) => {
  const g = await getGroupView(c.env, c.get('s'), c.req.param('id'), c.get('user'), c.get('market'));
  if (!g) return fail(c, 404, 'NOT_FOUND');
  const cat = g.group.category_id ? await getCategory(c.env, g.group.category_id) : null;
  return c.json({ ok: true, group: groupJson(c, g, true), category: cat ? categoryJson(c, cat) : null });
});

storeApi.get('/products/:id', async (c) => {
  const v = await getProductView(c.env, c.get('s'), c.req.param('id'), c.get('user'), c.get('market'));
  if (!v || !v.product.is_active || v.pricing.unitPrice == null) return fail(c, 404, 'NOT_FOUND');
  const cat = v.product.category_id ? await getCategory(c.env, v.product.category_id) : null;
  return c.json({ ok: true, product: packJson(c, v), category: cat ? categoryJson(c, cat) : null });
});

storeApi.get('/search', async (c) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 64);
  if (q.length < 2) return c.json({ ok: true, items: [] });
  const res = await searchCatalog(c.env, c.get('s'), q, c.get('user'), 24, c.get('market'));
  return c.json({ ok: true, items: stockFirst([...res.groups.map((g) => tileOfGroup(c, g)), ...res.packs.map((v) => tileOfPack(c, v))]) });
});

/** Price of a pack for a quantity (and promo code), as checkout will charge it. */
storeApi.post('/quote', async (c) => {
  const body = await c.req.json().catch(() => ({})) as { product_id?: string; quantity?: number };
  const v = body.product_id ? await getProductView(c.env, c.get('s'), String(body.product_id), c.get('user'), c.get('market')) : null;
  if (!v || v.pricing.unitPrice == null) return fail(c, 404, 'NOT_FOUND');
  const q = quote(v.pricing, v.product, Math.max(1, Math.floor(Number(body.quantity) || 1)));
  const money = moneyOf(c);
  return c.json({ ok: true, total: q?.total ?? null, total_label: q ? money(q.total) : null, discount_percent: q?.qtyDiscountPercent ?? 0 });
});

// ─────────────────────────────────────────────────────────────────────────────
// Orders
// ─────────────────────────────────────────────────────────────────────────────

function orderJson(c: C, o: OrderRow, balance?: number) {
  const money = moneyOf(c);
  const delivered = ['delivered', 'partially_delivered', 'partially_refunded'].includes(o.status) || (o.status === 'refunded' && o.delivered_qty > 0);
  const missing = o.status === 'pending_payment' && balance != null ? round2(Math.max(0, Number(o.total) - balance)) : 0;
  return {
    code: o.code,
    status: o.status,
    status_label: textOr(c, `web_status_${o.status}`, o.status),
    product_id: o.product_id,
    product_name: o.product_name,
    quantity: o.quantity,
    delivered_qty: o.delivered_qty,
    total: Number(o.total),
    total_label: money(o.total),
    discount_label: Number(o.discount_amount) > 0 ? money(o.discount_amount) : null,
    refunded_label: Number(o.refunded_amount) > 0 ? money(o.refunded_amount) : null,
    items: delivered ? (o.delivery ?? []) : [],
    warranty_until: o.warranty_until,
    created_at: o.created_at,
    delivered_at: o.delivered_at,
    missing,
    missing_label: missing > 0 ? money(missing) : null,
  };
}

const ORDER_STATUS: Record<string, 400 | 404 | 409> = { PRODUCT_NOT_FOUND: 404, SOLD_OUT: 409, NOT_ENOUGH_STOCK: 409, IDEMPOTENCY_CONFLICT: 409 };

storeApi.post('/orders', async (c) => {
  const u = needUser(c);
  if (u instanceof Response) return u;
  if (c.get('s').bot.maintenance_mode) return fail(c, 503, 'MAINTENANCE', text(c, 'web_maintenance'));
  const body = await c.req.json().catch(() => ({})) as { product_id?: string; quantity?: number; inputs?: Record<string, unknown>; promo_code?: string; key?: string };
  if (!body.product_id) return fail(c, 400, 'BAD_REQUEST');
  const quantity = Math.floor(Number(body.quantity ?? 1));
  if (!Number.isInteger(quantity) || quantity < 1) return fail(c, 400, 'QTY_INVALID', text(c, 'err_QTY_INVALID'));
  const key = typeof body.key === 'string' && /^[\w-]{8,64}$/.test(body.key) ? `web:${u.id}:${body.key}` : null;
  const app = appCtx(c);
  let order: OrderRow;
  try {
    order = await createOrder(app, {
      user: u, productId: String(body.product_id), quantity, inputs: body.inputs ?? {}, channel: 'web', idempotencyKey: key,
      ...(body.promo_code ? { promoCode: String(body.promo_code).slice(0, 40) } : {}),
    });
  } catch (e) {
    const m = errorMessage(c, e);
    return fail(c, ORDER_STATUS[m.code] ?? 400, m.code, m.message);
  }
  if (order.status === 'pending_payment') {
    const paid = await payOrderWithWallet(app, order.id);
    if (paid.ok) order = paid.order;
    else if (paid.code !== 'INSUFFICIENT_BALANCE') {
      await cancelPendingOrder(c.env, order.id, u.id);
      const m = errorMessage(c, new Error(paid.code));
      return fail(c, 409, m.code, m.message);
    }
  }
  const fresh = (await getUser(c.env, u.id)) ?? u;
  return c.json({ ok: true, order: orderJson(c, order, Number(fresh.balance)) });
});

storeApi.get('/orders', async (c) => {
  const u = needUser(c);
  if (u instanceof Response) return u;
  const offset = Math.max(0, Number(c.req.query('offset') ?? 0) || 0);
  const rows = must(
    await db(c.env).from('orders').select('*').eq('user_id', u.id).neq('status', 'cancelled')
      .order('created_at', { ascending: false }).range(offset, offset + 19),
    'web orders',
  ) as OrderRow[];
  return c.json({ ok: true, orders: rows.map((o) => orderJson(c, o, Number(u.balance))) });
});

async function ownOrder(c: C, u: UserRow): Promise<OrderRow | null> {
  const o = await getOrderByCode(c.env, c.req.param('code') ?? '');
  return o && o.user_id === u.id ? o : null;
}

storeApi.get('/orders/:code', async (c) => {
  const u = needUser(c);
  if (u instanceof Response) return u;
  const o = await ownOrder(c, u);
  if (!o) return fail(c, 404, 'NOT_FOUND');
  return c.json({ ok: true, order: orderJson(c, o, Number(u.balance)) });
});

/** Pay a waiting order from the wallet again (after a top-up). */
storeApi.post('/orders/:code/pay', async (c) => {
  const u = needUser(c);
  if (u instanceof Response) return u;
  const o = await ownOrder(c, u);
  if (!o) return fail(c, 404, 'NOT_FOUND');
  if (o.status !== 'pending_payment') return c.json({ ok: true, order: orderJson(c, o, Number(u.balance)) });
  const paid = await payOrderWithWallet(appCtx(c), o.id);
  if (!paid.ok && paid.code !== 'INSUFFICIENT_BALANCE') {
    const m = errorMessage(c, new Error(paid.code));
    return fail(c, 409, m.code, m.message);
  }
  const fresh = (await getUser(c.env, u.id)) ?? u;
  return c.json({ ok: true, order: orderJson(c, paid.order ?? o, Number(fresh.balance)) });
});

storeApi.post('/orders/:code/cancel', async (c) => {
  const u = needUser(c);
  if (u instanceof Response) return u;
  const o = await ownOrder(c, u);
  if (!o) return fail(c, 404, 'NOT_FOUND');
  await cancelPendingOrder(c.env, o.id, u.id);
  return c.json({ ok: true });
});

// ─────────────────────────────────────────────────────────────────────────────
// Wallet top-ups
// ─────────────────────────────────────────────────────────────────────────────

storeApi.get('/topup/methods', async (c) => {
  const u = needUser(c);
  if (u instanceof Response) return u;
  const s = c.get('s');
  const lang = c.get('lang');
  const money = moneyOf(c);
  const methods = enabledGateways(s, c.get('market')).map((g) => {
    const min = Math.max(g.minAmount(s), s.payments.min_deposit);
    return {
      method: g.method,
      name: methodName(s, lang, g.method),
      min,
      min_label: money(min),
      variants: methodVariants(s, g.method).map((v) => ({ id: v.id, label: lang === 'ar' ? v.label_ar : v.label_en })),
      automatic: !!g.check,
    };
  });
  return c.json({
    ok: true,
    methods,
    max: s.payments.max_deposit,
    max_label: money(s.payments.max_deposit),
    presets: s.payments.deposit_presets.map((a) => ({ usd: a, label: money(a) })),
    currency: displayCurrency(s, c.get('market')),
  });
});

interface WebInstructions { html: string; copy: { label: string; value: string }[]; pay_url: string | null; image_url: string | null; needs_proof: boolean; can_check: boolean }

function depositJson(c: C, d: DepositRow, order?: OrderRow | null) {
  const s = c.get('s');
  const money = moneyOf(c);
  const web = (d.meta?.web ?? null) as WebInstructions | null;
  return {
    id: d.id,
    status: d.status,
    status_label: textOr(c, `web_dep_${d.status}`, d.status),
    method: d.method,
    method_name: methodName(s, c.get('lang'), d.method),
    amount_label: money(d.amount_usd),
    credited_label: d.credited_amount != null ? money(d.credited_amount) : null,
    pay_amount: d.pay_amount,
    pay_currency: d.pay_currency,
    reference: d.reference,
    expires_at: d.expires_at,
    created_at: d.created_at,
    proof_sent: !!(d.proof_text || d.proof_file_id),
    order_code: order?.code ?? null,
    html: web?.html ?? null,
    copy: web?.copy ?? [],
    pay_url: web?.pay_url ?? httpUrl(d.pay_url),
    image_url: web?.image_url ?? httpUrl(d.qr_url),
    needs_proof: web?.needs_proof ?? false,
    can_check: web?.can_check ?? false,
  };
}

storeApi.post('/deposits', async (c) => {
  const u = needUser(c);
  if (u instanceof Response) return u;
  const s = c.get('s');
  if (s.bot.maintenance_mode) return fail(c, 503, 'MAINTENANCE', text(c, 'web_maintenance'));
  const body = await c.req.json().catch(() => ({})) as { method?: string; amount?: number; amount_usd?: number; variant?: string; order_code?: string };
  const method = String(body.method ?? '') as DepositMethod;
  try {
    getGateway(method);
  } catch {
    return fail(c, 400, 'METHOD_DISABLED', text(c, 'pay_method_disabled'));
  }
  const user = (await getUser(c.env, u.id)) ?? u;
  let amountUsd: number;
  let order: OrderRow | null = null;
  if (body.order_code) {
    const o = await getOrderByCode(c.env, String(body.order_code));
    if (!o || o.user_id !== u.id || o.status !== 'pending_payment') return fail(c, 409, 'ORDER_NOT_PENDING', text(c, 'err_ORDER_NOT_PENDING'));
    order = o;
    const missing = round2(Math.max(0, Number(o.total) - Number(user.balance)));
    amountUsd = round2(Math.max(missing, getGateway(method).minAmount(s), s.payments.min_deposit));
  } else if (body.amount_usd != null) {
    amountUsd = round2(Number(body.amount_usd));
  } else {
    amountUsd = round2(displayToUsd(Number(body.amount), displayCurrency(s, c.get('market')), sypRate(s)));
  }
  if (!Number.isFinite(amountUsd) || amountUsd <= 0) return fail(c, 400, 'BAD_AMOUNT', text(c, 'web_bad_amount'));
  try {
    const ins = await createDeposit(appCtx(c), method, {
      user, amountUsd, orderId: order?.id ?? null, lang: c.get('lang'), coin: body.variant ? String(body.variant).slice(0, 20) : null,
    });
    const web: WebInstructions = {
      html: webHtml(ins.html),
      copy: ins.copyValues ?? [],
      pay_url: httpUrl(ins.payUrl),
      image_url: httpUrl(ins.imageUrl),
      needs_proof: !!ins.needsProof,
      can_check: !!ins.canCheck,
    };
    const d = await patchDeposit(c.env, ins.deposit.id, { meta: { ...ins.deposit.meta, web } });
    return c.json({ ok: true, deposit: depositJson(c, d, order) });
  } catch (e) {
    const m = errorMessage(c, e);
    return fail(c, 400, m.code, m.message);
  }
});

storeApi.get('/deposits', async (c) => {
  const u = needUser(c);
  if (u instanceof Response) return u;
  const rows = await listUserDeposits(c.env, u.id, 20);
  return c.json({ ok: true, deposits: rows.map((d) => depositJson(c, d)) });
});

async function ownDeposit(c: C, u: UserRow): Promise<DepositRow | null> {
  const id = c.req.param('id') ?? '';
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const d = await getDeposit(c.env, id);
  return d && d.user_id === u.id ? d : null;
}

async function depositResponse(c: C, d: DepositRow) {
  const order = d.order_id ? must(await db(c.env).from('orders').select('*').eq('id', d.order_id).maybeSingle(), 'deposit order') as OrderRow | null : null;
  return c.json({ ok: true, deposit: depositJson(c, d, order) });
}

storeApi.get('/deposits/:id', async (c) => {
  const u = needUser(c);
  if (u instanceof Response) return u;
  const d = await ownDeposit(c, u);
  if (!d) return fail(c, 404, 'NOT_FOUND');
  return depositResponse(c, d);
});

storeApi.post('/deposits/:id/check', async (c) => {
  const u = needUser(c);
  if (u instanceof Response) return u;
  const d = await ownDeposit(c, u);
  if (!d) return fail(c, 404, 'NOT_FOUND');
  return depositResponse(c, await checkDeposit(appCtx(c), d.id));
});

storeApi.post('/deposits/:id/proof', async (c) => {
  const u = needUser(c);
  if (u instanceof Response) return u;
  const d = await ownDeposit(c, u);
  if (!d) return fail(c, 404, 'NOT_FOUND');
  const body = await c.req.json().catch(() => ({})) as { text?: string };
  const proof = String(body.text ?? '').trim().slice(0, 300);
  if (proof.length < 3) return fail(c, 400, 'PROOF_EMPTY', text(c, 'web_proof_empty'));
  return depositResponse(c, await attachProof(appCtx(c), d.id, { text: proof }));
});

storeApi.post('/deposits/:id/cancel', async (c) => {
  const u = needUser(c);
  if (u instanceof Response) return u;
  const d = await ownDeposit(c, u);
  if (!d) return fail(c, 404, 'NOT_FOUND');
  await cancelDeposit(c.env, d.id, u.id);
  return depositResponse(c, (await getDeposit(c.env, d.id)) ?? d);
});

// ─────────────────────────────────────────────────────────────────────────────
// Account
// ─────────────────────────────────────────────────────────────────────────────

storeApi.get('/account', async (c) => {
  const u = needUser(c);
  if (u instanceof Response) return u;
  const money = moneyOf(c);
  const s = c.get('s');
  const market = c.get('market');
  return c.json({
    ok: true,
    balance: Number(u.balance),
    balance_label: money(u.balance),
    spent_label: money(u.total_spent),
    orders_count: u.orders_count,
    market: { slug: market.slug, name: loc(market, 'name', c.get('lang')) },
    bot_link: botUsernameOf(s, market) ? `https://t.me/${botUsernameOf(s, market)}` : null,
    default_market: market.slug === DEFAULT_MARKET,
  });
});
