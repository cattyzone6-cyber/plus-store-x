/* Plus Store X home: his centred gold hero, section tiles, "most popular" cards, FAQ. */
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, ChevronDown, MessageCircle } from 'lucide-react';
import { api, type CatalogData } from '@base/lib/api';
import { useBoot } from '@base/lib/boot';
import { Cover, ErrorBox, GridSkeleton } from '@base/components/ui';
import { AddCard, EditPen, EditTools, useEditor } from '@base/lib/edit';
import { BrandName, useTx } from '../components/Layout';
import { TileGrid } from '../components/Tiles';

function SectionTitle({ eyebrow, title, action }: { eyebrow: string; title: string; action?: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-end justify-between gap-4">
      <div>
        <p className="font-en text-[10px] tracking-[0.22em] text-white/45">{eyebrow}</p>
        <h2 className="mt-1 text-2xl font-bold text-white sm:text-[28px]">{title}</h2>
      </div>
      {action}
    </div>
  );
}

export function Home() {
  const { boot, t, lang } = useBoot();
  const tx = useTx();
  const ed = useEditor();
  const Arrow = lang === 'ar' ? ArrowLeft : ArrowRight;
  const q = useQuery({
    queryKey: ['catalog', lang, boot.market.slug, boot.user?.id ?? 0],
    queryFn: () => api<CatalogData>('/catalog'),
  });
  const d = q.data;
  const total = d ? d.categories.reduce((n, c) => n + c.count, 0) : 0;

  return (
    <div className="space-y-12 sm:space-y-14">
      {/* hero */}
      <section className="glow-radial relative -mx-4 -mt-5 px-4 pb-2 pt-8 text-center md:-mx-8 md:-mt-8 md:pt-14">
        <img src={boot.brand.logo} alt={boot.brand.name}
          className="anim-up mx-auto h-24 w-24 rounded-[26px] border border-accent/30 object-cover shadow-[0_20px_60px_-20px_rgb(212_175_55/.6)] sm:h-28 sm:w-28" />
        {boot.hero.title && <p className="mt-6 text-[12px] font-bold tracking-[0.12em] text-accent/80">{boot.hero.title}</p>}
        <h1 className="mt-2 text-[2.6rem] leading-none text-white sm:text-6xl"><BrandName /></h1>
        {boot.brand.tagline && <p className="mt-3 text-xl font-bold text-white/90 sm:text-2xl">{boot.brand.tagline}</p>}
        {boot.hero.subtitle && <p className="mx-auto mt-4 max-w-xl whitespace-pre-line text-[14.5px] leading-relaxed text-white/65">{boot.hero.subtitle}</p>}
        {ed && <EditPen className="mt-4" label={tx('Edit these words', 'تعديل النصوص')} onClick={() => ed.open({ type: 'hero' })} />}
        <div className="mx-auto mt-7 grid max-w-md gap-3">
          <Link to="/search" className="btn-primary h-14 rounded-2xl text-[15px]">{tx('Browse subscriptions', 'تصفح الاشتراكات')} <Arrow size={18} /></Link>
          {boot.brand.support && (
            <a href={boot.brand.support} target="_blank" rel="noreferrer" className="btn-secondary h-12 rounded-2xl text-[14px]"><MessageCircle size={17} /> {tx('Talk to us', 'تواصل معنا')}</a>
          )}
        </div>
        {boot.hero.features.length > 0 && (
          <div className="mx-auto mt-6 flex max-w-xl flex-wrap justify-center gap-x-5 gap-y-2 text-[12.5px] text-white/60">
            {boot.hero.features.map((f) => <span key={f.title} className="inline-flex items-center gap-1.5">{f.icon && <span aria-hidden>{f.icon}</span>} {f.title}</span>)}
          </div>
        )}
      </section>

      {q.error && <ErrorBox error={q.error} retry={() => void q.refetch()} />}
      {q.isLoading && <GridSkeleton />}

      {d && (
        <>
          {/* sections */}
          {(d.categories.length > 0 || ed) && (
            <section>
              <SectionTitle eyebrow="SECTIONS" title={tx('Sections', 'الأقسام')}
                action={<span className="text-[12.5px] text-white/50">{tx(`${total} products`, `${total} منتج`)}</span>} />
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {d.categories.map((c, i) => (
                  <Link key={c.id} to={`/c/${c.id}`} style={{ animationDelay: `${Math.min(i, 8) * 50}ms` }}
                    className="anim-up press card-surface relative flex flex-col rounded-3xl p-4 transition hover:-translate-y-0.5">
                    {ed && <EditTools onEdit={() => ed.open({ type: 'section', id: c.id })} onDelete={() => ed.open({ type: 'removeSection', id: c.id, name: c.name })} />}
                    <span className="grid h-11 w-11 place-items-center overflow-hidden rounded-xl border border-accent/30 bg-accent/[.08]">
                      <Cover image={c.image} name={c.name} size="sm" letter />
                    </span>
                    <span className="mt-4 text-[15px] font-bold leading-snug text-white">{c.name}</span>
                    <span className="mt-1 text-[11.5px] text-white/50">{t('items_count', { n: c.count })}</span>
                  </Link>
                ))}
                {ed && <AddCard label={tx('New section', 'قسم جديد')} onClick={() => ed.open({ type: 'newSection' })} />}
              </div>
            </section>
          )}

          {(d.featured.length > 0 || ed) && (
            <section>
              <SectionTitle eyebrow="FEATURED" title={tx('Most popular', 'الأكثر رواجاً')}
                action={<Link to="/search" className="inline-flex shrink-0 items-center gap-1 text-[13px] font-bold text-accent hover:opacity-80">{t('see_all')} <Arrow size={15} /></Link>} />
              <TileGrid tiles={d.featured.slice(0, 9)} add={{}} />
            </section>
          )}

          {d.pay_methods.length > 0 && (
            <section className="card-surface rounded-3xl p-5 sm:p-7">
              <p className="font-en text-[10px] tracking-[0.22em] text-white/45">PAYMENT</p>
              <h2 className="mt-1 text-xl font-bold text-white">{tx('Top up your wallet with', 'اشحن محفظتك عبر')}</h2>
              <div className="mt-4 flex flex-wrap gap-2">
                {d.pay_methods.map((m) => <span key={m} className="rounded-full border border-accent/25 bg-accent/[.06] px-4 py-2 text-[13px] font-bold text-white/85">{m}</span>)}
              </div>
            </section>
          )}

          {(d.faq.length > 0 || ed) && (
            <section className="mx-auto max-w-3xl">
              <SectionTitle eyebrow="FAQ" title={t('faq_title')} />
              <div className="space-y-2">
                {d.faq.map((f, i) => (
                  <div key={f.q} className="relative">
                  {ed && <EditTools className="!top-2.5" onEdit={() => ed.open({ type: 'faq', index: i })} onDelete={() => ed.open({ type: 'removeFaq', index: i, q: f.q })} />}
                  <details className="card-surface group rounded-2xl px-5">
                    <summary className={`flex min-h-[56px] cursor-pointer list-none items-center justify-between gap-4 py-3 text-[15px] font-bold text-white [&::-webkit-details-marker]:hidden ${ed ? 'pe-20' : ''}`}>
                      {f.q}
                      <ChevronDown className="h-5 w-5 shrink-0 text-accent transition group-open:rotate-180" />
                    </summary>
                    <p className="whitespace-pre-line pb-4 text-[14px] leading-relaxed text-white/65">{f.a}</p>
                  </details>
                  </div>
                ))}
                {ed && <AddCard className="!min-h-[88px] w-full" label={tx('New question', 'سؤال جديد')} onClick={() => ed.open({ type: 'faq' })} />}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
