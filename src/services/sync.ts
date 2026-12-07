import type { AppCtx, Env } from '../env';
import type { ProductRow, ProductSourceRow, ProviderRow } from '../types';
import type { NormalizedProduct } from '../providers/types';
import { ProviderError } from '../providers/types';
import { getAdapter, providerContext } from '../providers/registry';
import { db, must, rpc } from '../lib/db';
import { getSettings } from '../lib/settings';
import { fmtUsd } from '../lib/money';
import { escapeHtml } from '../lib/i18n';
import { notifyAdmins } from './notify';
import { SYNCABLE_FIELDS } from './sync-fields';
import { markRestocked } from './alerts';
import { applyPriceGuards } from './price-guards';

export interface SyncStats {
  total: number;
  added: number;
  updated: number;
  removed: number;
  restored: number;
  priceChanged: number;
  productsUpdated?: number;
  errors?: string[];
}

/** Provider feeds change all day; an owner digest is useful, a message every sync is not. */
export const CATALOG_NOTICE_INTERVAL_MS = 6 * 60 * 60_000;

export function catalogNoticeDue(lastNotifiedAt: string | null, nowMs: number): boolean {
  if (!lastNotifiedAt) return true;
  const last = new Date(lastNotifiedAt).getTime();
  return !Number.isFinite(last) || nowMs - last >= CATALOG_NOTICE_INTERVAL_MS;
}

export interface CatalogNoticeInput {
  /** Deliberately ignored: unlinked provider products are not this store's products. */
  added: number;
  linkedRemoved: { name: string }[];
  linkedCostChanges: { name: string; from: number; to: number }[];
  jumps: { name: string; from: number; to: number }[];
  belowMargin: string[];
  resumed: string[];
}

/** Only changes to products actually sold in the store are worth an admin message. */
export function catalogNoticeLines(c: CatalogNoticeInput): string[] {
  const lines: string[] = [];
  if (c.linkedRemoved.length) lines.push(`🗑️ <b>Removed by provider (linked):</b>\n${c.linkedRemoved.slice(0, 15).map((r) => `• ${escapeHtml(r.name)}`).join('\n')}`);
  if (c.linkedCostChanges.length) lines.push(`💱 <b>Cost changes ≥10% (linked):</b>\n${c.linkedCostChanges.slice(0, 15).map((x) => `• ${escapeHtml(x.name)}: ${fmtUsd(x.from)} → ${fmtUsd(x.to)}`).join('\n')}`);
  if (c.jumps.length) lines.push(`⏸️ <b>Paused — cost jumped (accept in admin → Products → Paused):</b>\n${c.jumps.slice(0, 15).map((j) => `• ${escapeHtml(j.name)}: ${fmtUsd(j.from)} → ${fmtUsd(j.to)}`).join('\n')}`);
  if (c.belowMargin.length) lines.push(`⏸️ <b>Paused — your fixed price is below the minimum margin:</b>\n${c.belowMargin.slice(0, 15).map((n) => `• ${escapeHtml(n)}`).join('\n')}`);
  if (c.resumed.length) lines.push(`▶️ <b>Resumed (margin OK again):</b>\n${c.resumed.slice(0, 15).map((n) => `• ${escapeHtml(n)}`).join('\n')}`);
  return lines;
}

/** Persisted per provider so the throttle survives worker restarts. */
async function catalogNoticeAllowed(env: Env, providerId: string, nowMs: number): Promise<boolean> {
  const key = `catalog_notice:${providerId}`;
  const row = must(
    await db(env).from('cron_state').select('last_run').eq('key', key).maybeSingle(),
    'catalog notice state',
  ) as { last_run: string } | null;
  if (!catalogNoticeDue(row?.last_run ?? null, nowMs)) return false;
  await db(env).from('cron_state').upsert({ key, last_run: new Date(nowMs).toISOString() });
  return true;
}

const CHUNK = 200;
const COST_ALERT_RATIO = 0.1;

