import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../../lib/db';
import { mask } from '../../lib/crypto';
import { getSettings, saveSettingsSection, setSecret, type MarketConfig } from '../../lib/settings';
import {
  DEFAULT_MARKET, MARKET_SLUG, getMarket, marketBotSecretKey, marketBotToken, marketEnv, marketWebhookSecret,
} from '../../lib/markets';
import { rememberUserMarket, tg } from '../../lib/telegram';
import { setupBotCommands } from '../../bot/commands';
import { body, check, fail, log, requireOwner, type AdminEnv } from './util';

// Markets (docs/MARKETS.md): settings, each market's bot (token + webhook), moving customers.

export const marketRoutes = new Hono<AdminEnv>();

const ALLOWED_UPDATES = ['message', 'callback_query', 'my_chat_member', 'inline_query'];

type BotMe = { id: number; username?: string };

/** The main bot's Telegram id (a market token must never be the main bot under another string). */
async function mainBotId(env: AdminEnv['Bindings']): Promise<number | null> {
  return (await tg<BotMe>(env, 'getMe').catch(() => null))?.id ?? null;
}

const marketSchema = z.object({
  slug: z.string().regex(MARKET_SLUG, 'Slug: lowercase letters, digits and -'),
  name_en: z.string().trim().min(1).max(60),
  name_ar: z.string().trim().max(60).default(''),
  bot_username: z.string().trim().max(64).default('').transform((v) => v.replace(/^@/, '')),
  hosts: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, 'Hostname like sy.example.com')).max(10).default([]),
  markup_percent: z.number().min(-50).max(1000).default(0),
  markup_fixed: z.number().min(-1000).max(1000).default(0),
  payment_methods: z.array(z.string().regex(/^[a-z0-9_-]{2,40}$/)).max(30).default([]),
  default_lang: z.enum(['en', 'ar', '']).default(''),
  active: z.boolean().default(true),
  display_currency: z.enum(['USD', 'USDT', 'SYP']).default('USD'),
  main_bot: z.boolean().default(false),
  own_catalog: z.boolean().default(false),
});

function baseOf(s: Awaited<ReturnType<typeof getSettings>>, req: Request): string {
  return (s.system.public_base_url || new URL(req.url).origin).replace(/\/+$/, '');
}

function webhookPath(slug: string): string {
  return slug === DEFAULT_MARKET ? '/webhook/telegram' : `/webhook/telegram/${slug}`;
}

/** Bot env of a market, or a 409 when its token is not saved yet (or it uses the main bot). */
async function botEnvOf(env: AdminEnv['Bindings'], s: Awaited<ReturnType<typeof getSettings>>, slug: string) {
  // never point the main bot's webhook at a market path
  if (slug !== DEFAULT_MARKET && (s.markets?.list ?? []).some((m) => m.slug === slug && m.main_bot)) fail(409, 'This market uses the main bot: it has no webhook of its own');
  const token = await marketBotToken(env, slug);
  if (!token) fail(409, 'Save this market\'s bot token first');
  return marketEnv(env, slug, token);
}

marketRoutes.get('/markets', async (c) => {
  requireOwner(c);
  const s = await getSettings(c.env, true);
  const base = baseOf(s, c.req.raw);
  const list = s.markets?.list?.length ? s.markets.list : [getMarket(s, DEFAULT_MARKET)];
  // head-only counts: no customer rows leave the database
  const users = new Map<string, number>(await Promise.all(list.map(async (m) => {
    const res = await db(c.env).from('users').select('id', { count: 'exact', head: true }).eq('market', m.slug);
    return [m.slug, res.count ?? 0] as [string, number];
  })));

  const items = await Promise.all(list.map(async (m) => {
    if (m.slug !== DEFAULT_MARKET && m.main_bot) {
      return { ...m, token_set: false, token_masked: '', expected_webhook: '', bot: null, webhook: null, users: users.get(m.slug) ?? 0 };
    }
    const token = await marketBotToken(c.env, m.slug).catch(() => null);
    let bot: Record<string, unknown> | null = null;
    let webhook: Record<string, unknown> | null = null;
    if (token) {
      const env = marketEnv(c.env, m.slug, token);
      [bot, webhook] = await Promise.all([
        tg<Record<string, unknown>>(env, 'getMe').catch((e) => ({ error: (e as Error).message })),
        tg<Record<string, unknown>>(env, 'getWebhookInfo').catch((e) => ({ error: (e as Error).message })),
      ]);
    }
    return {
      ...m,
      token_set: !!token,
      token_masked: m.slug === DEFAULT_MARKET ? 'TELEGRAM_BOT_TOKEN' : mask(token),
      expected_webhook: `${base}${webhookPath(m.slug)}`,
      bot,
      webhook: webhook ? { url: webhook.url ?? null, pending_update_count: webhook.pending_update_count ?? 0, last_error_message: webhook.last_error_message ?? null, error: webhook.error ?? null } : null,
      users: users.get(m.slug) ?? 0,
    };
  }));
  return c.json({ ok: true, enabled: !!s.markets?.enabled, items });
});

