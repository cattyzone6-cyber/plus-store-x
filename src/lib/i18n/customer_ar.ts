// Customer experience texts (Arabic): copy buttons, subscription dates, ETA, FAQ, live chat, networks.
export const customerAr: Record<string, string> = {
  copy_field_email: 'البريد',
  copy_field_login: 'اسم المستخدم',
  copy_field_password: 'كلمة المرور',
  copy_field_item: 'نسخ',

  order_dates_line: '📅 <b>البداية:</b> {start} · <b>النهاية:</b> {end}',
  order_dates_lifetime: '📅 <b>البداية:</b> {start} · <b>مدى الحياة</b>',
  order_list_ends: 'ينتهي {end}',

  order_eta_line: '⏳ يصل عادةً خلال <b>{eta}</b>.',

  btn_faq: 'الأسئلة الشائعة',
  menu_line_faq: '{e:faq} <b>الأسئلة الشائعة</b> — أجوبة سريعة',
  btn_faq_open: '❓ الأسئلة الشائعة',
  faq_title: '❓ <b>الأسئلة الشائعة</b>\n\nاضغط على سؤال لقراءة الجواب 👇',
  faq_empty: '❓ لم تُضف أسئلة بعد. تواصل مع الدعم للمساعدة.',
  faq_q: '{q}',
  faq_answer: '❓ <b>{q}</b>\n\n{a}',
  btn_faq_back: '⬅️ كل الأسئلة',

  btn_chat_support: '💬 محادثة الدعم',
  chat_started: '💬 <b>أنت الآن في محادثة مع الدعم</b>\n\nأرسل رسالتك (نص أو صورة) وسيرد عليك أحد المشرفين هنا. يمكنك إرسال أكثر من رسالة.',
  chat_sent: '✅ وصلت رسالتك للدعم. سيصلك الرد هنا.',
  chat_ended: '✖️ انتهت المحادثة. افتح «الدعم» في أي وقت لبدء محادثة جديدة.',
  chat_ended_by_admin: '✖️ أغلق الدعم هذه المحادثة. افتح «الدعم» في أي وقت إذا احتجت مساعدة أخرى.',
  btn_chat_end: '✖️ إنهاء المحادثة',
  chat_reply: '📩 <b>الدعم:</b>\n\n{text}',
  chat_reply_photo: '📩 أرسل لك <b>الدعم</b> صورة.',

  deposit_choose_network: '{e:deposit} <b>من أي شبكة سترسل؟</b>\n\nاختر شبكة الـ USDT التي سترسل منها 👇',
};
