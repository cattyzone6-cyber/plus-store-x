import type { NormalizedProduct, ProviderAdapter, ProviderContext, PurchaseResult } from './types';
import { ProviderError } from './types';
import { providerFetch } from './http';
import type { DeliveryKind, RequirementField, Requirements } from '../types';

// AIHub Store API v1. Docs: https://api.aihub.fashion/docs
// Auth: X-API-Key: sapi_… (Authorization: Bearer also accepted). Prices and balance in USD.
// Purchases are idempotent on the Idempotency-Key header (replays return the same order, no charge).
// Non-instant products come back 'processing' and are polled via GET /v1/orders/{id}.
// Wallet top-ups happen only in the AIHub Telegram bot (balance is shared with it).
// Limits: 120 req/min per key, 20 buys/min; 429 carries Retry-After.
// Not supported here: login-code relay (POST /v1/orders/{id}/code) and file deliveries
// (files only reach AIHub's Telegram bot) — both end up with an admin.

interface AhProduct {
  id: number;
  category?: { id: number; name_ar?: string | null; name_en?: string | null } | null;
  name_ar?: string | null;
  name_en?: string | null;
  description_ar?: string | null;
  description_en?: string | null;
  stock?: number | null;
  unlimited?: boolean;
  instant?: boolean;
  input_required?: 'email' | 'orgid' | 'link' | 'creds' | 'tguser' | 'muse' | string | null;
  warranty_days?: number | null;
  activation_url?: string | null;
  price_usd: number;
  bulk_tiers?: { min_qty: number; unit_price: number }[] | null;
}

interface AhItem {
  type: 'text' | 'file' | string;
  content?: string;
}

interface AhOrder {
  id: string;
  product_id?: number;
  quantity?: number;
  price_usd?: number | null;
  status: 'processing' | 'delivered' | 'refunded' | 'cancelled' | string;
  items?: AhItem[] | null;
  delivery_note_en?: string | null;
  delivery_note_ar?: string | null;
  login_code_required?: boolean;
  reject_reason?: string | null;
}

/** Field the store asks the customer for, per AIHub input type. tguser / muse are one value per order. */
const INPUTS: Record<string, { per_unit: boolean; label_en: string; label_ar: string }> = {
  email: { per_unit: true, label_en: 'Email', label_ar: 'الإيميل' },
  orgid: { per_unit: true, label_en: 'Organization ID', label_ar: 'معرّف المنظمة (Org ID)' },
  link: { per_unit: true, label_en: 'Link', label_ar: 'الرابط' },
  creds: { per_unit: true, label_en: 'Account login (email:password)', label_ar: 'بيانات الحساب (إيميل:كلمة السر)' },
  tguser: { per_unit: false, label_en: 'Telegram username', label_ar: 'يوزر تيليجرام' },
  muse: { per_unit: false, label_en: 'Required account details', label_ar: 'بيانات الحساب المطلوبة' },
};

export const AIHUB_INPUT_KEY = 'customer_input';
/** keys we accept as the customer input (an admin may have renamed the field) */
const INPUT_KEYS = [AIHUB_INPUT_KEY, 'email', 'account', 'identifier'];

function headers(ctx: ProviderContext): Record<string, string> {
  return { 'X-API-Key': ctx.credentials.api_key };
}

export function aihubRequirements(p: AhProduct): { kind: DeliveryKind; req: Requirements } {
  const t = p.input_required ? String(p.input_required) : null;
  if (t) {
    const d = INPUTS[t] ?? { per_unit: true, label_en: `Required: ${t}`, label_ar: `مطلوب: ${t}` };
    const field: RequirementField = { key: AIHUB_INPUT_KEY, required: true, per_unit: d.per_unit, label_en: d.label_en, label_ar: d.label_ar };
    return { kind: 'activation', req: { fields: [field] } };
  }
  return { kind: p.instant === false ? 'async' : 'instant', req: {} };
}

export function normalizeAihubProduct(p: AhProduct): NormalizedProduct {
  const { kind, req } = aihubRequirements(p);
  const price = Number(p.price_usd);
  const name = (p.name_en || p.name_ar || `#${p.id}`).trim();
  const tiers = Array.isArray(p.bulk_tiers) && p.bulk_tiers.length
    ? [...p.bulk_tiers].sort((a, b) => a.min_qty - b.min_qty).map((t) => ({ min_qty: Number(t.min_qty), max_qty: null, price: Number(t.unit_price) }))
    : null;
  return {
    external_id: String(p.id),
    name,
    description: p.description_en?.trim() || p.description_ar?.trim() || null,
    image_url: null, // the API has no product images
    emoji: null,
    delivery_kind: kind,
    raw_type: p.category?.name_en ?? p.category?.name_ar ?? null,
    cost: isFinite(price) ? price : null,
    cost_original: isFinite(price) ? price : null,
    cost_currency: 'USD',
    stock: p.unlimited || p.stock == null ? null : Math.max(0, Math.floor(Number(p.stock))),
    sold: null,
    warranty_days: p.warranty_days ? Number(p.warranty_days) : null,
    requirements: req,
    price_tiers: tiers,
    promotions: null,
    raw: p,
  };
}

/** Text items, with AIHub's per-order customer note (e.g. which VPN country to use) appended to the last one. */
function deliveredItems(o: AhOrder): string[] | null {
  const items = o.items ?? [];
  if (items.some((i) => i.type !== 'text')) return null; // files only reach AIHub's bot → admin
  const texts = items.map((i) => (i.content ?? '').trim()).filter(Boolean);
  const note = (o.delivery_note_en || o.delivery_note_ar || '').trim();
  if (note) {
    if (texts.length) texts[texts.length - 1] += `\n\n${note}`;
    else texts.push(note);
  }
  return texts;
}

