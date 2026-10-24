import { Link } from 'react-router-dom';
import { useApi } from '../lib/hooks';
import { useTx } from '../lib/i18n';
import { num } from '../lib/format';
import { Card, ErrorBox, Loading, Table, cx } from './ui';

interface FunnelRow { product_id: string; name: string; product: string | null; views: number; checkouts: number; paid: number }

const rate = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '—');

/** Views → checkouts → paid per pack in the bot, same date range as the Profit page. */
export function FunnelCard({ from, to }: { from: number; to: number }) {
  const tx = useTx();
  const q = useApi<{ items: FunnelRow[] }>(`/funnel?from=${new Date(from).toISOString()}&to=${new Date(to).toISOString()}`);
  const rows = q.data?.items ?? [];
  const head = [tx('Pack', 'الباقة'), tx('Views', 'المشاهدات'), tx('Checkouts', 'بدء الشراء'), tx('Paid', 'مدفوع'), tx('View → paid', 'من المشاهدة للدفع')];
  return (
    <Card title={tx('Funnel', 'مسار الشراء')} className="mt-4">
      <p className="mb-3 text-xs text-ink-400">{tx('How many customers opened each pack in the bot, started buying it, and paid. A low "view → paid" rate often means the price or the description needs work.', 'كم زبوناً فتح كل باقة في البوت، وبدأ شراءها، ودفع. النسبة المنخفضة من المشاهدة للدفع تعني غالباً أن السعر أو الوصف يحتاج تحسيناً.')}</p>
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : !rows.length ? (
        <div className="text-sm text-ink-400">{tx('No views in this period yet.', 'لا مشاهدات في هذه الفترة بعد.')}</div>
      ) : (
        <>
          <div className="-m-4 hidden sm:block">
            <Table head={head}>
              {rows.map((r) => (
                <tr key={r.product_id} className="hover:bg-ink-800/40">
                  <td className="td"><Link to={`/products/${r.product_id}`} className="hover:text-gold">{r.name}</Link>{r.product && <div className="text-xs text-ink-400">{r.product}</div>}</td>
                  <td className="td">{num(r.views)}</td>
                  <td className="td">{num(r.checkouts)} <span className="text-xs text-ink-400">({rate(r.checkouts, r.views)})</span></td>
                  <td className="td">{num(r.paid)} <span className="text-xs text-ink-400">({rate(r.paid, r.checkouts)})</span></td>
                  <td className={cx('td font-medium', r.views > 0 && r.paid / r.views >= 0.05 ? 'text-emerald-400' : 'text-ink-300')}>{rate(r.paid, r.views)}</td>
                </tr>
              ))}
            </Table>
          </div>
          <div className="space-y-2 sm:hidden">
            {rows.map((r) => (
              <div key={r.product_id} className="rounded-lg border border-ink-700 p-3 text-sm">
                <div className="flex items-center justify-between gap-2"><Link to={`/products/${r.product_id}`} className="min-w-0 truncate font-medium hover:text-gold">{r.name}</Link><span className="shrink-0 font-semibold text-gold">{rate(r.paid, r.views)}</span></div>
                <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-ink-400">
                  <span>{tx('Views', 'المشاهدات')} {num(r.views)}</span>
                  <span>{tx('Checkouts', 'بدء الشراء')} {num(r.checkouts)}</span>
                  <span>{tx('Paid', 'مدفوع')} {num(r.paid)}</span>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </Card>
  );
}
