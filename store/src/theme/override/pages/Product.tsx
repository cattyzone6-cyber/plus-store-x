/* Plus Store X product page: his header card and package list, on the store's own checkout (BuyPanel). */
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Check, Clock, ShieldCheck, Zap } from 'lucide-react';
import { api, type Category, type Group, type Pack } from '@base/lib/api';
import { useBoot } from '@base/lib/boot';
import { ErrorBox } from '@base/components/ui';
import { deliveryLabel } from '@base/lib/delivery';
import { packLabel } from '@base/lib/packName';
import { BackLink } from '@base/pages/Category';
import { BuyPanel, ProductSkeleton } from '@base/pages/Product';
import { useTx } from '../components/Layout';
import { BrandBox } from '../components/Tiles';
import { ProductEditButtons } from '@base/lib/edit';

export function GroupPage() {
  const { id = '' } = useParams();
  const { boot, lang } = useBoot();
  const q = useQuery({
    queryKey: ['group', id, lang, boot.market.slug, boot.user?.id ?? 0],
    queryFn: () => api<{ group: Group; category: Category | null }>(`/groups/${encodeURIComponent(id)}`),
  });
  if (q.isLoading) return <ProductSkeleton />;
  if (q.error || !q.data) return <ErrorBox error={q.error} retry={() => void q.refetch()} />;
  const { group, category } = q.data;
  return <ProductView title={group.name} description={group.description} image={group.image} emoji={group.emoji} packs={group.packs} category={category} edit={{ kind: 'group', id: group.id }} />;
}

export function ProductPage() {
  const { id = '' } = useParams();
  const { boot, lang } = useBoot();
  const q = useQuery({
    queryKey: ['product', id, lang, boot.market.slug, boot.user?.id ?? 0],
    queryFn: () => api<{ product: Pack; category: Category | null }>(`/products/${encodeURIComponent(id)}`),
  });
  if (q.isLoading) return <ProductSkeleton />;
  if (q.error || !q.data) return <ErrorBox error={q.error} retry={() => void q.refetch()} />;
  const { product, category } = q.data;
  return <ProductView title={product.name} description="" image={product.image} emoji={product.emoji} packs={[product]} category={category} edit={{ kind: 'pack', id: product.id }} />;
}

/** Description lines starting with "-" or "•" show as his gold-check feature list. */
function splitText(text: string) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const isItem = (l: string) => /^[-•*✓✔]\s*/.test(l);
  return { intro: lines.filter((l) => !isItem(l)).join('\n'), features: lines.filter(isItem).map((l) => l.replace(/^[-•*✓✔]\s*/, '')) };
}

