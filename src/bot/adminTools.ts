import type { BotContext } from './context';
import { answer, getAdmin, setState, show } from './context';
import { db, must, rpc } from '../lib/db';
import { escapeHtml } from '../lib/i18n';
import { tg, type InlineButton, type InlineKeyboard } from '../lib/telegram';
import { can } from '../lib/permissions';
import { audit } from '../services/notify';
import { addStockItems } from '../services/stock';
import { getUser } from '../services/users';

// Admin bot tools: add own stock by message or .txt file, customer tags and notes.
// Callbacks: ad:stk[:<productId>]  ad:tg:<userId>  ad:tgt:<userId>:<i>  ad:tgc:<userId>  ad:nt:<userId>

function L(ctx: BotContext, en: string, ar: string): string {
  return ctx.st.user.lang === 'ar' ? ar : en;
}

function b(text: string, data: string, style?: 'primary' | 'success' | 'danger'): InlineButton {
  return { text, callback_data: data, ...(style ? { style } : {}) } as InlineButton;
}

function homeRow(ctx: BotContext, back?: string): InlineButton[] {
  const row = [b(L(ctx, '🛠 Admin home', '🛠 الإدارة'), 'ad', 'success')];
  if (back) row.unshift(b(L(ctx, '⬅️ Back', '⬅️ رجوع'), back, 'primary'));
  return row;
}

/** Tags offered for a customer: the configured options, then any custom tag they already have. */
export function tagChoices(options: string[], current: string[]): string[] {
  const out = [...options];
  for (const t of current) if (!out.includes(t)) out.push(t);
  return out.slice(0, 30);
}

/** Lines of a message or an uploaded .txt file. */
async function readLines(ctx: BotContext): Promise<string[]> {
  const msg = ctx.message;
  if (!msg) return [];
  let text = msg.text ?? msg.caption ?? '';
  if (msg.document) {
    const file = await tg<{ file_path?: string }>(ctx.st.env, 'getFile', { file_id: msg.document.file_id });
    if (file.file_path) text = await (await fetch(`https://api.telegram.org/file/bot${ctx.st.env.TELEGRAM_BOT_TOKEN}/${file.file_path}`)).text();
  }
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}

async function showStockPacks(ctx: BotContext): Promise<void> {
  const { env } = ctx.st;
  const sources = must(await db(env).from('product_sources').select('product_id').eq('kind', 'stock').limit(200), 'stock sources') as { product_id: string }[];
  const ids = [...new Set(sources.map((s) => s.product_id))];
  const [packs, counts] = ids.length
    ? await Promise.all([
      db(env).from('products').select('id,name_en,is_active').in('id', ids).order('name_en').limit(40).then((r) => must(r, 'stock packs') as { id: string; name_en: string; is_active: boolean }[]),
      rpc<{ product_id: string; available: number }[]>(env, 'stock_counts', { p_product_ids: ids }),
    ])
    : [[], []];
  const left = new Map(counts.map((c) => [c.product_id, Number(c.available)]));
  const kb: InlineKeyboard = packs.map((p) => [b(`${p.is_active ? '' : '🙈 '}${p.name_en.slice(0, 40)} · ${left.get(p.id) ?? 0} ${L(ctx, 'left', 'متبقي')}`, `ad:stk:${p.id}`, (left.get(p.id) ?? 0) ? 'primary' : 'danger')]);
  kb.push(homeRow(ctx));
  await show(ctx, packs.length
    ? `📥 <b>${L(ctx, 'Add stock', 'إضافة مخزون')}</b>\n\n${L(ctx, 'Pick the pack to add items to.', 'اختر الباقة التي تريد إضافة عناصر لها.')}`
    : `📥 <b>${L(ctx, 'Add stock', 'إضافة مخزون')}</b>\n\n${L(ctx, 'No pack sells from own stock yet. Create one in the admin panel (Packs → source "My stock") first.', 'لا توجد باقة تُباع من مخزونك بعد. أنشئ واحدة من لوحة التحكم (الباقات ← المصدر «مخزوني») أولاً.')}`, kb);
}

