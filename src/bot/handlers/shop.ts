import type { BotContext } from '../context';
import { money, moneyFmt } from '../context';
import { answer, getAdmin, show, tr } from '../context';
import { backHomeRow, btn, cb, chunkLines, discountPercent, homeRow, loc, priceHtml, priceText, truncate } from '../ui';
import { activeGroups, orderPacks, getCategory, getGroupView, getProductView, listAllProducts, listCategories, listCategoryEntries, productCounts, UNCATEGORIZED, type GroupView, type ProductView } from '../../services/catalog';
import { fixedQuantity, priceProduct } from '../../services/pricing';
import { fmtUsd } from '../../lib/money';
import { userMarket } from '../../lib/markets';
import { hasStockAlert, setAlertsOptIn, toggleStockAlert } from '../../services/alerts';
import { plain } from '../context';
import { customEmojiHtml } from '../../lib/emoji';
import { bundleRows, bundlesShopButton, favoriteRow } from './bundles';
import { bestSellersButton, flashLine, ratingLine } from './sales';

/** "⭐ 4.8 (23 ratings)" under a product group's description (blank line after), or ''. */
async function groupRatingLine(ctx: BotContext, groupId: string): Promise<string> {
  const line = await ratingLine(ctx, null, groupId);
  return line ? `${line}\n\n` : '';
}
import { escapeHtml, raw } from '../../lib/i18n';
import { button, grid, type InlineButton, type InlineKeyboard } from '../../lib/telegram';
import type { CategoryRow, ProductGroupRow, ProductRow } from '../../types';
import { trackProductEvent } from '../../services/insights';

export function productEmojiHtml(ctx: BotContext, p: Pick<ProductRow, 'custom_emoji_id' | 'emoji'>): string {
  return customEmojiHtml(ctx.st.em.premium, p.custom_emoji_id, p.emoji || ctx.st.em.char('product'));
}

function categoryEmojiHtml(ctx: BotContext, c: CategoryRow): string {
  return customEmojiHtml(ctx.st.em.premium, c.custom_emoji_id, c.emoji || ctx.st.em.char('category'));
}

function groupEmojiHtml(ctx: BotContext, g: Pick<ProductGroupRow, 'custom_emoji_id' | 'emoji'>): string {
  return customEmojiHtml(ctx.st.em.premium, g.custom_emoji_id, g.emoji || ctx.st.em.char('product'));
}

// ─────────────────────────────────────────────────────────────────────────────
// Categories
// ─────────────────────────────────────────────────────────────────────────────

export async function showShop(ctx: BotContext, parentId: string | null = null): Promise<void> {
  const { env, s, em } = ctx.st;
  const lang = ctx.st.user.lang;
  const [cats, counts] = await Promise.all([listCategories(env, parentId), productCounts(env)]);
  const parent = parentId ? await getCategory(env, parentId) : null;

  // categories that have products or sub categories
  const visible = cats.filter((c) => (counts.get(c.id) ?? 0) > 0 || !parentId);
  const uncategorized = parentId ? 0 : counts.get(UNCATEGORIZED) ?? 0;
  if (!visible.length) {
    // no categories yet: list the products directly instead of an empty shop
    if (uncategorized > 0) return showUncategorized(ctx);
    await show(ctx, tr(ctx, 'shop_empty'), [homeRow(ctx)]);
    return;
  }
  const buttons = visible.map((c) =>
    button({ text: loc(c, 'name', lang), customEmojiId: c.custom_emoji_id, fallbackEmoji: c.emoji || em.char('category'), style: c.button_style, data: cb('c', c.id) }, em),
  );
  if (uncategorized > 0) buttons.push(button({ text: tr(ctx, 'btn_other_products'), emoji: 'product', style: 'default', data: cb('c', UNCATEGORIZED) }, em));
  const kb = grid(buttons, s.bot.category_columns);
  if (!parent) {
    const best = bestSellersButton(ctx);
    if (best) kb.unshift([best]);
    const bundles = await bundlesShopButton(ctx);
    if (bundles) kb.push([bundles]);
    kb.push([searchButton(ctx)]);
  }
  kb.push(parent ? backHomeRow(ctx, parent.parent_id ? cb('sc', parent.parent_id) : 'shop') : homeRow(ctx));
  const title = parent ? `${categoryEmojiHtml(ctx, parent)} <b>${escapeHtml(loc(parent, 'name', lang))}</b>\n\n${tr(ctx, 'shop_choose')}` : tr(ctx, 'shop_title');
  await show(ctx, title, kb);
}

