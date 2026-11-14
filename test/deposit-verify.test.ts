// Money path: NOWPayments / Binance Pay webhooks must never credit from the webhook body.
// Every credit comes from the provider's own API answer, only for its final paid state,
// for the amount actually paid, and exactly once.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DepositRow } from '../src/types';

// ── in-memory Supabase stand-in ───────────────────────────────────────────────
type Row = Record<string, unknown>;
const mem = vi.hoisted(() => ({
  tables: { deposits: [] as Row[] } as Record<string, Row[]>,
  credits: [] as { depositId: string; amount: number }[],
  secrets: {} as Record<string, string>,
  adminNotes: [] as string[],
}));

vi.mock('../src/lib/db', async (orig) => {
  const actual = await orig<typeof import('../src/lib/db')>();
  class Query {
    private filters: ((r: Row) => boolean)[] = [];
    private patch: Row | null = null;
    private mode: 'many' | 'one' = 'many';
    constructor(private table: string) {}
    select() { return this; }
    update(p: Row) { this.patch = p; return this; }
    eq(k: string, v: unknown) { this.filters.push((r) => String(r[k]) === String(v)); return this; }
    in(k: string, vs: unknown[]) { this.filters.push((r) => vs.includes(r[k])); return this; }
    gte() { return this; }
    lt() { return this; }
    order() { return this; }
    limit() { return this; }
    maybeSingle() { this.mode = 'one'; return this.exec(); }
    single() { this.mode = 'one'; return this.exec(); }
    then<A, B>(ok: (v: { data: unknown; error: null }) => A, bad?: (e: unknown) => B) { return this.exec().then(ok, bad); }
    private async exec() {
      const rows = (mem.tables[this.table] ?? []).filter((r) => this.filters.every((f) => f(r)));
      if (this.patch) for (const r of rows) Object.assign(r, structuredClone(this.patch));
      const copy = rows.map((r) => structuredClone(r));
      return { data: this.mode === 'one' ? copy[0] ?? null : copy, error: null };
    }
  }
  const fakeDb = { from: (t: string) => new Query(t) };
  return {
    ...actual,
    db: () => fakeDb,
    // same contract as the SQL deposit_credit(): row lock + skip when already paid
    rpc: async (_env: unknown, fn: string, args: Record<string, unknown>) => {
      if (fn !== 'deposit_credit') throw new Error(`unexpected rpc ${fn}`);
      const d = mem.tables.deposits.find((r) => r.id === args.p_deposit_id);
      if (!d) throw new Error('DEPOSIT_NOT_FOUND');
      if (d.status === 'paid') return { credited: false };
      Object.assign(d, {
        status: 'paid', credited_amount: args.p_credit, external_id: args.p_external_id ?? d.external_id,
        meta: { ...(d.meta as Row), ...(args.p_meta as Row) },
      });
      mem.credits.push({ depositId: String(d.id), amount: Number(args.p_credit) });
      return { credited: true };
    },
  };
});

vi.mock('../src/lib/settings', async (orig) => {
  const actual = await orig<typeof import('../src/lib/settings')>();
  const s = structuredClone(actual.DEFAULT_SETTINGS);
  s.payments.nowpayments.enabled = true;
  s.payments.binance_pay.enabled = true;
  return { ...actual, getSettings: async () => s, getSecret: async (_e: unknown, k: string) => mem.secrets[k] ?? null };
});
vi.mock('../src/lib/jobs', () => ({ enqueue: async () => undefined }));
vi.mock('../src/lib/emoji', async (orig) => ({ ...(await orig<object>()), getEmojiResolver: async () => () => '' }));
vi.mock('../src/services/notify', () => ({
  audit: async () => undefined,
  notifyUser: async () => undefined,
  notifyAdmins: async (_e: unknown, _k: string, text: string) => { mem.adminNotes.push(text); },
}));
vi.mock('../src/services/users', () => ({ getUser: async () => null }));

const { paymentWebhooks } = await import('../src/http/webhooks');
const { nowpaymentsSignature, mapNowStatus } = await import('../src/payments/nowpayments');
const { mapBinanceOrder } = await import('../src/payments/binancePay');
const { checkDeposit } = await import('../src/services/deposits');

// ── provider API stand-ins ────────────────────────────────────────────────────
const IPN = 'test-ipn-secret';
let nowApi: Record<string, unknown> | Error;
let binanceOrder: Record<string, unknown> | Error;
let apiCalls: string[];
let rsa: CryptoKeyPair;
let certPem: string;

