import { Hono } from 'hono';
import { z } from 'zod';
import type { ProviderRow } from '../../types';
import { db } from '../../lib/db';
import { customSecretKey, getSecret, getSettings, saveSettingsSection, setSecret, baseUrl, type CustomGatewayConfig } from '../../lib/settings';
import { parseLibrary, SPEC_ID_RE, validatePaymentSpec, validateSpec, type ApiSpec } from '../../lib/spec';
import { mask } from '../../lib/crypto';
import { body, check, fail, log, requireOwner, type AdminEnv } from './util';

// The coder's API library (boti.ghawi.app) and custom payment gateways. Owner only.

export const libraryRoutes = new Hono<AdminEnv>();
for (const p of ['/library', '/library/*', '/specs/*', '/payments/custom', '/payments/custom/*']) {
  libraryRoutes.use(p, async (c, next) => { requireOwner(c); await next(); });
}

async function libraryAccess(env: AdminEnv['Bindings']): Promise<{ url: string; key: string | null }> {
  const s = await getSettings(env);
  const url = (env.LIBRARY_URL || s.system.library_url || '').trim();
  const key = env.LIBRARY_KEY || (await getSecret(env, 'library_key'));
  return { url, key: key || null };
}

/** Specs in the library + what is installed here (providers kind 'spec', custom gateways). */
libraryRoutes.get('/library', async (c) => {
  const { url, key } = await libraryAccess(c.env);
  const s = await getSettings(c.env, true);
  const providers = check(await db(c.env).from('providers').select('id,name,config').eq('kind', 'spec')) as Pick<ProviderRow, 'id' | 'name' | 'config'>[];
  const installedProviders = providers.map((p) => {
    const spec = (p.config ?? {}).spec as Partial<ApiSpec> | undefined;
    return { provider_id: p.id, name: p.name, spec_id: spec?.id ?? null, version: Number(spec?.version ?? 0) };
  });
  const installedGateways = (s.payments.custom ?? []).map((g) => {
    const spec = g.spec as Partial<ApiSpec> | undefined;
    return { gateway_id: g.id, name: g.name_en, spec_id: spec?.id ?? null, version: Number(spec?.version ?? 0) };
  });
  const base = { url, configured: !!(url && key), installed: { providers: installedProviders, gateways: installedGateways } };
  if (!url || !key) return c.json({ ok: true, ...base, specs: [] as ApiSpec[], error: null });

  try {
    const res = await fetch(url, { headers: { authorization: `Bearer ${key}`, accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return c.json({ ok: true, ...base, specs: [], error: res.status === 401 || res.status === 403 ? 'The library rejected the key' : `Library answered HTTP ${res.status}` });
    const specs = parseLibrary(await res.json());
    return c.json({ ok: true, ...base, specs, error: null });
  } catch (e) {
    return c.json({ ok: true, ...base, specs: [], error: `Library unreachable: ${(e as Error).message}`.slice(0, 200) });
  }
});

/** Validate a pasted definition (the panel shows the errors as you type). */
libraryRoutes.post('/specs/validate', async (c) => {
  const b = await body(c, z.object({ spec: z.unknown() }));
  const r = validateSpec(b.spec);
  return c.json({ ok: true, valid: r.ok, errors: r.ok ? [] : r.errors, spec: r.ok ? r.spec : null });
});

// ─────────────────────────────────────────────────────────────────────────────
// Custom payment gateways
// ─────────────────────────────────────────────────────────────────────────────

async function publicGateway(env: AdminEnv['Bindings'], g: CustomGatewayConfig, hook: string) {
  const [token, secret] = await Promise.all([
    getSecret(env, customSecretKey(g.id, 'token')).catch(() => null),
    getSecret(env, customSecretKey(g.id, 'webhook_secret')).catch(() => null),
  ]);
  return {
    ...g,
    method: `c_${g.id}`,
    webhook_url: hook ? `${hook}/webhook/custom/${g.id}` : '',
    token: { set: !!token, masked: mask(token) },
    webhook_secret: { set: !!secret, masked: mask(secret) },
  };
}

libraryRoutes.get('/payments/custom', async (c) => {
  const s = await getSettings(c.env, true);
  const hook = baseUrl(s, c.req.raw);
  const gateways = await Promise.all((s.payments.custom ?? []).map((g) => publicGateway(c.env, g, hook)));
  return c.json({ ok: true, gateways });
});

const gatewaySchema = z.object({
  name_en: z.string().trim().min(1).max(60),
  name_ar: z.string().trim().max(60).default(''),
  enabled: z.boolean().default(false),
  fee_percent: z.number().min(0).max(50).default(0),
  min_amount: z.number().min(0).max(100_000).default(0),
  base_url: z.string().trim().max(300).default(''),
  spec: z.unknown(),
});

libraryRoutes.put('/payments/custom/:id', async (c) => {
  const id = c.req.param('id');
  if (!SPEC_ID_RE.test(id)) fail(422, 'The id must be 2-31 characters: a-z, 0-9 and -');
  const b = await body(c, gatewaySchema);
  const v = validatePaymentSpec(typeof b.spec === 'string' ? (() => { try { return JSON.parse(b.spec as string); } catch { return b.spec; } })() : b.spec);
  if (!v.ok) fail(422, `Invalid API definition: ${v.errors.slice(0, 5).join('; ')}`);
  if (b.base_url) {
    try {
      if (!/^https?:$/.test(new URL(b.base_url).protocol)) throw new Error();
    } catch {
      fail(422, 'Base URL must be an http(s) URL');
    }
  }
  const s = await getSettings(c.env, true);
  const list = [...(s.payments.custom ?? [])];
  const next: CustomGatewayConfig = { id, ...b, base_url: b.base_url.replace(/\/+$/, ''), spec: v.spec };
  const i = list.findIndex((g) => g.id === id);
  if (i >= 0) list[i] = next;
  else list.push(next);
  await saveSettingsSection(c.env, 'payments', { ...s.payments, custom: list });
  await log(c, i >= 0 ? 'payments.custom_update' : 'payments.custom_create', 'payment', `c_${id}`, { name: b.name_en, enabled: b.enabled, spec: `${v.spec.id} v${v.spec.version}` });
  return c.json({ ok: true, gateway: await publicGateway(c.env, next, baseUrl(s, c.req.raw)) });
});

libraryRoutes.delete('/payments/custom/:id', async (c) => {
  const id = c.req.param('id');
  if (!SPEC_ID_RE.test(id)) fail(404, 'Gateway not found');
  const s = await getSettings(c.env, true);
  const list = (s.payments.custom ?? []).filter((g) => g.id !== id);
  await saveSettingsSection(c.env, 'payments', { ...s.payments, custom: list });
  await Promise.all([setSecret(c.env, customSecretKey(id, 'token'), null), setSecret(c.env, customSecretKey(id, 'webhook_secret'), null)]);
  await log(c, 'payments.custom_delete', 'payment', `c_${id}`);
  return c.json({ ok: true });
});

libraryRoutes.put('/payments/custom/:id/secret', async (c) => {
  const id = c.req.param('id');
  if (!SPEC_ID_RE.test(id)) fail(404, 'Gateway not found');
  const b = await body(c, z.object({ which: z.enum(['token', 'webhook_secret']), value: z.string().max(5000).nullable() }));
  await setSecret(c.env, customSecretKey(id, b.which), b.value?.trim() || null);
  await log(c, 'secret.update', 'secret', `custom:${id}:${b.which}`, { cleared: !b.value });
  return c.json({ ok: true });
});
