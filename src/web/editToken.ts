import type { Env } from '../env';
import { hex, safeEqual } from '../lib/crypto';

// Live editing of a store from its own site (docs/MARKETS.md, "Edit the store on its site").
// The owner opens it from admin → My store: the admin API signs a short link token for one
// market's site, the site trades it for an edit cookie. Both are HMAC-signed, never stored.

/** The link token lives in the address's #fragment (never sent to a server) for this long. */
export const EDIT_LINK_TTL_S = 120;
/** An edit session on a site lasts this long; the owner opens a new one from the admin. */
export const EDIT_SESSION_TTL_S = 12 * 3600;

export interface EditGrant {
  /** admin user id (Supabase auth user) */
  a: string;
  /** market slug whose site it is for */
  m: string;
}

type Kind = 'link' | 'session';

async function sign(env: Env, data: string): Promise<string> {
  const secret = `store-edit:${env.ENCRYPTION_KEY || env.TELEGRAM_WEBHOOK_SECRET}`;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data)));
}

const b64url = (str: string) => btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (str: string) => atob(str.replace(/-/g, '+').replace(/_/g, '/'));

export async function signEdit(env: Env, kind: Kind, grant: EditGrant, nowMs = Date.now()): Promise<string> {
  const ttl = kind === 'link' ? EDIT_LINK_TTL_S : EDIT_SESSION_TTL_S;
  const payload = b64url(JSON.stringify({ k: kind, a: grant.a, m: grant.m, exp: Math.floor(nowMs / 1000) + ttl }));
  return `${payload}.${await sign(env, payload)}`;
}

export async function readEdit(env: Env, kind: Kind, value: string | null | undefined, nowMs = Date.now()): Promise<EditGrant | null> {
  if (!value || value.length > 600) return null;
  const [payload, sig] = value.split('.');
  if (!payload || !sig || !/^[A-Za-z0-9_-]+$/.test(payload)) return null;
  if (!safeEqual(await sign(env, payload), sig)) return null;
  try {
    const d = JSON.parse(unb64url(payload)) as { k?: string; a?: unknown; m?: unknown; exp?: number };
    if (d.k !== kind || typeof d.a !== 'string' || typeof d.m !== 'string' || !(Number(d.exp) > nowMs / 1000)) return null;
    return { a: d.a, m: d.m };
  } catch {
    return null;
  }
}
