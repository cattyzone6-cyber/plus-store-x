import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ShieldCheck, Wallet, Zap } from 'lucide-react';
import { api, type Category, type Tile } from '../lib/api';
import { useBoot } from '../lib/boot';
import { TileGrid } from '../components/Tiles';
import { Art, ErrorBox, PageLoading, SectionTitle } from '../components/ui';

export function Home() {
  const { boot, t, lang } = useBoot();
  const q = useQuery({
    queryKey: ['catalog', lang, boot.market.slug],
    queryFn: () => api<{ categories: (Category & { count: number })[]; featured: Tile[] }>('/catalog'),
  });

  return (
    <div className="space-y-10">
      <section className="relative overflow-hidden rounded-4xl bg-accent px-6 py-10 text-white sm:px-10 sm:py-14">
        <div className="pointer-events-none absolute -end-16 -top-20 h-72 w-72 rounded-full bg-white/15 blur-2xl" />
        <div className="pointer-events-none absolute -bottom-24 end-24 h-56 w-56 rounded-full bg-black/10 blur-2xl" />
        <div className="relative max-w-xl">
          <h1 className="text-2xl font-extrabold leading-tight tracking-tight sm:text-4xl">{boot.brand.tagline || t('home_title')}</h1>
          <p className="mt-3 text-sm text-white/85 sm:text-base">{t('home_sub')}</p>
          <div className="mt-6 flex flex-wrap gap-2 text-xs font-semibold">
            <span className="chip bg-white/15"><Zap className="h-3.5 w-3.5" /> {t('instant')}</span>
            <span className="chip bg-white/15"><ShieldCheck className="h-3.5 w-3.5" /> {t('home_warranty')}</span>
            <span className="chip bg-white/15"><Wallet className="h-3.5 w-3.5" /> {boot.market.currency}</span>
          </div>
        </div>
      </section>

      {q.isLoading && <PageLoading />}
      {q.error && <ErrorBox error={q.error} retry={() => void q.refetch()} />}

      {q.data && (
        <>
          {q.data.categories.length > 0 && (
            <section>
              <SectionTitle>{t('home_categories')}</SectionTitle>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {q.data.categories.map((c) => (
                  <Link key={c.id} to={`/c/${c.id}`} className="panel group flex items-center gap-3 p-3 transition hover:border-accent/40">
                    <div className="h-12 w-12 shrink-0 overflow-hidden rounded-2xl">
                      <Art image={c.image} emoji={c.emoji} name={c.name} />
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold group-hover:text-accent">{c.name}</div>
                      <div className="text-xs muted">{c.count}</div>
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          )}
          <section>
            <SectionTitle>{t('home_featured')}</SectionTitle>
            {q.data.featured.length ? <TileGrid tiles={q.data.featured} /> : <p className="muted">{t('home_empty')}</p>}
          </section>
        </>
      )}
    </div>
  );
}