export function productButtonText(ctx: BotContext, v: ProductView): string {
  const name = loc(v.product, 'name', ctx.st.user.lang);
  const p = v.pricing;
  if (p.unitPrice == null) return name;
  if (p.soldOut) return truncate(`${name} | ${priceText(p.unitPrice, null, moneyFmt(ctx))} | ${tr(ctx, 'sold_out_short')}`, 60);
  const stock = p.available == null ? '∞' : String(p.available);
  return truncate(`${name} | ${priceText(p.unitPrice, p.originalUnitPrice, moneyFmt(ctx))} | ${stock}`, 60);
}

export function productButton(ctx: BotContext, v: ProductView): InlineButton {
  const { s, em } = ctx.st;
  const soldOut = v.pricing.soldOut;
  return button({
    text: productButtonText(ctx, v),
    customEmojiId: soldOut ? null : v.product.custom_emoji_id,
    fallbackEmoji: soldOut ? em.char('sold_out') : v.product.emoji || em.char('product'),
    style: soldOut ? s.bot.sold_out_style : v.product.button_style ?? s.bot.in_stock_style,
    data: soldOut ? cb('so', v.product.id) : cb('p', v.product.id),
  }, em);
}

export function searchButton(ctx: BotContext, key = 'btn_search'): InlineButton {
  return button({ text: tr(ctx, key), fallbackEmoji: '🔍', style: 'default', data: 'srch' }, ctx.st.em);
}

/** "ChatGPT Plus · from $13.50" — opens the product's pack list. */
export function groupButtonText(ctx: BotContext, g: GroupView): string {
  const name = loc(g.group, 'name', ctx.st.user.lang);
  if (!g.inStock) return truncate(`${name} | ${tr(ctx, 'sold_out_short')}`, 60);
  // button labels are plain text: tr() escapes HTML, plain() turns it back
  return truncate(plain(tr(ctx, 'group_button', { name, price: g.fromPrice != null ? priceText(g.fromPrice, null, moneyFmt(ctx)) : '—' })), 60);
}

export function groupButton(ctx: BotContext, g: GroupView): InlineButton {
  const { s, em } = ctx.st;
  return button({
    text: groupButtonText(ctx, g),
    customEmojiId: g.inStock ? g.group.custom_emoji_id : null,
    fallbackEmoji: g.inStock ? g.group.emoji || em.char('product') : em.char('sold_out'),
    style: g.inStock ? g.group.button_style ?? s.bot.in_stock_style : s.bot.sold_out_style,
    data: cb('g', g.group.id),
  }, em);
}

/** Products (groups) and packs that have no category (a virtual "Other products" category). */
export async function showUncategorized(ctx: BotContext): Promise<void> {
  const { env, s, user } = ctx.st;
  const [{ groups, packs }, cats] = await Promise.all([listCategoryEntries(env, s, null, user), listCategories(env, null)]);
  const count = groups.length + packs.length;
  if (!count) return showShop(ctx);
  const kb: InlineKeyboard = [...groups.map((g) => [groupButton(ctx, g)]), ...packs.map((v) => [productButton(ctx, v)])];
  if (!cats.length) kb.push([searchButton(ctx)]); // this list is the shop itself
  kb.push(cats.length ? backHomeRow(ctx, 'shop') : homeRow(ctx));
  await show(ctx, tr(ctx, cats.length ? 'category_other_view' : 'shop_all_products', { count }), kb);
}

/** Product screen: the group's picture/description and one button per pack (full pack names). */
/** Price a customer without personal discounts pays (what the owner sees as "customer price"). */
function publicPrice(ctx: BotContext, v: ProductView): number | null {
  return priceProduct(v.product, v.pricing.options, ctx.st.s, null, { market: userMarket(ctx.st.s, ctx.st.user) }).unitPrice;
}

/** Owner-only lines: provider cost, customer price and profit. Support and customers see nothing. */
async function ownerPackLines(ctx: BotContext, v: ProductView): Promise<string[]> {
  if ((await getAdmin(ctx))?.role !== 'owner') return [];
  const cost = v.pricing.referenceCost;
  const price = publicPrice(ctx, v);
  const out: string[] = [];
  if (cost != null && price != null) {
    const profit = price - cost;
    out.push(tr(ctx, 'owner_price_line', { cost: fmtUsd(cost), price: fmtUsd(price), profit: fmtUsd(profit), pct: cost > 0 ? Math.round((profit / cost) * 100) : 0 }));
  }
  if (v.pricing.paused) out.push(tr(ctx, 'owner_paused_line', { reason: tr(ctx, `owner_paused_${v.pricing.paused}`) }));
  return out;
}

