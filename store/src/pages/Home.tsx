import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, ChevronDown, ShieldCheck, Wallet, Zap } from 'lucide-react';
import { api, type CatalogData, type Tile } from '../lib/api';
import { useBoot } from '../lib/boot';
import { SearchBox } from '../components/Layout';
import { TileGrid, TileRail, tileHref } from '../components/Tiles';
import { Cover, ErrorBox, GridSkeleton, SectionHead, Skeleton } from '../components/ui';
import { AddCard, EditPen, EditTools, useEditor } from '../lib/edit';

function HeroArt({ tiles }: { tiles: Tile[] }) {
  const pick = tiles.slice(0, 4);
  if (pick.length < 4) return null;
  return (
    <div className="relative hidden lg:block" aria-hidden>
      <div className="pointer-events-none absolute inset-[10%] rounded-full bg-accent/10 blur-3xl" />
      <div className="relative grid grid-cols-2 gap-4 ps-8">
        {pick.map((x, i) => (
          <Link key={x.id} to={tileHref(x)} tabIndex={-1}
            className={`overflow-hidden rounded-[18px] border border-line bg-surface shadow-lift transition duration-300 hover:-translate-y-1 hover:border-accent/40 ${i % 2 ? 'translate-y-8' : ''}`}>
            <div className="aspect-[16/10]"><Cover image={x.image} emoji={x.emoji} name={x.name} /></div>
            <div className="flex items-center justify-between gap-2 px-4 py-3">
              <div className="truncate text-sm font-semibold">{x.name}</div>
              <div className="shrink-0 font-display text-sm font-bold tabular-nums text-accent">{x.price_label}</div>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}

export function Home() {
  const { boot, t, lang } = useBoot();
  const ed = useEditor();
  const Arrow = lang === 'ar' ? ArrowLeft : ArrowRight;
  const q = useQuery({
    queryKey: ['catalog', lang, boot.market.slug, boot.user?.id ?? 0],
    queryFn: () => api<CatalogData>('/catalog'),
  });
  const d = q.data;

  return (
    <div className="space-y-12 sm:space-y-16">
      {/* hero */}
      <section className="grid grid-cols-1 items-center gap-8 lg:grid-cols-[1.1fr_1fr]">
        <div className="min-w-0">
          <span className="eyebrow"><span className="dot" />{boot.regions.length > 1 ? `${boot.market.name} · ${boot.market.currency}` : boot.brand.name}</span>
          <h1 className="mt-5 text-[2.6rem] font-bold leading-[1] sm:text-6xl lg:text-7xl">{boot.brand.tagline || t('home_title')}</h1>
          {ed && <EditPen className="mt-3" label={ed.tx('Edit the words', 'تعديل النص')} onClick={() => ed.open({ type: 'hero' })} />}
          <p className="mt-5 max-w-[52ch] text-base leading-relaxed text-muted sm:text-lg">{t('home_sub')}</p>
          <SearchBox big className="mt-7 max-w-lg" />
          {d && d.categories.length > 0 && (
            <div className="rail mt-4 sm:mx-0 sm:flex-wrap sm:px-0">
              {d.categories.map((c) => (
                <Link key={c.id} to={`/c/${c.id}`} className="inline-flex h-10 shrink-0 snap-start items-center gap-2 rounded-full border border-line pe-4 ps-1.5 text-sm font-medium text-muted transition hover:border-ink/50 hover:text-ink">
                  <span className="h-7 w-7 overflow-hidden rounded-full"><Cover image={c.image} emoji={c.emoji} name={c.name} size="sm" /></span>
                  {c.name}
                </Link>
              ))}
              {ed && (
                <button type="button" onClick={() => ed.open({ type: 'newSection' })}
                  className="edit-pop inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border border-dashed border-accent/50 px-4 text-sm font-bold text-accent">
                  + {ed.tx('New section', 'قسم جديد')}
                </button>
              )}
            </div>
          )}
        </div>
        {d ? <HeroArt tiles={d.featured.filter((x) => x.in_stock)} /> : <Skeleton className="hidden h-72 rounded-3xl lg:block" />}
      </section>

      {q.error && <ErrorBox error={q.error} retry={() => void q.refetch()} />}
      {q.isLoading && <GridSkeleton />}

      {d && (
        <>
          {d.featured.length > 0 || ed ? (
            <section>
              <SectionHead title={t('home_featured')} />
              <TileGrid tiles={d.featured.slice(0, 10)} add={{}} />
            </section>
          ) : <p className="text-muted">{t('home_empty')}</p>}

          {d.shelves.map((s) => (
            <section key={s.category.id}>
              <SectionHead title={s.category.name} sub={s.category.description || undefined}
                action={<Link to={`/c/${s.category.id}`} className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-accent hover:underline">{t('see_all')} <Arrow className="h-4 w-4" /></Link>} />
              <TileRail tiles={s.items} />
            </section>
          ))}

          {/* how it works */}
          <section className="rounded-[22px] border border-line bg-surface p-6 sm:p-10">
            <span className="eyebrow"><span className="dot" />{t('how_title')}</span>
            <ol className="mt-6 grid gap-8 sm:grid-cols-3">
              {([['how_1_t', 'how_1_d', <Wallet key="w" className="h-5 w-5" />], ['how_2_t', 'how_2_d', <Zap key="z" className="h-5 w-5" />], ['how_3_t', 'how_3_d', <ShieldCheck key="s" className="h-5 w-5" />]] as const).map(([tt, dd, icon], i) => (
                <li key={tt} className="flex gap-4">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-line bg-surface-2 text-accent">{icon}</span>
                  <div>
                    <div className="text-xs font-semibold tabular-nums text-accent">0{i + 1}</div>
                    <div className="font-display text-lg font-semibold">{t(tt)}</div>
                    <p className="mt-1 text-sm leading-relaxed text-muted">{t(dd)}</p>
                  </div>
                </li>
              ))}
            </ol>
            {d.pay_methods.length > 0 && (
              <div className="mt-8 border-t border-line pt-6">
                <div className="eyebrow mb-4"><span className="dot" />{t('pay_title')}</div>
                <div className="flex flex-wrap gap-2">
                  {d.pay_methods.map((m) => <span key={m} className="rounded-full border border-line px-4 py-2 text-sm font-medium">{m}</span>)}
                </div>
              </div>
            )}
          </section>

          {(d.faq.length > 0 || ed) && (
            <section className="mx-auto max-w-3xl">
              <span className="eyebrow mb-4"><span className="dot" />{t('faq_title')}</span>
              <div className="border-t border-line">
                {d.faq.map((f, i) => (
                  <div key={f.q} className="relative">
                  {ed && <EditTools className="!top-3 !end-0" onEdit={() => ed.open({ type: 'faq', index: i })} onDelete={() => ed.open({ type: 'removeFaq', index: i, q: f.q })} />}
                  <details className="group border-b border-line">
                    <summary className={`flex min-h-[60px] cursor-pointer list-none items-center justify-between gap-4 py-4 font-display text-lg font-semibold [&::-webkit-details-marker]:hidden ${ed ? 'pe-24' : ''}`}>
                      {f.q}
                      <ChevronDown className="h-5 w-5 shrink-0 text-muted transition group-open:rotate-180" />
                    </summary>
                    <p className="whitespace-pre-line pb-5 text-[15px] leading-relaxed text-muted">{f.a}</p>
                  </details>
                  </div>
                ))}
                {ed && <AddCard className="mt-4 !min-h-[88px] w-full" label={ed.tx('New question', 'سؤال جديد')} onClick={() => ed.open({ type: 'faq' })} />}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
