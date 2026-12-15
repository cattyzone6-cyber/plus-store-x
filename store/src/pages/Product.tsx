import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Minus, Plus, Send, ShieldCheck, Tag, Zap } from 'lucide-react';
import { api, newKey, type Category, type Group, type Order, type Pack } from '../lib/api';
import { useBoot } from '../lib/boot';
import { qtyDiscount } from '../lib/money';
import { Art, ErrorBox, Notice, PageLoading, Spinner, errorText } from '../components/ui';
import { BackLink } from './Category';

export function GroupPage() {
  const { id = '' } = useParams();
  const { boot, lang } = useBoot();
  const q = useQuery({
    queryKey: ['group', id, lang, boot.market.slug, boot.user?.id ?? 0],
    queryFn: () => api<{ group: Group; category: Category | null }>(`/groups/${encodeURIComponent(id)}`),
  });
  if (q.isLoading) return <PageLoading />;
  if (q.error || !q.data) return <ErrorBox error={q.error} retry={() => void q.refetch()} />;
  const { group, category } = q.data;
  return <ProductView title={group.name} description={group.description} image={group.image} emoji={group.emoji} packs={group.packs} category={category} />;
}

export function ProductPage() {
  const { id = '' } = useParams();
  const { boot, lang } = useBoot();
  const q = useQuery({
    queryKey: ['product', id, lang, boot.market.slug, boot.user?.id ?? 0],
    queryFn: () => api<{ product: Pack; category: Category | null }>(`/products/${encodeURIComponent(id)}`),
  });
  if (q.isLoading) return <PageLoading />;
  if (q.error || !q.data) return <ErrorBox error={q.error} retry={() => void q.refetch()} />;
  const { product, category } = q.data;
  return <ProductView title={product.name} description="" image={product.image} emoji={product.emoji} packs={[product]} category={category} />;
}