async function ownerGroupBlock(ctx: BotContext, g: GroupView): Promise<string> {
  if ((await getAdmin(ctx))?.role !== 'owner') return '';
  const lines = g.packs.slice(0, 25).map((v) => tr(ctx, 'owner_group_line', {
    name: loc(v.product, 'name', ctx.st.user.lang),
    cost: v.pricing.referenceCost != null ? fmtUsd(v.pricing.referenceCost) : '—',
    price: fmtUsd(publicPrice(ctx, v) ?? 0),
  }));
  return lines.length ? `\n\n${tr(ctx, 'owner_group_head')}\n${lines.join('\n')}` : '';
}

export async function showGroup(ctx: BotContext, groupId: string): Promise<void> {
  const { env, s, user } = ctx.st;
  const lang = user.lang;
  const g = await getGroupView(env, s, groupId, user);
  if (!g) {
    await answer(ctx, tr(ctx, 'err_PRODUCT_NOT_FOUND'), true);
    await showShop(ctx);
    return;
  }
  const { group } = g;
  const kb: InlineKeyboard = g.packs.map((v) => [productButton(ctx, v)]);
  kb.push(backHomeRow(ctx, group.category_id ? cb('c', group.category_id) : cb('c', UNCATEGORIZED)));
  const desc = loc(group, 'description', lang);
  const reduced = g.packs.filter((v) => !v.pricing.soldOut && discountPercent(v.pricing.unitPrice ?? 0, v.pricing.originalUnitPrice) > 0).length;
  const html = tr(ctx, 'group_view', {
    emoji: raw(groupEmojiHtml(ctx, group)),
    name: loc(group, 'name', lang),
    description: raw(desc ? `<blockquote expandable>${escapeHtml(desc)}</blockquote>\n` : ''),
    sale: raw(`${reduced ? `${tr(ctx, 'category_sale_line', { n: reduced, count: g.packs.length })}\n\n` : ''}${await groupRatingLine(ctx, group.id)}`),
    count: g.packs.length,
  }) + await ownerGroupBlock(ctx, g);
  await show(ctx, html, kb, { imageUrl: group.image_url });
}

export async function showCategory(ctx: BotContext, categoryId: string): Promise<void> {
  const { env, s, em, user } = ctx.st;
  const lang = user.lang;
  if (categoryId === UNCATEGORIZED) return showUncategorized(ctx);
  const cat = await getCategory(env, categoryId);
  if (!cat || !cat.is_active) {
    await showShop(ctx);
    return;
  }
  const [subs, { groups, packs: products }] = await Promise.all([listCategories(env, cat.id), listCategoryEntries(env, s, cat.id, user)]);

  const kb: InlineKeyboard = [];
  for (const sub of subs) {
    kb.push([button({ text: loc(sub, 'name', lang), customEmojiId: sub.custom_emoji_id, fallbackEmoji: sub.emoji || em.char('category'), style: sub.button_style, data: cb('c', sub.id) }, em)]);
  }
  for (const g of groups) kb.push([groupButton(ctx, g)]);
  for (const v of products) kb.push([productButton(ctx, v)]);
  kb.push(...await bundleRows(ctx, cat.id)); // bundles of this category
  const entries = groups.length + products.length;
  kb.push(backHomeRow(ctx, cat.parent_id ? cb('c', cat.parent_id) : 'shop'));

  const allPacks = [...groups.flatMap((g) => g.packs), ...products];
  const reduced = allPacks.filter((v) => !v.pricing.soldOut && discountPercent(v.pricing.unitPrice ?? 0, v.pricing.originalUnitPrice) > 0).length;
  const desc = loc(cat, 'description', lang);
  const html = tr(ctx, entries ? 'category_view' : 'category_empty', {
    emoji: raw(categoryEmojiHtml(ctx, cat)),
    name: loc(cat, 'name', lang),
    description: raw(desc ? `<blockquote>${escapeHtml(desc)}</blockquote>\n` : ''),
    sale: raw(reduced ? `${tr(ctx, 'category_sale_line', { n: reduced, count: allPacks.length })}\n\n` : ''),
    count: entries,
  });
  await show(ctx, html, kb, { imageUrl: cat.image_url });
}

// ─────────────────────────────────────────────────────────────────────────────
// Product
// ─────────────────────────────────────────────────────────────────────────────

export function stockText(ctx: BotContext, v: ProductView): string {
  if (v.pricing.soldOut) return tr(ctx, 'stock_sold_out');
  if (v.product.fulfillment === 'manual' || v.pricing.route.every((o) => o.source.kind === 'manual')) return tr(ctx, 'stock_by_hand');
  if (v.pricing.available == null) return tr(ctx, 'stock_unlimited');
  return tr(ctx, 'stock_count', { n: v.pricing.available });
}

