import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppCtx, Env } from '../src/env';
import type { ProductRow } from '../src/types';

type Row = Record<string, unknown>;
interface RecordedQuery { table: string; op: 'select' | 'insert' | 'upsert' | 'update'; cols?: string; payload?: unknown }

const mem = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  queries: [] as RecordedQuery[],
  providerFeed: [] as Row[],
  broadcasts: [] as Row[],
}));

vi.mock('../src/lib/db', async (orig) => {
  const actual = await orig<typeof import('../src/lib/db')>();
  class Query {
    private op: 'select' | 'insert' | 'upsert' | 'update' = 'select';
    private cols = '*';
    private payload: unknown = null;
    private filters: ((r: Row) => boolean)[] = [];
    private mode: 'many' | 'one' = 'many';
    constructor(private table: string) {}
    select(cols = '*') {
      if (this.op === 'select') this.cols = cols;
      return this;
    }
    insert(p: unknown) { this.op = 'insert'; this.payload = p; return this; }
    upsert(p: unknown) { this.op = 'upsert'; this.payload = p; return this; }
    update(p: unknown) { this.op = 'update'; this.payload = p; return this; }
    delete() { return this; }
    eq(k: string, v: unknown) { this.filters.push((r) => String(r[k]) === String(v)); return this; }
    is(k: string, v: unknown) { this.filters.push((r) => (r[k] ?? null) === v); return this; }
    not(k: string, op: string, v: unknown) {
      if (op === 'is' && v === null) this.filters.push((r) => r[k] != null);
      return this;
    }
    in(k: string, vs: unknown[]) { this.filters.push((r) => vs.includes(r[k])); return this; }
    lt(k: string, v: unknown) { this.filters.push((r) => String(r[k] ?? '') < String(v)); return this; }
    gt(k: string, v: unknown) { this.filters.push((r) => String(r[k] ?? '') > String(v)); return this; }
    gte(k: string, v: unknown) { this.filters.push((r) => String(r[k] ?? '') >= String(v)); return this; }
    order() { return this; }
    range() { return this; }
    limit() { return this; }
    maybeSingle() { this.mode = 'one'; return this.exec(); }
    single() { this.mode = 'one'; return this.exec(); }
    then<A, B>(ok: (v: { data: unknown; error: null }) => A, bad?: (e: unknown) => B) { return this.exec().then(ok, bad); }
    private async exec() {
      mem.queries.push({ table: this.table, op: this.op, cols: this.op === 'select' ? this.cols : undefined, payload: this.payload });
      let rows = (mem.tables[this.table] ?? []).filter((r) => this.filters.every((f) => f(r)));
      if (this.op === 'select' && this.cols.includes('stock_alerts!inner')) {
        const alertPids = new Set((mem.tables.stock_alerts ?? []).map((a) => a.product_id));
        rows = rows.filter((r) => alertPids.has(r.id));
      }
      if (this.op === 'update' && this.payload && typeof this.payload === 'object') {
        for (const r of rows) Object.assign(r, structuredClone(this.payload));
      } else if (this.op === 'insert') {
        const list = Array.isArray(this.payload) ? this.payload : [this.payload];
        for (const item of list) {
          const copy = structuredClone(item as Row);
          if (this.table === 'broadcasts' && !copy.id) copy.id = `bc-${mem.broadcasts.length + 1}`;
          (mem.tables[this.table] ??= []).push(copy);
        }
        return { data: this.mode === 'one' ? structuredClone(list[0]) : structuredClone(list), error: null };
      }
      const copy = rows.map((r) => structuredClone(r));
      return { data: this.mode === 'one' ? copy[0] ?? null : copy, error: null };
    }
  }
  return {
    ...actual,
    db: () => ({ from: (t: string) => new Query(t), rpc: async () => ({ data: [], error: null }) }),
  };
});

vi.mock('../src/lib/settings', async (orig) => {
  const actual = await orig<typeof import('../src/lib/settings')>();
  const s = structuredClone(actual.DEFAULT_SETTINGS);
  return { ...actual, getSettings: async () => s };
});

vi.mock('../src/services/flash-sales', () => ({ activeFlashSales: async () => [], flashFor: () => null }));
vi.mock('../src/lib/emoji', async (orig) => ({ ...(await orig<object>()), getEmojiResolver: async () => ({ premium: false, char: () => '', html: () => '', iconId: () => undefined }) }));
vi.mock('../src/services/notify', () => ({ notifyAdmins: async () => undefined }));
vi.mock('../src/providers/registry', () => ({
  getAdapter: () => ({ listProducts: async () => mem.providerFeed }),
  providerContext: async (_env: Env, row: Row) => ({ row, credentials: { api_key: 'k' }, config: {} }),
}));

const { loadOptions } = await import('../src/services/catalog');
const { syncProvider } = await import('../src/services/sync');
const { runAlerts } = await import('../src/services/alerts');
const { sha256Hex } = await import('../src/lib/crypto');

const env = { ENCRYPTION_KEY: '0'.repeat(64) } as Env;
const app: AppCtx = { env, waitUntil: () => undefined };

