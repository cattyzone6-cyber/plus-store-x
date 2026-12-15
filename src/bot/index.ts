import { Bot } from 'grammy';
import type { Update } from 'grammy/types';
import type { Context as HonoContext } from 'hono';
import type { AppCtx, Env } from '../env';
import type { BotContext } from './context';
import { answer, getAdmin, lang, plain, setState, tr } from './context';
import { attachReferral, isDeepLink, onCallback, onCommand, onMessage, showForceJoin, showLanguagePicker, showRegionPicker } from './router';
import { isLinkPayload } from '../web/accounts';
import { checkForceJoin } from './forceJoin';
import { getSettings } from '../lib/settings';
import { getEmojiResolver } from '../lib/emoji';
import { safeEqual } from '../lib/crypto';
import { escapeHtml } from '../lib/i18n';
import { getOrCreateUser, markBlocked } from '../services/users';
import { adminByTelegramId, notifyAdminsLater } from '../services/notify';
import { floodLimiter, floodReply } from './flood';
import { onInlineQuery } from './handlers/search';
import { button } from '../lib/telegram';
import { DEFAULT_MARKET, asShopper, getMarket, marketBotLink, marketBotToken, marketEnv, marketList, marketOfUpdate, marketWebhookSecret, multiMarket, needsRegionPick, usesMainBot } from '../lib/markets';

// Per-request data keyed by the update object (isolates serve requests concurrently,
// so nothing request-specific may live in module scope).
interface UpdateCtx {
  app: AppCtx;
  /** market of the bot that received the update (docs/MARKETS.md) */
  market: string;
  token: string;
}
const requests = new WeakMap<object, UpdateCtx>();

/** One grammY instance per bot token (main bot + one per market). */
const bots = new Map<string, Promise<Bot<BotContext>>>();

function getBot(token: string): Promise<Bot<BotContext>> {
  const hit = bots.get(token);
  if (hit) return hit;
  const bot = new Bot<BotContext>(token);
  install(bot);
  const ready = bot.init().then(() => bot);
  ready.catch(() => {
    bots.delete(token); // retry getMe on the next update
  });
  if (bots.size > 8) bots.clear(); // old tokens after a change
  bots.set(token, ready);
  return ready;
}

const GROUP_COMMANDS = /^\/(myid|admin)(@\w+)?\b/;

