import type { BotContext } from '../context';
import { answer, getAdmin, setState, show, tr } from '../context';
import { backHomeRow, btn, cb, homeRow, truncate } from '../ui';
import { escapeHtml, t } from '../../lib/i18n';
import { sendFileAcrossBots, sendMessage, type InlineButton, type InlineKeyboard } from '../../lib/telegram';
import { audit } from '../../services/notify';
import { forwardToAdmins, logSupportMessage, unansweredChats } from '../../services/customer';
import { getUser, setUserState } from '../../services/users';
import { can } from '../../lib/permissions';
import { enabledCoins, COIN_LABELS } from '../../payments/nowpayments';

// FAQ, live support chat and the USDT network picker.

// ─────────────────────────────────────────────────────────────────────────────
// FAQ
// ─────────────────────────────────────────────────────────────────────────────

function faqItems(ctx: BotContext): { q: string; a: string }[] {
  const ar = ctx.st.user.lang === 'ar';
  return (ctx.st.s.support.faq ?? [])
    .map((f) => ({ q: (ar ? f.q_ar || f.q_en : f.q_en || f.q_ar) ?? '', a: (ar ? f.a_ar || f.a_en : f.a_en || f.a_ar) ?? '' }))
    .filter((f) => f.q.trim() && f.a.trim());
}

export async function showFaq(ctx: BotContext): Promise<void> {
  const items = faqItems(ctx);
  const kb: InlineKeyboard = items.slice(0, 20).map((f, i) => [btn(ctx, 'faq_q', cb('faq', i), undefined, 'primary', { q: truncate(f.q, 60) })]);
  kb.push(backHomeRow(ctx, 'sup'));
  await show(ctx, tr(ctx, items.length ? 'faq_title' : 'faq_empty'), kb);
}

export async function showFaqAnswer(ctx: BotContext, index: number): Promise<void> {
  const f = faqItems(ctx)[index];
  if (!f) return showFaq(ctx);
  await show(ctx, tr(ctx, 'faq_answer', { q: f.q, a: f.a }), [
    [btn(ctx, 'btn_faq_back', 'faq', undefined, 'primary')],
    [btn(ctx, 'btn_chat_support', 'sup:c', undefined, 'success')],
    homeRow(ctx),
  ]);
}

/** Buttons the support screen adds (FAQ + live chat). */
export function supportExtraRows(ctx: BotContext): InlineKeyboard {
  const rows: InlineKeyboard = [];
  if (ctx.st.s.support.live_chat !== false) rows.push([btn(ctx, 'btn_chat_support', 'sup:c', undefined, 'success')]);
  if (faqItems(ctx).length) rows.push([btn(ctx, 'btn_faq_open', 'faq', undefined, 'primary')]);
  return rows;
}

// ─────────────────────────────────────────────────────────────────────────────
// Live chat — customer side
// ─────────────────────────────────────────────────────────────────────────────

export async function startSupportChat(ctx: BotContext): Promise<void> {
  if (ctx.st.s.support.live_chat === false) return showFaq(ctx);
  await setState(ctx, { kind: 'await_support_chat' });
  await show(ctx, tr(ctx, 'chat_started'), [[btn(ctx, 'btn_chat_end', 'sup:cx', undefined, 'danger')]]);
}

export async function endSupportChat(ctx: BotContext): Promise<void> {
  await setState(ctx, null);
  await logSupportMessage(ctx.st.env, { user_id: ctx.st.user.id, from_admin: false, text: '[ended]' }).catch(() => {});
  await show(ctx, tr(ctx, 'chat_ended'), [homeRow(ctx)]);
}

/** A message while the customer is in chat mode: log it, forward it, keep the chat open. */
export async function onSupportChatMessage(ctx: BotContext, msg: { text?: string; fileId?: string }): Promise<void> {
  const { env, s, user } = ctx.st;
  await logSupportMessage(env, { user_id: user.id, from_admin: false, text: msg.text ?? null, file_id: msg.fileId ?? null });
  await forwardToAdmins(env, s, user, { text: msg.text, fileId: msg.fileId });
  await setState(ctx, { kind: 'await_support_chat' }); // refresh the chat timeout
  await ctx.reply(tr(ctx, 'chat_sent'), { parse_mode: 'HTML', reply_markup: { inline_keyboard: [[btn(ctx, 'btn_chat_end', 'sup:cx', undefined, 'danger')]] } as never });
}

// ─────────────────────────────────────────────────────────────────────────────
// Live chat — admin side (adm:chat_r / adm:chat_x, state await_admin_chat_reply)
// ─────────────────────────────────────────────────────────────────────────────

/** adm:chat_r:<userId> — the next message the admin sends goes to the customer. */
export async function adminChatReply(ctx: BotContext, userId: number): Promise<void> {
  if (!can(await getAdmin(ctx), 'users_message')) return void (await answer(ctx, 'Not allowed for your account', true));
  const u = await getUser(ctx.st.env, userId);
  if (!u) return void (await answer(ctx, 'Customer not found', true));
  try {
    await ctx.api.sendMessage(ctx.from!.id,
      `💬 <b>Reply to ${escapeHtml(u.first_name || u.username || String(u.id))}</b> <code>${u.id}</code>\nSend your answer (text or a photo). /cancel to stop.`,
      { parse_mode: 'HTML' });
  } catch {
    return void (await answer(ctx, 'Open a private chat with the bot first (/start), then tap again.', true));
  }
  await setState(ctx, { kind: 'await_admin_chat_reply', data: { userId } });
  await answer(ctx, 'Check your private chat with the bot');
}

