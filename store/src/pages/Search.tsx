import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, type Tile } from '../lib/api';
import { useBoot } from '../lib/boot';
import { TileGrid } from '../components/Tiles';
import { ErrorBox, PageLoading } from '../components/ui';

export function SearchPage() {
  const [params] = useSearchParams();
  const qs = (params.get('q') ?? '').trim();
  const { boot, t, lang } = useBoot();
  const q = useQuery({
    queryKey: ['search', qs, lang, boot.market.slug],
    queryFn: () => api<{ items: Tile[] }>(`/search?q=${encodeURIComponent(qs)}`),
    enabled: qs.length >= 2,
  });
  return (
    <div>
      <h1 className="mb-6 text-2xl font-bold tracking-tight">“{qs}”</h1>
      {qs.length < 2 ? <p className="muted">{t('search_short')}</p>
        : q.isLoading ? <PageLoading />
        : q.error ? <ErrorBox error={q.error} retry={() => void q.refetch()} />
        : q.data?.items.length ? <TileGrid tiles={q.data.items} />
        : <p className="muted">{t('search_none', { q: qs })}</p>}
    </div>
  );
}
