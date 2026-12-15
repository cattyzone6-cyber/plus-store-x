import type { Env } from '../env';
import type { ButtonStyle } from '../types';
import type { EmojiResolver } from './emoji';
import { db } from './db';
import { getSettings, peekSettings } from './settings';
import { baseBotToken, DEFAULT_MARKET, envChatUser, envMarket, marketBotToken, multiMarket } from './markets';

// Minimal raw Bot API client for sending outside of a grammY update context
// (cron jobs, webhooks, admin panel actions, notifications).

export interface InlineButton {
  text: string;
  callback_data?: string;
  url?: string;
  copy_text?: { text: string };
  web_app?: { url: string };
  /** Bot API 9.4: 'primary' (blue) | 'success' (green) | 'danger' (red); omit for default */
  style?: Exclude<ButtonStyle, 'default'>;
  /** Bot API 9.4: custom emoji shown before the text (needs premium owner) */
  icon_custom_emoji_id?: string;
}
export type InlineKeyboard = InlineButton[][];

export class TelegramError extends Error {
  constructor(public method: string, public code: number, public description: string, public retryAfter?: number) {
    super(`Telegram ${method} failed (${code}): ${description}`);
  }
  /** user blocked the bot / deleted account / chat not found */
  get isUnreachable(): boolean {
    return this.code === 403 || /chat not found|user is deactivated|bot was blocked/i.test(this.description);
  }
  get isNotModified(): boolean {
    return /message is not modified/i.test(this.description);
  }
}

/**
 * Customers who signed up on the website with an email and have not connected Telegram get ids
 * from -5e15 down (migration 20261216000001): Telegram never uses them (chat ids fit in 52 bits).
 * Nothing is ever sent to them; a send fails like one to a user who blocked the bot.
 */
export const WEB_USER_ID_MAX = -5_000_000_000_000_000;
export const isWebOnlyId = (id: unknown): boolean => {
  const n = typeof id === 'number' ? id : typeof id === 'string' && /^-?\d+$/.test(id) ? Number(id) : NaN;
  return Number.isFinite(n) && n <= WEB_USER_ID_MAX;
};
function refuseWebOnly(method: string, chatId: unknown): void {
  if (isWebOnlyId(chatId)) throw new TelegramError(method, 403, 'Forbidden: website customer without Telegram');
}

// ─────────────────────────────────────────────────────────────────────────────
// Markets: a customer has only started the bot of their own market, so a message
// sent outside an update (cron, admin panel, webhooks) goes through that bot.
// ─────────────────────────────────────────────────────────────────────────────

const userMarkets = new Map<number, { at: number; slug: string }>();
const USER_MARKET_TTL = 10 * 60_000;

/** Keep the per-isolate customer → market cache in step after a change. */
export function rememberUserMarket(userId: number, slug: string): void {
  if (userMarkets.size > 5000) userMarkets.clear();
  userMarkets.set(userId, { at: Date.now(), slug });
}

async function userMarketSlug(env: Env, userId: number): Promise<string> {
  const c = userMarkets.get(userId);
  if (c && Date.now() - c.at < USER_MARKET_TTL) return c.slug;
  const { data } = await db(env).from('users').select('market').eq('id', userId).maybeSingle();
  const slug = (data as { market?: string } | null)?.market || DEFAULT_MARKET;
  rememberUserMarket(userId, slug);
  return slug;
}

/** Bot of a customer's market (the only bot they started); the main bot when markets are off. */
export async function userBotToken(env: Env, userId: number): Promise<string> {
  const base = baseBotToken(env);
  if (!(userId > 0)) return base;
  try {
    const s = peekSettings() ?? (await getSettings(env));
    if (!multiMarket(s)) return base;
    const slug = await userMarketSlug(env, userId);
    if (slug === DEFAULT_MARKET) return base;
    return (await marketBotToken(env, slug)) || base;
  } catch (e) {
    console.error('bot token lookup failed', e);
    return base;
  }
}

/**
 * Bot token for a call. No chat (getMe, setWebhook, setMyCommands, getFile, answerCallbackQuery):
 * the Env's own bot, so a market Env talks to the market's bot. With a chat: the Env's own bot inside
 * a market update, else the bot of the chat's market.
 */
