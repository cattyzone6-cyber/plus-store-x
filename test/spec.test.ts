import { describe, expect, it } from 'vitest';
import {
  buildRequest, fillBody, fillTemplate, getPath, hmacSignature, listItems, mapStatus, parseLibrary, parsePath,
  requestUrl, toItems, toNumber, validatePaymentSpec, validateProviderSpec, validateSpec, verifyWebhookSignature,
  type ProviderSpec,
} from '../src/lib/spec';
import { normalizeSpecProduct, purchaseVars, specOrderResult } from '../src/providers/spec';
import { customCheckResult, customIdOf } from '../src/payments/custom';
import type { ProviderContext } from '../src/providers/types';
import type { ProviderRow } from '../src/types';

const providerSpec: ProviderSpec = {
  kind: 'provider', id: 'acme', name: 'Acme Store', version: 2, base_url: 'https://api.acme.test/v1',
  auth: { type: 'header', name: 'Authorization', format: 'Bearer {token}' },
  endpoints: {
    balance: { method: 'GET', path: '/balance', map: { amount: '$.data.balance', currency: '$.data.currency' } },
    products: { method: 'GET', path: '/products', list: '$.data', map: { id: '$.id', name: '$.title', price: '$.price', stock: '$.stock', image: '$.img' } },
    order: { method: 'POST', path: '/orders', body: { product: '{product_id}', qty: '{quantity}', ref: 'PSX-{reference}', email: '{email}' }, map: { order_id: '$.data.id', status: '$.data.state', items: '$.data.codes' } },
    status: { method: 'GET', path: '/orders/{order_id}', map: { status: '$.data.state', items: '$.data.codes' } },
  },
  status_map: { delivered: ['done', 'Completed'], pending: ['processing'], failed: ['failed', 'cancelled'] },
  price_currency: 'USD',
  requires: [{ key: 'email', label_en: 'Email', label_ar: 'الإيميل' }],
};

const paymentSpec = {
  kind: 'payment', id: 'cryptopay', name: 'CryptoPay', version: 1, base_url: 'https://pay.test/api',
  auth: { type: 'query', name: 'api_key' },
  create: { method: 'POST', path: '/invoices', body: { amount: '{amount}', currency: '{currency}', order_id: '{reference}', callback: '{webhook_url}' }, map: { id: '$.result.id', pay_url: '$.result.url', pay_amount: '$.result.amount', pay_currency: '$.result.asset' } },
  status: { method: 'GET', path: '/invoices/{id}', map: { status: '$.result.status', paid_amount: '$.result.paid' } },
  status_map: { paid: ['paid'], pending: ['active'], expired: ['expired'], failed: ['failed'] },
  webhook: { signature: { type: 'hmac-sha256', header: 'X-Signature', encoding: 'hex' }, map: { id: '$.id', status: '$.status' } },
};

describe('JSON path subset', () => {
  it('parses and reads paths', () => {
    expect(parsePath('$')).toEqual([]);
    expect(parsePath('$.a.b[0].c')).toEqual(['a', 'b', 0, 'c']);
    expect(parsePath('a.b')).toBeNull();
    expect(parsePath('$.a..b')).toBeNull();
    const body = { data: { items: [{ code: 'X1' }, { code: 'X2' }] } };
    expect(getPath(body, '$.data.items[1].code')).toBe('X2');
    expect(getPath(body, '$.data.missing.code')).toBeUndefined();
    expect(getPath(body, '$')).toBe(body);
    expect(getPath([1, 2], '$[1]')).toBe(2);
  });
});

