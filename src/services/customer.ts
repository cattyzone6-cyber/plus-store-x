import type { Env } from '../env';
import type { AppSettings } from '../lib/settings';
import type { Lang, OrderRow, UserRow } from '../types';
import { db, must } from '../lib/db';
import { escapeHtml, t } from '../lib/i18n';
import { sendFileAcrossBots, sendMessage, type InlineButton, type InlineKeyboard } from '../lib/telegram';

// Customer-facing helpers: copy buttons for delivered credentials, subscription dates,
// delivery time estimates and the live support chat (customer ↔ admins through the bot).

// ─────────────────────────────────────────────────────────────────────────────
// Copy buttons for delivered items
// ─────────────────────────────────────────────────────────────────────────────

export interface CredentialField { kind: 'email' | 'login' | 'password' | 'item'; value: string }

const COPY_MAX = 256; // Telegram copy_text limit
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Split one delivered item into the fields a customer copies: "email:password",
 * "login | pass", "user / pass" (also with spaces). Anything else is one field.
 */
export function parseCredentials(item: string): CredentialField[] {
  const text = item.trim();
  if (!text) return [];
  // "a | b", "a / b" (with spaces) or "a:b" where the left part has no spaces
  const m = text.match(/^(\S+?)\s*[|]\s*(\S.*)$/) ?? text.match(/^(\S+?)\s+\/\s+(\S.*)$/) ?? text.match(/^([^\s:/]+@[^\s:]+|[^\s:/]{3,}):(\S[^\s]*)$/);
  if (m && !/^https?$/i.test(m[1])) {
    const left = m[1].trim();
    const right = m[2].trim();
    return [{ kind: EMAIL_RE.test(left) ? 'email' : 'login', value: left }, { kind: 'password', value: right }];
  }
  return [{ kind: 'item', value: text }];
}

/** Copy-button rows for delivered items (max 8 items, values ≤ 256 chars). */
export function copyButtonRows(s: AppSettings, lang: Lang, items: string[]): InlineKeyboard {
  const rows: InlineKeyboard = [];
  const many = items.length > 1;
  items.slice(0, 8).forEach((item, i) => {
    const fields = parseCredentials(item).filter((f) => f.value.length <= COPY_MAX);
    if (!fields.length) return;
    const n = many ? ` ${i + 1}` : '';
    rows.push(fields.map((f): InlineButton => ({ text: `📋 ${t(s, lang, `copy_field_${f.kind}`)}${n}`, copy_text: { text: f.value } })));
  });
  return rows;
}

// ─────────────────────────────────────────────────────────────────────────────
// Subscription dates and delivery estimates
// ─────────────────────────────────────────────────────────────────────────────

/** "1 year" → 365, "3 months" → 90, "12 months" → 365, "9 days" → 9, "Lifetime" → 0, else null. */
export function durationDaysFromText(text: string | null | undefined): number | null {
  const s = (text ?? '').trim().toLowerCase();
  if (!s) return null;
  if (s === 'lifetime') return 0;
  const m = s.match(/^(\d+)\s*(years?|months?|weeks?|days?)$/);
  if (!m) return null;
  const n = Number(m[1]);
  if (m[2].startsWith('year')) return n * 365;
  if (m[2].startsWith('month')) return n === 12 ? 365 : n * 30;
  if (m[2].startsWith('week')) return n * 7;
  return n;
}

/** End of the subscription for a delivery at `deliveredAt` (null when no length or lifetime). */
export function endsAtFor(deliveredAt: Date, durationDays: number | null | undefined): string | null {
  if (durationDays == null || durationDays <= 0) return null;
  return new Date(deliveredAt.getTime() + durationDays * 86400_000).toISOString();
}

/** Usual minutes until delivery for an order that waits (provider preparing it / manual pack). */
export async function etaMinutes(env: Env, order: Pick<OrderRow, 'status' | 'provider_id' | 'product_id'>): Promise<number | null> {
  if (order.status === 'awaiting_provider' || order.status === 'processing') {
    if (!order.provider_id) return null;
    const p = must(await db(env).from('providers').select('delivery_minutes').eq('id', order.provider_id).maybeSingle(), 'eta provider') as { delivery_minutes: number | null } | null;
    return p?.delivery_minutes ?? null;
  }
  if (order.status === 'manual_pending' && order.product_id) {
    const p = must(await db(env).from('products').select('manual_eta_minutes').eq('id', order.product_id).maybeSingle(), 'eta product') as { manual_eta_minutes: number | null } | null;
    return p?.manual_eta_minutes ?? null;
  }
  return null;
}

