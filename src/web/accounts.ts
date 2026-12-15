import type { Env } from '../env';
import type { Lang, UserRow } from '../types';
import { db, must } from '../lib/db';
import { randomToken, sha256Hex } from '../lib/crypto';
import { isWebOnlyId, rememberUserMarket } from '../lib/telegram';
import { MARKET_SLUG } from '../lib/markets';

// Website accounts (docs/WEBSITE.md):
//  - email + password through Supabase Auth (the same project; customers never get admin rights,
//    those need an `admins` row). A confirmed email gets an email-only customer (create_web_user).
//  - Telegram through the bot: the site shows t.me/<bot>?start=w_<code>, the customer confirms in
//    the bot, the browser that asked (holding the poll secret) is signed in. The same code kind
//    'link' connects Telegram to an email account (merge_web_user), no BotFather /setdomain needed.

// ─────────────────────────────────────────────────────────────────────────────
// Supabase Auth (GoTrue REST, anon key: what a browser could do, nothing more)
// ─────────────────────────────────────────────────────────────────────────────

export interface AuthUser {
  id: string;
  email: string;
  confirmed: boolean;
  name: string;
}

export class AuthError extends Error {
  constructor(public code: string, public status = 400) {
    super(code);
  }
}

interface GoTrueUser { id: string; email?: string; email_confirmed_at?: string | null; confirmed_at?: string | null; user_metadata?: { name?: string } ; identities?: unknown[] }

function toAuthUser(u: GoTrueUser): AuthUser {
  return {
    id: u.id,
    email: (u.email ?? '').toLowerCase(),
    confirmed: !!(u.email_confirmed_at || u.confirmed_at),
    name: String(u.user_metadata?.name ?? '').slice(0, 64),
  };
}

/** GoTrue error → one of our codes (the store shows a text per code). */
export function authErrorCode(status: number, body: Record<string, unknown>): string {
  const code = String(body.error_code ?? body.code ?? body.error ?? '').toLowerCase();
  const msg = String(body.msg ?? body.message ?? body.error_description ?? '').toLowerCase();
  if (status === 429 || code.includes('rate_limit')) return 'AUTH_RATE_LIMIT';
  if (code === 'email_not_confirmed' || msg.includes('not confirmed')) return 'AUTH_NOT_CONFIRMED';
  if (code === 'invalid_credentials' || msg.includes('invalid login')) return 'AUTH_BAD_LOGIN';
  if (code === 'user_already_exists' || code === 'email_exists' || msg.includes('already registered')) return 'AUTH_EMAIL_TAKEN';
  if (code === 'weak_password' || msg.includes('password should')) return 'AUTH_WEAK_PASSWORD';
  if (code === 'email_address_invalid' || code === 'validation_failed' || msg.includes('invalid format')) return 'AUTH_BAD_EMAIL';
  if (code === 'signup_disabled' || code === 'email_provider_disabled' || msg.includes('signups not allowed')) return 'AUTH_SIGNUP_OFF';
  if (code === 'same_password') return 'AUTH_SAME_PASSWORD';
  if (status === 401 || status === 403 || code === 'bad_jwt' || code === 'session_not_found') return 'AUTH_LINK_EXPIRED';
  return 'AUTH_FAILED';
}