export function mapAihubOrder(o: AhOrder, raw: unknown): PurchaseResult {
  const price = o.price_usd != null ? Number(o.price_usd) : NaN;
  const base = {
    provider_order_ref: o.id,
    provider_status: o.status,
    // order.price_usd may be a unit or a total price: only trust it for one unit
    cost_usd: Number(o.quantity ?? 1) === 1 && isFinite(price) ? price : null,
    raw,
  };
  switch (o.status) {
    case 'delivered': {
      const items = deliveredItems(o);
      if (items == null) return { ...base, provider_status: 'delivered_file', status: 'completed', items: [] };
      return { ...base, status: 'completed', items };
    }
    case 'refunded':
      // AIHub credited the full amount back: safe to try another source
      return { ...base, status: 'failed', items: [], error: 'AIHub refunded the order (delivery failed)', retryable: true };
    case 'cancelled':
      return { ...base, status: 'failed', items: [], error: `AIHub cancelled the order${o.reject_reason ? `: ${o.reject_reason}` : ''}`, retryable: false };
    default:
      return { ...base, provider_status: o.login_code_required ? 'login_code_required' : o.status, status: 'pending', items: [] };
  }
}

function errCode(e: ProviderError): string | null {
  const b = e.body as { error?: { code?: string } } | null;
  return typeof b?.error?.code === 'string' ? b.error.code : null;
}

function errMessage(e: ProviderError): string {
  const b = e.body as { error?: { code?: string; message_en?: string } } | null;
  return b?.error?.message_en || b?.error?.code || e.message;
}

function customerInput(inputs: Record<string, unknown>): string | string[] | null {
  for (const k of INPUT_KEYS) {
    const v = inputs[k];
    if (Array.isArray(v) && v.length) return v.map(String);
    if (v != null && String(v).trim() !== '') return String(v).trim();
  }
  return null;
}

/** nothing was charged: safe to fail over */
const SAFE_CODES = new Set([
  'invalid_key', 'not_found', 'insufficient_balance', 'out_of_stock', 'quantity_invalid', 'product_unavailable',
  'customer_input_required', 'customer_input_invalid', 'idempotency_key_required',
]);

export const aihub: ProviderAdapter = {
  kind: 'aihub',
  label: 'AIHub Store API',
  defaultBaseUrl: 'https://api.aihub.fashion',
  credentialFields: [{ key: 'api_key', label: 'API key (sapi_…)', secret: true }],

  async getBalance(ctx) {
    const r = await providerFetch<{ balance: number; currency?: string }>(ctx.row.base_url, '/v1/me', { headers: headers(ctx) });
    const balance = Number(r.balance ?? 0);
    const currency = (r.currency || 'USD').toUpperCase();
    if (currency !== 'USD') throw new ProviderError(`AIHub balance in ${currency}: only USD is supported`);
    return { balance, currency, balance_usd: balance };
  },

  async listProducts(ctx) {
    const r = await providerFetch<AhProduct[]>(ctx.row.base_url, '/v1/products', { headers: headers(ctx) });
    if (!Array.isArray(r)) throw new ProviderError('Supplier response is not a products array');
    return r.filter((p) => p && p.id != null).map(normalizeAihubProduct);
  },

  async purchase(ctx, req) {
    const fail = (error: string, retryable: boolean, status: string | null, raw: unknown = null): PurchaseResult =>
      ({ status: 'failed', provider_order_ref: null, provider_status: status, items: [], cost_usd: null, error, retryable, raw });

    const body: Record<string, unknown> = { product_id: Number(req.external_id), quantity: req.quantity };
    const input = customerInput(req.inputs);
    if (input != null) body.customer_input = input;

    const buy = () => providerFetch<{ order: AhOrder; idempotent_replay?: boolean }>(ctx.row.base_url, '/v1/buy', {
      method: 'POST',
      headers: { ...headers(ctx), 'Idempotency-Key': req.idempotency_key.slice(0, 64) },
      body,
      timeoutMs: 45_000,
    });

    try {
      let r;
      try {
        r = await buy();
      } catch (e) {
        // a network error, 5xx or a racing request with the same key: the replay is free (same Idempotency-Key)
        const again = e instanceof ProviderError && e.status !== 429 &&
          ((e.status != null && e.status >= 500) || errCode(e) === 'idempotency_conflict' || (e.status == null && !/timed out/.test(e.message)));
        if (!again) throw e;
        await new Promise((res) => setTimeout(res, 1500));
        r = await buy();
      }
      return mapAihubOrder(r.order, r);
    } catch (e) {
      if (!(e instanceof ProviderError) || e.status == null || e.status === 429 || e.status >= 500) throw e; // unknown / rate limit
      const code = errCode(e);
      if (code && SAFE_CODES.has(code)) return fail(errMessage(e), true, code, e.body);
      if ([400, 401, 402, 404].includes(e.status)) return fail(errMessage(e), true, code ?? `HTTP ${e.status}`, e.body);
      return fail(errMessage(e), false, code ?? `HTTP ${e.status}`, e.body); // e.g. idempotency_conflict twice
    }
  },

  async getOrder(ctx, providerOrderRef) {
    const r = await providerFetch<AhOrder | { order: AhOrder }>(ctx.row.base_url, `/v1/orders/${encodeURIComponent(providerOrderRef)}`, { headers: headers(ctx) });
    const o = (r as { order?: AhOrder }).order ?? (r as AhOrder);
    return mapAihubOrder(o, r);
  },
};
