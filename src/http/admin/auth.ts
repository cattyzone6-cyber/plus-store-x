import type { MiddlewareHandler } from 'hono';
import type { Env } from '../../env';
import type { AdminRow } from '../../types';
import { db, must } from '../../lib/db';
import { getSettings } from '../../lib/settings';
import type { AdminEnv } from './util';

// Per-isolate cache: token → admin row (60s) so every request does not hit Supabase Auth.
const cache = new Map<string, { at: number; admin: AdminRow | null }>();
const TTL = 60_000;

function ownerEmails(raw: string | undefined): string[] {
  return (raw ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
}

export const adminAuth: MiddlewareHandler<AdminEnv> = async (c, next) => {
  const header = c.req.header('authorization') ?? '';
  const token = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
  if (!token) return c.json({ ok: false, error: 'Not signed in' }, 401);

  let entry = cache.get(token);
  if (!entry || Date.now() - entry.at > TTL) {
    const { data, error } = await db(c.env).auth.getUser(token);
    if (error || !data.user) return c.json({ ok: false, error: 'Session expired' }, 401);
    const user = data.user;
    let admin = must(await db(c.env).from('admins').select('*').eq('user_id', user.id).maybeSingle(), 'admin') as AdminRow | null;
    // only a confirmed email may claim OWNER_EMAILS (sign-ups are disabled, but never trust an unverified claim)
    const email = user.email_confirmed_at ? (user.email ?? '').toLowerCase() : '';
    if (!admin && email && ownerEmails(c.env.OWNER_EMAILS).includes(email)) {
      admin = must(
        await db(c.env).from('admins').insert({ user_id: user.id, email, role: 'owner' }).select('*').single(),
        'admin insert',
      ) as AdminRow;
    } else if (admin && admin.role !== 'owner' && ownerEmails(c.env.OWNER_EMAILS).includes(email)) {
      admin = must(await db(c.env).from('admins').update({ role: 'owner' }).eq('user_id', user.id).select('*').single(), 'admin promote') as AdminRow;
    }
    entry = { at: Date.now(), admin };
    cache.set(token, entry);
    if (cache.size > 500) {
      for (const [k, v] of cache) if (Date.now() - v.at > TTL) cache.delete(k);
    }
  }
  if (!entry.admin) return c.json({ ok: false, error: 'This account is not an admin' }, 403);
  // optional two-factor sign-in (Settings → System): admins with an authenticator need an aal2 session.
  // POST /me/mfa-changed only clears this admin's cached factor state, so it may run before the check
  // (right after removing an authenticator the cache still says "has one").
  if (!new URL(c.req.url).pathname.endsWith('/me/mfa-changed')) {
    const mfa = await needsSecondFactor(c.env, token, entry.admin.user_id);
    if (mfa === 'required') return c.json({ ok: false, error: 'MFA_REQUIRED' }, 403);
    if (mfa === 'unavailable') return c.json({ ok: false, error: 'MFA_CHECK_UNAVAILABLE' }, 503);
  }
  c.set('admin', entry.admin);
  await next();
};

/** Drop cached sessions (after role changes). */
export function clearAuthCache(): void {
  cache.clear();
  factorCache.clear();
}

// user id → has a verified authenticator (5 min)
const factorCache = new Map<string, { at: number; has: boolean }>();
const FACTOR_TTL = 5 * 60_000;

/** The session's assurance level from the Supabase JWT ("aal1" after a password, "aal2" after the code). */
export function tokenAal(token: string): string | null {
  try {
    const part = token.split('.')[1];
    const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=')));
    return typeof json.aal === 'string' ? json.aal : null;
  } catch {
    return null;
  }
}

/**
 * 'required' = this admin has a verified authenticator but the session is password-only.
 * 'unavailable' = the factor list could not be read while 2FA is required (fail closed).
 * Admins who never enrolled an authenticator are not forced (see the System page note).
 */
async function needsSecondFactor(env: Env, token: string, userId: string): Promise<'ok' | 'required' | 'unavailable'> {
  if (!(await getSettings(env)).system.require_2fa) return 'ok';
  if (tokenAal(token) === 'aal2') return 'ok';
  let f = factorCache.get(userId);
  if (!f || Date.now() - f.at > FACTOR_TTL) {
    const { data, error } = await db(env).auth.admin.mfa.listFactors({ userId });
    if (error) return 'unavailable';
    f = { at: Date.now(), has: (data?.factors ?? []).some((x) => x.status === 'verified') };
    factorCache.set(userId, f);
  }
  return f.has ? 'required' : 'ok';
}

/** Forget a user's cached factor state (after enrolling / removing an authenticator). */
export function clearFactorCache(userId: string): void {
  factorCache.delete(userId);
}
