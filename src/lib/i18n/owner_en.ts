// Owner texts (English): the nightly summary. Merged into DICTS.en by src/lib/i18n/index.ts.
export const ownerEn: Record<string, string> = {
  owner_summary_title: '📊 <b>Daily summary</b> · {date} (UTC)',
  owner_summary_sales: '💵 Sales <b>{revenue}</b> · profit <b>{profit}</b> · net <b>{net}</b> · orders <b>{orders}</b>',
  owner_summary_vs: '<i>Yesterday: sales {revenue} · profit {profit} · orders {orders}</i>',
  owner_summary_topups: '💳 Top-ups <b>{count}</b> ({amount}) · new customers <b>{users}</b>',
  owner_summary_problems: '⚠️ Failed <b>{failed}</b> · refunded <b>{refunded}</b> · waiting for you <b>{waiting}</b>',
  owner_summary_top_head: '🏆 <b>Top products</b>',
  owner_summary_top_line: '{n}. {name} — {units} sold · profit {profit}',
  owner_summary_balances_head: '🔌 <b>Provider balances</b>',
  owner_summary_balance_line: '• {name}: {balance}',
  owner_summary_misses_head: '🔎 <b>Searched but not found</b>',
  owner_summary_miss_line: '• {query} ×{hits}',
  owner_summary_none: '<i>No sales today yet.</i>',
  owner_summary_footer: '<i>Change the time or turn this off in Settings → Notifications.</i>',
};