marketRoutes.put('/markets', async (c) => {
  requireOwner(c);
  const b = await body(c, z.object({ enabled: z.boolean(), list: z.array(marketSchema).min(1).max(10) }));
  const slugs = b.list.map((m) => m.slug);
  if (new Set(slugs).size !== slugs.length) fail(422, 'Two markets have the same slug');
  if (!slugs.includes(DEFAULT_MARKET)) fail(422, 'The "global" market is required (it is the main bot)');
  const hosts = b.list.flatMap((m) => m.hosts);
  if (new Set(hosts).size !== hosts.length) fail(422, 'A website address is used by two markets');

  // a market that still has customers cannot be removed
  const s = await getSettings(c.env, true);
  const removed = (s.markets?.list ?? []).map((m) => m.slug).filter((x) => !slugs.includes(x));
  for (const slug of removed) {
    const res = await db(c.env).from('users').select('id', { count: 'exact', head: true }).eq('market', slug);
    if ((res.count ?? 0) > 0) fail(409, `Market "${slug}" still has ${res.count} customers: move them first`);
  }
  const global = b.list.find((m) => m.slug === DEFAULT_MARKET)!;
  const list: MarketConfig[] = [global, ...b.list.filter((m) => m.slug !== DEFAULT_MARKET)].map((m) =>
    m.slug === DEFAULT_MARKET ? { ...m, active: true } : m);
  await saveSettingsSection(c.env, 'markets', { enabled: b.enabled, list });
  for (const slug of removed) await setSecret(c.env, marketBotSecretKey(slug), null).catch(() => undefined);
  await log(c, 'markets.update', 'settings', 'markets', { enabled: b.enabled, slugs });
  return c.json({ ok: true });
});

/** Save (or clear) the bot token of a non-global market; checked with getMe first. */
marketRoutes.put('/markets/:slug/token', async (c) => {
  requireOwner(c);
  const slug = c.req.param('slug');
  if (slug === DEFAULT_MARKET || !MARKET_SLUG.test(slug)) fail(422, 'The global market uses TELEGRAM_BOT_TOKEN');
  const s = await getSettings(c.env, true);
  const cur = (s.markets?.list ?? []).find((m) => m.slug === slug);
  if (!cur) fail(404, 'Save the market first');
  if (cur.main_bot) fail(409, 'This market uses the main bot: turn that off to give it its own bot');
  const b = await body(c, z.object({ token: z.string().trim().max(100).nullable() }));
  if (!b.token) {
    await setSecret(c.env, marketBotSecretKey(slug), null);
    await log(c, 'markets.token', 'settings', slug, { cleared: true });
    return c.json({ ok: true });
  }
  if (!/^\d{5,15}:[\w-]{30,60}$/.test(b.token)) fail(422, 'This does not look like a bot token from @BotFather');
  if (b.token === c.env.TELEGRAM_BOT_TOKEN) fail(422, 'This is the main bot: each market needs its own bot');
  const me = await tg<BotMe>(marketEnv(c.env, slug, b.token), 'getMe').catch(() => null);
  if (!me?.username) fail(422, 'Telegram rejected this token');
  if (me.id === (await mainBotId(c.env))) fail(422, 'This is the main bot: each market needs its own bot');
  await setSecret(c.env, marketBotSecretKey(slug), b.token);
  // remember the bot's username for "open the Syria bot" links
  const list = (s.markets.list ?? []).map((m) => (m.slug === slug ? { ...m, bot_username: me.username! } : m));
  await saveSettingsSection(c.env, 'markets', { ...s.markets, list });
  await log(c, 'markets.token', 'settings', slug, { bot: me.username });
  return c.json({ ok: true, bot_username: me.username });
});

