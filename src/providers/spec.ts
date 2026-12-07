import type { NormalizedProduct, ProviderAdapter, ProviderContext, PurchaseRequest, PurchaseResult } from './types';
import { ProviderError } from './types';
import { absUrl, providerFetch } from './http';
import type { Requirements } from '../types';
import {
  buildRequest, listItems, mapFields, mapStatus, toItems, toNumber, validateProviderSpec,
  type ProviderSpec, type SpecEndpoint, type SpecVars,
} from '../lib/spec';

// Provider described by a JSON definition pasted by the owner (providers.config.spec).
// The API token is the provider's normal encrypted api_key.

function specOf(ctx: ProviderContext): ProviderSpec {
  const r = validateProviderSpec(ctx.config.spec);
  if (!r.ok) throw new ProviderError(`Invalid API definition: ${r.errors.slice(0, 3).join('; ')}`);
  return r.spec;
}

async function call<T = unknown>(ctx: ProviderContext, spec: ProviderSpec, ep: SpecEndpoint, vars: SpecVars, timeoutMs?: number): Promise<T> {
  const req = buildRequest(spec, ep, vars, ctx.credentials.api_key ?? '');
  return providerFetch<T>(ctx.row.base_url, req.path, { method: req.method, headers: req.headers, query: req.query, body: req.body, timeoutMs });
}

/** Provider currency → USD: config.usd_rate = units of provider currency per 1 USD. */
function toUsd(ctx: ProviderContext, spec: ProviderSpec, amount: number | null): number | null {
  if (amount == null) return null;
  const cur = (spec.price_currency ?? 'USD').toUpperCase();
  if (cur === 'USD') return amount;
  const rate = Number(ctx.config.usd_rate);
  return rate > 0 ? Math.round((amount / rate) * 10_000) / 10_000 : null;
}

function requirements(spec: ProviderSpec): Requirements {
  return spec.requires?.length
    ? { fields: spec.requires.map((r) => ({ key: r.key, required: true, label_en: r.label_en ?? r.key, label_ar: r.label_ar ?? r.label_en ?? r.key })) }
    : {};
}

export function normalizeSpecProduct(ctx: ProviderContext, spec: ProviderSpec, item: unknown): NormalizedProduct | null {
  const m = mapFields(item, spec.endpoints.products.map);
  const id = m.id == null ? '' : String(m.id).trim();
  const name = m.name == null ? '' : String(m.name).trim();
  if (!id || !name) return null;
  const price = toNumber(m.price);
  const stock = toNumber(m.stock);
  const req = requirements(spec);
  return {
    external_id: id,
    name,
    description: typeof m.description === 'string' ? m.description : null,
    image_url: absUrl(ctx.row.base_url, m.image),
    emoji: null,
    delivery_kind: req.fields?.length ? 'activation' : 'instant',
    raw_type: null,
    cost: toUsd(ctx, spec, price),
    cost_original: price,
    cost_currency: (spec.price_currency ?? 'USD').toUpperCase(),
    stock: stock == null ? null : Math.max(0, Math.floor(stock)),
    sold: null,
    warranty_days: null,
    requirements: req,
    price_tiers: null,
    promotions: null,
    raw: item,
  };
}

/** Map an order / status response to our result. Unknown statuses wait (pending). */
export function specOrderResult(spec: ProviderSpec, ep: SpecEndpoint, body: unknown, fallbackRef: string | null): PurchaseResult {
  const m = mapFields(body, ep.map);
  const ref = m.order_id != null && String(m.order_id) !== '' ? String(m.order_id) : fallbackRef;
  const statusText = m.status == null ? null : String(m.status);
  const st = mapStatus(spec.status_map, statusText);
  const base = { provider_order_ref: ref, provider_status: statusText, cost_usd: null, raw: body };
  if (st === 'delivered') return { ...base, status: 'completed', items: toItems(m.items) };
  if (st === 'failed') {
    // the provider said failed: we cannot tell whether it charged → no automatic re-route
    return { ...base, status: 'failed', items: [], error: `Provider status: ${statusText}`, retryable: false };
  }
  return { ...base, status: 'pending', items: [] };
}

export function purchaseVars(req: PurchaseRequest): SpecVars {
  const vars: SpecVars = { product_id: req.external_id, quantity: req.quantity, reference: req.reference, idempotency_key: req.idempotency_key };
  for (const [k, v] of Object.entries(req.inputs ?? {})) {
    if (/^[A-Za-z0-9_]+$/.test(k) && !(k in vars)) vars[k] = Array.isArray(v) ? v.join(',') : v == null ? '' : String(v);
  }
  return vars;
}

export const specProvider: ProviderAdapter = {
  kind: 'spec',
  label: 'Custom API (definition from the library)',
  defaultBaseUrl: '',
  credentialFields: [{ key: 'api_key', label: 'API token', secret: true }],

  async getBalance(ctx) {
    const spec = specOf(ctx);
    const ep = spec.endpoints.balance;
    if (!ep) throw new ProviderError('This API definition has no balance endpoint');
    const m = mapFields(await call(ctx, spec, ep, {}), ep.map);
    const amount = toNumber(m.amount) ?? 0;
    const currency = typeof m.currency === 'string' && m.currency ? m.currency.toUpperCase() : (spec.price_currency ?? 'USD').toUpperCase();
    const usd = currency === 'USD' ? amount : (toUsd(ctx, { ...spec, price_currency: currency }, amount) ?? 0);
    return { balance: amount, currency, balance_usd: usd };
  },

  async listProducts(ctx) {
    const spec = specOf(ctx);
    const body = await call(ctx, spec, spec.endpoints.products, {});
    const items = listItems(body, spec.endpoints.products);
    if (!items) throw new ProviderError('Supplier response is missing the configured products array');
    return items.map((item) => {
      const product = normalizeSpecProduct(ctx, spec, item);
      if (!product) throw new ProviderError('Supplier catalog contains a product with no mapped ID or name');
      return product;
    });
  },

  async purchase(ctx, req) {
    const spec = specOf(ctx);
    try {
      const body = await call(ctx, spec, spec.endpoints.order, purchaseVars(req), 45_000);
      return specOrderResult(spec, spec.endpoints.order, body, null);
    } catch (e) {
      // a clear refusal (bad product, no stock, no balance) charged nothing: safe to try another source
      if (e instanceof ProviderError && e.status != null && [400, 402, 404, 409, 422].includes(e.status)) {
        return { status: 'failed', provider_order_ref: null, provider_status: `HTTP ${e.status}`, items: [], cost_usd: null, error: e.message, retryable: e.status !== 409, raw: e.body };
      }
      throw e; // timeout / 5xx → unknown outcome; 429 handled by the caller
    }
  },

  async getOrder(ctx, ref, req) {
    const spec = specOf(ctx);
    const ep = spec.endpoints.status;
    if (!ep) throw new ProviderError('This API definition has no order status endpoint');
    const body = await call(ctx, spec, ep, { order_id: ref, reference: req?.reference ?? '', product_id: req?.external_id ?? '' });
    return specOrderResult(spec, ep, body, ref);
  },
};