const b64 = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf)));

function stubFetch() {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    apiCalls.push(url);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.includes('nowpayments.io')) {
      if (nowApi instanceof Error) return json({ message: nowApi.message }, 500);
      return json(nowApi);
    }
    if (url.endsWith('/binancepay/openapi/certificates')) return json({ status: 'SUCCESS', code: '000000', data: [{ certSerial: 'SN1', certPublic: certPem }] });
    if (url.endsWith('/binancepay/openapi/v2/order/query')) {
      if (binanceOrder instanceof Error) return json({ status: 'FAIL', code: '400', errorMessage: binanceOrder.message }, 500);
      return json({ status: 'SUCCESS', code: '000000', data: binanceOrder });
    }
    throw new Error(`unexpected fetch ${url}`);
  }));
}

function deposit(over: Partial<DepositRow>): DepositRow {
  const d: DepositRow = {
    id: crypto.randomUUID(), user_id: 1, method: 'nowpayments', amount_usd: 10, fee_usd: 0.3, pay_amount: 10.3,
    pay_currency: 'USDTBSC', credited_amount: null, status: 'pending', external_id: '5001', reference: 'DREF00001',
    pay_address: '0xabc', pay_url: null, qr_url: null, proof_file_id: null, proof_text: null, order_id: null, meta: {},
    expires_at: new Date(Date.now() + 3600_000).toISOString(), created_at: new Date().toISOString(), paid_at: null,
    reviewed_by: null, review_note: null, ...over,
  };
  mem.tables.deposits.push(d as unknown as Row);
  return d;
}
const row = (id: string) => mem.tables.deposits.find((r) => r.id === id) as unknown as DepositRow;

async function post(path: string, raw: string, headers: Record<string, string>) {
  const pending: Promise<unknown>[] = [];
  const res = await paymentWebhooks.request(path, { method: 'POST', body: raw, headers: { 'content-type': 'application/json', ...headers } }, {} as never, {
    waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException: () => undefined, props: {},
  } as never);
  await Promise.all(pending);
  return res;
}

async function nowIpn(body: Record<string, unknown>, sig?: string) {
  return post('/nowpayments', JSON.stringify(body), { 'x-nowpayments-sig': sig ?? (await nowpaymentsSignature(IPN, body)) });
}

async function binanceHook(body: Record<string, unknown>) {
  const raw = JSON.stringify(body);
  const ts = String(Date.now());
  const nonce = 'n'.repeat(32);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', rsa.privateKey, new TextEncoder().encode(`${ts}\n${nonce}\n${raw}\n`));
  return post('/binance-pay', raw, { 'BinancePay-Timestamp': ts, 'BinancePay-Nonce': nonce, 'BinancePay-Signature': b64(sig), 'BinancePay-Certificate-SN': 'SN1' });
}

beforeEach(async () => {
  mem.tables.deposits = [];
  mem.credits = [];
  mem.adminNotes = [];
  mem.secrets = { nowpayments_ipn_secret: IPN, nowpayments_api_key: 'np-key', binance_pay_api_key: 'bp-key', binance_pay_secret_key: 'bp-sec' };
  apiCalls = [];
  rsa ??= await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  certPem ??= `-----BEGIN PUBLIC KEY-----\n${b64(await crypto.subtle.exportKey('spki', rsa.publicKey) as ArrayBuffer)}\n-----END PUBLIC KEY-----`;
  stubFetch();
});
afterEach(() => vi.unstubAllGlobals());

const npFinished = (over: Record<string, unknown> = {}) => ({
  payment_id: 5001, payment_status: 'finished', order_id: 'DREF00001', pay_currency: 'usdtbsc', pay_amount: 10.3, actually_paid: 10.3, price_amount: 10.3, ...over,
});

