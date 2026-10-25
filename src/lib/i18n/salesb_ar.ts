// Resellers, bundles and favorites (Arabic). Merged into DICTS.ar by src/lib/i18n/index.ts.
export const salesbAr: Record<string, string> = {
  label_reseller: '🏷 سعر الموزّع',
  profile_reseller_line: '🏷 <b>حساب موزّع</b> — ترى أسعار الموزّعين.\n',

  // bundles
  btn_bundles: 'الحزم',
  bundle_button: '🎁 {name} · {price} (وفّر {p}%)',
  bundle_button_sold_out: '🎁 {name} · نفدت',
  bundles_title: '🎁 <b>الحزم</b>\n\nعدة منتجات معاً بسعر أقل من شرائها منفردة 👇',
  bundles_empty: '🎁 لا توجد حزم حالياً — تابعنا قريباً.',
  bundle_view:
    '🎁 <b>{name}</b>\n{description}\n<b>تحتوي على:</b>\n{items}\n\nمنفردة: <s>{normal}</s>\n<b>سعر الحزمة: {price}</b> — توفّر {p}% ({saved})\n\n{footer}',
  bundle_item_line: '• {qty}× {name} — {price}',
  bundle_item_sold_out: '• {qty}× {name} — <i>نفدت</i>',
  bundle_footer_ok: '<i>الدفع من محفظتك. كل منتج يصلك هنا كطلب مستقل.</i>',
  bundle_footer_sold_out: '<i>جزء من هذه الحزمة نافد حالياً.</i>',
  bundle_footer_unavailable: '<i>لا يمكن شراء هذه الحزمة من البوت حالياً.</i>',
  btn_buy_bundle: 'شراء الحزمة · {price}',
  bundle_confirm:
    '🎁 <b>{name}</b>\n\nالسعر: <b>{price}</b>\nرصيدك: <b>{balance}</b>\n\nالدفع الآن من محفظتك؟',
  bundle_need_topup:
    '🎁 <b>{name}</b>\n\nالسعر: <b>{price}</b> · رصيدك: <b>{balance}</b>\nاشحن <b>{missing}</b> أو أكثر، ثم ارجع لشرائها.',
  btn_pay_bundle: 'ادفع {price}',
  btn_topup_amount: 'اشحن {amount}',
  bundle_paid:
    '✅ تم دفع <b>{name}</b> ({price}).\n\n{count} منتجات في الطريق — كل واحد يصلك هنا كطلب مستقل:\n{codes}',
  bundle_failed: '⚠️ تعذّر شراء هذه الحزمة: {reason}',
  bundle_reason_sold_out: 'جزء منها نافد',
  bundle_reason_changed: 'تغيّر سعرها — افتحها مرة أخرى لرؤية السعر الجديد',
  bundle_reason_unavailable: 'غير متاحة حالياً',

  // favorites
  btn_favorite_add: 'إضافة للمفضلة',
  btn_favorite_on: 'في المفضلة',
  btn_favorites: 'المفضلة',
  favorite_added: 'تمت الإضافة للمفضلة — سنخبرك عندما ينخفض سعرها.',
  favorite_removed: 'أُزيلت من المفضلة',
  favorites_title: '⭐ <b>المفضلة</b>\n\nنرسل لك رسالة عندما ينخفض سعر أحدها 👇',
  favorites_empty: '⭐ لا يوجد شيء في المفضلة. افتح أي منتج واضغط «إضافة للمفضلة».',
  favorite_drop:
    '📉 <b>انخفض السعر!</b>\n\n<b>{name}</b> أصبح الآن بـ <b>{price}</b> (كان {old}).',
  btn_open_product: 'افتحه',
};