/** adm:chat_x:<userId> — close the customer's chat. */
export async function adminChatEnd(ctx: BotContext, userId: number): Promise<void> {
  const admin = await getAdmin(ctx);
  if (!can(admin, 'users_message')) return void (await answer(ctx, 'Not allowed for your account', true));
  const { env, s } = ctx.st;
  const u = await getUser(env, userId);
  if (!u) return void (await answer(ctx, 'Customer not found', true));
  if (u.state?.kind === 'await_support_chat') await setUserState(env, u.id, null);
  await logSupportMessage(env, { user_id: u.id, from_admin: true, admin_id: admin?.user_id ?? null, text: '[ended]' });
  await sendMessage(env, u.id, t(s, u.lang, 'chat_ended_by_admin', {}, ctx.st.em)).catch(() => {});
  await answer(ctx, 'Chat ended');
}

/** The admin's answer (text or photo) → the customer. Returns true when handled. */
export async function onAdminChatReply(ctx: BotContext, data: Record<string, unknown>): Promise<boolean> {
  const admin = await getAdmin(ctx);
  if (!admin) return false;
  if (!can(admin, 'users_message')) {
    await setState(ctx, null);
    await ctx.reply('Not allowed for your account');
    return true;
  }
  const { env, s } = ctx.st;
  const userId = Number(data.userId);
  const u = await getUser(env, userId);
  const msg = ctx.message;
  const text = (msg?.text ?? msg?.caption ?? '').trim();
  const fileId = msg?.photo?.length ? msg.photo[msg.photo.length - 1].file_id : undefined;
  if (!u || (!text && !fileId)) {
    await ctx.reply('Send the answer as text or a photo, or /cancel.');
    return true;
  }
  try {
    // the photo was received by this bot; the customer may use another market's bot
    if (fileId) await sendFileAcrossBots(env, u.id, fileId, { token: env.TELEGRAM_BOT_TOKEN }, text ? t(s, u.lang, 'chat_reply', { text }, ctx.st.em) : t(s, u.lang, 'chat_reply_photo', {}, ctx.st.em));
    else await sendMessage(env, u.id, t(s, u.lang, 'chat_reply', { text }, ctx.st.em), {
      keyboard: [[{ text: t(s, u.lang, 'btn_chat_support'), callback_data: 'sup:c', style: 'success' } as InlineButton]],
    });
  } catch {
    await ctx.reply('⚠️ Not delivered — the customer may have blocked the bot.');
    await setState(ctx, null);
    return true;
  }
  await logSupportMessage(env, { user_id: u.id, from_admin: true, admin_id: admin.user_id, text: text || null, file_id: fileId ?? null });
  await audit(env, { admin_id: admin.user_id, admin_email: admin.email, action: 'support.reply', entity: 'user', entity_id: u.id, data: { via: 'bot' } });
  await setState(ctx, null);
  await ctx.reply(`✅ Sent to ${u.first_name || u.username || u.id}.`, {
    reply_markup: { inline_keyboard: [[
      { text: '💬 Reply again', callback_data: `adm:chat_r:${u.id}`, style: 'primary' },
      { text: '✖️ End chat', callback_data: `adm:chat_x:${u.id}`, style: 'danger' },
    ]] } as never,
  });
  return true;
}

/** Number of conversations waiting for an answer (admin home button). */
export async function waitingChatsCount(ctx: BotContext): Promise<number> {
  return (await unansweredChats(ctx.st.env).catch(() => [])).length;
}

/** Admin list of chats waiting for an answer. */
export async function showChatList(ctx: BotContext): Promise<void> {
  const ar = ctx.st.user.lang === 'ar';
  const chats = await unansweredChats(ctx.st.env);
  const users = chats.length
    ? (await Promise.all(chats.slice(0, 15).map((c) => getUser(ctx.st.env, c.user_id))))
    : [];
  const kb: InlineKeyboard = chats.slice(0, 15).map((c, i) => {
    const u = users[i];
    const name = u ? (u.first_name || u.username || String(u.id)) : String(c.user_id);
    return [{ text: `💬 ${name} · ${truncate(c.text ?? '📷', 36)}`, callback_data: `adm:chat_r:${c.user_id}`, style: 'primary' } as InlineButton];
  });
  kb.push([{ text: ar ? '🛠 الإدارة' : '🛠 Admin home', callback_data: 'ad', style: 'success' } as InlineButton]);
  const title = ar ? '💬 <b>محادثات بانتظار الرد</b>' : '💬 <b>Chats waiting for an answer</b>';
  const hint = chats.length ? (ar ? 'اضغط على محادثة للرد.' : 'Tap one to reply.') : (ar ? 'لا محادثات بانتظار الرد. ✅' : 'No chats are waiting. ✅');
  await show(ctx, `${title}\n\n${hint}`, kb);
}

// ─────────────────────────────────────────────────────────────────────────────
// USDT network picker (NOWPayments with several coins)
// ─────────────────────────────────────────────────────────────────────────────

/** Network buttons; each opens the amount screen for that coin. */
export async function showNetworks(ctx: BotContext): Promise<void> {
  const coins = enabledCoins(ctx.st.s);
  const kb: InlineKeyboard = coins.map((c) => [{ text: COIN_LABELS[c] ?? c.toUpperCase(), callback_data: cb('dep', 'n', c), style: 'primary' } as InlineButton]);
  kb.push(backHomeRow(ctx, 'dep:f'));
  await show(ctx, tr(ctx, 'deposit_choose_network'), kb);
}