// ── NOWPayments ───────────────────────────────────────────────────────────────
describe('NOWPayments webhook → provider re-check', () => {
  it('credits the requested credit when NOWPayments confirms finished in full', async () => {
    const d = deposit({});
    nowApi = npFinished();
    expect((await nowIpn(npFinished())).status).toBe(200);
    expect(apiCalls.some((u) => u.endsWith('/payment/5001'))).toBe(true);
    expect(mem.credits).toEqual([{ depositId: d.id, amount: 10 }]); // credit, not the 10.30 gross
    expect(row(d.id).status).toBe('paid');
  });

  it('does not credit "confirmed" (not finished yet), even if the body says finished', async () => {
    const d = deposit({});
    nowApi = npFinished({ payment_status: 'confirmed' });
    await nowIpn(npFinished({ payment_status: 'confirmed' }));
    await nowIpn(npFinished());
    expect(mem.credits).toEqual([]);
    expect(row(d.id).status).toBe('pending');
  });

  it('partial payment: no credit, deposit goes to admin review with the amount that arrived', async () => {
    const d = deposit({});
    nowApi = npFinished({ payment_status: 'partially_paid', actually_paid: 5.15 });
    await nowIpn(npFinished({ payment_status: 'partially_paid', actually_paid: 5.15 }));
    expect(mem.credits).toEqual([]);
    expect(row(d.id).status).toBe('confirming');
    expect(row(d.id).meta).toMatchObject({ partial: true, review_reason: 'partial', suggested_credit: 5 });
    expect(mem.adminNotes.join('\n')).toMatch(/Partial payment[\s\S]*\$5\.00/);
  });

  it('overpaid: credits what actually arrived', async () => {
    const d = deposit({});
    nowApi = npFinished({ actually_paid: 20.6 });
    await nowIpn(npFinished({ actually_paid: 20.6 }));
    expect(mem.credits).toEqual([{ depositId: d.id, amount: 20 }]);
    expect(row(d.id).meta).toMatchObject({ overpaid: true });
  });

  it('underpaid but finished: credits only what arrived', async () => {
    const d = deposit({});
    nowApi = npFinished({ actually_paid: 9.27 });
    await nowIpn(npFinished());
    expect(mem.credits).toEqual([{ depositId: d.id, amount: 9 }]);
  });

  it('replayed webhook credits once (sequential and concurrent)', async () => {
    const d = deposit({});
    nowApi = npFinished();
    await nowIpn(npFinished());
    await nowIpn(npFinished());
    await Promise.all([nowIpn(npFinished()), nowIpn(npFinished())]);
    expect(mem.credits).toEqual([{ depositId: d.id, amount: 10 }]);
  });

  it('concurrent first delivery still credits once (deposit_credit is idempotent)', async () => {
    const d = deposit({});
    nowApi = npFinished();
    await Promise.all([nowIpn(npFinished()), nowIpn(npFinished()), checkDeposit({ env: {} as never, waitUntil: () => undefined }, d.id)]);
    expect(mem.credits).toHaveLength(1);
  });

  it('forged body: signed "finished" that NOWPayments does not confirm credits nothing', async () => {
    const d = deposit({});
    nowApi = npFinished({ payment_status: 'waiting', actually_paid: 0 });
    await nowIpn(npFinished({ actually_paid: 1000, price_amount: 1000 }));
    expect(mem.credits).toEqual([]);
    expect(row(d.id).status).toBe('pending');
  });

  it('unsigned / wrongly signed body is rejected before any lookup', async () => {
    deposit({});
    nowApi = npFinished();
    expect((await nowIpn(npFinished(), 'deadbeef')).status).toBe(401);
    expect(apiCalls).toEqual([]);
    expect(mem.credits).toEqual([]);
  });

  it('a payment id that is not this deposit\'s order is ignored', async () => {
    const d = deposit({});
    nowApi = npFinished({ payment_id: 7777, order_id: 'DOTHER0001' });
    await nowIpn(npFinished({ payment_id: 7777 }));
    expect(apiCalls.some((u) => u.endsWith('/payment/7777'))).toBe(true);
    expect(mem.credits).toEqual([]);
    expect(row(d.id).status).toBe('pending');
  });

  it('provider unreachable → 503 so NOWPayments retries; nothing credited', async () => {
    deposit({});
    nowApi = new Error('down');
    expect((await nowIpn(npFinished())).status).toBe(503);
    expect(mem.credits).toEqual([]);
  });

  it('late payment on an expired deposit is still credited once the provider confirms it', async () => {
    const d = deposit({ status: 'expired' });
    nowApi = npFinished();
    await nowIpn(npFinished());
    expect(mem.credits).toEqual([{ depositId: d.id, amount: 10 }]);
  });

  it('an admin-rejected deposit is never auto-credited', async () => {
    deposit({ status: 'rejected' });
    nowApi = npFinished();
    await nowIpn(npFinished());
    expect(mem.credits).toEqual([]);
  });
});