describe('templates and requests', () => {
  it('fills strings, path vars (encoded) and JSON bodies', () => {
    expect(fillTemplate('/o/{id}', { id: 'a b/c' }, true)).toBe('/o/a%20b%2Fc');
    expect(fillTemplate('Hi {name}{missing}', { name: 'Ali' })).toBe('Hi Ali');
    expect(fillBody({ qty: '{quantity}', ref: 'PSX-{reference}', list: ['{x}'] }, { quantity: 3, reference: 'R1', x: true })).toEqual({ qty: 3, ref: 'PSX-R1', list: [true] });
  });

  it('builds requests with header or query auth', () => {
    const r = buildRequest(providerSpec, providerSpec.endpoints.order, { product_id: '42', quantity: 2, reference: 'ABC', email: 'a@b.c' }, 'tok');
    expect(r).toEqual({ method: 'POST', path: 'orders', query: {}, headers: { Authorization: 'Bearer tok' }, body: { product: '42', qty: 2, ref: 'PSX-ABC', email: 'a@b.c' } });
    expect(requestUrl(providerSpec.base_url!, r)).toBe('https://api.acme.test/v1/orders');

    const p = validatePaymentSpec(paymentSpec);
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    const s = buildRequest(p.spec, p.spec.status!, { id: 'inv 1' }, 'k');
    expect(requestUrl(p.spec.base_url!, s)).toBe('https://pay.test/api/invoices/inv%201?api_key=k');
    // GET never carries a body
    expect(buildRequest(p.spec, { method: 'GET', path: '/x', body: { a: 1 }, map: {} }, {}, 'k').body).toBeUndefined();
  });
});

describe('values and status mapping', () => {
  it('maps statuses case-insensitively', () => {
    expect(mapStatus(providerSpec.status_map, 'COMPLETED')).toBe('delivered');
    expect(mapStatus(providerSpec.status_map, 'processing')).toBe('pending');
    expect(mapStatus(providerSpec.status_map, 'weird')).toBeNull();
    expect(mapStatus(providerSpec.status_map, null)).toBeNull();
  });

  it('reads numbers and delivered items', () => {
    expect(toNumber('1,200.50')).toBe(1200.5);
    expect(toNumber('abc')).toBeNull();
    expect(toItems(['a', ' ', 'b'])).toEqual(['a', 'b']);
    expect(toItems({ email: 'x@y', pass: 'p' })).toEqual(['email: x@y\npass: p']);
    expect(toItems('CODE-1')).toEqual(['CODE-1']);
  });
});

describe('provider adapter mapping', () => {
  const ctx: ProviderContext = { row: { base_url: 'https://api.acme.test/v1' } as ProviderRow, credentials: { api_key: 't' }, config: { spec: providerSpec } };

  it('normalizes products and asks the customer for required fields', () => {
    const items = listItems({ data: [{ id: 7, title: 'CapCut Pro 1M', price: '2.5', stock: 3, img: '/i.png' }, { id: 8 }] }, providerSpec.endpoints.products);
    const p = normalizeSpecProduct(ctx, providerSpec, items[0])!;
    expect(p).toMatchObject({ external_id: '7', name: 'CapCut Pro 1M', cost: 2.5, stock: 3, image_url: 'https://api.acme.test/i.png', delivery_kind: 'activation' });
    expect(p.requirements.fields?.[0]).toMatchObject({ key: 'email', required: true, label_ar: 'الإيميل' });
    expect(normalizeSpecProduct(ctx, providerSpec, items[1])).toBeNull(); // no name
  });

  it('maps order results; unknown statuses wait', () => {
    const ep = providerSpec.endpoints.order;
    expect(specOrderResult(providerSpec, ep, { data: { id: 'O1', state: 'done', codes: ['K1', 'K2'] } }, null)).toMatchObject({ status: 'completed', provider_order_ref: 'O1', items: ['K1', 'K2'] });
    expect(specOrderResult(providerSpec, ep, { data: { id: 'O2', state: 'cancelled' } }, null)).toMatchObject({ status: 'failed', retryable: false });
    expect(specOrderResult(providerSpec, ep, { data: { id: 'O3', state: 'queued' } }, null).status).toBe('pending');
  });

  it('passes customer inputs as template vars', () => {
    expect(purchaseVars({ external_id: '9', quantity: 1, idempotency_key: 'k', reference: 'R', inputs: { email: 'a@b', account: ['x', 'y'], 'bad key': 'z' } }))
      .toEqual({ product_id: '9', quantity: 1, reference: 'R', idempotency_key: 'k', email: 'a@b', account: 'x,y' });
  });
});

