import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Env } from '../env';
import type { AppSettings } from '../lib/settings';
import type { UserRow } from '../types';
import { db, must } from '../lib/db';
import { hex, randomToken, safeEqual, sha256Hex } from '../lib/crypto';
import { getUser } from '../services/users';
import { cookieDomainFor } from './hosts';

// Website sign-in: the Telegram Login Widget (the customer's Telegram account IS their store
// account, the same one the bot uses), then an opaque session cookie. Only a hash of the
// cookie token is stored (web_sessions).

export const SESSION_COOKIE = 'boti_sid';
const PENDING_COOKIE = 'boti_signup';
export const LANG_COOKIE = 'boti_lang';
const SESSION_DAYS = 30;
/** A widget answer older than this is refused (replays of a leaked login link). */
const LOGIN_MAX_AGE_S = 24 * 3600;
const PENDING_MAX_AGE_S = 30 * 60;

export interface TelegramLogin {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  auth_date: number;
}

const LOGIN_FIELDS = ['id', 'first_name', 'last_name', 'username', 'photo_url', 'auth_date'];

async function hmacHexRaw(keyBytes: ArrayBuffer | Uint8Array, data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)));
}

/**
 * Check a Telegram Login Widget answer (https://core.telegram.org/widgets/login#checking-authorization):
 * hash = hex HMAC-SHA256(key = SHA256(bot token), "key=value" lines of the other fields, sorted).
 */
export async function verifyTelegramLogin(raw: Record<string, unknown>, botToken: string, nowMs = Date.now()): Promise<TelegramLogin | null> {
  const hash = typeof raw.hash === 'string' ? raw.hash.toLowerCase() : '';
  if (!/^[0-9a-f]{64}$/.test(hash) || !botToken) return null;
  const fields: Record<string, string> = {};
  for (const k of LOGIN_FIELDS) {
    const v = raw[k];
    if (v === undefined || v === null || v === '') continue;
    if (typeof v !== 'string' && typeof v !== 'number') return null;
    fields[k] = String(v);
  }
  const dataCheck = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join('\n');
  const secret = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(botToken));
  if (!safeEqual(await hmacHexRaw(secret, dataCheck), hash)) return null;
  const id = Number(fields.id);
  const authDate = Number(fields.auth_date);
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isFinite(authDate)) return null;
  if (nowMs / 1000 - authDate > LOGIN_MAX_AGE_S || authDate - nowMs / 1000 > 300) return null;
  return {
    id,
    auth_date: authDate,
    ...(fields.first_name ? { first_name: fields.first_name.slice(0, 64) } : {}),
    ...(fields.last_name ? { last_name: fields.last_name.slice(0, 64) } : {}),
    ...(fields.username ? { username: fields.username.slice(0, 64) } : {}),
    ...(fields.photo_url && /^https:\/\//.test(fields.photo_url) ? { photo_url: fields.photo_url.slice(0, 500) } : {}),
  };
}

function cookieOpts(s: AppSettings, c: Context, maxAge: number) {
  const domain = cookieDomainFor(s, new URL(c.req.url).hostname);
  return { path: '/', httpOnly: true, secure: true, sameSite: 'Lax' as const, maxAge, ...(domain ? { domain } : {}) };
}

// ─────────────────────────────────────────────────────────────────────────────
// Sessions
// ─────────────────────────────────────────────────────────────────────────────

export async function startSession(c: Context<{ Bindings: Env }>, s: AppSettings, userId: number): Promise<void> {
  const token = randomToken(32);
  must(await db(c.env).from('web_sessions').insert({
    token_hash: await sha256Hex(token),
    user_id: userId,
    expires_at: new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString(),
    user_agent: (c.req.header('user-agent') ?? '').slice(0, 200) || null,
  }), 'web session insert');
  setCookie(c, SESSION_COOKIE, token, cookieOpts(s, c, SESSION_DAYS * 86400));
}

