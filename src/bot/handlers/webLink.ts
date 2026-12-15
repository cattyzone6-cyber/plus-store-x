import type { BotContext } from '../context';
import { answer, show, tr } from '../context';
import { btn, homeRow } from '../ui';
import { escapeHtml } from '../../lib/i18n';
import { confirmLink, LinkError, openLink } from '../../web/accounts';

// /start w_<code> from the store website: sign in there, or connect this Telegram account to the
// customer's email account (src/web/accounts.ts). Nothing happens until the customer taps Confirm.

/** /start w_<code> */
export async function showWebLink(ctx: BotContext, payload: string): Promise<void> {
  if (ctx.chat?.type !== 'private') return;
  const row = await openLink(ctx.st.env, payload);
  if (!row) return show(ctx, tr(ctx, 'weblink_expired'), [homeRow(ctx)], { forceNew: true });
  const code = payload.slice(2);
  const html = row.kind === 'link'
    ? tr(ctx, 'weblink_link_ask', { email: escapeHtml(row.email ?? '') })
    : tr(ctx, 'weblink_login_ask');
  await show(ctx, html, [
    [btn(ctx, row.kind === 'link' ? 'btn_weblink_link' : 'btn_weblink_login', `wl:${code}`, undefined, 'success')],
    [btn(ctx, 'btn_weblink_cancel', 'wlx', undefined, 'danger')],
  ], { forceNew: true });
}

/** wl:<code> — the customer confirmed. */
export async function onWebLinkConfirm(ctx: BotContext, code: string): Promise<void> {
  if (!/^[0-9a-f]{32}$/.test(code)) return answer(ctx);
  try {
    const { kind } = await confirmLink(ctx.st.env, `w_${code}`, ctx.st.user);
    await answer(ctx);
    await show(ctx, tr(ctx, kind === 'link' ? 'weblink_linked' : 'weblink_signed_in'), [homeRow(ctx)]);
  } catch (e) {
    const key = e instanceof LinkError && e.message === 'LINK_ALREADY' ? 'weblink_already' : e instanceof LinkError && e.message === 'LINK_EXPIRED' ? 'weblink_expired' : 'weblink_failed';
    if (!(e instanceof LinkError)) console.error('web link confirm', e);
    await answer(ctx);
    await show(ctx, tr(ctx, key), [homeRow(ctx)]);
  }
}

/** wlx — cancelled. */
export async function onWebLinkCancel(ctx: BotContext): Promise<void> {
  await answer(ctx);
  await show(ctx, tr(ctx, 'weblink_cancelled'), [homeRow(ctx)]);
}