export async function botTokenFor(env: Env, chatId: unknown): Promise<string> {
  if (chatId === undefined || chatId === null || chatId === '') return env.TELEGRAM_BOT_TOKEN;
  const id = typeof chatId === 'number' ? chatId : typeof chatId === 'string' && /^-?\d+$/.test(chatId) ? Number(chatId) : 0;
  // inside a market bot's update, the customer of that update is answered by that bot
  if (envMarket(env) && id !== 0 && id === envChatUser(env)) return env.TELEGRAM_BOT_TOKEN;
  if (id <= 0) return baseBotToken(env); // groups / channels / @usernames: the main bot
  return userBotToken(env, id);
}

async function rawTg<T>(token: string, method: string, params: Record<string, unknown> | FormData): Promise<T> {
  const form = params instanceof FormData;
  refuseWebOnly(method, form ? params.get('chat_id') : params.chat_id);
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: form ? undefined : { 'content-type': 'application/json' },
    body: form ? params : JSON.stringify(params),
  });
  const body = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string; error_code?: number; parameters?: { retry_after?: number } };
  if (!body.ok) throw new TelegramError(method, body.error_code ?? res.status, body.description ?? 'unknown error', body.parameters?.retry_after);
  return body.result as T;
}

/**
 * Send a photo (or file) by Telegram file id to a chat, when the file may have been received by
 * another bot (a Syria customer's proof shown in the admin group of the main bot). File ids work only
 * with the bot that received them, so across bots the file is downloaded and uploaded again.
 * `from`: the customer who sent it (their market's bot), or the token of the bot that received it.
 */
export async function sendFileAcrossBots(
  env: Env,
  chatId: number | string,
  fileId: string,
  from: { userId?: number; token?: string },
  captionHtml = '',
  opts: SendOptions = {},
): Promise<void> {
  const dst = await botTokenFor(env, chatId);
  const src = from.token ?? (from.userId ? await userBotToken(env, from.userId) : dst);
  const extra = {
    caption: captionHtml || undefined,
    parse_mode: captionHtml ? 'HTML' : undefined,
    reply_markup: opts.keyboard ? { inline_keyboard: opts.keyboard } : undefined,
    disable_notification: opts.silent,
  };
  if (src === dst) {
    try {
      await rawTg(dst, 'sendPhoto', { chat_id: chatId, photo: fileId, ...extra });
    } catch {
      await rawTg(dst, 'sendDocument', { chat_id: chatId, document: fileId, ...extra });
    }
    return;
  }
  // already uploaded to this bot (e.g. a broadcast picture): reuse its own file id
  const cacheKey = `${fileId}|${dst.split(':')[0]}`;
  const known = crossBotFiles.get(cacheKey);
  if (known) {
    try {
      await rawTg(dst, known.photo ? 'sendPhoto' : 'sendDocument', { chat_id: chatId, [known.photo ? 'photo' : 'document']: known.id, ...extra });
      return;
    } catch {
      crossBotFiles.delete(cacheKey);
    }
  }
  const file = await rawTg<{ file_path?: string }>(src, 'getFile', { file_id: fileId });
  if (!file.file_path) throw new TelegramError('getFile', 404, 'file not available');
  const res = await fetch(`https://api.telegram.org/file/bot${src}/${file.file_path}`);
  if (!res.ok) throw new TelegramError('getFile', res.status, 'download failed');
  const blob = await res.blob();
  const name = file.file_path.split('/').pop() || 'file';
  const isPhoto = /\.(jpe?g|png|webp)$/i.test(name);
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append(isPhoto ? 'photo' : 'document', blob, name);
  if (extra.caption) { form.append('caption', extra.caption); form.append('parse_mode', 'HTML'); }
  if (extra.reply_markup) form.append('reply_markup', JSON.stringify(extra.reply_markup));
  if (extra.disable_notification) form.append('disable_notification', 'true');
  const sent = await rawTg<{ photo?: { file_id: string }[]; document?: { file_id: string } }>(dst, isPhoto ? 'sendPhoto' : 'sendDocument', form);
  const newId = isPhoto ? sent.photo?.[sent.photo.length - 1]?.file_id : sent.document?.file_id;
  if (newId) {
    if (crossBotFiles.size > 500) crossBotFiles.clear();
    crossBotFiles.set(cacheKey, { id: newId, photo: isPhoto });
  }
}

