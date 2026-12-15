import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type AppSettings, type MarketConfig } from '../src/lib/settings';
import type { Env } from '../src/env';
import { hex } from '../src/lib/crypto';
import { botUsernameOf, cookieDomainFor, homeSiteFor, marketSiteUrl, storeHosts, storeMarketForHost } from '../src/web/hosts';
import { readPending, signPending, verifyTelegramLogin } from '../src/web/session';
import { plainText, webHtml } from '../src/web/api';
import { personalise } from '../src/web/serve';

// Phase 3: the store website (docs/WEBSITE.md).

const GLOBAL: MarketConfig = { ...DEFAULT_SETTINGS.markets.list[0], hosts: ['plustorex.store'] };
const SY: MarketConfig = {
  slug: 'sy', name_en: 'Syria', name_ar: 'سوريا', bot_username: 'plusSyBot', hosts: ['sy.plustorex.store'], markup_percent: 15, markup_fixed: 0,
  payment_methods: [], default_lang: 'ar', active: true, display_currency: 'SYP',
};

function settings(over: { enabled?: boolean; cookie_domain?: string; markets?: MarketConfig[]; marketsOn?: boolean } = {}): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    brand: { ...DEFAULT_SETTINGS.brand, name: 'PluStorex', bot_username: 'PluStorexBot', tagline_en: 'Fast & safe', tagline_ar: 'سريع وآمن' },
    website: { enabled: over.enabled ?? true, cookie_domain: over.cookie_domain ?? '', landing_url: '' },
    markets: { enabled: over.marketsOn ?? true, list: over.markets ?? [GLOBAL, SY] },
  } as AppSettings;
}

async function sign(fields: Record<string, string | number>, token: string): Promise<string> {
  const secret = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const data = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join('\n');
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)));
}

describe('which host serves which store', () => {
  it('maps market hosts, everything else is the landing page', () => {
    const s = settings();
    expect(storeMarketForHost(s, 'plustorex.store')?.slug).toBe('global');
    expect(storeMarketForHost(s, 'SY.plustorex.store:443')?.slug).toBe('sy');
    expect(storeMarketForHost(s, 'bot.plustorex.store')).toBeNull();
    expect(storeMarketForHost(s, 'boti.workers.dev')).toBeNull();
    expect(storeHosts(s)).toEqual(['plustorex.store', 'sy.plustorex.store']);
  });

  it('serves nothing while the website is off', () => {
    expect(storeMarketForHost(settings({ enabled: false }), 'plustorex.store')).toBeNull();
  });

  it('sends customers to their own market site', () => {
    const s = settings();
    expect(homeSiteFor(s, { market: 'sy' })).toBe('https://sy.plustorex.store');
    expect(homeSiteFor(s, { market: 'global' })).toBe('https://plustorex.store');
    expect(marketSiteUrl({ ...SY, hosts: [] })).toBeNull();
  });

  it('shares the sign-in cookie across the store hosts', () => {
    const s = settings();
    expect(cookieDomainFor(s, 'plustorex.store')).toBe('plustorex.store');
    expect(cookieDomainFor(s, 'sy.plustorex.store')).toBe('plustorex.store');
    // a set domain is used only where it fits the current host
    expect(cookieDomainFor(settings({ cookie_domain: '.plustorex.store' }), 'sy.plustorex.store')).toBe('plustorex.store');
    expect(cookieDomainFor(settings({ cookie_domain: 'other.com' }), 'plustorex.store')).toBeUndefined();
    // unrelated hosts: host-only cookies
    const mixed = settings({ markets: [GLOBAL, { ...SY, hosts: ['shop-sy.example'] }] });
    expect(cookieDomainFor(mixed, 'plustorex.store')).toBeUndefined();
  });

  it('picks the sign-in bot of each market', () => {
    const s = settings();
    expect(botUsernameOf(s, GLOBAL)).toBe('PluStorexBot');
    expect(botUsernameOf(s, SY)).toBe('plusSyBot');
    expect(botUsernameOf(s, { ...SY, bot_username: '' })).toBe('');
    expect(botUsernameOf(s, { ...SY, bot_username: 'bad name<' })).toBe('');
  });
});

describe('Telegram sign-in', () => {
  const token = '123456:ABC-test-token';
  const now = 1_800_000_000_000;
  const auth_date = Math.floor(now / 1000) - 60;

  it('accepts a genuine widget answer', async () => {
    const fields = { id: 42, first_name: 'Sam', username: 'sam', auth_date };
    const login = await verifyTelegramLogin({ ...fields, hash: await sign(fields, token) }, token, now);
    expect(login).toMatchObject({ id: 42, first_name: 'Sam', username: 'sam', auth_date });
  });

  it('refuses a changed field, another bot, or an old answer', async () => {
    const fields = { id: 42, first_name: 'Sam', auth_date };
    const hash = await sign(fields, token);
    expect(await verifyTelegramLogin({ ...fields, id: 43, hash }, token, now)).toBeNull();
    expect(await verifyTelegramLogin({ ...fields, hash }, '999:other-bot', now)).toBeNull();
    const old = { id: 42, first_name: 'Sam', auth_date: auth_date - 2 * 86400 };
    expect(await verifyTelegramLogin({ ...old, hash: await sign(old, token) }, token, now)).toBeNull();
    expect(await verifyTelegramLogin({ ...fields, hash: 'x' }, token, now)).toBeNull();
  });

  it('keeps the region choice cookie signed and short-lived', async () => {
    const env = { ENCRYPTION_KEY: 'k'.repeat(32), TELEGRAM_WEBHOOK_SECRET: 's' } as unknown as Env;
    const login = { id: 7, first_name: 'سامر', auth_date };
    const v = await signPending(env, login, now);
    expect(await readPending(env, v, now + 60_000)).toMatchObject({ id: 7, first_name: 'سامر' });
    expect(await readPending(env, v, now + 31 * 60_000)).toBeNull();
    const [payload, sig] = v.split('.');
    const forged = btoa(JSON.stringify({ id: 8, auth_date, exp: 9e9 })).replace(/=+$/, '');
    expect(await readPending(env, `${forged}.${sig}`, now)).toBeNull();
    expect(await readPending({ ...env, ENCRYPTION_KEY: 'other' } as Env, `${payload}.${sig}`, now)).toBeNull();
  });
});

describe('website texts', () => {
  it('turns bot HTML into plain text and a safe subset', () => {
    expect(plainText('<b>Sold out</b> &amp; gone')).toBe('Sold out & gone');
    expect(webHtml('<tg-emoji emoji-id="1">💳</tg-emoji> Pay <code>123</code>\nnow')).toBe('💳 Pay <code>123</code><br>now');
  });

  it('fills in title, language and description of the app page', () => {
    const html = '<!doctype html><html lang="en"><head><title>Store</title></head><body></body></html>';
    const out = personalise(html, settings(), SY, 'ar');
    expect(out).toContain('<html lang="ar" dir="rtl">');
    expect(out).toContain('<title>PluStorex · سوريا</title>');
    expect(out).toContain('content="سريع وآمن"');
    expect(personalise(html, settings(), GLOBAL, 'en')).toContain('<title>PluStorex</title>');
  });
});