type FeedProduct = Omit<NormalizedProduct, 'raw'>;

interface LinkedCatalogChange {
  id: string;
  external_id: string;
  name: string;
  cost: number | null;
  previous_cost: number | null;
  refresh_info: boolean;
  restocked: boolean;
  removed: boolean;
  product_ids: string[];
}

interface CatalogDelta {
  stats: SyncStats;
  linked: LinkedCatalogChange[];
}

function chunks<T>(arr: T[], n = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

async function markSyncError(app: AppCtx, prov: ProviderRow, e: unknown): Promise<void> {
  const patch: Record<string, unknown> = {
    last_sync_at: new Date().toISOString(),
    last_sync_status: 'error',
    last_sync_error: (e as Error).message?.slice(0, 500) ?? 'error',
  };
  if (e instanceof ProviderError && e.status === 429) {
    patch.rate_limited_until = new Date(Date.now() + (e.retryAfterSec ?? 300) * 1000).toISOString();
  }
  await db(app.env).from('providers').update(patch).eq('id', prov.id);
}

const SYNC_PRODUCT_COLUMNS =
  'id,name_en,description_en,image_url,warranty_days,emoji,auto_sync_info,locked_fields,cost_basis,paused_reason,pending_cost,pricing_mode,manual_price,min_margin_percent';
const SYNC_SOURCE_COLUMNS = 'id,product_id,kind,provider_product_id,priority,is_enabled';

/**
 * Mirror a provider catalog into provider_products, then refresh the info of linked
 * store products (auto_sync_info, respecting locked_fields). Prices/stock are never
 * copied to products — they are computed live from the sources.
 */
export async function syncProvider(app: AppCtx, providerId: string, opts: { force?: boolean } = {}): Promise<SyncStats> {
  const { env } = app;
  const prov = must(await db(env).from('providers').select('*').eq('id', providerId).single(), 'provider') as ProviderRow;
  let stats: SyncStats = { total: 0, added: 0, updated: 0, removed: 0, restored: 0, priceChanged: 0 };

  let feed: NormalizedProduct[];
  try {
    feed = await getAdapter(prov.kind).listProducts(await providerContext(env, prov));
    if (!feed.length) throw new ProviderError('Supplier returned an empty catalog; kept the previous catalog');
    for (const p of feed) {
      if (typeof p.external_id !== 'string' || !p.external_id.trim() || /^(undefined|null)$/.test(p.external_id)
        || typeof p.name !== 'string' || !p.name.trim()) {
        throw new ProviderError('Supplier catalog contains an invalid product ID or name; kept the previous catalog');
      }
    }
  } catch (e) {
    await markSyncError(app, prov, e);
    return { ...stats, errors: [(e as Error).message] };
  }

  try {
    const now = new Date().toISOString();
    const byExternalId = new Map<string, FeedProduct>();
    for (const product of feed) {
      if (byExternalId.has(product.external_id)) continue;
      const { raw: _raw, ...normalized } = product;
      byExternalId.set(product.external_id, normalized);
    }

    const delta = await rpc<CatalogDelta>(env, 'sync_provider_catalog', {
      p_provider_id: prov.id,
      p_feed: [...byExternalId.values()],
      // Reconcile all links after a failed sync, including failures after the catalog RPC committed.
      p_force: opts.force === true || prov.last_sync_status === 'error',
    });
    stats = delta.stats;
    stats.productsUpdated = 0;

    if (delta.linked.length) {
      const productIds = new Set<string>();
      const restocked = new Set<string>();
      const feedByPpId = new Map<string, FeedProduct>();
      const costByPp = new Map<string, number>();
      const linkedRemoved: { name: string }[] = [];
      const linkedCostChanges: CatalogNoticeInput['linkedCostChanges'] = [];
      for (const change of delta.linked) {
        if (change.removed) {
          linkedRemoved.push(change);
          continue;
        }
        for (const id of change.product_ids) {
          productIds.add(id);
          if (change.restocked) restocked.add(id);
        }
        if (change.refresh_info) feedByPpId.set(change.id, byExternalId.get(change.external_id)!);
        const { cost, previous_cost: previousCost } = change;
        if (cost != null) {
          costByPp.set(change.id, cost);
          if (previousCost != null && previousCost > 0 && Math.abs(cost - previousCost) / previousCost >= COST_ALERT_RATIO) {
            linkedCostChanges.push({ name: change.name, from: previousCost, to: cost });
          }
        }
      }

      const products: ProductRow[] = [];
      const sources: ProductSourceRow[] = [];
      for (const c of chunks([...productIds])) {
        products.push(...(must(await db(env).from('products').select(SYNC_PRODUCT_COLUMNS).in('id', c), 'linked products') as ProductRow[]));
        for (let from = 0; ; from += 1000) {
          const page = must(await db(env).from('product_sources').select(SYNC_SOURCE_COLUMNS)
            .in('product_id', c).order('id').range(from, from + 999), 'linked sources') as ProductSourceRow[];
          sources.push(...page);
          if (page.length < 1000) break;
        }
      }

      // Price guards include the current product name in their bulk upsert. Run them before info refresh.
      const guards = costByPp.size
        ? await applyPriceGuards(env, await getSettings(env), prov, products, sources, costByPp)
        : { jumps: [], belowMargin: [], resumed: [] };
      if (feedByPpId.size) stats.productsUpdated = await refreshProductInfo(app, prov, products, sources, feedByPpId);
      for (const c of chunks([...restocked])) await markRestocked(env, c);

      const lines = catalogNoticeLines({ added: stats.added, linkedRemoved, linkedCostChanges, ...guards });
      if (lines.length && await catalogNoticeAllowed(env, prov.id, Date.now())) {
        await notifyAdmins(env, 'catalog_changes', `📦 <b>${escapeHtml(prov.name)}</b> catalog sync\n\n${lines.join('\n\n')}`);
      }
    }

    must(await db(env).from('providers').update({
      last_sync_at: now,
      last_sync_status: 'ok',
      last_sync_error: null,
      last_sync_stats: stats,
      rate_limited_until: null,
    }).eq('id', prov.id), 'provider sync status');
    return stats;
  } catch (e) {
    await markSyncError(app, prov, e);
    return { ...stats, errors: [(e as Error).message] };
  }
}

/** Copy SYNCABLE_FIELDS from the primary provider source into products that follow it. */
async function refreshProductInfo(
  app: AppCtx,
  prov: ProviderRow,
  products: ProductRow[],
  sources: ProductSourceRow[],
  feedByPpId: Map<string, FeedProduct>,
): Promise<number> {
  // changed products are written in bulk (one upsert per 200) to stay within the Free plan budget
  const rows: Record<string, unknown>[] = [];
  for (const product of products) {
    if (!product.auto_sync_info) continue;
    const primary = sources
      .filter((s) => s.product_id === product.id && s.kind === 'provider' && s.is_enabled)
      .sort((a, b) => a.priority - b.priority)[0];
    const src = primary?.provider_product_id ? feedByPpId.get(primary.provider_product_id) : undefined;
    if (!src) continue; // primary belongs to another provider, or was removed

    const values: Record<string, unknown> = {
      name_en: src.name,
      description_en: src.description,
      image_url: src.image_url,
      warranty_days: src.warranty_days ?? undefined,
      emoji: src.emoji ?? undefined,
    };
    const patch: Record<string, unknown> = {};
    for (const f of SYNCABLE_FIELDS) {
      if (product.locked_fields?.includes(f)) continue;
      const v = values[f];
      if (v === undefined || v === null) continue; // never blank out a field
      if ((product as unknown as Record<string, unknown>)[f] !== v) patch[f] = v;
    }
    if (Object.keys(patch).length) {
      // every row carries all syncable fields (current value when unchanged/locked) so one
      // upsert statement fits all of them
      const row: Record<string, unknown> = { id: product.id };
      for (const f of SYNCABLE_FIELDS) row[f] = f in patch ? patch[f] : (product as unknown as Record<string, unknown>)[f];
      rows.push(row);
    }
  }
  for (const c of chunks(rows)) {
    must(await db(app.env).from('products').upsert(c, { onConflict: 'id' }), `product refresh ${prov.name}`);
  }
  return rows.length;
}

/** Cron: sync up to 2 providers whose interval elapsed. */
export async function syncDueProviders(app: AppCtx): Promise<void> {
  const s = await getSettings(app.env);
  if (!s.system.sync_enabled) return;
  const rows = must(
    await db(app.env).from('providers').select('id,name,sync_interval_minutes,last_sync_at,rate_limited_until').eq('enabled', true),
    'providers',
  ) as Pick<ProviderRow, 'id' | 'name' | 'sync_interval_minutes' | 'last_sync_at' | 'rate_limited_until'>[];
  const now = Date.now();
  const due = rows
    .filter((p) => !p.rate_limited_until || new Date(p.rate_limited_until).getTime() <= now)
    .filter((p) => !p.last_sync_at || now - new Date(p.last_sync_at).getTime() >= p.sync_interval_minutes * 60_000)
    .sort((a, b) => (a.last_sync_at ? new Date(a.last_sync_at).getTime() : 0) - (b.last_sync_at ? new Date(b.last_sync_at).getTime() : 0))
    .slice(0, 2);
  for (const p of due) {
    try {
      await syncProvider(app, p.id);
    } catch (e) {
      console.error('sync failed', p.name, e);
    }
  }
}

const BALANCE_EVERY_MS = 30 * 60_000;

/** Cron: refresh provider wallet balances (every 30 min per provider) and alert once when low. */
export async function checkProviderBalances(app: AppCtx, force = false): Promise<void> {
  const meta = must(
    await db(app.env).from('providers').select('id,balance_checked_at,rate_limited_until').eq('enabled', true),
    'providers',
  ) as Pick<ProviderRow, 'id' | 'balance_checked_at' | 'rate_limited_until'>[];
  const now = Date.now();
  const dueIds = meta
    .filter((p) => force || !p.balance_checked_at || now - new Date(p.balance_checked_at).getTime() >= BALANCE_EVERY_MS)
    .filter((p) => !p.rate_limited_until || new Date(p.rate_limited_until).getTime() <= now)
    .slice(0, 3)
    .map((p) => p.id);
  if (!dueIds.length) return;
  const due = must(await db(app.env).from('providers').select('*').in('id', dueIds), 'due providers') as ProviderRow[];
  for (const p of due) {
    try {
      const b = await getAdapter(p.kind).getBalance(await providerContext(app.env, p));
      const threshold = p.low_balance_threshold == null ? null : Number(p.low_balance_threshold);
      const low = threshold != null && b.balance_usd < threshold;
      await db(app.env).from('providers').update({
        balance: b.balance,
        balance_currency: b.currency,
        balance_checked_at: new Date().toISOString(),
        low_balance_notified: low ? true : false,
      }).eq('id', p.id);
      if (low && !p.low_balance_notified) {
        await notifyAdmins(app.env, 'low_provider_balance',
          `🪫 <b>Low balance at ${escapeHtml(p.name)}</b>: ${fmtUsd(b.balance_usd)} (threshold ${fmtUsd(threshold)}).\nTop up the provider wallet to keep orders flowing.`);
      }
    } catch (e) {
      const patch: Record<string, unknown> = { balance_checked_at: new Date().toISOString() };
      if (e instanceof ProviderError && e.status === 429) patch.rate_limited_until = new Date(now + (e.retryAfterSec ?? 300) * 1000).toISOString();
      await db(app.env).from('providers').update(patch).eq('id', p.id);
      console.error('balance check failed', p.name, (e as Error).message);
    }
  }
}
