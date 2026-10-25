// Sales texts (Arabic). Merged into DICTS.ar by src/lib/i18n/index.ts.
export const salesAr: Record<string, string> = {
  // ratings
  rate_ask: '⭐ <b>كيف كان طلبك؟</b>\n\n{product} · <code>{code}</code>\n\nاختر تقييماً — يساعدنا ويساعد الزبائن الآخرين 👇',
  rate_thanks: '🙏 <b>شكراً لك!</b> قيّمته {stars}/5.',
  rate_comment_prompt: '💬 تحب تضيف كلمتين؟ اكتبهما الآن، أو اضغط <b>تخطي</b>.',
  rate_comment_saved: '✅ شكراً، تم حفظ تعليقك.',
  rate_not_found: 'لا يمكن تقييم هذا الطلب.',
  btn_rate_skip: 'تخطي',
  rating_line: '⭐ <b>{avg}</b> ({count} تقييم)',

  // flash sales / first order
  flash_line: '🔥 <b>−{p}%</b> · ينتهي خلال {left}',
  first_order_line: '🎁 <b>خصم أول طلب:</b> −{p}% (توفّر {saved})',
  label_first_order: 'أول طلب',

  // best sellers
  btn_best_sellers: 'الأكثر مبيعاً',
  best_sellers_title: '🔥 <b>الأكثر مبيعاً</b>\n\n<i>أكثر ما يشتريه الزبائن الآن.</i>',
  best_sellers_featured: '⭐ <b>اختياراتنا</b>\n\n<i>منتجات مختارة لك.</i>',
  best_sellers_empty: '<i>لا يوجد شيء بعد — تصفّح المتجر.</i>',

  // levels (profile)
  vip_line: '🏅 <b>المستوى:</b> {level} · خصم <b>{percent}%</b> على كل طلب',
  vip_next: '📈 أنفق <b>{amount}</b> إضافية لتصل إلى <b>{level}</b> (خصم {percent}%)\n<code>{bar}</code>',
  vip_top: '👑 أنت في أعلى مستوى.',
  vip_level_1: 'برونزي',
  vip_level_2: 'فضي',
  vip_level_3: 'ذهبي',
  vip_level_4: 'VIP',
  err_FIRST_ORDER_USED: '{e:warning} خصم أول طلب استُخدم بالفعل في طلب آخر. افتح المنتج مرة أخرى لترى سعرك.',
};