/** The signed-in customer, or null (no cookie, unknown / expired session, banned). */
export async function sessionUser(c: Context<{ Bindings: Env }>): Promise<UserRow | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const hash = await sha256Hex(token);
  const row = must(await db(c.env).from('web_sessions').select('user_id,expires_at,last_seen_at').eq('token_hash', hash).maybeSingle(), 'web session') as
    { user_id: number; expires_at: string; last_seen_at: string } | null;
  if (!row || Date.parse(row.expires_at) < Date.now()) return null;
  const user = await getUser(c.env, row.user_id);
  if (!user || user.is_banned) return null;
  if (Date.now() - Date.parse(row.last_seen_at) > 3600_000) {
    c.executionCtx.waitUntil(Promise.resolve(db(c.env).from('web_sessions').update({ last_seen_at: new Date().toISOString() }).eq('token_hash', hash)));
  }
  return user;
}

export async function endSession(c: Context<{ Bindings: Env }>, s: AppSettings): Promise<void> {
  const token = getCookie(c, SESSION_COOKIE);
  if (token && /^[0-9a-f]{64}$/.test(token)) await db(c.env).from('web_sessions').delete().eq('token_hash', await sha256Hex(token));
  const { domain } = cookieOpts(s, c, 0) as { domain?: string };
  deleteCookie(c, SESSION_COOKIE, { path: '/', secure: true, ...(domain ? { domain } : {}) });
}

/** Cron: drop expired sessions. */
export async function purgeWebSessions(env: Env): Promise<void> {
  await db(env).from('web_sessions').delete().lt('expires_at', new Date().toISOString());
}

// ─────────────────────────────────────────────────────────────────────────────
// A first sign-in waits for the region choice: the verified Telegram account is kept
// in a short-lived signed cookie until the customer picks Global / Syria.
// ─────────────────────────────────────────────────────────────────────────────

async function pendingKey(env: Env): Promise<string> {
  return `web-signup:${env.ENCRYPTION_KEY || env.TELEGRAM_WEBHOOK_SECRET}`;
}

const b64url = (str: string) => btoa(unescape(encodeURIComponent(str))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (str: string) => decodeURIComponent(escape(atob(str.replace(/-/g, '+').replace(/_/g, '/'))));

export async function signPending(env: Env, login: TelegramLogin, nowMs = Date.now()): Promise<string> {
  const payload = b64url(JSON.stringify({ ...login, exp: Math.floor(nowMs / 1000) + PENDING_MAX_AGE_S }));
  return `${payload}.${await hmacHexRaw(new TextEncoder().encode(await pendingKey(env)), payload)}`;
}

export async function readPending(env: Env, value: string | undefined, nowMs = Date.now()): Promise<TelegramLogin | null> {
  if (!value || value.length > 2000) return null;
  const [payload, sig] = value.split('.');
  if (!payload || !sig) return null;
  if (!safeEqual(await hmacHexRaw(new TextEncoder().encode(await pendingKey(env)), payload), sig)) return null;
  try {
    const data = JSON.parse(unb64url(payload)) as TelegramLogin & { exp: number };
    if (!(data.exp > nowMs / 1000) || !Number.isSafeInteger(data.id)) return null;
    const { exp: _exp, ...login } = data;
    return login;
  } catch {
    return null;
  }
}

export async function setPending(c: Context<{ Bindings: Env }>, s: AppSettings, login: TelegramLogin): Promise<void> {
  setCookie(c, PENDING_COOKIE, await signPending(c.env, login), cookieOpts(s, c, PENDING_MAX_AGE_S));
}

export async function takePending(c: Context<{ Bindings: Env }>, s: AppSettings): Promise<TelegramLogin | null> {
  const login = await readPending(c.env, getCookie(c, PENDING_COOKIE));
  if (login) {
    const { domain } = cookieOpts(s, c, 0) as { domain?: string };
    deleteCookie(c, PENDING_COOKIE, { path: '/', secure: true, ...(domain ? { domain } : {}) });
  }
  return login;
}

export async function peekPending(c: Context<{ Bindings: Env }>): Promise<TelegramLogin | null> {
  return readPending(c.env, getCookie(c, PENDING_COOKIE));
}
