import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminEnv } from '../src/http/admin/util';
import type { AdminRow } from '../src/types';
import type * as database from '../src/lib/db';
import type * as settings from '../src/lib/settings';
import type * as notify from '../src/services/notify';
import { providerRoutes } from '../src/http/admin/providers';

type Row = Record<string, unknown>;
const tables = vi.hoisted(() => ({} as Record<string, Row[]>));
vi.mock('../src/lib/db', async (original) => {
  const actual = await original<typeof database>();
  class Query {
    private filters: ((row: Row) => boolean)[] = [];
    private start = 0;
    private end: number | undefined;
    constructor(private table: string) {}
    select() { return this; }
    order() { return this; }
    range(start: number, end: number) { this.start = start; this.end = end + 1; return this; }
    eq(key: string, value: unknown) { this.filters.push((row) => row[key] === value); return this; }
    in(key: string, values: unknown[]) { this.filters.push((row) => values.includes(row[key])); return this; }
    private rows() { return tables[this.table].filter((row) => this.filters.every((filter) => filter(row))).slice(this.start, this.end); }
    maybeSingle() { return Promise.resolve({ data: this.rows()[0] ?? null, error: null }); }
    then<R>(resolve: (result: { data: Row[]; error: null }) => R) {
      return Promise.resolve({ data: this.rows(), error: null }).then(resolve);
    }
    insert(rows: Row[]) { tables[this.table].push(...rows); return Promise.resolve({ data: null, error: null }); }
    update() { return this; }
  }
  return { ...actual, db: () => ({ from: (table: string) => new Query(table) }) };
});
vi.mock('../src/lib/settings', async (original) => {
  const actual = await original<typeof settings>();
  return { ...actual, getSettings: async () => actual.DEFAULT_SETTINGS };
});
vi.mock('../src/services/notify', async (original) => ({
  ...(await original<typeof notify>()), audit: async () => undefined,
}));

const app = new Hono<AdminEnv>();
app.use('*', async (c, next) => {
  c.set('admin', { role: 'owner' } as AdminRow);
  await next();
});
app.route('/', providerRoutes);

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [provider, item, group, defaultCat, selected, hidden, hiddenChild, hiddenGroup] = Array.from({ length: 8 }, (_, i) => id(i + 1));
const apply = (destination: Row) => app.request('/import/apply', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ provider_id: provider, groups: [{ ...destination, packs: [{ pp_id: item }] }] }),
}, {} as AdminEnv['Bindings']);

beforeEach(() => {
  Object.assign(tables, {
    providers: [{ id: provider, import_category_id: defaultCat }],
    provider_products: [{ id: item, provider_id: provider, name: 'ChatGPT Plus 1M', is_removed: false }],
    product_groups: [
      { id: group, category_id: selected, is_active: true, name_en: 'Existing' },
      { id: hiddenGroup, category_id: hiddenChild, is_active: true, name_en: 'Under a hidden parent' },
    ],
    categories: [
      { id: defaultCat, parent_id: null, is_active: true, name_en: 'Provider default' },
      { id: selected, parent_id: defaultCat, is_active: true, name_en: 'Selected' },
      { id: hidden, parent_id: null, is_active: false, name_en: 'Hidden' },
      { id: hiddenChild, parent_id: hidden, is_active: true, name_en: 'Hidden child' },
    ],
    products: [], product_sources: [],
  });
});

it('does not remove a store pack with a fulfillment source outside the selected supplier', async () => {
  const pack = id(20);
  tables.products = [{ id: pack, is_active: true }];
  tables.product_sources = [
    { product_id: pack, provider_products: { provider_id: provider } },
    { product_id: pack, provider_products: null },
  ];
  const response = await app.request('/import/apply', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ provider_id: provider, remove: [pack] }),
  }, {} as AdminEnv['Bindings']);
  expect(response.status).toBe(409);
  expect(tables.products).toEqual([{ id: pack, is_active: true }]);
});

describe('supplier import review categories', () => {
  it.each([
    ['explicit category', { category_id: selected }, selected],
    ['explicit Uncategorized even with a provider default', { category_id: null }, null],
    ['omitted category', {}, defaultCat],
  ] as const)('persists %s on a draft group and pack', async (_label, fields, category) => {
    const response = await apply({ new: { name_en: 'New product', ...fields } });
    expect(response.status).toBe(200);
    const draft = tables.product_groups.find((row) => row.name_en === 'New product');
    expect(draft).toMatchObject({ category_id: category, is_active: false });
    expect(tables.products).toMatchObject([{ group_id: draft?.id, category_id: category, is_active: false }]);
  });

  it('keeps new imports Uncategorized when the saved provider default is now hidden', async () => {
    tables.providers[0].import_category_id = hidden;
    expect((await apply({ new: { name_en: 'New product', category_id: null } })).status).toBe(200);
    expect(tables.products).toMatchObject([{ category_id: null, is_active: false }]);
  });

  it('extends an existing group with an inactive pack in the group category', async () => {
    expect((await apply({ group_id: group, expected_category_id: selected })).status).toBe(200);
    expect(tables.product_groups.find((row) => row.id === group)).toMatchObject({ category_id: selected, is_active: true });
    expect(tables.products).toMatchObject([{ group_id: group, category_id: selected, is_active: false }]);
  });

  it('rejects stale reviewed category data rather than importing into a different category', async () => {
    expect((await apply({ group_id: group, expected_category_id: null })).status).toBe(409);
    expect(tables.products).toEqual([]);
  });

  it('does not offer categories or groups under a hidden ancestor', async () => {
    const response = await app.request('/import/groups');
    const result = await response.json() as { categories: Row[]; groups: Row[] };
    expect(result.categories.map((row) => row.id)).toEqual([defaultCat, selected]);
    expect(result.groups.map((row) => row.id)).toEqual([group]);
  });

  it('rejects hidden destinations even when sent directly or inherited from a default', async () => {
    tables.providers[0].import_category_id = hidden;
    for (const destination of [
      { new: { name_en: 'New' } },
      { new: { name_en: 'New', category_id: hiddenChild } },
      { new: { name_en: 'New', category_id: id(99) } },
      { group_id: hiddenGroup },
    ]) {
      expect((await apply(destination)).status).toBe(422);
    }
    expect(tables.product_groups.map((row) => row.id)).toEqual([group, hiddenGroup]);
    expect(tables.products).toEqual([]);
  });
});