/** file id in another bot → that bot's own id for the same file (per isolate) */
const crossBotFiles = new Map<string, { id: string; photo: boolean }>();

export async function tg<T = unknown>(env: Env, method: string, params: Record<string, unknown> = {}): Promise<T> {
  refuseWebOnly(method, params.chat_id);
  const token = await botTokenFor(env, params.chat_id);
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(params),
  });
  const body = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string; error_code?: number; parameters?: { retry_after?: number } };
  if (!body.ok) {
    throw new TelegramError(method, body.error_code ?? res.status, body.description ?? 'unknown error', body.parameters?.retry_after);
  }
  return body.result as T;
}

export interface SendOptions {
  keyboard?: InlineKeyboard;
  disablePreview?: boolean;
  replyTo?: number;
  silent?: boolean;
}

export function sendMessage(env: Env, chatId: number | string, html: string, opts: SendOptions = {}) {
  return tg<{ message_id: number }>(env, 'sendMessage', {
    chat_id: chatId,
    text: html,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: opts.disablePreview ?? true },
    reply_markup: opts.keyboard ? { inline_keyboard: opts.keyboard } : undefined,
    reply_parameters: opts.replyTo ? { message_id: opts.replyTo, allow_sending_without_reply: true } : undefined,
    disable_notification: opts.silent,
  });
}

export function sendPhoto(env: Env, chatId: number | string, photo: string, captionHtml: string, opts: SendOptions = {}) {
  return tg<{ message_id: number }>(env, 'sendPhoto', {
    chat_id: chatId,
    photo,
    caption: captionHtml,
    parse_mode: 'HTML',
    reply_markup: opts.keyboard ? { inline_keyboard: opts.keyboard } : undefined,
    disable_notification: opts.silent,
  });
}

/** Send a text file (e.g. "Download as TXT"). */
export async function sendTextDocument(env: Env, chatId: number | string, filename: string, content: string, captionHtml?: string) {
  refuseWebOnly('sendDocument', chatId);
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('document', new Blob([content], { type: 'text/plain' }), filename);
  if (captionHtml) {
    form.append('caption', captionHtml);
    form.append('parse_mode', 'HTML');
  }
  const res = await fetch(`https://api.telegram.org/bot${await botTokenFor(env, chatId)}/sendDocument`, { method: 'POST', body: form });
  const body = (await res.json()) as { ok: boolean; description?: string; error_code?: number };
  if (!body.ok) throw new TelegramError('sendDocument', body.error_code ?? res.status, body.description ?? 'unknown');
}

// ─────────────────────────────────────────────────────────────────────────────
// Button builder: applies colors + custom emoji icon, falls back to plain emoji
// ─────────────────────────────────────────────────────────────────────────────

export interface ButtonSpec {
  text: string;
  /** emoji library key (see DEFAULT_EMOJIS) */
  emoji?: string;
  /** explicit custom emoji id (e.g. from a product) + fallback char */
  customEmojiId?: string | null;
  fallbackEmoji?: string | null;
  style?: ButtonStyle | null;
  data?: string;
  url?: string;
  copy?: string;
  webApp?: string;
}

export function button(spec: ButtonSpec, em?: EmojiResolver): InlineButton {
  const iconId = (em?.premium && spec.customEmojiId) || (spec.emoji ? em?.iconId(spec.emoji) : undefined);
  const plain = spec.fallbackEmoji ?? (spec.emoji ? em?.char(spec.emoji) : '') ?? '';
  const b: InlineButton = { text: iconId || !plain ? spec.text : `${plain} ${spec.text}` };
  if (iconId) b.icon_custom_emoji_id = iconId;
  if (spec.style && spec.style !== 'default') b.style = spec.style;
  if (spec.url) b.url = spec.url;
  else if (spec.copy) b.copy_text = { text: spec.copy };
  else if (spec.webApp) b.web_app = { url: spec.webApp };
  else b.callback_data = spec.data ?? 'noop';
  return b;
}

/** Split a flat list of buttons into rows of `cols`. */
export function grid(buttons: InlineButton[], cols: number): InlineKeyboard {
  const rows: InlineKeyboard = [];
  for (let i = 0; i < buttons.length; i += cols) rows.push(buttons.slice(i, i + cols));
  return rows;
}