describe('mapNowStatus (provider API answer)', () => {
  const d = { amount_usd: 10, pay_amount: 10.3, pay_currency: 'USDTBSC', reference: 'DREF00001' };
  it('only finished is paid', () => {
    for (const st of ['waiting', 'confirming', 'confirmed', 'sending']) expect(mapNowStatus(npFinished({ payment_status: st }) as never, d).status).toBe('pending');
    expect(mapNowStatus(npFinished() as never, d)).toMatchObject({ status: 'paid', creditUsd: 10 });
  });
  it('finished without actually_paid goes to review, never the requested amount', () => {
    expect(mapNowStatus(npFinished({ actually_paid: undefined }) as never, d)).toMatchObject({ status: 'pending', meta: { partial: true, review_reason: 'unknown_amount' } });
  });
  it('another coin or order goes to review', () => {
    expect(mapNowStatus(npFinished({ pay_currency: 'usdttrc20' }) as never, d)).toMatchObject({ status: 'pending', meta: { review_reason: 'mismatch' } });
    expect(mapNowStatus(npFinished({ order_id: 'DX' }) as never, d)).toMatchObject({ status: 'pending', meta: { review_reason: 'mismatch' } });
  });
});

// ── Binance Pay ───────────────────────────────────────────────────────────────
const bpSuccess = { bizType: 'PAY', bizIdStr: 'PP1', bizStatus: 'PAY_SUCCESS', data: JSON.stringify({ merchantTradeNo: 'DREF00001', prepayId: 'PP1', transactionId: 'T1' }) };
const bpOrder = (over: Record<string, unknown> = {}) => ({ merchantTradeNo: 'DREF00001', prepayId: 'PP1', transactionId: 'T1', status: 'PAID', currency: 'USDT', orderAmount: '10.30', ...over });
const bpDeposit = (over: Partial<DepositRow> = {}) => deposit({ method: 'binance_pay', external_id: 'PP1', pay_currency: 'USDT', meta: { merchantTradeNo: 'DREF00001' }, ...over });

describe('Binance Pay webhook → order query', () => {
  it('credits when the order query says PAID for our amount', async () => {
    const d = bpDeposit();
    binanceOrder = bpOrder();
    expect((await binanceHook(bpSuccess)).status).toBe(200);
    expect(apiCalls.some((u) => u.endsWith('/v2/order/query'))).toBe(true);
    expect(mem.credits).toEqual([{ depositId: d.id, amount: 10 }]);
  });

  it('forged / early PAY_SUCCESS that the query does not confirm credits nothing', async () => {
    const d = bpDeposit();
    binanceOrder = bpOrder({ status: 'PENDING' });
    await binanceHook(bpSuccess);
    expect(mem.credits).toEqual([]);
    expect(row(d.id).status).toBe('pending');
  });

  it('PAID for a different amount goes to admin review, no credit', async () => {
    const d = bpDeposit();
    binanceOrder = bpOrder({ orderAmount: '1.00' });
    await binanceHook(bpSuccess);
    expect(mem.credits).toEqual([]);
    expect(row(d.id).status).toBe('confirming');
    expect(row(d.id).meta).toMatchObject({ review_reason: 'mismatch' });
  });

  it('replayed webhook credits once', async () => {
    const d = bpDeposit();
    binanceOrder = bpOrder();
    await binanceHook(bpSuccess);
    await Promise.all([binanceHook(bpSuccess), binanceHook(bpSuccess)]);
    expect(mem.credits).toEqual([{ depositId: d.id, amount: 10 }]);
  });

  it('query failure → 503 so Binance retries; nothing credited', async () => {
    bpDeposit();
    binanceOrder = new Error('down');
    expect((await binanceHook(bpSuccess)).status).toBe(503);
    expect(mem.credits).toEqual([]);
  });

  it('mapBinanceOrder: only PAID is paid; other currency / prepayId is review', () => {
    const d = { amount_usd: 10, fee_usd: 0.3, pay_amount: 10.3, pay_currency: 'USDT', external_id: 'PP1', reference: 'DREF00001', meta: { merchantTradeNo: 'DREF00001' } };
    for (const st of ['INITIAL', 'PENDING', 'REFUNDING', 'REFUNDED']) expect(mapBinanceOrder(bpOrder({ status: st }) as never, d).status).toBe('pending');
    expect(mapBinanceOrder(bpOrder({ currency: 'BUSD' }) as never, d).meta).toMatchObject({ review_reason: 'mismatch' });
    expect(mapBinanceOrder(bpOrder({ prepayId: 'PP2' }) as never, d).meta).toMatchObject({ review_reason: 'mismatch' });
    expect(mapBinanceOrder(bpOrder() as never, d)).toMatchObject({ status: 'paid', creditUsd: 10 });
  });
});
