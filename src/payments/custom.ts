import type { AppCtx, Env } from '../env';
import { moneyForUser } from '../lib/markets';
import type { AppSettings, CustomGatewayConfig } from '../lib/settings';
import type { DepositMethod, DepositRow, Lang } from '../types';
import type { CheckResult, DepositInstructions, PaymentGateway } from './types';
import { baseUrl, customSecretKey, getSecret } from '../lib/settings';
import { getEmojiResolver } from '../lib/emoji';
import { raw, t } from '../lib/i18n';
import { fmtUsd } from '../lib/money';
import { buildRequest, mapFields, mapStatus, requestUrl, toNumber, validatePaymentSpec, type PaymentSpec, type SpecEndpoint, type SpecVars } from '../lib/spec';
import { fetchJson, GatewayError, fmtAmount, grossAmount, minutesLeft, patchDeposit, type GatewayInput } from './util';

// Payment methods run from an API definition (Settings → Payments → Custom gateways).
// Deposit method = c_<id>; the API token / webhook secret are secrets custom:<id>:token|webhook_secret.

export const CUSTOM_PREFIX = 'c_';

/** Gateway id of a c_<id> method, else null. */
export function customIdOf(method: string): string | null {
  return method.startsWith(CUSTOM_PREFIX) ? method.slice(CUSTOM_PREFIX.length) : null;
}

export function customConfig(s: AppSettings, id: string): CustomGatewayConfig | null {
  return (s.payments.custom ?? []).find((g) => g.id === id) ?? null;
}

/** The configured spec, validated (null when missing / invalid). */
export function customSpec(cfg: CustomGatewayConfig | null): PaymentSpec | null {
  if (!cfg) return null;
  const r = validatePaymentSpec(cfg.spec);
  return r.ok ? r.spec : null;
}

/** Customer-facing name of any method (custom gateways use their own name). */
export function methodName(s: AppSettings, lang: Lang, method: DepositMethod): string {
  const id = customIdOf(method);
  if (id) {
    const cfg = customConfig(s, id);
    return (lang === 'ar' ? cfg?.name_ar || cfg?.name_en : cfg?.name_en || cfg?.name_ar) || id;
  }
  return t(s, lang, `method_${method}`);
}

function apiBase(cfg: CustomGatewayConfig, spec: PaymentSpec): string {
  const b = (cfg.base_url || spec.base_url || '').trim();
  if (!b) throw new GatewayError('NOT_CONFIGURED');
  return b;
}

async function token(env: Env, id: string, spec: PaymentSpec): Promise<string> {
  if (spec.auth.type === 'none') return '';
  const v = await getSecret(env, customSecretKey(id, 'token'));
  if (!v) throw new GatewayError('NOT_CONFIGURED');
  return v;
}

/** One API call of a custom gateway (never puts the token into error messages). */
async function callApi<T = unknown>(env: Env, cfg: CustomGatewayConfig, spec: PaymentSpec, ep: SpecEndpoint, vars: SpecVars): Promise<T> {
  const req = buildRequest(spec, ep, vars, await token(env, cfg.id, spec));
  const headers: Record<string, string> = { accept: 'application/json', ...req.headers };
  if (req.body !== undefined) headers['content-type'] = 'application/json';
  return fetchJson<T>(requestUrl(apiBase(cfg, spec), req), {
    method: req.method,
    headers,
    body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
  });
}

/** Map a gateway status body to our result. Unknown statuses wait. */
export function customCheckResult(spec: PaymentSpec, map: Record<string, string>, body: unknown, deposit: Pick<DepositRow, 'amount_usd' | 'fee_usd'>): CheckResult {
  const m = mapFields(body, map);
  const statusText = m.status == null ? null : String(m.status);
  const meta = { gateway_status: statusText, paid_amount: m.paid_amount ?? null };
  const st = mapStatus(spec.status_map, statusText);
  if (st === 'paid') {
    // a partial payment (paid less than asked) waits for an admin instead of crediting the full amount
    const paid = toNumber(m.paid_amount);
    if (paid != null && paid < grossAmount(deposit) * 0.99) return { status: 'pending', meta: { ...meta, partial: true } };
    return { status: 'paid', creditUsd: Number(deposit.amount_usd), meta };
  }
  if (st === 'expired') return { status: 'expired', meta };
  if (st === 'failed') return { status: 'failed', meta };
  return { status: 'pending', meta };
}

