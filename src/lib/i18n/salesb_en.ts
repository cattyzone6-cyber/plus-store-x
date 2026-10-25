// Resellers, bundles and favorites (English). Merged into DICTS.en by src/lib/i18n/index.ts.
export const salesbEn: Record<string, string> = {
  label_reseller: '🏷 Reseller price',
  profile_reseller_line: '🏷 <b>Reseller account</b> — you see reseller prices.\n',

  // bundles
  btn_bundles: 'Bundles',
  bundle_button: '🎁 {name} · {price} (save {p}%)',
  bundle_button_sold_out: '🎁 {name} · sold out',
  bundles_title: '🎁 <b>Bundles</b>\n\nSeveral products together, cheaper than buying them one by one 👇',
  bundles_empty: '🎁 No bundles right now — check back soon.',
  bundle_view:
    '🎁 <b>{name}</b>\n{description}\n<b>Included:</b>\n{items}\n\nOne by one: <s>{normal}</s>\n<b>Bundle price: {price}</b> — you save {p}% ({saved})\n\n{footer}',
  bundle_item_line: '• {qty}× {name} — {price}',
  bundle_item_sold_out: '• {qty}× {name} — <i>sold out</i>',
  bundle_footer_ok: '<i>Paid from your wallet. Each product is delivered here as its own order.</i>',
  bundle_footer_sold_out: '<i>Part of this bundle is sold out right now.</i>',
  bundle_footer_unavailable: '<i>This bundle cannot be bought from the bot right now.</i>',
  btn_buy_bundle: 'Buy bundle · {price}',
  bundle_confirm:
    '🎁 <b>{name}</b>\n\nPrice: <b>{price}</b>\nYour balance: <b>{balance}</b>\n\nPay now from your wallet?',
  bundle_need_topup:
    '🎁 <b>{name}</b>\n\nPrice: <b>{price}</b> · your balance: <b>{balance}</b>\nTop up <b>{missing}</b> or more, then come back to buy it.',
  btn_pay_bundle: 'Pay {price}',
  btn_topup_amount: 'Top up {amount}',
  bundle_paid:
    '✅ <b>{name}</b> is paid ({price}).\n\n{count} products are on their way — each one arrives here as its own order:\n{codes}',
  bundle_failed: '⚠️ This bundle could not be bought: {reason}',
  bundle_reason_sold_out: 'part of it is sold out',
  bundle_reason_changed: 'its price changed — open it again to see the new price',
  bundle_reason_unavailable: 'it is not available right now',

  // favorites
  btn_favorite_add: 'Add to favorites',
  btn_favorite_on: 'In your favorites',
  btn_favorites: 'Favorites',
  favorite_added: 'Saved to your favorites — we will tell you when it gets cheaper.',
  favorite_removed: 'Removed from your favorites',
  favorites_title: '⭐ <b>Your favorites</b>\n\nWe message you when one of them gets cheaper 👇',
  favorites_empty: '⭐ No favorites yet. Open any product and tap “Add to favorites”.',
  favorite_drop:
    '📉 <b>Price drop!</b>\n\n<b>{name}</b> is now <b>{price}</b> (was {old}).',
  btn_open_product: 'Open it',
};