export function deliveryTypeText(ctx: BotContext, v: ProductView): string {
  if (v.product.fulfillment === 'manual') return tr(ctx, 'type_manual');
  const first = v.pricing.route[0];
  if (!first) return tr(ctx, 'type_instant');
  if (first.source.kind === 'manual') return tr(ctx, 'type_manual');
  if (first.providerProduct?.delivery_kind === 'activation') return tr(ctx, 'type_activation');
  if (first.providerProduct?.delivery_kind === 'async') return tr(ctx, 'type_async');
  return tr(ctx, 'type_instant');
}

export function warrantyText(ctx: BotContext, days: number): string {
  return days > 0 ? tr(ctx, 'warranty_days', { n: days }) : tr(ctx, 'warranty_none');
}

/** "$12.83 · Special discount — 5% off" */
export function priceLineHtml(ctx: BotContext, v: ProductView): string {
  const p = v.pricing;
  if (p.unitPrice == null) return '—';
  let html = priceHtml(p.unitPrice, p.originalUnitPrice, moneyFmt(ctx));
  const pct = discountPercent(p.unitPrice, p.originalUnitPrice);
  if (pct > 0) {
    const label = p.reseller ? tr(ctx, 'label_reseller') : p.userDiscountPercent > 0 ? tr(ctx, 'label_special') : tr(ctx, 'label_sale');
    html += tr(ctx, 'discount_label', { label, p: pct });
  }
  return html;
}

export async function showProduct(ctx: BotContext, productId: string): Promise<void> {
  const { env, s, user } = ctx.st;
  const lang = user.lang;
  const v = await getProductView(env, s, productId, user);
  if (!v || !v.product.is_active || v.pricing.unitPrice == null) {
    await answer(ctx, tr(ctx, 'err_PRODUCT_NOT_FOUND'), true);
    await showShop(ctx);
    return;
  }
  const { product } = v;
  const lines: string[] = [tr(ctx, 'product_price_line', { price: raw(priceLineHtml(ctx, v)) })];
  const flash = flashLine(ctx, v);
  if (flash) lines.push(flash);
  const rating = await ratingLine(ctx, product.id, null);
  if (rating) lines.push(rating);
  const duration = loc(product, 'duration', lang);
  if (duration) lines.push(tr(ctx, 'product_duration_line', { duration }));
  lines.push(tr(ctx, 'product_warranty_line', { warranty: warrantyText(ctx, product.warranty_days) }));
  lines.push(tr(ctx, 'product_stock_line', { stock: stockText(ctx, v) }));
  lines.push(tr(ctx, 'product_type_line', { type: deliveryTypeText(ctx, v) }));
  if (product.sold_count > 0) lines.push(tr(ctx, 'product_sold_line', { n: product.sold_count }));
  lines.push(...await ownerPackLines(ctx, v));
  ctx.st.app.waitUntil(trackProductEvent(env, product.id, 'view')); // funnel

  const desc = loc(product, 'description', lang);
  const manual = product.fulfillment === 'manual' || v.pricing.route[0]?.source.kind === 'manual';
  const html = tr(ctx, 'product_view', {
    emoji: raw(productEmojiHtml(ctx, product)),
    name: loc(product, 'name', lang),
    details: raw(lines.join('\n')),
    description: raw(desc ? tr(ctx, 'product_description_block', { description: desc }) : ''),
    footer: raw(v.pricing.soldOut ? tr(ctx, 'product_footer_sold_out') : manual ? tr(ctx, 'product_footer_manual') : tr(ctx, 'product_footer_instant')),
  });

  const kb: InlineKeyboard = [];
  if (!v.pricing.soldOut) kb.push([btn(ctx, 'btn_buy_now', cb('b', product.id), 'shop', s.bot.buy_style)]);
  else if (s.alerts.notify_me) {
    const on = await hasStockAlert(env, user.id, product.id);
    kb.push([btn(ctx, on ? 'btn_notify_on' : 'btn_notify_me', cb('na', product.id), 'bell', on ? 'success' : 'primary')]);
  }
  kb.push(await favoriteRow(ctx, product.id));
  kb.push(backHomeRow(ctx, product.group_id ? cb('g', product.group_id) : product.category_id ? cb('c', product.category_id) : 'shop'));
  await show(ctx, html, kb, { imageUrl: product.image_url });
}

