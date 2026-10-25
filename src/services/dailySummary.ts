import type { AppCtx } from '../env';
import type { Lang } from '../types';
import { db, must, rpc } from '../lib/db';
import { getSettings, type AppSettings } from '../lib/settings';
import { t } from '../lib/i18n';
import { fmtUsd } from '../lib/money';
import { notifyUser } from './notify';

// One Telegram message a day to every owner linked in the admin panel (admins with role
// owner and a Telegram ID): today's sales / profit / net, yesterday for comparison, top
// products, top-ups, problems, provider balances and searches that found nothing.
// Runs from its own cron step; does nothing (no DB calls) outside the chosen hour.

interface ProfitTotals { revenue: number; profit: number; net_profit?: number; orders: number }
interface ProfitResult { totals: ProfitTotals; by_product: { name: string; units: number; profit: number }[] }

function dayStart(d: Date, offsetDays = 0): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + offsetDays));
}

/** True once per UTC day, at or after the configured hour (claims the day in cron_state). */
/** Cheap check before loading anything: was today's summary already sent? */
async function sentToday(app: AppCtx, now: Date): Promise<boolean> {
  const row = must(await db(app.env).from('cron_state').select('last_run').eq('key', 'daily_summary').maybeSingle(), 'summary state') as { last_run: string } | null;
  return !!row && row.last_run >= dayStart(now).toISOString();
}

async function claimToday(app: AppCtx, now: Date): Promise<boolean> {
  const today = dayStart(now).toISOString();
  const row = must(await db(app.env).from('cron_state').select('last_run').eq('key', 'daily_summary').maybeSingle(), 'summary state') as { last_run: string } | null;
  if (row && row.last_run >= today) return false;
  if (row) {
    const claimed = must(await db(app.env).from('cron_state').update({ last_run: now.toISOString() }).eq('key', 'daily_summary').lt('last_run', today).select('key'), 'summary claim') as unknown[];
    return claimed.length > 0;
  }
  const { error } = await db(app.env).from('cron_state').insert({ key: 'daily_summary', last_run: now.toISOString() });
  return !error; // a concurrent tick inserted first
}

export function buildDailySummary(s: AppSettings, lang: Lang, now: Date, data: SummaryData): string {
  const tt = (key: string, vars: Record<string, unknown> = {}) => t(s, lang, key, vars);
  const { today, yesterday, stats, waiting, balances, misses } = data;
  const lines: string[] = [tt('owner_summary_title', { date: dayStart(now).toISOString().slice(0, 10) }), ''];
  lines.push(tt('owner_summary_sales', {
    revenue: fmtUsd(today.totals.revenue), profit: fmtUsd(today.totals.profit),
    net: fmtUsd(today.totals.net_profit ?? today.totals.profit), orders: today.totals.orders,
  }));
  lines.push(tt('owner_summary_vs', { revenue: fmtUsd(yesterday.totals.revenue), profit: fmtUsd(yesterday.totals.profit), orders: yesterday.totals.orders }));
  if (!today.totals.orders) lines.push(tt('owner_summary_none'));
  lines.push(tt('owner_summary_topups', { count: stats.deposits_count, amount: fmtUsd(stats.deposits), users: stats.new_users }));
  const by = stats.by_status ?? {};
  lines.push(tt('owner_summary_problems', {
    failed: by.failed ?? 0, refunded: (by.refunded ?? 0) + (by.partially_refunded ?? 0), waiting,
  }));
  const top = today.by_product.slice(0, 3);
  if (top.length) {
    lines.push('', tt('owner_summary_top_head'));
    top.forEach((p, i) => lines.push(tt('owner_summary_top_line', { n: i + 1, name: p.name, units: p.units, profit: fmtUsd(p.profit) })));
  }
  if (balances.length) {
    lines.push('', tt('owner_summary_balances_head'));
    for (const b of balances) lines.push(tt('owner_summary_balance_line', { name: b.name.trim(), balance: b.balance != null ? fmtUsd(Number(b.balance)) : '—' }));
  }
  if (misses.length) {
    lines.push('', tt('owner_summary_misses_head'));
    for (const m of misses) lines.push(tt('owner_summary_miss_line', { query: m.query, hits: m.hits }));
  }
  lines.push('', tt('owner_summary_footer'));
  return lines.join('\n');
}

export interface SummaryData {
  today: ProfitResult;
  yesterday: ProfitResult;
  stats: { deposits: number; deposits_count: number; new_users: number; by_status?: Record<string, number> };
  waiting: number;
  balances: { name: string; balance: number | null; enabled: boolean }[];
  misses: { query: string; hits: number }[];
}

/** Cron step "summary": every minute, but only works once a day at settings.notifications.daily_summary.hour_utc. */
export async function runDailySummary(app: AppCtx, now: Date): Promise<void> {
  const { env } = app;
  const s = await getSettings(env);
  const cfg = s.notifications.daily_summary;
  if (!cfg?.enabled || now.getUTCHours() !== Number(cfg.hour_utc ?? 21)) return;
  if (await sentToday(app, now)) return;

  const owners = must(await db(env).from('admins').select('telegram_id').eq('role', 'owner').not('telegram_id', 'is', null), 'summary owners') as { telegram_id: number }[];
  if (!owners.length) return;

  const start = dayStart(now);
  const head = (table: string) => db(env).from(table).select('*', { count: 'exact', head: true });
  const [today, yesterday, stats, manual, review, tickets, providers, misses, users] = await Promise.all([
    rpc<ProfitResult>(env, 'admin_profit', { p_from: start.toISOString(), p_to: now.toISOString() }),
    rpc<ProfitResult>(env, 'admin_profit', { p_from: dayStart(now, -1).toISOString(), p_to: start.toISOString() }),
    rpc<SummaryData['stats']>(env, 'admin_stats', { p_from: start.toISOString() }),
    head('orders').eq('status', 'manual_pending'),
    head('deposits').eq('status', 'confirming'),
    head('tickets').eq('status', 'open'),
    db(env).from('providers').select('name,balance,enabled').eq('enabled', true).order('sort').order('name'),
    db(env).from('search_misses').select('query,hits').gte('last_at', new Date(now.getTime() - 24 * 3600_000).toISOString()).order('hits', { ascending: false }).limit(5),
    db(env).from('users').select('id,lang').in('id', owners.map((o) => o.telegram_id)),
  ]);
  const data: SummaryData = {
    today, yesterday, stats,
    waiting: (manual.count ?? 0) + (review.count ?? 0) + (tickets.count ?? 0),
    balances: (providers.data ?? []) as SummaryData['balances'],
    misses: (misses.data ?? []) as SummaryData['misses'], // t() escapes values
  };
  const langOf = new Map(((users.data ?? []) as { id: number; lang: Lang }[]).map((u) => [u.id, u.lang]));
  // claim only once the data loaded: a failed load retries on the next tick within the hour
  if (!(await claimToday(app, now))) return;
  const byLang = new Map<Lang, string>();
  for (const o of owners) {
    const lang = langOf.get(o.telegram_id) ?? s.bot.default_lang;
    if (!byLang.has(lang)) byLang.set(lang, buildDailySummary(s, lang, now, data));
    await notifyUser(env, o.telegram_id, byLang.get(lang)!);
  }
}
