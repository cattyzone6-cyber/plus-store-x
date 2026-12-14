import type { BotContext } from '../context';
import { money, moneyFmt } from '../context';
import { answer, plain, show, tr } from '../context';
import { backHomeRow, cb, homeRow, loc, truncate } from '../ui';
import { escapeHtml, raw } from '../../lib/i18n';
import { db } from '../../lib/db';
import { fmtUsd, round2 } from '../../lib/money';
import { userMarket } from '../../lib/markets';
import { button, type InlineButton, type InlineKeyboard } from '../../lib/telegram';
import { bundlePayKey, buyBundle, loadBundles, type BundleView } from '../../services/bundles';
import { isFavorite, listFavorites, toggleFavorite } from '../../services/favorites';
import { getProductView, viewProducts } from '../../services/catalog';
import { getUser } from '../../services/users';
import { productButton, showProduct } from './shop';

// Bundles ("bn…" callbacks) and favorites ("fav…") in the customer bot.

function bundleButton(ctx: BotContext, b: BundleView): InlineButton {
  const name = truncate(loc(b.bundle, 'name', ctx.st.user.lang), 36);
  const text = b.price.soldOut || b.price.price == null || b.unavailable
    ? tr(ctx, 'bundle_button_sold_out', { name })
    : tr(ctx, 'bundle_button', { name, price: money(ctx, b.price.price), p: Math.round(b.price.savePercent) });
  return button({ text: plain(text), data: cb('bn', b.bundle.id), style: b.price.soldOut ? 'default' : 'success' }, ctx.st.em);
}

/** Bundle rows for a category screen. */
export async function bundleRows(ctx: BotContext, categoryId: string): Promise<InlineKeyboard> {
  const list = await loadBundles(ctx.st.env, ctx.st.s, { categoryId }, ctx.st.user);
  return list.map((b) => [bundleButton(ctx, b)]);
}

/** "🎁 Bundles" button for the shop home, when at least one bundle is active. */
export async function bundlesShopButton(ctx: BotContext): Promise<InlineButton | null> {
  const { count } = await db(ctx.st.env).from('bundles').select('id', { count: 'exact', head: true }).eq('is_active', true);
  if (!count) return null;
  return button({ text: tr(ctx, 'btn_bundles'), fallbackEmoji: '🎁', data: 'bnl', style: 'success' }, ctx.st.em);
}

export async function showBundles(ctx: BotContext): Promise<void> {
  const list = await loadBundles(ctx.st.env, ctx.st.s, {}, ctx.st.user);
  const kb: InlineKeyboard = list.map((b) => [bundleButton(ctx, b)]);
  kb.push(backHomeRow(ctx, 'shop'));
  await show(ctx, tr(ctx, list.length ? 'bundles_title' : 'bundles_empty'), kb);
}

export async function showBundle(ctx: BotContext, id: string): Promise<void> {
  const { env, s, user } = ctx.st;
  const lang = user.lang;
  const [b] = await loadBundles(env, s, { id }, user);
  if (!b) {
    await answer(ctx, plain(tr(ctx, 'bundle_failed', { reason: tr(ctx, 'bundle_reason_unavailable') })), true);
    return showBundles(ctx);
  }
  const items = b.lines.map((l) => {
    const name = l.view ? loc(l.view.product, 'name', lang) : '—';
    const unit = l.view?.pricing.unitPrice;
    return !l.view || l.view.pricing.soldOut || unit == null
      ? tr(ctx, 'bundle_item_sold_out', { qty: l.qty, name })
      : tr(ctx, 'bundle_item_line', { qty: l.qty, name, price: money(ctx, round2(unit * l.qty)) });
  }).join('\n');
  const desc = loc(b.bundle, 'description', lang);
  const ok = !b.unavailable && !b.price.soldOut && b.price.price != null;
  const html = tr(ctx, 'bundle_view', {
    name: loc(b.bundle, 'name', lang),
    description: raw(desc ? `<blockquote>${escapeHtml(desc)}</blockquote>\n` : ''),
    items: raw(items),
    normal: money(ctx, b.price.normal ?? 0),
    price: money(ctx, b.price.price ?? 0),
    p: Math.round(b.price.savePercent),
    saved: money(ctx, round2((b.price.normal ?? 0) - (b.price.price ?? 0))),
    footer: raw(tr(ctx, b.unavailable ? 'bundle_footer_unavailable' : b.price.soldOut ? 'bundle_footer_sold_out' : 'bundle_footer_ok')),
  });
  const kb: InlineKeyboard = [];
  if (ok) kb.push([button({ text: tr(ctx, 'btn_buy_bundle', { price: money(ctx, b.price.price!) }), emoji: 'shop', data: cb('bnb', b.bundle.id), style: 'success' }, ctx.st.em)]);
  kb.push(backHomeRow(ctx, b.bundle.category_id ? cb('c', b.bundle.category_id) : 'bnl'));
  await show(ctx, html, kb, { imageUrl: b.bundle.image_url });
}

