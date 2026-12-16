import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Clock, Headphones, Minus, Plus, Send, ShieldCheck, Tag, Wallet, Zap } from 'lucide-react';
import { deliveryLabel, deliveryText } from '../lib/delivery';
import { packLabel } from '../lib/packName';
import { api, newKey, type Category, type Group, type Order, type Pack } from '../lib/api';
import { useBoot } from '../lib/boot';
import { qtyDiscount } from '../lib/money';
import { Cover, ErrorBox, Notice, Sheet, Skeleton, Spinner, errorText } from '../components/ui';
import { BackLink } from './Category';
import { ProductEditButtons } from '../lib/edit';

export function ProductSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1fr_1.05fr]">
      <Skeleton className="aspect-[5/4] rounded-3xl" />
      <div className="space-y-4">
        <Skeleton className="h-9 w-2/3" />
        <Skeleton className="h-6 w-1/3" />
        <Skeleton className="h-40 rounded-2xl" />
        <Skeleton className="h-56 rounded-2xl" />
      </div>
    </div>
  );
}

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

function ProductView({ title, description, image, emoji, packs, category, edit }: {
  title: string; description: string; image: string | null; emoji: string | null; packs: Pack[]; category: Category | null;
  edit: { kind: 'group' | 'pack'; id: string };
}) {
  const { t, lang } = useBoot();
  const firstLive = packs.find((p) => !p.sold_out) ?? packs[0];
  const [selId, setSelId] = useState(firstLive?.id);
  const sel = packs.find((p) => p.id === selId) ?? firstLive;
  const text = [description, sel?.description].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join('\n\n');

  return (
    <div>
      <BackLink to={category ? `/c/${category.id}` : '/'} label={category?.name ?? t('back')} />
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1fr_1.05fr] lg:gap-12">
        {/* picture + details */}
        <div className="min-w-0 space-y-5 lg:sticky lg:top-24 lg:self-start">
          <div className="aspect-[5/4] overflow-hidden rounded-[22px] border border-line">
            <Cover image={sel?.image ?? image} emoji={sel?.emoji ?? emoji} name={title} size="lg" />
          </div>
          <div className="hidden lg:block"><Details text={text} pack={sel} /></div>
        </div>

        {/* choose + buy */}
        <div className="min-w-0">
          <h1 className="text-[2rem] font-bold leading-[1.05] sm:text-5xl">{title}</h1>
          <ProductEditButtons kind={edit.kind} id={edit.id} name={title} className="mt-3" />
          {sel && (
            <div className="mt-3 flex flex-wrap gap-2">
              <span className="chip border border-line text-ink">{sel.manual ? <Clock className="h-3.5 w-3.5 text-accent" /> : <Zap className="h-3.5 w-3.5 text-accent" />} {deliveryLabel(t, lang, sel)}</span>
              <span className="chip border border-line text-ink">
                <ShieldCheck className="h-3.5 w-3.5 text-accent" /> {sel.warranty_days > 0 ? t('warranty_days', { n: sel.warranty_days }) : t('no_warranty')}
              </span>
            </div>
          )}

          {packs.length > 1 && (
            <fieldset className="mt-7">
              <legend className="label">{t('choose_option')}</legend>
              <div className="space-y-2.5">
                {packs.map((p) => {
                  const active = p.id === sel?.id;
                  return (
                    <button key={p.id} type="button" disabled={p.sold_out} onClick={() => setSelId(p.id)} aria-pressed={active}
                      className={`flex w-full items-center gap-3.5 rounded-2xl border-2 bg-surface px-4 py-3.5 text-start transition disabled:cursor-not-allowed disabled:opacity-50 ${
                        active ? 'border-accent bg-accent/[.05]' : 'border-line hover:border-ink/30'}`}>
                      <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 transition ${active ? 'border-accent bg-accent text-accent-fg' : 'border-line'}`}>
                        {active && <Check className="h-3 w-3" strokeWidth={3.5} />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-[15px] font-semibold">{packLabel(p.name, title)}</span>
                        {p.sold_out ? <span className="text-xs font-medium text-muted">{t('sold_out')}</span>
                          : p.sale_percent > 0 ? <span className="text-xs font-semibold text-rose-600">{t('you_save', { p: Math.round(p.sale_percent) })}</span>
                          : p.stock != null && p.stock <= 5 ? <span className="text-xs font-medium text-amber-600">{t('only_left', { n: p.stock })}</span> : null}
                      </span>
                      <span className="shrink-0 text-end">
                        <span className="block font-display text-lg font-bold tabular-nums">{p.price_label}</span>
                        {!p.sold_out && p.original_label && <s className="block text-xs tabular-nums text-muted">{p.original_label}</s>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          )}

          {sel && <BuyPanel key={sel.id} pack={sel} title={title} />}
          <div className="mt-8 lg:hidden"><Details text={text} pack={sel} /></div>
        </div>
      </div>
    </div>
  );
}

export function Details({ text, pack }: { text: string; pack: Pack | undefined }) {
  const { t, lang } = useBoot();
  const rows = [
    { icon: pack?.manual ? <Clock className="h-5 w-5" /> : <Zap className="h-5 w-5" />, title: deliveryLabel(t, lang, pack), text: deliveryText(t, pack) },
    { icon: <ShieldCheck className="h-5 w-5" />, title: pack && pack.warranty_days > 0 ? t('warranty_days', { n: pack.warranty_days }) : t('no_warranty'),
      text: pack && pack.warranty_days > 0 ? t('delivery_warranty_d', { n: pack.warranty_days }) : t('delivery_nowarranty_d') },
    { icon: <Headphones className="h-5 w-5" />, title: t('trust_support'), text: t('delivery_support_d') },
  ];
  return (
    <div className="space-y-5">
      {text && (
        <section>
          <h2 className="eyebrow mb-3"><span className="dot" />{t('about')}</h2>
          <p className="whitespace-pre-line text-[15px] leading-relaxed">{text}</p>
        </section>
      )}
      <section className="rounded-[18px] border border-line bg-surface p-1">
        <h2 className="eyebrow px-4 pb-1 pt-3">{t('delivery_title')}</h2>
        {rows.map((r) => (
          <div key={r.title} className="flex gap-3.5 px-4 py-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-surface-2 text-accent">{r.icon}</span>
            <div>
              <div className="text-sm font-semibold">{r.title}</div>
              <div className="text-sm leading-relaxed text-muted">{r.text}</div>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}

export function BuyPanel({ pack, title }: { pack: Pack; title: string }) {
  const { boot, t, money } = useBoot();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [qty, setQty] = useState(pack.qty.fixed ?? pack.qty.min);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [promoOpen, setPromoOpen] = useState(false);
  const [promo, setPromo] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [review, setReview] = useState(false);
  const key = useRef(newKey());

  // a different choice is a new attempt: new idempotency key
  useEffect(() => {
    key.current = newKey();
  }, [qty, inputs, promo]);

  const pct = qtyDiscount(pack.qty_discounts, qty);
  const estimate = pack.price != null ? Math.round(pack.price * qty * (1 - pct / 100) * 100) / 100 : null;
  const fixed = pack.qty.fixed != null;
  const clamp = (n: number) => Math.min(pack.qty.max, Math.max(pack.qty.min, Math.floor(n) || pack.qty.min));
  const tiers = useMemo(() => [...pack.qty_discounts].sort((a, b) => a.min_qty - b.min_qty), [pack.qty_discounts]);
  const balance = boot.user?.balance ?? 0;
  const short = estimate != null ? Math.max(0, Math.round((estimate - balance) * 100) / 100) : 0;
  const canBuy = !pack.sold_out && !boot.maintenance;

  const validate = (): boolean => {
    for (const f of pack.inputs) {
      const need = f.per_unit ? qty : 1;
      const lines = (inputs[f.key] ?? '').split('\n').map((x) => x.trim()).filter(Boolean);
      if (lines.length < need) {
        setErr(`${f.label}: ${t('required')}`);
        document.getElementById(`in-${f.key}`)?.focus();
        return false;
      }
    }
    setErr('');
    return true;
  };

  const openReview = () => {
    if (!boot.user) {
      nav(`/login?next=${encodeURIComponent(location.pathname)}`);
      return;
    }
    if (validate()) setReview(true);
  };

  const place = async () => {
    setBusy(true);
    setErr('');
    try {
      const body: Record<string, unknown> = {
        product_id: pack.id,
        quantity: qty,
        key: key.current,
        inputs: Object.fromEntries(pack.inputs.map((f) => {
          const v = (inputs[f.key] ?? '').trim();
          return [f.key, f.per_unit ? v.split('\n').map((x) => x.trim()).filter(Boolean) : v];
        })),
      };
      if (promo.trim()) body.promo_code = promo.trim();
      const r = await api<{ order: Order }>('/orders', { body });
      await qc.invalidateQueries({ queryKey: ['boot'] });
      nav(r.order.status === 'pending_payment' && r.order.missing > 0 ? `/topup?order=${r.order.code}` : `/orders/${r.order.code}`);
    } catch (e) {
      setErr(errorText(e, t));
      setReview(false);
      setBusy(false);
    }
  };

  const cta = !boot.user ? <><Send className="h-5 w-5" /> {t('buy_sign_in')}</> : pack.sold_out ? t('sold_out') : t('buy_now');

  return (
    <>
      <div className="mt-7 space-y-6 rounded-[22px] border border-line bg-surface p-5 sm:p-6">
        {!fixed && pack.qty.max > 1 && (
          <div>
            <div className="label">{t('quantity')}</div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex items-center rounded-xl bg-surface-2 p-1">
                <button type="button" className="icon-btn h-10 w-10 hover:bg-surface" onClick={() => setQty(clamp(qty - 1))} disabled={qty <= pack.qty.min} aria-label="−"><Minus className="h-4 w-4" /></button>
                <input inputMode="numeric" aria-label={t('quantity')} className="w-12 bg-transparent text-center text-[15px] font-bold tabular-nums outline-none" value={qty} onChange={(e) => setQty(clamp(Number(e.target.value)))} />
                <button type="button" className="icon-btn h-10 w-10 hover:bg-surface" onClick={() => setQty(clamp(qty + 1))} disabled={qty >= pack.qty.max} aria-label="+"><Plus className="h-4 w-4" /></button>
              </div>
              {tiers.map((d) => (
                <button key={d.min_qty} type="button" onClick={() => setQty(clamp(d.min_qty))}
                  className={`chip h-8 transition ${qty >= d.min_qty ? 'bg-rose-500 text-white' : 'bg-rose-500/10 text-rose-600 hover:bg-rose-500/15'}`}>
                  {t('qty_discount', { n: d.min_qty, p: d.percent })}
                </button>
              ))}
            </div>
          </div>
        )}

        {pack.inputs.map((f) => (
          <div key={f.key}>
            <label htmlFor={`in-${f.key}`} className="label">{f.label}</label>
            {f.options ? (
              <select id={`in-${f.key}`} className="field" value={inputs[f.key] ?? ''} onChange={(e) => setInputs({ ...inputs, [f.key]: e.target.value })}>
                <option value="" disabled>—</option>
                {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : f.per_unit && qty > 1 ? (
              <>
                <textarea id={`in-${f.key}`} rows={Math.min(8, qty + 1)} dir="ltr" className="field font-mono text-sm" value={inputs[f.key] ?? ''} onChange={(e) => setInputs({ ...inputs, [f.key]: e.target.value })} />
                <span className="mt-1.5 block text-xs text-muted">{t('per_unit_hint', { n: qty })}</span>
              </>
            ) : (
              <input id={`in-${f.key}`} className="field" dir="ltr" autoComplete={f.key === 'email' ? 'email' : 'off'} inputMode={f.key === 'email' ? 'email' : undefined}
                value={inputs[f.key] ?? ''} onChange={(e) => setInputs({ ...inputs, [f.key]: e.target.value })} />
            )}
          </div>
        ))}

        {promoOpen ? (
          <div>
            <label htmlFor="promo" className="label">{t('promo')}</label>
            <input id="promo" className="field uppercase" dir="ltr" value={promo} onChange={(e) => setPromo(e.target.value)} maxLength={40} autoFocus />
          </div>
        ) : (
          <button type="button" className="inline-flex items-center gap-1.5 text-sm font-semibold text-accent hover:underline" onClick={() => setPromoOpen(true)}>
            <Tag className="h-4 w-4" /> {t('promo_add')}
          </button>
        )}

        {err && <Notice tone="bad">{err}</Notice>}

        <div className="hidden items-center justify-between gap-4 border-t border-line/70 pt-5 md:flex">
          <div>
            <div className="eyebrow">{t('total')}</div>
            <div className="font-display text-3xl font-bold tabular-nums">{estimate != null ? money(estimate) : '—'}</div>
          </div>
          <button className="btn-primary h-14 min-w-[12rem] rounded-2xl text-base" onClick={openReview} disabled={!canBuy}>{cta}</button>
        </div>
        {boot.user && <p className="hidden text-center text-xs text-muted md:block">{t('nav_wallet')}: <span className="font-semibold tabular-nums text-ink">{boot.user.balance_label}</span></p>}
      </div>

      {/* phones: price + buy always in reach */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-line/80 bg-surface/95 px-4 pb-[max(.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-xl md:hidden">
        <div className="mx-auto flex max-w-md items-center gap-4">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-muted">{t('total')}{qty > 1 ? ` · ×${qty}` : ''}</div>
            <div className="truncate font-display text-xl font-bold tabular-nums">{estimate != null ? money(estimate) : '—'}</div>
          </div>
          <button className="btn-primary h-12 flex-1 rounded-2xl text-[15px]" onClick={openReview} disabled={!canBuy}>{cta}</button>
        </div>
      </div>

      <Sheet open={review} onClose={() => !busy && setReview(false)} title={t('review_title')}>
        <div className="flex items-center gap-3.5 rounded-2xl bg-surface-2 p-3">
          <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl"><Cover image={pack.image} emoji={pack.emoji} name={title} size="sm" /></div>
          <div className="min-w-0">
            <div className="truncate font-semibold">{title}</div>
            <div className="text-sm text-muted">{packLabel(pack.name, title)}{qty > 1 ? ` · ×${qty}` : ''}</div>
          </div>
        </div>
        {pack.inputs.length > 0 && (
          <dl className="mt-3 space-y-1 px-1 text-sm">
            {pack.inputs.map((f) => (
              <div key={f.key} className="flex justify-between gap-4"><dt className="text-muted">{f.label}</dt><dd className="truncate font-medium" dir="ltr">{(inputs[f.key] ?? '').split('\n')[0]}</dd></div>
            ))}
          </dl>
        )}
        <dl className="mt-4 space-y-2.5 border-t border-line/70 pt-4 text-[15px]">
          <div className="flex justify-between"><dt className="text-muted">{t('total')}</dt><dd className="font-bold tabular-nums">{estimate != null ? money(estimate) : '—'}</dd></div>
          <div className="flex justify-between"><dt className="text-muted">{t('review_balance')}</dt><dd className="tabular-nums">{money(balance)}</dd></div>
          {short === 0 && estimate != null && <div className="flex justify-between"><dt className="text-muted">{t('review_after')}</dt><dd className="tabular-nums">{money(balance - estimate)}</dd></div>}
        </dl>
        {short > 0 && <div className="mt-4"><Notice tone="warn" icon={<Wallet className="h-4 w-4" />}>{t('review_short', { amount: money(short) })}</Notice></div>}
        <button className="btn-primary mt-5 h-14 w-full rounded-2xl text-base" onClick={place} disabled={busy}>
          {busy ? <Spinner /> : short > 0 ? t('review_place_topup') : t('review_pay', { amount: estimate != null ? money(estimate) : '' })}
        </button>
        {short === 0 && <p className="mt-3 text-center text-xs text-muted">{t('review_note')}</p>}
        {short > 0 && <Link to="/topup" className="btn-ghost mt-2 w-full">{t('account_topup')}</Link>}
      </Sheet>
    </>
  );
}