/** Quantity picker (or skip it when the quantity is forced / only 1 allowed). */
export async function showQuantity(ctx: BotContext, productId: string): Promise<'shown' | number> {
  const { env, s, user } = ctx.st;
  const v = await getProductView(env, s, productId, user);
  if (!v || v.pricing.unitPrice == null || v.pricing.soldOut) {
    await answer(ctx, tr(ctx, 'err_SOLD_OUT'), true);
    return 'shown';
  }
  const { product } = v;
  const forced = fixedQuantity(v.pricing.route);
  const max = Math.min(product.max_qty, v.pricing.available ?? Number.MAX_SAFE_INTEGER);
  if (forced) return forced;
  if (max <= 1 || product.max_qty === 1) return Math.max(1, product.min_qty);

  const presets = (product.qty_presets?.length ? product.qty_presets : s.bot.qty_presets).filter((q) => q >= product.min_qty && q <= max);
  const buttons: InlineButton[] = presets.map((q) => button({ text: String(q), data: cb('q', product.id, q) }, ctx.st.em));
  const kb = grid(buttons, 4);
  kb.push([btn(ctx, 'btn_custom_qty', cb('qc', product.id), 'quantity')]);
  kb.push([btn(ctx, 'btn_back_to_product', cb('p', product.id), 'back', s.bot.nav_style)]);

  const html = tr(ctx, 'qty_prompt', {
    emoji: raw(productEmojiHtml(ctx, product)),
    name: loc(product, 'name', user.lang),
    price: raw(priceLineHtml(ctx, v)),
    delivery: deliveryTypeText(ctx, v),
  });
  await show(ctx, html, kb);
  return 'shown';
}

/** /product — price list of everything in stock. */
export async function showPriceList(ctx: BotContext): Promise<void> {
  const { env, s, user } = ctx.st;
  const [views, groups] = await Promise.all([listAllProducts(env, s, user), activeGroups(env)]);
  if (!views.length) {
    await show(ctx, tr(ctx, 'pricelist_empty'), [homeRow(ctx)], { forceNew: true });
    return;
  }
  const line = (v: ProductView) =>
    tr(ctx, 'pricelist_line', {
      emoji: raw(productEmojiHtml(ctx, v.product)),
      name: loc(v.product, 'name', user.lang),
      price: raw(priceHtml(v.pricing.unitPrice!, v.pricing.originalUnitPrice, moneyFmt(ctx))),
      link: s.brand.bot_username || '',
    });
  // packs grouped under their product, in the admin's product order; ungrouped packs last
  const byGroup = new Map<string, ProductView[]>();
  const loose: ProductView[] = [];
  for (const v of views) {
    if (v.product.group_id && groups.has(v.product.group_id)) {
      const list = byGroup.get(v.product.group_id) ?? [];
      list.push(v);
      byGroup.set(v.product.group_id, list);
    } else loose.push(v);
  }
  const lines: string[] = [];
  for (const g of groups.values()) {
    const packs = byGroup.get(g.id);
    if (!packs?.length) continue;
    lines.push(tr(ctx, 'pricelist_group', { emoji: raw(groupEmojiHtml(ctx, g)), name: loc(g, 'name', user.lang) }));
    lines.push(...orderPacks(packs).map(line));
  }
  if (loose.length && lines.length) lines.push('');
  lines.push(...loose.map(line));
  const chunks = chunkLines([tr(ctx, 'pricelist_title'), ...lines]);
  for (let i = 0; i < chunks.length; i++) {
    const last = i === chunks.length - 1;
    await ctx.reply(chunks[i], {
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      reply_markup: last ? ({ inline_keyboard: [[btn(ctx, 'btn_shop', 'shop', 'shop', 'primary')], homeRow(ctx)] } as never) : undefined,
    });
  }
}

/** "Notify me when available" on a sold-out product (toggles). */
export async function onToggleNotifyMe(ctx: BotContext, productId: string): Promise<void> {
  const on = await toggleStockAlert(ctx.st.env, ctx.st.s, ctx.st.user.id, productId);
  await answer(ctx, plain(tr(ctx, on === null ? 'notify_me_unavailable' : on ? 'notify_me_added' : 'notify_me_removed')), on !== false);
  await showProduct(ctx, productId);
}

/** Profile switch for new-product / back-in-stock announcements. */
export async function onToggleAlerts(ctx: BotContext, next: () => Promise<void>): Promise<void> {
  const on = !ctx.st.user.alerts_opt_in;
  await setAlertsOptIn(ctx.st.env, ctx.st.user.id, on);
  ctx.st.user = { ...ctx.st.user, alerts_opt_in: on };
  await answer(ctx, plain(tr(ctx, on ? 'alerts_turned_on' : 'alerts_turned_off')));
  await next();
}
