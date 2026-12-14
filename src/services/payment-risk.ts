import type { AppCtx, Env } from '../env';
import type { AppSettings } from '../lib/settings';
import type { DepositRow, UserRow } from '../types';
import { db, must } from '../lib/db';
import { escapeHtml } from '../lib/i18n';
import { fmtUsd } from '../lib/money';
import { patchDeposit } from '../payments/util';
import { notifyAdmins } from './notify';

// Payment safety checks:
//  - a transaction id / proof picture already used by another deposit (#9)
//  - a big first top-up, or a big top-up from a brand-new account (#10)

/** Transaction id as typed by the customer, normalised for comparison ("tx: 12-34 56" → "123456"). */
export function proofKey(text: string | null | undefined): string | null {
  if (!text) return null;
  const words = text.toUpperCase().match(/[A-Z0-9]+/g) ?? [];
  // the longest run that looks like an id (short words like "paid" or "done" never match)
  const joined = words.filter((w) => /\d/.test(w)).join('');
  return joined.length >= 6 ? joined.slice(0, 120) : null;
}

/** Another (not failed / cancelled) deposit that used the same proof; null when none. */
export async function findDuplicateProof(
  env: Env,
  depositId: string,
  proof: { key?: string | null; fileUniqueId?: string | null },
): Promise<{ id: string; reference: string | null } | null> {
  const lookups: PromiseLike<{ id: string; reference: string | null }[]>[] = [];
  const base = () => db(env).from('deposits').select('id,reference').neq('id', depositId).not('status', 'in', '(failed,cancelled)').limit(1);
  if (proof.key) lookups.push(base().eq('proof_key', proof.key).then((r) => must(r, 'dup proof key') as { id: string; reference: string | null }[]));
  if (proof.fileUniqueId) lookups.push(base().eq('proof_file_unique_id', proof.fileUniqueId).then((r) => must(r, 'dup proof file') as { id: string; reference: string | null }[]));
  for (const rows of await Promise.all(lookups)) if (rows[0]) return rows[0];
  return null;
}

/** Store the proof fingerprint and flag a duplicate in deposit.meta (never auto-approved). */
export async function markProof(env: Env, d: DepositRow, proof: { text?: string | null; fileUniqueId?: string | null }): Promise<DepositRow> {
  const key = proofKey(proof.text) ?? d.proof_key ?? null;
  const fileUniqueId = proof.fileUniqueId ?? d.proof_file_unique_id ?? null;
  if (!key && !fileUniqueId) return d;
  const dup = await findDuplicateProof(env, d.id, { key, fileUniqueId });
  return patchDeposit(env, d.id, {
    proof_key: key,
    proof_file_unique_id: fileUniqueId,
    ...(dup ? { meta: { ...d.meta, duplicate_of: dup.reference ?? dup.id } } : {}),
  });
}

/** 'first_big' when the amount needs a second look, else null. Threshold 0 turns it off. */
export function riskOf(s: AppSettings, user: Pick<UserRow, 'total_deposited' | 'joined_at'>, amountUsd: number, now = Date.now()): 'first_big' | null {
  const limit = Number(s.payments.risk?.first_deposit_review_usd ?? 0);
  if (!(limit > 0)) return null;
  if (Number(user.total_deposited) <= 0 && amountUsd >= limit) return 'first_big';
  const hours = Number(s.payments.risk?.new_account_hours ?? 0);
  const ageHours = (now - new Date(user.joined_at).getTime()) / 3_600_000;
  if (hours > 0 && ageHours < hours && amountUsd >= limit / 2) return 'first_big';
  return null;
}

/** Flag the deposit and alert admins. Auto methods still credit on their own. */
export async function flagFirstBigTopUp(app: AppCtx, s: AppSettings, d: DepositRow, user: UserRow): Promise<void> {
  if (d.method === 'admin' || riskOf(s, user, Number(d.amount_usd)) !== 'first_big') return;
  const fresh = (await db(app.env).from('deposits').select('meta').eq('id', d.id).maybeSingle()).data as { meta: Record<string, unknown> } | null;
  await patchDeposit(app.env, d.id, { meta: { ...(fresh?.meta ?? d.meta), risk: 'first_big' } });
  const name = escapeHtml([user.first_name, user.last_name].filter(Boolean).join(' ') || String(user.id));
  const age = Math.max(0, Math.round((Date.now() - new Date(user.joined_at).getTime()) / 3_600_000));
  await notifyAdmins(app.env, 'system',
    `🟠 <b>First big top-up</b> — ${fmtUsd(d.amount_usd)} via ${escapeHtml(d.method)}\n` +
    `User: ${name}${user.username ? ` @${escapeHtml(user.username)}` : ''} <code>${user.id}</code> · joined ${age}h ago · topped up before: ${fmtUsd(user.total_deposited)}\n` +
    `Ref: <code>${escapeHtml(d.reference ?? '')}</code>` +
    (['shamcash', 'binance_id', 'bybit_uid'].includes(d.method) ? '\nCheck the money arrived before approving.' : ''));
}

/** One-line warnings for review screens (admin alert, admin bot, panel). */
export function depositWarnings(d: Pick<DepositRow, 'meta'>): string[] {
  const out: string[] = [];
  const dup = d.meta?.duplicate_of;
  if (dup) out.push(`⚠️ Duplicate proof — already used by ${String(dup)}`);
  if (d.meta?.risk === 'first_big') out.push('🟠 First big top-up');
  return out;
}
