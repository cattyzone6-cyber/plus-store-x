import type { Context, Next } from 'hono';
import type { Env } from '../env';
import { getSettings, type AppSettings, type MarketConfig } from '../lib/settings';
import { userMarket } from '../lib/markets';
import { pick } from '../lib/i18n';
import { homeSiteFor, storeMarketForHost } from './hosts';
import { sessionUser } from './session';

// The store website is a React app (store/, built into public/store). On a store host every
// page path returns its index.html (the app routes in the browser); the files themselves
// (/store/assets/…) are served by the assets binding before the worker runs.

type HonoEnv = { Bindings: Env };

const PASS = /^\/(api|webhook|admin|health|__internal|assets|store)(\/|$)/;

function escAttr(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** index.html with the store's title, language and description filled in (for link previews / search). */
export function personalise(html: string, s: AppSettings, m: MarketConfig, lang: 'en' | 'ar'): string {
  const name = s.brand.name || 'Store';
  const market = pick(m as unknown as Record<string, unknown>, 'name', lang);
  const title = m.slug === 'global' ? name : `${name} · ${market}`;
  const desc = (lang === 'ar' ? s.brand.tagline_ar || s.brand.tagline_en : s.brand.tagline_en || s.brand.tagline_ar) || name;
  return html
    .replace(/<html([^>]*)>/, `<html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}">`)
    .replace(/<title>[^<]*<\/title>/, `<title>${escAttr(title)}</title>`)
    .replace('</head>', `<meta name="description" content="${escAttr(desc)}"><meta property="og:title" content="${escAttr(title)}"><meta property="og:description" content="${escAttr(desc)}"></head>`);
}

/** Middleware: on a store host, answer page paths with the app; anything else continues. */
export async function serveStore(c: Context<HonoEnv>, next: Next): Promise<Response | void> {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return next();
  const url = new URL(c.req.url);
  if (PASS.test(url.pathname)) return next();
  const s = await getSettings(c.env);
  const market = storeMarketForHost(s, url.hostname);
  if (!market) return next();

  if (url.pathname === '/robots.txt') {
    return c.text(`User-agent: *\nAllow: /\nDisallow: /account\nDisallow: /orders\nDisallow: /topup\nDisallow: /api/\n`, 200, { 'Cache-Control': 'public, max-age=3600' });
  }

  // a signed-in customer always shops on their own market's site (Syria → sy.…)
  const user = await sessionUser(c).catch(() => null);
  if (user) {
    const home = homeSiteFor(s, user);
    if (home && userMarket(s, user).slug !== market.slug) return c.redirect(`${home}${url.pathname}${url.search}`, 302);
  }

  const res = await c.env.ASSETS.fetch(new Request(new URL('/store/index.html', url).toString()));
  if (!res.ok) return c.text('The store app is not built yet (npm run build).', 503);
  const lang = (user?.lang ?? (c.req.header('cookie')?.match(/boti_lang=(en|ar)/)?.[1] as 'en' | 'ar' | undefined) ?? (market.default_lang || s.bot.default_lang)) as 'en' | 'ar';
  return c.html(personalise(await res.text(), s, market, lang === 'ar' ? 'ar' : 'en'), 200, { 'Cache-Control': 'no-store' });
}