function ProductView({ title, description, image, emoji, packs, category, edit }: {
  title: string; description: string; image: string | null; emoji: string | null; packs: Pack[]; category: Category | null;
  edit: { kind: 'group' | 'pack'; id: string };
}) {
  const { t, lang } = useBoot();
  const tx = useTx();
  const firstLive = packs.find((p) => !p.sold_out) ?? packs[0];
  const [selId, setSelId] = useState(firstLive?.id);
  const sel = packs.find((p) => p.id === selId) ?? firstLive;
  const multi = packs.length > 1;
  const from = packs.filter((p) => !p.sold_out && p.price != null).sort((a, b) => (a.price ?? 0) - (b.price ?? 0))[0] ?? firstLive;
  const text = [description, sel?.description].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join('\n');
  const { intro, features } = splitText(text);

  return (
    <div className="pb-6">
      <BackLink to={category ? `/c/${category.id}` : '/search'} label={category?.name ?? t('back')} />

      {/* header */}
      <header className="anim-up card-surface relative overflow-hidden rounded-3xl px-5 py-6 md:px-8 md:py-8">
        <div className="pointer-events-none absolute -top-20 start-[-4rem] h-52 w-52 rounded-full bg-accent/20 blur-3xl" />
        <div className="relative flex items-start gap-4">
          <BrandBox image={sel?.image ?? image} emoji={sel?.emoji ?? emoji} name={title} size="lg" />
          <div className="min-w-0 flex-1">
            {category && <p className="text-[11px] font-bold tracking-[0.12em] text-accent/75">{category.name}</p>}
            <h1 className="font-en mt-1 text-2xl font-black leading-tight text-white md:text-3xl">{title}</h1>
            <ProductEditButtons kind={edit.kind} id={edit.id} name={title} className="mt-2.5" />
          </div>
        </div>
        {intro && <p className="relative mt-4 whitespace-pre-line text-[14px] leading-relaxed text-white/70">{intro}</p>}
        <div className="relative mt-4 flex flex-wrap items-center gap-2">
          {from?.price_label && (
            <span className="font-en rounded-full border border-accent/30 bg-accent/10 px-3 py-1 text-[12.5px] font-bold text-accent">
              {multi ? `${t('from')} ${from.price_label}` : from.price_label}
            </span>
          )}
          {multi && <span className="rounded-full border border-white/12 px-3 py-1 text-[12px] text-white/65">{tx(`${packs.length} packages`, `${packs.length} باقات متاحة`)}</span>}
          {sel && sel.warranty_days > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full border border-white/12 px-3 py-1 text-[12px] text-white/65">
              <ShieldCheck size={12} className="text-accent" /> {t('warranty_days', { n: sel.warranty_days })}
            </span>
          )}
          <span className="inline-flex items-center gap-1 rounded-full border border-white/12 px-3 py-1 text-[12px] text-white/65">
            {sel?.manual ? <Clock size={12} className="text-accent" /> : <Zap size={12} className="text-accent" />} {deliveryLabel(t, lang, sel)}
          </span>
        </div>
      </header>

      <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-[1.1fr_1fr] lg:items-start">
        <div className="space-y-3">
          {/* packages */}
          {multi && (
            <section className="anim-up card-surface rounded-3xl p-5" style={{ animationDelay: '60ms' }}>
              <p className="font-en text-[10px] tracking-[0.22em] text-white/45">PACKAGES</p>
              <h2 className="mt-1 text-lg font-bold text-white">{tx('Choose a package', 'اختر الباقة')}</h2>
              <div className="mt-3 space-y-2.5">
                {packs.map((p) => {
                  const active = p.id === sel?.id;
                  return (
                    <button key={p.id} type="button" disabled={p.sold_out} onClick={() => setSelId(p.id)} aria-pressed={active}
                      className={`flex w-full items-center gap-3 rounded-2xl border px-4 py-3.5 text-start transition disabled:cursor-not-allowed disabled:opacity-45 ${
                        active ? 'border-accent/60 bg-accent/[.08]' : 'border-white/10 bg-white/[.02] hover:border-accent/30'}`}>
                      <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border transition ${active ? 'border-accent bg-accent text-accent-fg' : 'border-white/25'}`}>
                        {active && <Check size={12} strokeWidth={3.5} />}
                      </span>
                      <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[14px] font-bold text-white">
                        <Clock size={14} className="shrink-0 text-accent/70" />
                        <span className="min-w-0 break-words leading-snug">{packLabel(p.name, title)}</span>
                        {p.sold_out && <span className="shrink-0 text-[11.5px] font-normal text-white/50">· {t('sold_out')}</span>}
                      </span>
                      <span className="shrink-0 text-end">
                        <span className="font-en gold-text block text-[20px] font-black leading-none">{p.price_label}</span>
                        {!p.sold_out && p.original_label && <s className="font-en text-[11px] text-white/40">{p.original_label}</s>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {features.length > 0 && (
            <section className="anim-up card-surface rounded-3xl p-5" style={{ animationDelay: '110ms' }}>
              <p className="font-en text-[10px] tracking-[0.22em] text-white/45">FEATURES</p>
              <h2 className="mt-1 text-lg font-bold text-white">{tx('What you get', 'مميزات الاشتراك')}</h2>
              <ul className="mt-3 space-y-2">
                {features.map((f) => (
                  <li key={f} className="flex items-start gap-2.5">
                    <span className="mt-[3px] grid h-4 w-4 shrink-0 place-items-center rounded-full border border-accent/30 text-accent"><Check size={10} strokeWidth={3} /></span>
                    <span className="text-[13.5px] leading-relaxed text-white/80">{f}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        {/* checkout: the store's own (wallet, inputs, quantity, promo, review) */}
        <div className="lg:sticky lg:top-24 lg:self-start [&>div:first-child]:mt-0">
          {sel && <BuyPanel key={sel.id} pack={sel} title={title} />}
        </div>
      </div>
    </div>
  );
}
