import { Hono, type MiddlewareHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AdminRow } from '../types';
import { db, must } from '../lib/db';
import { getSettings } from '../lib/settings';
import { quickRoutes } from '../http/admin/quick';
import type { AdminEnv } from '../http/admin/util';
import { cleanHost, storeMarketForHost } from './hosts';
import { EDIT_SESSION_TTL_S, readEdit, signEdit, type EditGrant } from './editToken';

// Live editing on a store's own site (docs/MARKETS.md, "Edit the store on its site").
// /api/store-edit/start trades the admin's short link token for an edit cookie of this site;
// then the site calls the same "My store" endpoints as the admin panel (quick.ts) with it.
// Owners only, and only on the site of the market the link was made for.

export const storeEditApi = new Hono<AdminEnv>();

const COOKIE = 'boti_edit';
const COOKIE_PATH = '/api/store-edit';

storeEditApi.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ ok: false, error: err.message }, err.status);
  const code = (err as { code?: unknown }).code;
  if (typeof code === 'string' && /^[A-Z_]+$/.test(code)) return c.json({ ok: false, error: code }, 409);
  console.error('store edit api error', err);
  return c.json({ ok: false, error: err instanceof Error ? err.message : 'Internal error' }, 500);
});

// a store site only; writes come from this same site (JSON, or a picture upload)
storeEditApi.use('*', async (c, next) => {
  const s = await getSettings(c.env);
  const host = cleanHost(new URL(c.req.url).hostname);
  if (!storeMarketForHost(s, host)) return c.json({ ok: false, error: 'NOT_A_STORE' }, 404);
  if (c.req.method !== 'GET') {
    const ct = c.req.header('content-type') ?? '';
    let origin = '';
    try {
      origin = cleanHost(new URL(c.req.header('origin') ?? '').hostname);
    } catch {
      origin = '';
    }
    const upload = c.req.path.endsWith('/quick/upload') && ct.startsWith('multipart/form-data');
    if (origin !== host || (!upload && !ct.includes('application/json'))) return c.json({ ok: false, error: 'BAD_ORIGIN' }, 403);
  }
  await next();
});

// admin user id → owner row (60s per isolate), so a removed or demoted owner loses editing fast
const owners = new Map<string, { at: number; admin: AdminRow | null }>();

async function ownerOf(env: AdminEnv['Bindings'], grant: EditGrant): Promise<AdminRow | null> {
  const hit = owners.get(grant.a);
  if (hit && Date.now() - hit.at < 60_000) return hit.admin;
  const row = must(await db(env).from('admins').select('*').eq('user_id', grant.a).maybeSingle(), 'admin') as AdminRow | null;
  const admin = row && row.role === 'owner' ? row : null;
  owners.set(grant.a, { at: Date.now(), admin });
  if (owners.size > 100) owners.clear();
  return admin;
}

const cookieOpts = { path: COOKIE_PATH, httpOnly: true, secure: true, sameSite: 'Strict' as const };

storeEditApi.post('/start', async (c) => {
  const s = await getSettings(c.env);
  const here = storeMarketForHost(s, new URL(c.req.url).hostname)!;
  const b = await c.req.json().catch(() => ({})) as { code?: unknown };
  const grant = await readEdit(c.env, 'link', typeof b.code === 'string' ? b.code : null);
  if (!grant || grant.m !== here.slug) return c.json({ ok: false, error: 'LINK_EXPIRED' }, 401);
  if (!await ownerOf(c.env, grant)) return c.json({ ok: false, error: 'Owner only' }, 403);
  setCookie(c, COOKIE, await signEdit(c.env, 'session', grant), { ...cookieOpts, maxAge: EDIT_SESSION_TTL_S });
  return c.json({ ok: true });
});

storeEditApi.post('/stop', (c) => {
  deleteCookie(c, COOKIE, { path: COOKIE_PATH, secure: true });
  return c.json({ ok: true });
});

const editAuth: MiddlewareHandler<AdminEnv> = async (c, next) => {
  const s = await getSettings(c.env);
  const here = storeMarketForHost(s, new URL(c.req.url).hostname)!;
  const grant = await readEdit(c.env, 'session', getCookie(c, COOKIE));
  if (!grant || grant.m !== here.slug) return c.json({ ok: false, error: 'EDIT_ENDED' }, 401);
  const admin = await ownerOf(c.env, grant);
  if (!admin) return c.json({ ok: false, error: 'EDIT_ENDED' }, 401);
  c.set('admin', admin);
  await next();
};

storeEditApi.use('/me', editAuth);
storeEditApi.use('/quick', editAuth);
storeEditApi.use('/quick/*', editAuth);

storeEditApi.get('/me', async (c) => {
  const s = await getSettings(c.env);
  const here = storeMarketForHost(s, new URL(c.req.url).hostname)!;
  return c.json({ ok: true, market: here.slug, own_catalog: !!here.own_catalog });
});

// the same endpoints as admin → My store; an edit link never opens another market's site
storeEditApi.route('/', quickRoutes);
