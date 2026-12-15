/* Plus Store X "Subscriptions" page: every section with chips to filter, and search on top. */
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, SearchX } from 'lucide-react';
import { api, type CatalogData, type Tile } from '@base/lib/api';
import { useBoot } from '@base/lib/boot';
import { Cover, ErrorBox, GridSkeleton } from '@base/components/ui';
import { SearchBox, useTx } from '../components/Layout';
import { TileGrid } from '../components/Tiles';

export function SearchPage() {
  const [params] = useSearchParams();
  const qs = (params.get('q') ?? '').trim();
  const { boot, t, lang } = useBoot();
  const tx = useTx();
  const Arrow = lang === 'ar' ? ArrowLeft : ArrowRight;
  const [only, setOnly] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['search', qs, lang, boot.market.slug],
    queryFn: () => api<{ items: Tile[] }>(`/search?q=${encodeURIComponent(qs)}`),
    enabled: qs.length >= 2,
    placeholderData: keepPreviousData,
  });
  const cat = useQuery({ queryKey: ['catalog', lang, boot.market.slug, boot.user?.id ?? 0], queryFn: () => api<CatalogData>('/catalog') });
  const shelves = (cat.data?.shelves ?? []).filter((s) => !only || s.category.id === only);
  const total = cat.data ? cat.data.categories.reduce((n, c) => n + c.count, 0) : 0;
  const chip = (active: boolean) => `inline-flex h-9 shrink-0 items-center gap-2 rounded-full border px-3.5 text-[13px] font-bold transition ${
    active ? 'border-accent/50 bg-accent/15 text-accent' : 'border-white/12 text-white/65 hover:border-accent/30 hover:text-white'}`;

  return (
    <div className="space-y-7">
      <header>
        <p className="font-en text-[10px] tracking-[0.22em] text-accent/70">DIGITAL SUBSCRIPTIONS</p>
        <h1 className="mt-1 text-3xl font-bold text-white sm:text-4xl">{tx('Digital subscriptions', 'الاشتراكات الرقمية')}</h1>
        <p className="mt-2 max-w-2xl text-[14px] leading-relaxed text-white/60">
          {tx('Pick the plan that suits you and order in one tap: it is paid from your wallet and delivered to your order page.',
            'اختر الباقة التي تناسبك واطلب بضغطة: تُدفع من محفظتك وتصلك في صفحة الطلب.')}
        </p>
      </header>

      <SearchBox big />

      {qs.length >= 2 ? (
        q.isLoading ? <GridSkeleton n={6} />
          : q.error ? <ErrorBox error={q.error} retry={() => void q.refetch()} />
          : q.data?.items.length ? <TileGrid tiles={q.data.items} />
          : (
            <div className="card-surface rounded-3xl py-12 text-center">
              <SearchX className="mx-auto mb-3 h-8 w-8 text-accent/70" />
              <p className="text-[15px] text-white/65">{t('search_none', { q: qs })}</p>
            </div>
          )
      ) : (
        <>
          {cat.error && <ErrorBox error={cat.error} retry={() => void cat.refetch()} />}
          {cat.isLoading && <GridSkeleton n={6} />}
          {cat.data && (
            <>
              <div className="rail sm:mx-0 sm:flex-wrap sm:px-0">
                <button type="button" className={chip(!only)} onClick={() => setOnly(null)}>
                  {tx('All', 'الكل')} <span className="font-en rounded-full bg-white/10 px-1.5 text-[11px]">{total}</span>
                </button>
                {cat.data.categories.map((c) => (
                  <button key={c.id} type="button" className={chip(only === c.id)} onClick={() => setOnly(only === c.id ? null : c.id)}>
                    <span className="h-5 w-5 overflow-hidden rounded-full"><Cover image={c.image} emoji={c.emoji} name={c.name} size="sm" /></span>
                    {c.name} <span className="font-en rounded-full bg-white/10 px-1.5 text-[11px]">{c.count}</span>
                  </button>
                ))}
              </div>

              {shelves.map((s) => (
                <section key={s.category.id} className="space-y-4">
                  <div className="flex items-end justify-between gap-4">
                    <div>
                      <h2 className="text-xl font-bold text-white sm:text-2xl">{s.category.name}</h2>
                      {s.category.description && <p className="mt-1 text-[13px] text-white/55">{s.category.description}</p>}
                    </div>
                    {s.category.count > s.items.length && (
                      <Link to={`/c/${s.category.id}`} className="inline-flex shrink-0 items-center gap-1 text-[13px] font-bold text-accent hover:opacity-80">
                        {t('see_all')} <Arrow size={15} />
                      </Link>
                    )}
                  </div>
                  <TileGrid tiles={s.items} />
                </section>
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}