async function showTags(ctx: BotContext, userId: number): Promise<void> {
  const u = await getUser(ctx.st.env, userId);
  if (!u) return void (await answer(ctx, L(ctx, 'Customer not found', 'الزبون غير موجود'), true));
  const current = u.tags ?? [];
  const choices = tagChoices(ctx.st.s.users?.tag_options ?? [], current);
  const kb: InlineKeyboard = [];
  for (let i = 0; i < choices.length; i += 2) {
    kb.push(choices.slice(i, i + 2).map((tag, j) => {
      const on = current.includes(tag);
      return b(`${on ? '✅' : '▫️'} ${tag}`, `ad:tgt:${userId}:${i + j}`, on ? 'success' : 'primary');
    }));
  }
  kb.push([b(`➕ ${L(ctx, 'Custom tag', 'وسم آخر')}`, `ad:tgc:${userId}`, 'primary')]);
  kb.push(homeRow(ctx, `ad:u:${userId}`));
  await show(ctx, `🏷 <b>${L(ctx, 'Tags', 'الوسوم')}</b> · ${escapeHtml(u.first_name || u.username || String(u.id))}\n\n${L(ctx, 'Tap to add or remove.', 'اضغط للإضافة أو الإزالة.')}`, kb);
}

async function saveTags(ctx: BotContext, userId: number, tags: string[]): Promise<void> {
  const admin = (await getAdmin(ctx))!;
  must(await db(ctx.st.env).from('users').update({ tags }).eq('id', userId), 'save tags');
  await audit(ctx.st.env, { admin_id: admin.user_id, admin_email: admin.email, action: 'user.update', entity: 'user', entity_id: userId, data: { via: 'bot', tags } });
}

export async function onAdminToolsNav(ctx: BotContext, data: string): Promise<void> {
  const admin = await getAdmin(ctx);
  if (!admin) return void (await answer(ctx, 'Admins only.', true));
  const [, a, id, extra] = data.split(':');
  const { env } = ctx.st;

  switch (a) {
    case 'stk': {
      if (!can(admin, 'stock')) return void (await answer(ctx, L(ctx, 'Not allowed for your account', 'غير مسموح لحسابك'), true));
      if (!id) return showStockPacks(ctx);
      const p = must(await db(env).from('products').select('id,name_en').eq('id', id).maybeSingle(), 'stock pack') as { id: string; name_en: string } | null;
      if (!p) return void (await answer(ctx, L(ctx, 'Pack not found', 'الباقة غير موجودة'), true));
      await setState(ctx, { kind: 'await_admin_stock', data: { productId: p.id, name: p.name_en } });
      await answer(ctx);
      return void (await ctx.reply(L(ctx,
        `📥 <b>${escapeHtml(p.name_en)}</b>\nSend the items now — <b>one per line</b> — or upload a <b>.txt</b> file. Duplicates are skipped. /cancel to stop.`,
        `📥 <b>${escapeHtml(p.name_en)}</b>\nأرسل العناصر الآن — <b>عنصر في كل سطر</b> — أو ارفع ملف <b>.txt</b>. المكرر يُتجاهل. /cancel للإلغاء.`), { parse_mode: 'HTML' }));
    }
    case 'tg': return showTags(ctx, Number(id));
    case 'tgt': {
      const u = await getUser(env, Number(id));
      if (!u) return void (await answer(ctx, 'Not found', true));
      const current = u.tags ?? [];
      const tag = tagChoices(ctx.st.s.users?.tag_options ?? [], current)[Number(extra)];
      if (!tag) return answer(ctx);
      await saveTags(ctx, u.id, current.includes(tag) ? current.filter((t) => t !== tag) : [...current, tag]);
      await answer(ctx, current.includes(tag) ? L(ctx, 'Removed', 'أُزيل') : L(ctx, 'Added', 'أُضيف'));
      return showTags(ctx, u.id);
    }
    case 'tgc':
      await setState(ctx, { kind: 'await_admin_tag', data: { userId: Number(id) } });
      await answer(ctx);
      return void (await ctx.reply(L(ctx, '🏷 Send the tag (one or two words). /cancel to stop.', '🏷 أرسل الوسم (كلمة أو كلمتان). /cancel للإلغاء.')));
    case 'nt': {
      const u = await getUser(env, Number(id));
      await setState(ctx, { kind: 'await_admin_note', data: { userId: Number(id) } });
      await answer(ctx);
      return void (await ctx.reply(L(ctx,
        `📝 Send the note for this customer. Send <code>-</code> to clear it. /cancel to stop.${u?.note ? `\n\nNow: <i>${escapeHtml(u.note.slice(0, 500))}</i>` : ''}`,
        `📝 أرسل الملاحظة عن هذا الزبون. أرسل <code>-</code> لمسحها. /cancel للإلغاء.${u?.note ? `\n\nالحالية: <i>${escapeHtml(u.note.slice(0, 500))}</i>` : ''}`), { parse_mode: 'HTML' }));
    }
    default:
      return answer(ctx);
  }
}