async function gotrue<T>(env: Env, method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown, token?: string): Promise<T> {
  if (!env.SUPABASE_ANON_KEY) throw new AuthError('AUTH_UNAVAILABLE', 503);
  const res = await fetch(`${env.SUPABASE_URL}/auth/v1${path}`, {
    method,
    headers: {
      apikey: env.SUPABASE_ANON_KEY,
      authorization: `Bearer ${token ?? env.SUPABASE_ANON_KEY}`,
      'content-type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const code = authErrorCode(res.status, data);
    if (code === 'AUTH_FAILED') console.error('auth', path, res.status, data);
    throw new AuthError(code, res.status === 429 ? 429 : res.status >= 500 ? 503 : 400);
  }
  return data as T;
}

export const normEmail = (v: unknown): string => String(v ?? '').trim().toLowerCase().slice(0, 254);
export const validEmail = (e: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
export const validPassword = (p: unknown): p is string => typeof p === 'string' && p.length >= 8 && p.length <= 72;

/**
 * Sign up. With "Confirm email" on (it must be: see docs/WEBSITE.md) Supabase mails a link to
 * `redirectTo` and there is no session yet. An address that already exists gets the same answer
 * (Supabase does not tell, so nobody can probe which emails are customers).
 */
export async function emailSignUp(env: Env, email: string, password: string, name: string, redirectTo: string): Promise<{ confirm: boolean; user: AuthUser | null }> {
  const res = await gotrue<{ access_token?: string; user?: GoTrueUser } & GoTrueUser>(
    env, 'POST', `/signup?redirect_to=${encodeURIComponent(redirectTo)}`, { email, password, data: { name } },
  );
  const u = res.user ?? (res.id ? res : null);
  if (res.access_token && u) return { confirm: false, user: toAuthUser(u) };
  return { confirm: true, user: null };
}

export async function emailSignIn(env: Env, email: string, password: string): Promise<AuthUser> {
  const res = await gotrue<{ user: GoTrueUser }>(env, 'POST', '/token?grant_type=password', { email, password });
  const u = toAuthUser(res.user);
  if (!u.confirmed) throw new AuthError('AUTH_NOT_CONFIRMED');
  return u;
}

export async function emailRecover(env: Env, email: string, redirectTo: string): Promise<void> {
  await gotrue(env, 'POST', `/recover?redirect_to=${encodeURIComponent(redirectTo)}`, { email });
}

export async function emailResend(env: Env, email: string, redirectTo: string): Promise<void> {
  await gotrue(env, 'POST', `/resend?redirect_to=${encodeURIComponent(redirectTo)}`, { type: 'signup', email });
}

/** The user of an access token from an email link (confirm / reset). */
export async function authUserFromToken(env: Env, token: string): Promise<AuthUser> {
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token) || token.length > 4096) throw new AuthError('AUTH_LINK_EXPIRED');
  return toAuthUser(await gotrue<GoTrueUser>(env, 'GET', '/user', undefined, token));
}

export async function setPassword(env: Env, token: string, password: string): Promise<AuthUser> {
  return toAuthUser(await gotrue<GoTrueUser>(env, 'PUT', '/user', { password }, token));
}

/** The customer of a confirmed email login: the one it is connected to, or a new email-only customer. */
export async function customerForAuth(env: Env, auth: AuthUser, lang: Lang, market: string): Promise<UserRow> {
  if (!auth.confirmed) throw new AuthError('AUTH_NOT_CONFIRMED');
  const found = must(await db(env).from('users').select('*').eq('auth_user_id', auth.id).maybeSingle(), 'user by auth') as UserRow | null;
  if (found) return found;
  const res = await db(env).rpc('create_web_user', {
    p_auth: auth.id, p_email: auth.email, p_name: auth.name || auth.email.split('@')[0], p_lang: lang, p_market: market,
  });
  return must(res, 'create web user') as unknown as UserRow;
}

// ─────────────────────────────────────────────────────────────────────────────
// Telegram codes (sign in / connect through the bot)
// ─────────────────────────────────────────────────────────────────────────────

export const LINK_TTL_S = 10 * 60;
export const LINK_PREFIX = 'w_';
export type LinkKind = 'login' | 'link';

export interface LinkRow {
  code_hash: string;
  poll_hash: string;
  kind: LinkKind;
  user_id: number | null;
  market: string | null;
  telegram_id: number | null;
  confirmed_at: string | null;
  used_at: string | null;
  expires_at: string;
}

/** A /start payload from the website: w_ + 32 hex. */
export const isLinkPayload = (p: string): boolean => /^w_[0-9a-f]{32}$/.test(p);

/** New code: `code` goes into the t.me link, `poll` stays in the browser (cookie). */
export async function createLink(env: Env, kind: LinkKind, opts: { userId?: number; market: string }): Promise<{ code: string; poll: string }> {
  const code = randomToken(16);
  const poll = randomToken(32);
  must(await db(env).from('web_links').insert({
    code_hash: await sha256Hex(code),
    poll_hash: await sha256Hex(poll),
    kind,
    user_id: opts.userId ?? null,
    market: opts.market,
    expires_at: new Date(Date.now() + LINK_TTL_S * 1000).toISOString(),
  }), 'web link insert');
  return { code, poll };
}

/** The code a /start payload names, if still open (not expired, not confirmed). */
export async function openLink(env: Env, payload: string): Promise<(LinkRow & { email: string | null }) | null> {
  if (!isLinkPayload(payload)) return null;
  const row = must(await db(env).from('web_links').select('*').eq('code_hash', await sha256Hex(payload.slice(LINK_PREFIX.length))).maybeSingle(), 'web link') as LinkRow | null;
  if (!row || row.confirmed_at || Date.parse(row.expires_at) < Date.now()) return null;
  let email: string | null = null;
  if (row.kind === 'link' && row.user_id != null) {
    const u = must(await db(env).from('users').select('email').eq('id', row.user_id).maybeSingle(), 'link user') as { email: string | null } | null;
    email = u?.email ?? null;
  }
  return { ...row, email };
}

export class LinkError extends Error {}

/**
 * The bot's "Confirm" button. 'login': remembers which Telegram account confirmed. 'link': connects
 * that Telegram account to the email account now (merge), so the browser's session follows.
 */
export async function confirmLink(env: Env, payload: string, telegramUser: UserRow): Promise<{ kind: LinkKind }> {
  if (!(telegramUser.id > 0)) throw new LinkError('LINK_INVALID');
  const row = await openLink(env, payload);
  if (!row) throw new LinkError('LINK_EXPIRED');
  if (row.kind === 'link') {
    if (row.user_id == null || !isWebOnlyId(row.user_id)) throw new LinkError('LINK_EXPIRED');
    if (telegramUser.auth_user_id) throw new LinkError('LINK_ALREADY');
  }
  // claim the code first, so a double tap cannot merge twice
  const claimed = must(await db(env).from('web_links')
    .update({ telegram_id: telegramUser.id, confirmed_at: new Date().toISOString() })
    .eq('code_hash', row.code_hash).is('confirmed_at', null).select('code_hash'), 'web link confirm') as unknown[];
  if (!claimed.length) throw new LinkError('LINK_EXPIRED');
  // a new customer of the main bot who came from a store site takes that site's region (no region question)
  if (telegramUser.market_chosen === false && row.market && MARKET_SLUG.test(row.market)) {
    await db(env).from('users').update({ market: row.market, market_chosen: true }).eq('id', telegramUser.id).eq('market_chosen', false);
    telegramUser.market = row.market;
    rememberUserMarket(telegramUser.id, row.market);
    telegramUser.market_chosen = true;
  }
  if (row.kind === 'link') {
    const res = await db(env).rpc('merge_web_user', { p_from: row.user_id, p_into: telegramUser.id });
    if (res.error) {
      if (/ALREADY_LINKED/.test(res.error.message)) throw new LinkError('LINK_ALREADY');
      throw new LinkError('LINK_FAILED');
    }
  }
  return { kind: row.kind };
}

/** The browser asks whether its code was confirmed; a confirmed code is used once. */
export async function pollLink(env: Env, poll: string): Promise<{ state: 'waiting' | 'expired' } | { state: 'done'; kind: LinkKind; telegramId: number }> {
  if (!/^[0-9a-f]{64}$/.test(poll)) return { state: 'expired' };
  const hash = await sha256Hex(poll);
  const row = must(await db(env).from('web_links').select('*').eq('poll_hash', hash).maybeSingle(), 'web link poll') as LinkRow | null;
  if (!row || row.used_at || Date.parse(row.expires_at) < Date.now()) return { state: 'expired' };
  if (!row.confirmed_at || row.telegram_id == null) return { state: 'waiting' };
  const used = must(await db(env).from('web_links').update({ used_at: new Date().toISOString() })
    .eq('poll_hash', hash).is('used_at', null).select('code_hash'), 'web link use') as unknown[];
  if (!used.length) return { state: 'expired' };
  return { state: 'done', kind: row.kind, telegramId: Number(row.telegram_id) };
}

/** Cron: drop old codes. */
export async function purgeWebLinks(env: Env): Promise<void> {
  await db(env).from('web_links').delete().lt('expires_at', new Date(Date.now() - 86400_000).toISOString());
}