describe('payment status', () => {
  const p = validatePaymentSpec(paymentSpec);
  it('credits only full payments', () => {
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    const dep = { amount_usd: 10, fee_usd: 0 };
    expect(customCheckResult(p.spec, p.spec.status!.map, { result: { status: 'PAID', paid: 10 } }, dep)).toMatchObject({ status: 'paid', creditUsd: 10 });
    expect(customCheckResult(p.spec, p.spec.status!.map, { result: { status: 'paid', paid: 6 } }, dep)).toMatchObject({ status: 'pending', meta: { partial: true } });
    expect(customCheckResult(p.spec, p.spec.status!.map, { result: { status: 'expired' } }, dep).status).toBe('expired');
    expect(customCheckResult(p.spec, p.spec.status!.map, { result: { status: '???' } }, dep).status).toBe('pending');
  });
  it('recognises custom method ids', () => {
    expect(customIdOf('c_cryptopay')).toBe('cryptopay');
    expect(customIdOf('nowpayments')).toBeNull();
  });
});

describe('webhook signatures', () => {
  it('verifies HMAC over the raw body, never trusts "none"', async () => {
    const raw = '{"id":"inv1","status":"paid"}';
    const sig = await hmacSignature('hmac-sha256', 'sec', raw, 'hex');
    const s256 = { type: 'hmac-sha256' as const, header: 'X-Signature', encoding: 'hex' as const };
    expect(await verifyWebhookSignature(s256, raw, sig, 'sec')).toBe(true);
    expect(await verifyWebhookSignature(s256, raw, `sha256=${sig.toUpperCase()}`, 'sec')).toBe(true);
    expect(await verifyWebhookSignature(s256, raw + ' ', sig, 'sec')).toBe(false);
    expect(await verifyWebhookSignature(s256, raw, sig, 'other')).toBe(false);
    expect(await verifyWebhookSignature(s256, raw, null, 'sec')).toBe(false);
    const b64 = await hmacSignature('hmac-sha512', 'sec', raw, 'base64');
    expect(await verifyWebhookSignature({ type: 'hmac-sha512', header: 'X', encoding: 'base64' }, raw, b64, 'sec')).toBe(true);
    expect(await verifyWebhookSignature({ type: 'none' }, raw, 'anything', 'sec')).toBe(false);
  });
});

describe('validation', () => {
  it('accepts the examples and explains what is wrong', () => {
    expect(validateProviderSpec(providerSpec).ok).toBe(true);
    expect(validatePaymentSpec(paymentSpec).ok).toBe(true);
    expect(validateProviderSpec(paymentSpec).ok).toBe(false);
    expect(validateSpec('{not json').ok).toBe(false);
    const bad = validateSpec({ ...providerSpec, id: 'Bad Id', auth: { type: 'header', name: 'X', format: 'no token' }, endpoints: { ...providerSpec.endpoints, products: { method: 'GET', path: '/p', map: { id: 'id' } } } });
    expect(bad.ok).toBe(false);
    if (bad.ok) return;
    expect(bad.errors.join(' | ')).toMatch(/id must be/);
    expect(bad.errors.join(' | ')).toMatch(/auth.format must contain \{token\}/);
    expect(bad.errors.join(' | ')).toMatch(/endpoints.products.list/);
    expect(bad.errors.join(' | ')).toMatch(/map.name is required/);
    // an unsigned webhook needs a status endpoint to re-check
    const { status: _s, ...noStatus } = paymentSpec;
    expect(validatePaymentSpec({ ...noStatus, webhook: { signature: { type: 'none' }, map: { id: '$.id', status: '$.status' } } }).ok).toBe(false);
  });

  it('reads library listings in several shapes', () => {
    expect(parseLibrary([providerSpec, { nope: 1 }]).map((s) => s.id)).toEqual(['acme']);
    expect(parseLibrary({ specs: [{ spec: paymentSpec }, { spec: JSON.stringify(providerSpec) }] }).map((s) => s.id)).toEqual(['cryptopay', 'acme']);
    expect(parseLibrary({ adapters: 'x' })).toEqual([]);
  });
});