export const ADMIN_TOOL_STATES = ['await_admin_stock', 'await_admin_tag', 'await_admin_note'];

/** Messages while a tools prompt is open. Returns true when handled. */
export async function onAdminToolsInput(ctx: BotContext, kind: string, data: Record<string, unknown>): Promise<boolean> {
  const admin = await getAdmin(ctx);
  if (!admin) return false;
  const { env } = ctx.st;

  if (kind === 'await_admin_stock') {
    if (!can(admin, 'stock')) { await setState(ctx, null); return true; }
    const lines = await readLines(ctx);
    if (!lines.length) { await ctx.reply(L(ctx, 'Send at least one item, or /cancel.', 'أرسل عنصراً واحداً على الأقل، أو /cancel.')); return true; }
    if (lines.length > 5000) { await ctx.reply(L(ctx, 'Max 5000 items at once.', 'الحد 5000 عنصر في المرة.')); return true; }
    const productId = String(data.productId);
    const res = await addStockItems(env, productId, lines, { adminId: admin.user_id, batch: 'bot' });
    await setState(ctx, null);
    await audit(env, { admin_id: admin.user_id, admin_email: admin.email, action: 'stock.add', entity: 'product', entity_id: productId, data: { via: 'bot', ...res } });
    await ctx.reply(`✅ ${L(ctx, `Added ${res.added}, skipped ${res.skipped} duplicate(s).`, `أُضيف ${res.added}، وتم تجاهل ${res.skipped} مكرر.`)}`, {
      reply_markup: { inline_keyboard: [[b(`📥 ${L(ctx, 'Add more', 'إضافة المزيد')}`, `ad:stk:${productId}`, 'success')], homeRow(ctx, 'ad:stk')] } as never,
    });
    return true;
  }

  const userId = Number(data.userId);
  const text = (ctx.message?.text ?? '').trim();
  if (!text) return true;

  if (kind === 'await_admin_tag') {
    const tag = text.replace(/\s+/g, ' ').slice(0, 30);
    const u = await getUser(env, userId);
    await setState(ctx, null);
    if (u && !(u.tags ?? []).includes(tag)) await saveTags(ctx, userId, [...(u.tags ?? []), tag]);
    await ctx.reply(`✅ ${L(ctx, 'Tag added', 'أُضيف الوسم')}: ${tag}`, { reply_markup: { inline_keyboard: [[b(`🏷 ${L(ctx, 'Tags', 'الوسوم')}`, `ad:tg:${userId}`, 'primary'), b(`👤 ${L(ctx, 'Customer', 'الزبون')}`, `ad:u:${userId}`, 'primary')]] } as never });
    return true;
  }

  if (kind === 'await_admin_note') {
    const note = text === '-' ? null : text.slice(0, 2000);
    must(await db(env).from('users').update({ note }).eq('id', userId), 'save note');
    await setState(ctx, null);
    await audit(env, { admin_id: admin.user_id, admin_email: admin.email, action: 'user.update', entity: 'user', entity_id: userId, data: { via: 'bot', note: note ? 'set' : 'cleared' } });
    await ctx.reply(`✅ ${note ? L(ctx, 'Note saved.', 'حُفظت الملاحظة.') : L(ctx, 'Note cleared.', 'مُسحت الملاحظة.')}`, { reply_markup: { inline_keyboard: [[b(`👤 ${L(ctx, 'Customer', 'الزبون')}`, `ad:u:${userId}`, 'primary')], homeRow(ctx)] } as never });
    return true;
  }
  return false;
}