function makeProduct(overrides: Partial<ProductRow> = {}): ProductRow {
  return {
    id: 'prod-1', category_id: null, group_id: null, name_en: 'Test Pack', name_ar: null,
    description_en: null, description_ar: null, emoji: null, custom_emoji_id: null, image_url: null,
    duration_en: null, duration_ar: null, warranty_days: 0, fulfillment: 'auto', pricing_mode: 'markup',
    markup_percent: 20, markup_fixed: 0, manual_price: null, base_cost: null, compare_at_price: null,
    sale_percent: 0, qty_discounts: [], routing: 'priority', on_failure: null, input_fields: [],
    min_qty: 1, max_qty: 10, qty_presets: null, button_style: null, is_active: true, is_featured: false,
    sort: 0, auto_sync_info: true, locked_fields: [], sold_count: 0, delivery_note_en: null,
    delivery_note_ar: null, announced_at: null, restocked_at: null, last_restock_alert_at: null,
    min_margin_percent: null, cost_basis: null, paused_reason: null, pending_cost: null, pinned: false,
    created_at: new Date(Date.now() - 3600_000).toISOString(), updated_at: new Date().toISOString(),
    ...overrides,
  };
}

describe('Supabase egress protections', () => {
  beforeEach(() => {
    mem.queries = [];
    mem.providerFeed = [];
    mem.tables = {
      providers: [{ id: 'prov-1', name: 'P1', kind: 'ventebot', enabled: true, last_sync_status: 'ok' }],
      provider_products: [],
      product_sources: [],
      products: [],
      product_groups: [],
      stock_alerts: [],
      broadcasts: [],
      cron_state: [],
    };
  });

  it('loadOptions omits raw/bloat columns on provider_products and providers, and skips providers for stock/manual', async () => {
    mem.tables.product_sources = [{ id: 'src-1', product_id: 'prod-1', kind: 'provider', provider_product_id: 'pp-1', priority: 0, is_enabled: true }];
    mem.tables.provider_products = [{ id: 'pp-1', provider_id: 'prov-1', external_id: 'e1', name: 'Item', cost: 5, stock: 10, is_available: true, is_removed: false, delivery_kind: 'instant', requirements: {}, warranty_days: 0 }];
    await loadOptions(env, [makeProduct()]);

    const ppSelect = mem.queries.find((q) => q.table === 'provider_products' && q.op === 'select');
    const provSelect = mem.queries.find((q) => q.table === 'providers' && q.op === 'select');
    expect(ppSelect?.cols).not.toBe('*');
    expect(ppSelect?.cols).not.toContain('raw');
    expect(provSelect?.cols).not.toBe('*');
    expect(provSelect?.cols).not.toContain('credentials_enc');

    mem.queries = [];
    mem.tables.product_sources = [{ id: 'src-2', product_id: 'prod-1', kind: 'manual', provider_product_id: null, priority: 0, is_enabled: true }];
    await loadOptions(env, [makeProduct()]);
    expect(mem.queries.some((q) => q.table === 'provider_products')).toBe(false);
    expect(mem.queries.some((q) => q.table === 'providers')).toBe(false);

    mem.queries = [];
    mem.tables.product_sources = [{ id: 'src-1', product_id: 'prod-1', kind: 'provider', provider_product_id: 'pp-1', priority: 0, is_enabled: true }];
    await loadOptions(env, [makeProduct()], { fullProviders: true });
    expect(mem.queries.find((q) => q.table === 'providers')?.cols).toBe('*');
  });

  it('syncProvider writes raw: null and skips linked product queries when feed is unchanged', async () => {
    const item = {
      external_id: 'e1', name: 'ChatGPT Plus', description: 'desc', image_url: null, emoji: null,
      delivery_kind: 'instant', raw_type: 'stock', cost: 10, cost_original: 10, cost_currency: 'USD',
      stock: 5, sold: null, warranty_days: 30, requirements: {}, price_tiers: null, promotions: null,
      raw: { giant: 'payload' },
    };
    const hash = await sha256Hex(['ChatGPT Plus', 'desc', '', 30, 'instant', '{}'].join('|'));
    mem.providerFeed = [item];

    // 1. New item insert must write raw: null
    await syncProvider(app, 'prov-1');
    const insertQ = mem.queries.find((q) => q.table === 'provider_products' && q.op === 'insert');
    expect((insertQ?.payload as Row[])[0].raw).toBeNull();
    // No updates/removals → linked product_sources and products were NOT queried
    expect(mem.queries.some((q) => q.table === 'product_sources')).toBe(false);
    expect(mem.queries.some((q) => q.table === 'products')).toBe(false);

    // 2. Next cron sync with identical feed → skips product_sources & products completely
    mem.queries = [];
    mem.tables.provider_products = [{
      id: 'pp-1', provider_id: 'prov-1', external_id: 'e1', name: 'ChatGPT Plus',
      cost: 10, stock: 5, is_available: true, is_removed: false, content_hash: hash, last_changed_at: '2026-11-01T00:00:00Z',
    }];
    await syncProvider(app, 'prov-1');
    expect(mem.queries.some((q) => q.table === 'product_sources')).toBe(false);
    expect(mem.queries.some((q) => q.table === 'products')).toBe(false);
  });

  it('runAlerts skips product_groups when idle and stamps sold-out new products so they never loop', async () => {
    await runAlerts(app);
    expect(mem.queries.some((q) => q.table === 'product_groups')).toBe(false);

    mem.queries = [];
    mem.tables.products = [makeProduct({ id: 'prod-soldout', announced_at: null }) as unknown as Row];
    // No stock/provider source → soldOut = true
    await runAlerts(app);
    expect(mem.tables.products[0].announced_at).toBeTruthy();

    // Next tick finds nothing unannounced and does not touch product_groups or product_sources
    mem.queries = [];
    await runAlerts(app);
    expect(mem.queries.some((q) => q.table === 'product_groups')).toBe(false);
    expect(mem.queries.some((q) => q.table === 'product_sources')).toBe(false);
  });
});
