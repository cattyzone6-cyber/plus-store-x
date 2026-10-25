import { useState } from 'react';
import { Eye, EyeOff, Star } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useAction, useApi, useIsOwner } from '../lib/hooks';
import { useTx } from '../lib/i18n';
import { ago } from '../lib/format';
import { Badge, Button, Card, Empty, ErrorBox, Loading, PageHeader, Pagination, Stat, Tabs } from '../components/ui';

interface Review {
  id: number; order_id: number; user_id: number; stars: number; comment: string | null; approved: boolean; created_at: string;
  users: { first_name: string | null; username: string | null } | null;
  orders: { code: string; product_name: string } | null;
}
type Filter = 'all' | 'pending' | 'approved' | 'low';

function Stars({ n }: { n: number }) {
  return (
    <span className="inline-flex" dir="ltr" aria-label={`${n}/5`}>
      {[1, 2, 3, 4, 5].map((i) => <Star key={i} className={`h-4 w-4 ${i <= n ? 'fill-gold text-gold' : 'text-ink-600'}`} />)}
    </span>
  );
}

export default function Reviews() {
  const tx = useTx();
  const owner = useIsOwner();
  const [filter, setFilter] = useState<Filter>('all');
  const [page, setPage] = useState(1);
  const q = useApi<{ reviews: Review[]; total: number; summary: { avg: number; count: number } }>(`/reviews${qs({ filter, page, limit: 30 })}`);
  const { run, busy } = useAction();

  const toggle = (r: Review) => run(`r${r.id}`, () => api(`/reviews/${r.id}`, { method: 'PATCH', body: { approved: !r.approved } }), {
    success: r.approved ? tx('Hidden from the website', 'أُخفي من الموقع') : tx('Shown on the website', 'ظاهر في الموقع'),
    invalidate: ['/reviews'],
  });

  return (
    <div className="space-y-4">
      <PageHeader title={tx('Reviews', 'التقييمات')}
        sub={tx('Customers rate their order a day after delivery. Approve 4–5 star reviews to show them on the website.', 'الزبائن يقيّمون طلبهم بعد يوم من التسليم. وافق على تقييمات 4–5 نجوم لتظهر في الموقع.')} />
      {q.data && (
        <div className="grid grid-cols-2 gap-3 sm:max-w-md">
          <Stat label={tx('Average', 'المتوسط')} value={<span dir="ltr">{q.data.summary.count ? q.data.summary.avg.toFixed(1) : '—'} ★</span>} tone="gold" />
          <Stat label={tx('Ratings', 'التقييمات')} value={q.data.summary.count} />
        </div>
      )}
      <Tabs<Filter> value={filter} onChange={(v) => { setFilter(v); setPage(1); }} tabs={[
        { value: 'all', label: tx('All', 'الكل') },
        { value: 'pending', label: tx('4–5★ to approve', '4–5★ للموافقة') },
        { value: 'approved', label: tx('On the website', 'في الموقع') },
        { value: 'low', label: tx('1–2★', '1–2★') },
      ]} />
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : !q.data?.reviews.length ? <Empty>{tx('No ratings yet.', 'لا توجد تقييمات بعد.')}</Empty> : (
        <div className="space-y-2">
          {q.data.reviews.map((r) => (
            <Card key={r.id}>
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Stars n={r.stars} />
                    <span className="font-medium">{r.users?.first_name || r.users?.username || r.user_id}</span>
                    <span className="text-sm text-ink-400">{r.orders?.product_name} · <span dir="ltr">{r.orders?.code}</span></span>
                    {r.approved && <Badge tone="green">{tx('on website', 'في الموقع')}</Badge>}
                    {r.stars <= 2 && <Badge tone="red">{tx('low', 'منخفض')}</Badge>}
                  </div>
                  {r.comment ? <p className="break-words text-sm">“{r.comment}”</p> : <p className="text-sm text-ink-500">{tx('No comment', 'بدون تعليق')}</p>}
                  <p className="text-xs text-ink-500">{ago(r.created_at)}</p>
                </div>
                {owner && r.stars >= 4 && (
                  <Button size="sm" variant={r.approved ? 'secondary' : 'primary'} loading={busy === `r${r.id}`} onClick={() => void toggle(r)}>
                    {r.approved ? <><EyeOff className="h-4 w-4" /> {tx('Hide', 'إخفاء')}</> : <><Eye className="h-4 w-4" /> {tx('Show on website', 'إظهار في الموقع')}</>}
                  </Button>
                )}
              </div>
            </Card>
          ))}
          <Pagination page={page} limit={30} total={q.data.total} onPage={setPage} />
        </div>
      )}
    </div>
  );
}