async function create(app: AppCtx, s: AppSettings, id: string, input: GatewayInput): Promise<DepositInstructions> {
  const { env } = app;
  const cfg = customConfig(s, id);
  const spec = customSpec(cfg);
  if (!cfg || !spec) throw new GatewayError('NOT_CONFIGURED');
  const d = input.deposit;
  const hook = baseUrl(s);
  const gross = grossAmount(d);
  const body = await callApi(env, cfg, spec, spec.create, {
    amount: gross,
    currency: 'USD',
    reference: d.reference ?? d.id,
    webhook_url: hook ? `${hook}/webhook/custom/${id}` : '',
    return_url: s.brand.bot_username ? `https://t.me/${s.brand.bot_username}` : hook,
  });
  const m = mapFields(body, spec.create.map);
  const externalId = m.id == null ? '' : String(m.id);
  if (!externalId) throw new GatewayError('The payment provider returned no payment id', undefined, body);

  const payUrl = typeof m.pay_url === 'string' && /^https?:\/\//.test(m.pay_url) ? m.pay_url : undefined;
  const address = typeof m.address === 'string' && m.address ? m.address : null;
  const payAmount = toNumber(m.pay_amount);
  const payCurrency = typeof m.pay_currency === 'string' && m.pay_currency ? m.pay_currency.toUpperCase() : 'USD';
  const expires = typeof m.expires_at === 'string' || typeof m.expires_at === 'number' ? new Date(m.expires_at) : null;

  const deposit = await patchDeposit(env, d.id, {
    external_id: externalId,
    pay_url: payUrl ?? null,
    pay_address: address,
    pay_amount: payAmount ?? gross,
    pay_currency: payCurrency,
    ...(expires && !isNaN(expires.getTime()) && d.expires_at && expires < new Date(d.expires_at) ? { expires_at: expires.toISOString() } : {}),
    meta: { ...d.meta, gateway: id },
  });

  const em = await getEmojiResolver(env, s);
  const lang = input.lang;
  const name = methodName(s, lang, `c_${id}`);
  let html = t(s, lang, 'pay_custom_head', {
    name,
    credit: moneyForUser(s, input.user)(deposit.amount_usd),
    fee_line: raw(Number(deposit.fee_usd) > 0 ? t(s, lang, 'pay_fee_line', { fee: moneyForUser(s, input.user)(deposit.fee_usd) }, em) : ''),
  }, em);
  if (payAmount != null) html += t(s, lang, 'pay_custom_send', { amount: fmtAmount(payAmount), currency: payCurrency }, em);
  if (address) html += t(s, lang, 'pay_custom_address', { address }, em);
  if (payUrl) html += t(s, lang, 'pay_custom_link', {}, em);
  html += t(s, lang, 'pay_custom_footer', { minutes: minutesLeft(deposit.expires_at), reference: deposit.reference ?? '' }, em);

  const copyValues: { label: string; value: string }[] = [];
  if (address) copyValues.push({ label: t(s, lang, 'pay_label_address'), value: address });
  if (payAmount != null) copyValues.push({ label: t(s, lang, 'pay_label_amount'), value: fmtAmount(payAmount) });
  return { deposit, html, payUrl, copyValues, canCheck: !!spec.status };
}

async function check(app: AppCtx, s: AppSettings, id: string, deposit: DepositRow): Promise<CheckResult> {
  const cfg = customConfig(s, id);
  const spec = customSpec(cfg);
  if (!cfg || !spec || !spec.status || !deposit.external_id) return { status: 'pending' };
  const body = await callApi(app.env, cfg, spec, spec.status, { id: deposit.external_id, reference: deposit.reference ?? '' });
  const res = customCheckResult(spec, spec.status.map, body, deposit);
  return res.status === 'paid' ? { ...res, externalId: deposit.external_id } : res;
}

/** A gateway object for one custom id (reads its config from settings on every call). */
export function customGateway(id: string): PaymentGateway {
  return {
    method: `c_${id}`,
    isEnabled: (s) => {
      const cfg = customConfig(s, id);
      return !!cfg?.enabled && !!customSpec(cfg);
    },
    minAmount: (s) => Math.max(s.payments.min_deposit, Number(customConfig(s, id)?.min_amount ?? 0)),
    create: ((app, s, input) => create(app, s, id, input as GatewayInput)) as PaymentGateway['create'],
    check: (app, s, deposit) => check(app, s, id, deposit),
  };
}

/** Custom gateways that can be polled (they have a status endpoint). */
export function pollableCustomMethods(s: AppSettings): DepositMethod[] {
  return (s.payments.custom ?? [])
    .filter((g) => g.enabled && !!customSpec(g)?.status)
    .map((g) => `c_${g.id}` as DepositMethod);
}
