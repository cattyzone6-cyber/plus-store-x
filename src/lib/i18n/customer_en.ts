// Customer experience texts (English): copy buttons, subscription dates, ETA, FAQ, live chat, networks.
export const customerEn: Record<string, string> = {
  // copy buttons under delivered items
  copy_field_email: 'Email',
  copy_field_login: 'Login',
  copy_field_password: 'Password',
  copy_field_item: 'Copy',

  // subscription dates (My orders)
  order_dates_line: '📅 <b>Started:</b> {start} · <b>Ends:</b> {end}',
  order_dates_lifetime: '📅 <b>Started:</b> {start} · <b>Lifetime</b>',
  order_list_ends: 'ends {end}',

  // delivery time estimate
  order_eta_line: '⏳ Usually arrives within <b>{eta}</b>.',

  // FAQ
  btn_faq: 'FAQ',
  menu_line_faq: '{e:faq} <b>FAQ</b> — Quick answers',
  btn_faq_open: '❓ FAQ',
  faq_title: '❓ <b>Frequently asked questions</b>\n\nTap a question to read the answer 👇',
  faq_empty: '❓ No questions have been added yet. Contact support for help.',
  faq_q: '{q}',
  faq_answer: '❓ <b>{q}</b>\n\n{a}',
  btn_faq_back: '⬅️ All questions',

  // live support chat
  btn_chat_support: '💬 Chat with support',
  chat_started: '💬 <b>You are chatting with support</b>\n\nSend your message (text or a photo) and an admin will answer you here. You can send several messages.',
  chat_sent: '✅ Sent to support. You will get the answer here.',
  chat_ended: '✖️ Chat ended. Open Support any time to start a new one.',
  chat_ended_by_admin: '✖️ Support closed this chat. Open Support any time if you need more help.',
  btn_chat_end: '✖️ End chat',
  chat_reply: '📩 <b>Support:</b>\n\n{text}',
  chat_reply_photo: '📩 <b>Support</b> sent you a photo.',

  // NOWPayments network choice
  deposit_choose_network: '{e:deposit} <b>Which network do you send from?</b>\n\nPick the network of your USDT 👇',
};
