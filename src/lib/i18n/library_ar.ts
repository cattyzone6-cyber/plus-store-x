// Custom gateways from the API library (Arabic). Merged into DICTS.ar by src/lib/i18n/index.ts.
export const libraryAr: Record<string, string> = {
  pay_custom_head: '{e:deposit} <b>{name}</b>\n\n{e:deposit} الرصيد المضاف: <b>{credit}</b>\n{fee_line}',
  pay_custom_send: '{e:total} أرسل بالضبط: <b><code>{amount}</code> {currency}</b>\n',
  pay_custom_address: '{e:key} العنوان:\n<code>{address}</code>\n',
  pay_custom_link: '{e:link} اضغط <b>فتح صفحة الدفع</b> بالأسفل للدفع.\n',
  pay_custom_footer: '\nسيُضاف الرصيد تلقائياً بعد تأكيد الدفع.\n{e:clock} ينتهي خلال {minutes} دقيقة · المرجع <code>{reference}</code>',
  pay_with_custom: '{name}',
};
