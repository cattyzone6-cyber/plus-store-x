import { afterEach, describe, expect, it, vi } from 'vitest';
import { aihub, mapAihubOrder, normalizeAihubProduct } from '../src/providers/aihub';
import type { ProviderContext } from '../src/providers/types';
import type { ProviderRow } from '../src/types';

function ctx(): ProviderContext {
  return {
    row: { id: 'p1', name: 'AIHub', kind: 'aihub', base_url: 'https://api.aihub.fashion', config: {} } as unknown as ProviderRow,
    credentials: { api_key: 'sapi_test' },
    config: {},
  };
}

function mockFetch(...responses: [number, unknown][]) {
  const fn = vi.fn(async () => {
    const [status, body] = responses.length > 1 ? responses.shift()! : responses[0];
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => vi.unstubAllGlobals());

const product = {
  id: 12, category: { id: 1, name_ar: 'ذكاء', name_en: 'AI' }, name_ar: 'جيميني', name_en: 'Gemini Pro 1Y',
  description_ar: 'وصف', description_en: 'desc', stock: 7, unlimited: false, instant: true, input_required: null,
  warranty_days: 30, activation_url: null, price_usd: 4.5, bulk_tiers: [{ min_qty: 10, unit_price: 4 }, { min_qty: 5, unit_price: 4.2 }],
};
const req = { external_id: '12', quantity: 1, idempotency_key: 'PSX-ABCD1234-1a2b3c4d', reference: 'PSX-ABCD1234', inputs: {} };

describe('aihub normalization', () => {
  it('maps catalog fields', () => {
    const n = normalizeAihubProduct(product);
    expect(n).toMatchObject({ external_id: '12', name: 'Gemini Pro 1Y', cost: 4.5, cost_currency: 'USD', stock: 7, warranty_days: 30, delivery_kind: 'instant', raw_type: 'AI' });
    expect(n.price_tiers).toEqual([{ min_qty: 5, max_qty: null, price: 4.2 }, { min_qty: 10, max_qty: null, price: 4 }]);
    expect(normalizeAihubProduct({ ...product, unlimited: true }).stock).toBeNull();
    expect(normalizeAihubProduct({ ...product, instant: false }).delivery_kind).toBe('async');
  });

  it('asks for the required customer input', () => {
    const e = normalizeAihubProduct({ ...product, input_required: 'email' });
    expect(e.delivery_kind).toBe('activation');
    expect(e.requirements.fields?.[0]).toMatchObject({ key: 'customer_input', per_unit: true, required: true });
    expect(normalizeAihubProduct({ ...product, input_required: 'tguser' }).requirements.fields?.[0].per_unit).toBe(false);
  });
});

describe('aihub orders', () => {
  it('delivers text items with the delivery note', () => {
    const r = mapAihubOrder({ id: 'AH-1', quantity: 2, price_usd: 9, status: 'delivered', items: [{ type: 'text', content: 'a' }, { type: 'text', content: 'b' }], delivery_note_en: 'Use a US VPN' }, null);
    expect(r).toMatchObject({ status: 'completed', provider_order_ref: 'AH-1', items: ['a', 'b\n\nUse a US VPN'], cost_usd: null });
  });

  it('sends file deliveries to an admin (no items)', () => {
    const r = mapAihubOrder({ id: 'AH-2', status: 'delivered', items: [{ type: 'file' }] }, null);
    expect(r.status).toBe('completed');
    expect(r.items).toEqual([]);
  });

  it('maps refunded, cancelled and processing', () => {
    expect(mapAihubOrder({ id: 'x', status: 'refunded' }, null)).toMatchObject({ status: 'failed', retryable: true });
    expect(mapAihubOrder({ id: 'x', status: 'cancelled', reject_reason: 'bad email' }, null)).toMatchObject({ status: 'failed', retryable: false, error: expect.stringContaining('bad email') });
    expect(mapAihubOrder({ id: 'x', status: 'processing', login_code_required: true }, null)).toMatchObject({ status: 'pending', provider_status: 'login_code_required' });
  });
});

describe('aihub http', () => {
  it('reads the balance with X-API-Key', async () => {
    const f = mockFetch([200, { tg_id: 1, balance: 12.5, currency: 'USD' }]);
    expect(await aihub.getBalance(ctx())).toEqual({ balance: 12.5, currency: 'USD', balance_usd: 12.5 });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.aihub.fashion/v1/me');
    expect((init.headers as Record<string, string>)['X-API-Key']).toBe('sapi_test');
  });

  it('buys with Idempotency-Key and customer_input', async () => {
    const f = mockFetch([200, { order: { id: 'AH-9', quantity: 1, price_usd: 4.5, status: 'delivered', items: [{ type: 'text', content: 'CODE' }] }, idempotent_replay: false }]);
    const r = await aihub.purchase(ctx(), { ...req, inputs: { customer_input: ['me@x.com'] } });
    expect(r).toMatchObject({ status: 'completed', items: ['CODE'], cost_usd: 4.5, provider_order_ref: 'AH-9' });
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe(req.idempotency_key);
    expect(JSON.parse(String(init.body))).toEqual({ product_id: 12, quantity: 1, customer_input: ['me@x.com'] });
  });

  it('fails over when nothing was charged', async () => {
    mockFetch([402, { error: { code: 'insufficient_balance', message_en: 'Not enough balance' }, required: 5, balance: 1 }]);
    expect(await aihub.purchase(ctx(), req)).toMatchObject({ status: 'failed', retryable: true, error: 'Not enough balance', provider_status: 'insufficient_balance' });
  });

  it('replays once on a 5xx with the same key', async () => {
    const f = mockFetch([502, { error: { code: 'internal_error' } }], [200, { order: { id: 'AH-3', status: 'processing' }, idempotent_replay: true }]);
    expect(await aihub.purchase(ctx(), req)).toMatchObject({ status: 'pending', provider_order_ref: 'AH-3' });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('throws on rate limits so the provider is paused', async () => {
    mockFetch([429, { error: { code: 'rate_limited' } }]);
    await expect(aihub.purchase(ctx(), req)).rejects.toMatchObject({ status: 429 });
  });
});