/** "~25 minutes" / "~2 hours" in the customer's language. */
export function etaText(lang: Lang, minutes: number): string {
  if (minutes < 90) return lang === 'ar' ? `~${minutes} دقيقة` : `~${minutes} minutes`;
  const h = Math.round(minutes / 60);
  return lang === 'ar' ? `~${h} ساعة` : `~${h} hours`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Live support chat
// ─────────────────────────────────────────────────────────────────────────────

export const CHAT_TTL_MS = 2 * 3600_000;

export async function logSupportMessage(env: Env, row: { user_id: number; from_admin: boolean; admin_id?: string | null; text?: string | null; file_id?: string | null }): Promise<void> {
  must(await db(env).from('support_messages').insert({
    user_id: row.user_id, from_admin: row.from_admin, admin_id: row.admin_id ?? null, text: row.text ?? null, file_id: row.file_id ?? null,
  }), 'support message');
}

async function adminChats(env: Env, s: AppSettings): Promise<(string | number)[]> {
  if (s.notifications.chat_id) return [s.notifications.chat_id];
  const admins = must(await db(env).from('admins').select('telegram_id').not('telegram_id', 'is', null), 'admins') as { telegram_id: number }[];
  return admins.map((a) => a.telegram_id);
}

/** Forward a customer's chat message to the admin chat with Reply / End buttons. */
export async function forwardToAdmins(env: Env, s: AppSettings, user: UserRow, msg: { text?: string | null; fileId?: string | null }): Promise<void> {
  const open = await db(env).from('orders').select('id', { count: 'exact', head: true }).eq('user_id', user.id)
    .in('status', ['paid', 'processing', 'awaiting_provider', 'manual_pending', 'failed']);
  const openCount = open.count ?? 0;
  const name = escapeHtml([user.first_name, user.last_name].filter(Boolean).join(' ') || String(user.id));
  const head = `💬 <b>Support chat</b> · ${name}${user.username ? ` @${escapeHtml(user.username)}` : ''} <code>${user.id}</code>` +
    `\n${user.lang.toUpperCase()} · balance $${Number(user.balance).toFixed(2)} · open orders: ${openCount}`;
  // cut the raw text before escaping: slicing escaped HTML can split an entity (&amp;) and Telegram rejects it
  const body = msg.text ? `\n\n${escapeHtml(msg.text.slice(0, msg.fileId ? 700 : 3000))}` : '';
  const keyboard: InlineKeyboard = [[
    { text: '💬 Reply', callback_data: `adm:chat_r:${user.id}`, style: 'primary' } as InlineButton,
    { text: '✖️ End chat', callback_data: `adm:chat_x:${user.id}`, style: 'danger' } as InlineButton,
  ]];
  const targets = await adminChats(env, s);
  await Promise.all(targets.map((chat) => (msg.fileId
    ? sendFileAcrossBots(env, chat, msg.fileId, { userId: user.id }, `${head}${body}`, { keyboard }) // ≤ ~900 chars: within the 1024 caption limit
    : sendMessage(env, chat, `${head}${body}`, { keyboard })
  ).catch((e) => console.error('support forward failed', chat, e))));
}

/** Conversations whose last message (last 48 h) is from the customer = waiting for an answer. */
export async function unansweredChats(env: Env): Promise<{ user_id: number; text: string | null; at: string }[]> {
  const since = new Date(Date.now() - 48 * 3600_000).toISOString();
  const rows = must(await db(env).from('support_messages').select('user_id,from_admin,text,created_at').gte('created_at', since).order('created_at', { ascending: false }).limit(300), 'chats') as
    { user_id: number; from_admin: boolean; text: string | null; created_at: string }[];
  const seen = new Set<number>();
  const out: { user_id: number; text: string | null; at: string }[] = [];
  for (const r of rows) {
    if (seen.has(r.user_id)) continue;
    seen.add(r.user_id);
    if (!r.from_admin && r.text !== '[ended]') out.push({ user_id: r.user_id, text: r.text, at: r.created_at });
  }
  return out;
}
