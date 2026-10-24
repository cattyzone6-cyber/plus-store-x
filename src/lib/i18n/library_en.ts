// Custom gateways from the API library (English). Merged into DICTS.en by src/lib/i18n/index.ts.
export const libraryEn: Record<string, string> = {
  pay_custom_head: '{e:deposit} <b>{name}</b>\n\n{e:deposit} Wallet credit: <b>{credit}</b>\n{fee_line}',
  pay_custom_send: '{e:total} Send exactly: <b><code>{amount}</code> {currency}</b>\n',
  pay_custom_address: '{e:key} Address:\n<code>{address}</code>\n',
  pay_custom_link: '{e:link} Tap <b>Open payment page</b> below to pay.\n',
  pay_custom_footer: '\nYour wallet is credited automatically once the payment is confirmed.\n{e:clock} Expires in {minutes} min · Ref <code>{reference}</code>',
  pay_with_custom: '{name}',
};
