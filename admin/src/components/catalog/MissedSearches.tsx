import { useState } from 'react';
import { SearchX, Trash2 } from 'lucide-react';
import { api, qs } from '../../lib/api';
import { useAction, useApi } from '../../lib/hooks';
import { useTx } from '../../lib/i18n';
import { ago } from '../../lib/format';
import { Button, ErrorBox, Loading, Select } from '../ui';

interface Miss { query: string; hits: number; first_at: string; last_at: string }

/** What customers searched for in the bot and did not find — what to add next. */
export function MissedSearches({ owner }: { owner: boolean }) {
  const tx = useTx();
  const [days, setDays] = useState('30');
  const res = useApi<{ items: Miss[] }>(`/search-misses${qs({ days })}`);
  const { run, busy } = useAction();
  const clear = (query?: string) => {
    if (!query && !confirm(tx('Clear the whole list?', 'مسح القائمة كلها؟'))) return;
    void run(query ?? 'all', () => api(`/search-misses${qs({ query })}`, { method: 'DELETE' }), { invalidate: ['/search-misses'] });
  };
  const items = res.data?.items ?? [];

  return (
    <section className="card p-3 sm:p-4">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <SearchX className="h-4 w-4 text-gold" />
        <div className="text-sm font-semibold">{tx('Missed searches', 'عمليات بحث بلا نتائج')}</div>
        <div className="ms-auto flex items-center gap-2">
          <Select className="w-auto" value={days} onChange={(e) => setDays(e.target.value)} options={[
            { value: '7', label: tx('7 days', '7 أيام') }, { value: '30', label: tx('30 days', '30 يوماً') }, { value: '90', label: tx('90 days', '90 يوماً') },
          ]} />
          {owner && items.length > 0 && <Button size="sm" variant="ghost" loading={busy === 'all'} onClick={() => clear()}><Trash2 className="h-4 w-4" /> {tx('Clear', 'مسح')}</Button>}
        </div>
      </div>
      <p className="mb-3 text-xs text-ink-400">{tx('What customers searched for in the bot and found nothing. Add these products, or add the words to a product name.', 'ما بحث عنه الزبائن في البوت ولم يجدوه. أضف هذه المنتجات، أو أضف الكلمات إلى اسم منتج.')}</p>
      {res.isLoading ? <Loading /> : res.error ? <ErrorBox error={res.error} /> : !items.length ? (
        <div className="text-sm text-ink-400">{tx('Nothing yet — every search found something.', 'لا شيء بعد — كل عمليات البحث وجدت نتائج.')}</div>
      ) : (
        <ul className="divide-y divide-ink-700/70">
          {items.map((m) => (
            <li key={m.query} className="flex items-center gap-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-medium" dir="auto">{m.query}</span>
              <span className="tabular-nums text-gold">×{m.hits}</span>
              <span className="hidden text-xs text-ink-400 sm:inline">{ago(m.last_at)}</span>
              {owner && <button className="text-ink-400 hover:text-red-400" title={tx('Remove', 'إزالة')} onClick={() => clear(m.query)}><Trash2 className="h-4 w-4" /></button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