/** Point a market's bot at this deployment and set its commands. */
marketRoutes.post('/markets/:slug/webhook', async (c) => {
  requireOwner(c);
  const slug = c.req.param('slug');
  if (!MARKET_SLUG.test(slug)) fail(404, 'Unknown market');
  const s = await getSettings(c.env, true);
  if (slug !== DEFAULT_MARKET && !(s.markets?.list ?? []).some((m) => m.slug === slug)) fail(404, 'Unknown market');
  const env = await botEnvOf(c.env, s, slug);
  // a market's own bot only: pointing the main bot at a market path would take it away from Global
  const me = await tg<BotMe>(env, 'getMe');
  if (slug !== DEFAULT_MARKET && me.id === (await mainBotId(c.env))) fail(409, 'This market\'s saved token is the main bot: save the market\'s own bot token first');
  const url = `${baseOf(s, c.req.raw)}${webhookPath(slug)}`;
  await tg(env, 'setWebhook', {
    url,
    secret_token: await marketWebhookSecret(c.env, slug),
    allowed_updates: ALLOWED_UPDATES,
    drop_pending_updates: false,
    max_connections: 40,
  });
  await setupBotCommands(env).catch((e) => console.error('market commands failed', slug, e));
  // keep the saved username (for "open the Syria bot" links) in step with the real bot
  if (slug !== DEFAULT_MARKET && me.username) {
    const list = s.markets.list ?? [];
    if (list.some((m) => m.slug === slug && m.bot_username !== me.username)) {
      await saveSettingsSection(c.env, 'markets', { ...s.markets, list: list.map((m) => (m.slug === slug ? { ...m, bot_username: me.username! } : m)) });
    }
  }
  await log(c, 'markets.webhook', 'settings', slug, { url, bot: me.username });
  return c.json({ ok: true, webhook: await tg(env, 'getWebhookInfo') });
});

marketRoutes.delete('/markets/:slug/webhook', async (c) => {
  requireOwner(c);
  const slug = c.req.param('slug');
  if (!MARKET_SLUG.test(slug)) fail(404, 'Unknown market');
  await tg(await botEnvOf(c.env, await getSettings(c.env, true), slug), 'deleteWebhook', { drop_pending_updates: false });
  await log(c, 'markets.webhook.delete', 'settings', slug);
  return c.json({ ok: true });
});

/**
 * Move a customer to another market. Their wallet belongs to their market (docs/MARKETS.md rule 5),
 * so a customer with a balance moves only with `move_balance: true`.
 */
marketRoutes.post('/users/:id/market', async (c) => {
  requireOwner(c);
  const id = Number(c.req.param('id'));
  const b = await body(c, z.object({ market: z.string().regex(MARKET_SLUG), move_balance: z.boolean().optional(), all_markets: z.boolean().optional() }));
  const s = await getSettings(c.env, true);
  if (getMarket(s, b.market).slug !== b.market) fail(422, 'Unknown market');
  const u = check(await db(c.env).from('users').select('id,market,balance,all_markets').eq('id', id).maybeSingle()) as { id: number; market: string | null; balance: number; all_markets?: boolean } | null;
  if (!u) fail(404, 'User not found');
  // "every market" on its own: no move, nothing about the wallet changes
  if (b.all_markets !== undefined && !!u.all_markets !== b.all_markets) {
    check(await db(c.env).from('users').update({ all_markets: b.all_markets }).eq('id', id));
    await log(c, 'user.all_markets', 'user', id, { all_markets: b.all_markets });
  }
  if ((u.market || DEFAULT_MARKET) === b.market) {
    const row = check(await db(c.env).from('users').select('*').eq('id', id).single());
    return c.json({ ok: true, unchanged: b.all_markets === undefined || !!u.all_markets === b.all_markets, user: row });
  }
  if (Number(u.balance) > 0 && !b.move_balance) fail(409, `This customer has $${Number(u.balance).toFixed(2)} in their wallet: confirm to move it with them`);
  const row = check(await db(c.env).from('users').update({ market: b.market }).eq('id', id).select('*').single());
  rememberUserMarket(id, b.market);
  await log(c, 'user.market', 'user', id, { from: u.market || DEFAULT_MARKET, to: b.market, balance: Number(u.balance) });
  return c.json({ ok: true, user: row });
});
