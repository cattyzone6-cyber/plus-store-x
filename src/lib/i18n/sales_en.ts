// Sales texts (English): ratings, flash sales, first order, best sellers, levels.
// Merged into DICTS.en by src/lib/i18n/index.ts.
export const salesEn: Record<string, string> = {
  // ratings
  rate_ask: '⭐ <b>How was your order?</b>\n\n{product} · <code>{code}</code>\n\nTap a rating — it helps us and other customers 👇',
  rate_thanks: '🙏 <b>Thank you!</b> You rated it {stars}/5.',
  rate_comment_prompt: '💬 Want to add a few words? Type them now, or tap <b>Skip</b>.',
  rate_comment_saved: '✅ Thanks, your comment was saved.',
  rate_not_found: 'This order cannot be rated.',
  btn_rate_skip: 'Skip',
  rating_line: '⭐ <b>{avg}</b> ({count} ratings)',

  // flash sales / first order
  flash_line: '🔥 <b>−{p}%</b> · ends in {left}',
  first_order_line: '🎁 <b>First order discount:</b> −{p}% (you save {saved})',
  label_first_order: 'first order',

  // best sellers
  btn_best_sellers: 'Best sellers',
  best_sellers_title: '🔥 <b>Best sellers</b>\n\n<i>What customers buy the most right now.</i>',
  best_sellers_featured: '⭐ <b>Our picks</b>\n\n<i>Hand-picked products for you.</i>',
  best_sellers_empty: '<i>Nothing here yet — browse the shop.</i>',

  // levels (profile)
  vip_line: '🏅 <b>Level:</b> {level} · <b>{percent}%</b> off every order',
  vip_next: '📈 Spend <b>{amount}</b> more to reach <b>{level}</b> ({percent}% off)\n<code>{bar}</code>',
  vip_top: '👑 You are on the highest level.',
  vip_level_1: 'Bronze',
  vip_level_2: 'Silver',
  vip_level_3: 'Gold',
  vip_level_4: 'VIP',
  err_FIRST_ORDER_USED: '{e:warning} The first-order discount was already used on another order. Please open the product again to see your price.',
};