function ProductView({ title, description, image, emoji, packs, category }: {
  title: string; description: string; image: string | null; emoji: string | null; packs: Pack[]; category: Category | null;
}) {
  const { t } = useBoot();
  const firstLive = packs.find((p) => !p.sold_out) ?? packs[0];
  const [selId, setSelId] = useState(firstLive?.id);
  const sel = packs.find((p) => p.id === selId) ?? firstLive;
  const text = [description, sel?.description].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join('\n\n');

  return (
    <div>
      <BackLink to={category ? `/c/${category.id}` : '/'} label={category?.name ?? t('back')} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-10">
        <div className="space-y-4">
          <div className="panel aspect-[4/3] overflow-hidden"><Art image={sel?.image ?? image} emoji={sel?.emoji ?? emoji} name={title} /></div>
          {text && <div className="panel whitespace-pre-line p-5 text-sm leading-relaxed">{text}</div>}
        </div>
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">{title}</h1>
          {sel && (
            <div className="mt-3 flex flex-wrap gap-2">
              <span className="chip bg-accent/10 text-accent"><Zap className="h-3.5 w-3.5" /> {t('instant')}</span>
              <span className="chip bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                <ShieldCheck className="h-3.5 w-3.5" /> {sel.warranty_days > 0 ? t('warranty_days', { n: sel.warranty_days }) : t('no_warranty')}
              </span>
            </div>
          )}
          {packs.length > 1 && (
            <div className="mt-6">
              <div className="mb-2 text-sm font-semibold">{t('choose_option')}</div>
              <div className="grid gap-2 sm:grid-cols-2">
                {packs.map((p) => {
                  const active = p.id === sel?.id;
                  return (
                    <button key={p.id} type="button" disabled={p.sold_out} onClick={() => setSelId(p.id)}
                      className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-start transition disabled:opacity-45 ${
                        active ? 'border-accent bg-accent/5 ring-4 ring-accent/10' : 'border-line bg-card hover:border-accent/40 dark:border-line-dark dark:bg-card-dark'}`}>
                      <span className="text-sm font-medium">{p.name}</span>
                      <span className="shrink-0 text-end">
                        <span className="block text-sm font-bold text-accent">{p.sold_out ? t('sold_out') : p.price_label}</span>
                        {!p.sold_out && p.original_label && <s className="block text-[11px] muted">{p.original_label}</s>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {sel && <BuyPanel key={sel.id} pack={sel} />}
        </div>
      </div>
    </div>
  );
}

function BuyPanel({ pack }: { pack: Pack }) {
  const { boot, t, money } = useBoot();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [qty, setQty] = useState(pack.qty.fixed ?? pack.qty.min);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [promoOpen, setPromoOpen] = useState(false);
  const [promo, setPromo] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const key = useRef(newKey());

  // a new attempt (different choice) gets a new idempotency key
  useEffect(() => {
    key.current = newKey();
  }, [qty, inputs, promo]);

  const pct = qtyDiscount(pack.qty_discounts, qty);
  const estimate = pack.price != null ? Math.round(pack.price * qty * (1 - pct / 100) * 100) / 100 : null;
  const fixed = pack.qty.fixed != null;
  const clamp = (n: number) => Math.min(pack.qty.max, Math.max(pack.qty.min, Math.floor(n) || pack.qty.min));
  const tiers = useMemo(() => [...pack.qty_discounts].sort((a, b) => a.min_qty - b.min_qty), [pack.qty_discounts]);
  const lowStock = pack.stock != null && pack.stock > 0 && pack.stock <= 5;

  const buy = async () => {
    setErr('');
    for (const f of pack.inputs) {
      const v = (inputs[f.key] ?? '').trim();
      const need = f.per_unit ? qty : 1;
      const lines = v.split('\n').map((x) => x.trim()).filter(Boolean);
      if (lines.length < need) {
        setErr(`${f.label}: ${t('required')}`);
        return;
      }
    }
    setBusy(true);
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
      nav(`/orders/${r.order.code}`);
    } catch (e) {
      setErr(errorText(e, t));
      setBusy(false);
    }
  };

  return (
    <div className="panel mt-6 space-y-5 p-5">
      <div className="flex items-end justify-between gap-3">
        <div>
          <div className="text-xs font-medium uppercase tracking-wide muted">{t('total')}</div>
          <div className="text-3xl font-extrabold tracking-tight text-accent">{estimate != null ? money(estimate) : '—'}</div>
          {pack.original_label && qty === 1 && <s className="text-sm muted">{pack.original_label}</s>}
        </div>
        <div className="text-end text-xs">
          {pack.sold_out ? <span className="chip bg-zinc-900/80 text-white">{t('sold_out')}</span>
            : lowStock ? <span className="chip bg-amber-500/15 text-amber-700 dark:text-amber-300">{t('only_left', { n: pack.stock! })}</span>
            : <span className="chip bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">{t('in_stock')}</span>}
        </div>
      </div>

      {!fixed && pack.qty.max > 1 && (
        <div>
          <div className="mb-2 text-sm font-semibold">{t('quantity')}</div>
          <div className="flex items-center gap-2">
            <button type="button" className="btn-ghost h-11 w-11 p-0" onClick={() => setQty(clamp(qty - 1))} disabled={qty <= pack.qty.min} aria-label="−"><Minus className="h-4 w-4" /></button>
            <input inputMode="numeric" className="field h-11 w-20 text-center" value={qty} onChange={(e) => setQty(clamp(Number(e.target.value)))} />
            <button type="button" className="btn-ghost h-11 w-11 p-0" onClick={() => setQty(clamp(qty + 1))} disabled={qty >= pack.qty.max} aria-label="+"><Plus className="h-4 w-4" /></button>
            {pct > 0 && <span className="chip bg-rose-500/10 text-rose-600">−{pct}%</span>}
          </div>
          {tiers.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {tiers.map((d) => (
                <button key={d.min_qty} type="button" onClick={() => setQty(clamp(d.min_qty))}
                  className={`chip ${qty >= d.min_qty ? 'bg-rose-500/10 text-rose-600' : 'bg-zinc-100 text-zinc-600 dark:bg-white/5 dark:text-zinc-300'}`}>
                  {t('qty_discount', { n: d.min_qty, p: d.percent })}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {pack.inputs.map((f) => (
        <label key={f.key} className="block">
          <span className="mb-2 block text-sm font-semibold">{f.label}</span>
          {f.options ? (
            <select className="field" value={inputs[f.key] ?? ''} onChange={(e) => setInputs({ ...inputs, [f.key]: e.target.value })}>
              <option value="" disabled>—</option>
              {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          ) : f.per_unit && qty > 1 ? (
            <>
              <textarea rows={Math.min(8, qty + 1)} className="field font-mono" value={inputs[f.key] ?? ''} onChange={(e) => setInputs({ ...inputs, [f.key]: e.target.value })} />
              <span className="mt-1 block text-xs muted">{t('per_unit_hint', { n: qty })}</span>
            </>
          ) : (
            <input className="field" dir="auto" value={inputs[f.key] ?? ''} onChange={(e) => setInputs({ ...inputs, [f.key]: e.target.value })} />
          )}
        </label>
      ))}

      {promoOpen ? (
        <label className="block">
          <span className="mb-2 block text-sm font-semibold">{t('promo')}</span>
          <input className="field uppercase" dir="ltr" value={promo} onChange={(e) => setPromo(e.target.value)} maxLength={40} />
        </label>
      ) : (
        <button type="button" className="inline-flex items-center gap-1.5 text-sm font-medium text-accent" onClick={() => setPromoOpen(true)}>
          <Tag className="h-4 w-4" /> {t('promo_add')}
        </button>
      )}

      {err && <Notice tone="bad">{err}</Notice>}

      {boot.user ? (
        <button className="btn-primary w-full py-4 text-base" onClick={buy} disabled={busy || pack.sold_out || boot.maintenance}>
          {busy ? <><Spinner className="h-5 w-5 border-white/30 border-t-white" /> {t('buying')}</> : t('buy_now')}
        </button>
      ) : (
        <Link to={`/login?next=${encodeURIComponent(location.pathname)}`} className="btn-primary w-full py-4 text-base">
          <Send className="h-5 w-5" /> {t('buy_sign_in')}
        </Link>
      )}
      {boot.user && <p className="text-center text-xs muted">{t('nav_wallet')}: {boot.user.balance_label}</p>}
    </div>
  );
}
