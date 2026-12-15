import { Link, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { SearchX } from 'lucide-react';
import { api, type CatalogData, type Tile } from '../lib/api';
import { useBoot } from '../lib/boot';
import { SearchBox } from '../components/Layout';
import { TileGrid } from '../components/Tiles';
import { Cover, ErrorBox, GridSkeleton } from '../components/ui';

export function SearchPage() {
  const [params] = useSearchParams();
  const qs = (params.get('q') ?? '').trim();
  const { boot, t, lang } = useBoot();
  const q = useQuery({
    queryKey: ['search', qs, lang, boot.market.slug],
    queryFn: () => api<{ items: Tile[] }>(`/search?q=${encodeURIComponent(qs)}`),
    enabled: qs.length >= 2,
    placeholderData: keepPreviousData,
  });
  // with nothing typed yet: the categories, to browse instead
  const cat = useQuery({ queryKey: ['catalog', lang, boot.market.slug, boot.user?.id ?? 0], queryFn: () => api<CatalogData>('/catalog'), enabled: qs.length < 2 });

  return (
    <div className="space-y-8">
      <div>
        <h1 className="mb-1 text-3xl font-bold sm:text-4xl">{t('search_title')}</h1>
        <p className="mb-5 text-sm text-muted">{t('search_hint')}</p>
        <SearchBox big autoFocus className="md:hidden" />
      </div>

      {qs.length < 2 ? (
        cat.data && (
          <section>
            <div className="eyebrow mb-3">{t('browse_categories')}</div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {cat.data.categories.map((c) => (
                <Link key={c.id} to={`/c/${c.id}`} className="group overflow-hidden rounded-[18px] border border-line bg-surface transition hover:border-accent/40">
                  <div className="aspect-[2/1]"><Cover image={c.image} emoji={c.emoji} name={c.name} /></div>
                  <div className="px-4 py-3">
                    <div className="font-semibold">{c.name}</div>
                    <div className="text-xs text-muted">{t('items_count', { n: c.count })}</div>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )
      ) : q.isLoading ? <GridSkeleton n={5} />
        : q.error ? <ErrorBox error={q.error} retry={() => void q.refetch()} />
        : q.data?.items.length ? <TileGrid tiles={q.data.items} />
        : (
          <div className="py-12 text-center">
            <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-surface-2 text-muted"><SearchX className="h-7 w-7" /></div>
            <p className="text-[15px] text-muted">{t('search_none', { q: qs })}</p>
          </div>
        )}
    </div>
  );
}