function install(bot: Bot<BotContext>): void {
  // 1) context: settings, emoji library, user
  bot.use(async (ctx, next) => {
    const req = requests.get(ctx.update);
    if (!req || !ctx.from || ctx.from.is_bot) return;
    const s0 = await getSettings(req.app.env);
    // with several markets, sends to this update's customer go through the bot that received it
    // (markets.ts marketEnv); anyone else is reached through their own market's bot
    const app: AppCtx = multiMarket(s0) || req.market !== DEFAULT_MARKET
      ? { ...req.app, env: marketEnv(req.app.env, req.market, req.token, ctx.from.id) }
      : req.app;
    const { env } = app;

    // inline mode (@bot query): answered without creating a user or running the gates
    if (ctx.inlineQuery) {
      try {
        await onInlineQuery(ctx, app);
      } catch (e) {
        console.error('inline query failed', e);
      }
      return;
    }

    if (ctx.myChatMember) {
      if (ctx.myChatMember.chat.type === 'private' && ctx.myChatMember.new_chat_member.status === 'kicked') await markBlocked(env, ctx.from.id);
      return;
    }

    const isPrivate = ctx.chat?.type === 'private';
    if (!isPrivate) {
      // in groups (e.g. the admin alerts chat) only admin buttons and a couple of commands work
      const cbData = ctx.callbackQuery?.data ?? '';
      const ok = cbData.startsWith('adm:') || cbData === 'ad' || cbData.startsWith('ad:') || GROUP_COMMANDS.test(ctx.message?.text ?? '');
      if (!ok) return;
    }

    const s = s0;
    const botMarket = getMarket(s, req.market);
    // flood control: over the limit, drop the update (admins exempt; looked up only then)
    const flood = floodLimiter.check(ctx.from.id, s.bot.flood_limit);
    if (flood !== 'ok' && !(await adminByTelegramId(env, ctx.from.id).catch(() => null))) return floodReply(ctx, flood, s);
    const em = await getEmojiResolver(env, s);
    // in the main bot, a new customer picks their region when other markets share it
    const pick = botMarket.slug === DEFAULT_MARKET && needsRegionPick(s);
    const { user, isNew } = await getOrCreateUser(env, ctx.from, botMarket.default_lang || s.bot.default_lang, botMarket.slug, !pick);
    // a customer of a market without its own bot shops here in their market (prices, currency, methods);
    // a customer of every market shops in this bot's market
    const market = user.all_markets && multiMarket(s) ? botMarket : marketOfUpdate(s, botMarket.slug, user.market);
    ctx.st = { app, env, s, em, user: asShopper(s, user, market), market, isNewUser: isNew, answered: false };

    if (isNew && s.notifications.events.new_user) {
      const name = escapeHtml([ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(' '));
      notifyAdminsLater(app, 'new_user', `👤 <b>New user</b>: ${name}${ctx.from.username ? ` @${escapeHtml(ctx.from.username)}` : ''} <code>${ctx.from.id}</code>`);
    }

    try {
      await next();
    } catch (e) {
      console.error('bot handler error', e);
      try {
        if (ctx.callbackQuery) await answer(ctx, plain(tr(ctx, 'err_generic')), true);
        else await ctx.reply(tr(ctx, 'err_generic'), { parse_mode: 'HTML' });
      } catch {
        // ignore
      }
    } finally {
      if (ctx.callbackQuery && !ctx.st.answered) await answer(ctx);
    }
  });

  // 2) gates for customers in private chats: ban, maintenance, language, force join
  bot.use(async (ctx, next) => {
    if (ctx.chat?.type !== 'private') return next();
    const { s, user } = ctx.st;
    const data = ctx.callbackQuery?.data ?? '';
    const text = ctx.message?.text ?? '';
    if (data.startsWith('adm:') || data === 'ad' || data.startsWith('ad:') || /^\/(myid|admin|emoji|setemoji|cancel)\b/.test(text)) return next();

    if (user.is_banned) {
      if (ctx.callbackQuery) return answer(ctx, plain(tr(ctx, 'banned')), true);
      return void (await ctx.reply(tr(ctx, 'banned'), { parse_mode: 'HTML' }));
    }

    // markets: a customer shops only in the bot of their own market; admins use every bot
    const home = user.market || DEFAULT_MARKET;
    if (home !== ctx.st.market.slug && multiMarket(s) && !(await getAdmin(ctx))) {
      const theirs = getMarket(s, home);
      const name = lang(ctx) === 'ar' ? theirs.name_ar || theirs.name_en : theirs.name_en;
      const link = marketBotLink(s, theirs);
      if (ctx.callbackQuery) await answer(ctx);
      return void (await ctx.reply(tr(ctx, link ? 'market_other_bot' : 'market_other_bot_nolink', { market: name }), {
        parse_mode: 'HTML',
        reply_markup: link ? ({ inline_keyboard: [[button({ text: tr(ctx, 'btn_market_open_bot', { market: name }), url: link, style: 'primary' }, ctx.st.em)]] } as never) : undefined,
      }));
    }
    if (ctx.st.isNewUser && !ctx.st.market.active && !(await getAdmin(ctx))) {
      return void (await ctx.reply(tr(ctx, 'market_closed'), { parse_mode: 'HTML' }));
    }

    if (s.bot.maintenance_mode && !(await getAdmin(ctx))) {
      if (ctx.callbackQuery) return answer(ctx, plain(tr(ctx, 'maintenance')), true);
      return void (await ctx.reply(tr(ctx, 'maintenance'), { parse_mode: 'HTML' }));
    }

    if (s.bot.ask_lang_on_start && !user.lang_chosen && !data.startsWith('lang:')) {
      const m = /^\/start(?:@\w+)?\s+(\S+)/.exec(text);
      if (m) await attachReferral(ctx, m[1]);
      if (m && isDeepLink(m[1])) await setState(ctx, { kind: 'pending_link', data: { payload: m[1] } });
      return showLanguagePicker(ctx);
    }

    // markets sharing the main bot: a new customer picks their region once (after the language);
    // a website sign-in code takes the region of the site instead (web/accounts.ts confirmLink)
    if (user.market_chosen === false && !data.startsWith('lang:') && !data.startsWith('mkt:') && !data.startsWith('wl')
      && ctx.st.market.slug === DEFAULT_MARKET && needsRegionPick(s) && !(await getAdmin(ctx))) {
      const m = /^\/start(?:@\w+)?\s+(\S+)/.exec(text);
      if (!(m && isLinkPayload(m[1]))) {
        if (m) await attachReferral(ctx, m[1]);
        if (m && isDeepLink(m[1])) await setState(ctx, { kind: 'pending_link', data: { payload: m[1] } });
        return showRegionPicker(ctx);
      }
    }

    if (s.force_join.enabled && data !== 'fj' && !data.startsWith('lang:') && !data.startsWith('mkt:') && !(await getAdmin(ctx))) {
      const m = /^\/start(?:@\w+)?\s+(\S+)/.exec(text);
      if (m) await attachReferral(ctx, m[1]);
      const missing = await checkForceJoin(ctx);
      if (missing.length) {
        if (m && isDeepLink(m[1])) await setState(ctx, { kind: 'pending_link', data: { payload: m[1] } });
        return showForceJoin(ctx, missing);
      }
    }
    return next();
  });

  // 3) routing
  bot.on('callback_query:data', (ctx) => onCallback(ctx, ctx.callbackQuery.data, ctx.me.username));

  bot.on('message', async (ctx) => {
    const text = ctx.message.text ?? (ctx.message.caption?.startsWith('/') ? ctx.message.caption : '');
    const cmd = /^\/([a-zA-Z0-9_]+)(?:@(\w+))?(?:\s+([\s\S]*))?$/.exec(text ?? '');
    if (cmd && (!cmd[2] || cmd[2].toLowerCase() === ctx.me.username.toLowerCase())) {
      return onCommand(ctx, cmd[1].toLowerCase(), (cmd[3] ?? '').trim(), ctx.me.username);
    }
    if (ctx.chat.type !== 'private') return;
    return onMessage(ctx);
  });
}

/** POST /webhook/telegram (main bot) and /webhook/telegram/:market (a market's own bot). */
export async function handleTelegramWebhook(c: HonoContext<{ Bindings: Env }>, marketSlug = DEFAULT_MARKET): Promise<Response> {
  const env = c.env;
  if (!env.TELEGRAM_WEBHOOK_SECRET) return c.text('unauthorized', 401);
  let token = env.TELEGRAM_BOT_TOKEN;
  if (marketSlug !== DEFAULT_MARKET) {
    const s = await getSettings(env);
    const m = marketList(s).find((x) => x.slug === marketSlug);
    // a market that uses the main bot has no webhook of its own
    if (!m || usesMainBot(m)) return c.text('Not found', 404);
    token = (await marketBotToken(env, marketSlug)) ?? '';
    if (!token) return c.text('Not found', 404);
  }
  const secret = c.req.header('X-Telegram-Bot-Api-Secret-Token') ?? '';
  if (!safeEqual(secret, await marketWebhookSecret(env, marketSlug))) return c.text('unauthorized', 401);

  let update: Update;
  try {
    update = await c.req.json<Update>();
  } catch {
    return c.text('bad request', 400);
  }

  let waitUntil: AppCtx['waitUntil'];
  try {
    const ec = c.executionCtx;
    waitUntil = (p) => ec.waitUntil(p);
  } catch {
    waitUntil = (p) => void p.catch((e) => console.error('background task failed', e));
  }
  const app: AppCtx = { env, waitUntil };

  try {
    const bot = await getBot(token);
    requests.set(update, { app, market: marketSlug, token });
    await bot.handleUpdate(update);
  } catch (e) {
    // never make Telegram retry an update that crashed: log and acknowledge
    console.error('update failed', update.update_id, e);
  }
  return c.json({ ok: true });
}
