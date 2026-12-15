import type { AppSettings, MarketConfig } from '../lib/settings';
import { DEFAULT_MARKET, marketList, multiMarket, userMarket } from '../lib/markets';
import type { UserRow } from '../types';

// Which host serves what (docs/WEBSITE.md):
//  - a host listed on a market (Admin → Markets → hosts) serves that market's store,
//    e.g. plustorex.store → Global, sy.plustorex.store → Syria;
//  - any other host (bot.plustorex.store, the workers.dev address) serves the bot landing page.
// The admin panel, APIs and webhooks work on every host.

export function cleanHost(host: string | null | undefined): string {
  return (host ?? '').toLowerCase().trim().replace(/:\d+$/, '').replace(/\.$/, '');
}

/** The market whose store this host serves; null = not a store host (or the website is off). */
export function storeMarketForHost(s: AppSettings, host: string | null | undefined): MarketConfig | null {
  if (!s.website?.enabled) return null;
  const h = cleanHost(host);
  if (!h) return null;
  return marketList(s).find((m) => m.active !== false && (m.hosts ?? []).some((x) => cleanHost(x) === h))
    ?? marketList(s).find((m) => (m.hosts ?? []).some((x) => cleanHost(x) === h))
    ?? null;
}

/** Every store host of every market. */
export function storeHosts(s: AppSettings): string[] {
  return marketList(s).flatMap((m) => (m.hosts ?? []).map(cleanHost)).filter(Boolean);
}

/** The store address of a market (its first host), or null when it has no website. */
export function marketSiteUrl(m: MarketConfig | null | undefined): string | null {
  const h = cleanHost(m?.hosts?.[0]);
  return h ? `https://${h}` : null;
}

/** Where a signed-in customer belongs: their market's site (null = no site for it, or they may use every site). */
export function homeSiteFor(s: AppSettings, user: Pick<UserRow, 'market' | 'all_markets'>): string | null {
  if (user.all_markets && multiMarket(s)) return null;
  return marketSiteUrl(userMarket(s, user));
}

/**
 * Cookie domain shared by the store sites so one sign-in works on all of them:
 * the setting, else the shortest store host that every other store host is a subdomain of
 * (plustorex.store for plustorex.store + sy.plustorex.store). Undefined = host-only cookie.
 */
export function cookieDomainFor(s: AppSettings, host: string): string | undefined {
  const h = cleanHost(host);
  const fits = (d: string) => !!d && (h === d || h.endsWith(`.${d}`));
  const set = cleanHost(s.website?.cookie_domain).replace(/^\./, '');
  if (set) return fits(set) ? set : undefined;
  const hosts = storeHosts(s);
  const parent = [...hosts].sort((a, b) => a.length - b.length)
    .find((d) => d.includes('.') && hosts.every((x) => x === d || x.endsWith(`.${d}`)));
  return parent && fits(parent) ? parent : undefined;
}

/** The Telegram bot of a market (for the sign-in widget and "open in Telegram" links). */
export function botUsernameOf(s: AppSettings, m: MarketConfig): string {
  const main = (m.slug === DEFAULT_MARKET && m.bot_username) || s.brand.bot_username;
  const u = ((m.slug === DEFAULT_MARKET || m.main_bot ? main : m.bot_username) || '').replace(/^@/, '').trim();
  return /^\w{4,40}$/.test(u) ? u : '';
}