/** Confirm screen: pay from the wallet, or top up first. */
export async function askBuyBundle(ctx: BotContext, id: string): Promise<void> {
  const { env, s } = ctx.st;
  const user = (await getUser(env, ctx.st.user.id)) ?? ctx.st.user;
  const [b] = await loadBundles(env, s, { id }, user);
  if (!b || b.unavailable || b.price.soldOut || b.price.price == null) {
    await answer(ctx, plain(tr(ctx, 'bundle_failed', { reason: tr(ctx, b && !b.unavailable ? 'bundle_reason_sold_out' : 'bundle_reason_unavailable') })), true);
    return showBundle(ctx, id);
  }
  const name = loc(b.bundle, 'name', user.lang);
  const price = b.price.price;
  const balance = Number(user.balance);
  if (balance + 0.004 < price) {
    const missing = round2(price - balance);
    await show(ctx, tr(ctx, 'bundle_need_topup', { name, price: money(ctx, price), balance: money(ctx, balance), missing: money(ctx, missing) }), [
      [button({ text: tr(ctx, 'btn_topup_amount', { amount: money(ctx, missing) }), emoji: 'deposit', data: 'dep', style: 'primary' }, ctx.st.em)],
      backHomeRow(ctx, cb('bn', id)),
    ]);
    return;
  }
  await show(ctx, tr(ctx, 'bundle_confirm', { name, price: money(ctx, price), balance: money(ctx, balance) }), [
    // the nonce makes this screen's Pay button one purchase: a double tap is charged once
    [button({ text: tr(ctx, 'btn_pay_bundle', { price: money(ctx, price) }), emoji: 'confirm', data: cb('bnp', id, Math.round(price * 100), crypto.randomUUID().replace(/-/g, '').slice(0, 8)), style: 'success' }, ctx.st.em)],
    backHomeRow(ctx, cb('bn', id)),
  ]);
}

export async function payBundle(ctx: BotContext, id: string, cents: number, nonce: string): Promise<void> {
  const { app, env, s } = ctx.st;
  const user = (await getUser(env, ctx.st.user.id)) ?? ctx.st.user;
  const res = await buyBundle(app, s, user, id, Number.isFinite(cents) ? cents / 100 : null, bundlePayKey(user.id, nonce ?? ''));
  if (!res.ok) {
    if (res.code === 'INSUFFICIENT_BALANCE') return askBuyBundle(ctx, id);
    const reason = res.code === 'SOLD_OUT' ? 'bundle_reason_sold_out' : res.code === 'PRICE_CHANGED' ? 'bundle_reason_changed' : 'bundle_reason_unavailable';
    await answer(ctx, plain(tr(ctx, 'bundle_failed', { reason: tr(ctx, reason) })), true);
    return showBundle(ctx, id);
  }
  const [b] = await loadBundles(env, s, { id, activeOnly: false }, null);
  await answer(ctx);
  await show(ctx, tr(ctx, 'bundle_paid', {
    name: b ? loc(b.bundle, 'name', user.lang) : '',
    price: money(ctx, res.price),
    count: res.orders.length,
    codes: raw(res.orders.map((o) => `• <code>${o.code}</code> ${escapeHtml(o.product_name)}`).join('\n')),
  }), [[button({ text: tr(ctx, 'btn_my_orders'), emoji: 'orders', data: 'orders:0', style: 'primary' }, ctx.st.em)], homeRow(ctx)]);
}

// ── favorites ──

/** "⭐ Add to favorites" / "★ In your favorites" row for the pack screen. */
export async function favoriteRow(ctx: BotContext, productId: string): Promise<InlineButton[]> {
  const on = await isFavorite(ctx.st.env, ctx.st.user.id, productId);
  return [button({ text: tr(ctx, on ? 'btn_favorite_on' : 'btn_favorite_add'), fallbackEmoji: on ? '★' : '⭐', data: cb('fav', productId), style: on ? 'success' : 'primary' }, ctx.st.em)];
}

export async function onToggleFavorite(ctx: BotContext, productId: string): Promise<void> {
  const { env, s, user } = ctx.st;
  const v = await getProductView(env, s, productId, user);
  if (!v || !v.product.is_active) return answer(ctx);
  // public price exactly as the price-drop cron computes it (flash sales included), so a sale
  // that is already live never looks like a new drop
  const publicPrice = (await viewProducts(env, s, [v.product], null, { market: userMarket(s, user) }))[0]?.pricing.unitPrice ?? null;
  const on = await toggleFavorite(env, user.id, productId, publicPrice, v.pricing.soldOut);
  await answer(ctx, plain(tr(ctx, on ? 'favorite_added' : 'favorite_removed')));
  return showProduct(ctx, productId);
}

export async function showFavorites(ctx: BotContext): Promise<void> {
  const list = await listFavorites(ctx.st.env, ctx.st.s, ctx.st.user);
  const kb: InlineKeyboard = list.map((v) => [productButton(ctx, v)]);
  kb.push(backHomeRow(ctx, 'prof'));
  await show(ctx, tr(ctx, list.length ? 'favorites_title' : 'favorites_empty'), kb);
}
