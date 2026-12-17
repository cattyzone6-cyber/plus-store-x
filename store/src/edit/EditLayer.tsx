// The owner's live editor on the store site (lib/edit.tsx loads it only in an edit session):
// the floating edit bar and one sheet per action (product, new product, section, hero, question).
// Every change goes through the "My store" endpoints (src/http/admin/quick.ts) and shows at once.

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, ImagePlus, Images, Loader2, PackagePlus, Pencil, Plus, Search, Trash2, Truck, X } from 'lucide-react';
import { ApiError, type Boot, type CatalogData } from '../lib/api';
import { useBoot } from '../lib/boot';
import { editApi, useEditSession, type EditAction } from '../lib/edit';
import { Cover, Sheet, useToast } from '../components/ui';

interface QCat { id: string; name_en: string; name_ar: string | null; emoji: string | null; image_url: string | null; is_active: boolean }
interface QGroup { id: string; category_id: string | null; name_en: string; name_ar: string | null; emoji: string | null; image_url: string | null; is_active: boolean }
interface QPack {
  id: string; group_id: string | null; category_id: string | null; name_en: string; name_ar: string | null; image_url: string | null;
  is_active: boolean; here: boolean; manual: boolean; gone?: boolean; provider: string | null; stock: boolean;
  cost: number | null; price: number | null; set_price: number | null; available: number | null; sold_out: boolean; paused: boolean;
}
interface QData { categories: QCat[]; groups: QGroup[]; packs: QPack[] }
interface SiteText { tagline: string; title: string; subtitle: string; faq: { i: number; q: string; a: string }[] }

type Tx = (en: string, ar: string) => string;

function useTx(): Tx {
  const { lang } = useBoot();
  return (en, ar) => (lang === 'ar' ? ar : en);
}

const nameOf = (r: { name_en: string; name_ar: string | null }, lang: string) => (lang === 'ar' ? r.name_ar || r.name_en : r.name_en || r.name_ar || '');
const usd = (n: number | null | undefined) => (n == null ? '—' : `$${Number(n).toFixed(2).replace(/\.00$/, '')}`);

function errText(e: unknown, tx: Tx): string {
  if (e instanceof ApiError) {
    if (e.status === 401) return tx('Edit mode ended: open it again from the admin.', 'انتهى وضع التعديل، افتحه من جديد من لوحة الإدارة.');
    if (e.code === 'NETWORK') return tx('No connection, try again.', 'ما في اتصال، جرّب مرة تانية.');
    return e.message || e.code;
  }
  return tx('Something went wrong.', 'صار خطأ.');
}

/** Data of the edit sheets, and a refresh of every page after a change. */
function useStoreData() {
  const ed = useEditSession()!;
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['edit', 'quick', ed.session.market],
    queryFn: () => editApi<QData & { ok: true }>(`/quick?market=${encodeURIComponent(ed.session.market)}`),
    staleTime: 15_000,
  });
  const refresh = async () => {
    // products are read live; the boot (brand and hero lines) is updated by the hero sheet itself
    await qc.invalidateQueries({ predicate: (x) => x.queryKey[0] !== 'boot' });
  };
  return { q, refresh, market: ed.session.market };
}

// ─────────────────────────────────────────────────────────────────────────────
// Small parts
// ─────────────────────────────────────────────────────────────────────────────

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="label !mb-1.5">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}
      className={`relative h-7 w-12 shrink-0 rounded-full transition duration-200 ${on ? 'bg-accent' : 'bg-line'}`}>
      <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all duration-200 ${on ? 'start-6' : 'start-1'}`} />
    </button>
  );
}

function SaveRow({ busy, onSave, onCancel, label, error }: { busy: boolean; onSave: () => void; onCancel: () => void; label?: string; error?: string }) {
  const tx = useTx();
  return (
    <div className="sticky bottom-0 -mx-5 mt-5 border-t border-line bg-surface px-5 pt-4">
      {error && <p className="mb-3 animate-fade-in rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn-primary flex-1" disabled={busy} onClick={onSave}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} {label ?? tx('Save', 'حفظ')}
        </button>
        <button type="button" className="btn-outline" disabled={busy} onClick={onCancel}>{tx('Cancel', 'إلغاء')}</button>
      </div>
    </div>
  );
}

interface LibImage { url: string; name: string; used: number; from: 'upload' | 'store' | 'supplier' }

/** Every picture the store already has (uploads, products, sections, supplier items), to use again. */
function ImageLibraryGrid({ onPick }: { onPick: (url: string) => void }) {
  const tx = useTx();
  const [q, setQ] = useState('');
  const term = useDebounced(q.trim(), 250);
  const lib = useQuery({
    queryKey: ['edit', 'images', term],
    queryFn: () => editApi<{ items: LibImage[] }>(`/quick/images?q=${encodeURIComponent(term)}`),
    placeholderData: (prev) => prev,
    staleTime: 60_000,
  });
  const items = lib.data?.items ?? [];
  return (
    <div className="animate-fade-in rounded-2xl border border-line bg-surface-2/50 p-2.5">
      <div className="relative mb-2.5">
        <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <input className="field !py-2.5 ps-9 text-sm" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tx('Search by product name', 'ابحث باسم المنتج')} />
        {lib.isFetching && <Loader2 className="absolute end-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-accent" />}
      </div>
      {lib.error && !items.length ? <p className="text-sm text-red-400">{errText(lib.error, tx)}</p> : !lib.data ? <Loading /> : (
        <div className={`grid max-h-[46vh] grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4 ${lib.isFetching ? 'opacity-60' : ''}`}>
          {items.map((it, i) => (
            <button key={it.url} type="button" title={it.name} onClick={() => onPick(it.url)} style={{ animationDelay: `${Math.min(i, 12) * 20}ms` }}
              className="anim-list press group overflow-hidden rounded-xl border border-line bg-bg text-start transition hover:border-accent">
              <span className="block aspect-square overflow-hidden">
                <img src={it.url} alt="" loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover:scale-105" />
              </span>
              <span className="block truncate px-1.5 py-1 text-[10.5px] text-muted">{it.name || (it.from === 'upload' ? tx('Uploaded', 'مرفوعة') : '—')}</span>
            </button>
          ))}
          {!items.length && <p className="col-span-full py-6 text-center text-sm text-muted">{tx('No pictures found.', 'ما في صور.')}</p>}
        </div>
      )}
    </div>
  );
}

/** The product picture: upload a new one, or pick one the store already has. */
function ImagePick({ value, name, onChange }: { value: string | null; name: string; onChange: (url: string | null) => void }) {
  const tx = useTx();
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [lib, setLib] = useState(false);
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    setErr('');
    try {
      const form = new FormData();
      form.append('file', f);
      const r = await editApi<{ url: string }>('/quick/upload', { form });
      onChange(r.url);
      setLib(false);
    } catch (e) {
      setErr(errText(e, tx));
    } finally {
      setBusy(false);
      if (ref.current) ref.current.value = '';
    }
  };
  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-3">
        <span className="relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl border border-line bg-surface-2">
          <Cover key={value ?? ''} image={value} name={name || '?'} size="sm" />
          {busy && <span className="absolute inset-0 grid place-items-center bg-black/50"><Loader2 className="h-5 w-5 animate-spin text-white" /></span>}
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-outline min-h-[38px] px-3.5 text-[13px]" onClick={() => ref.current?.click()} disabled={busy}>
              <ImagePlus className="h-4 w-4" /> {value ? tx('Upload new', 'رفع صورة') : tx('Add picture', 'ضيف صورة')}
            </button>
            <button type="button" className={`btn-outline min-h-[38px] px-3.5 text-[13px] ${lib ? '!border-accent text-accent' : ''}`} onClick={() => setLib(!lib)}>
              <Images className="h-4 w-4" /> {tx('Your pictures', 'من الصور الموجودة')}
            </button>
            {value && <button type="button" className="btn-ghost min-h-[38px] px-2 text-[13px]" onClick={() => onChange(null)}>{tx('Remove', 'شيل')}</button>}
          </div>
          {err && <p className="mt-1 text-xs text-red-400">{err}</p>}
        </div>
        <input ref={ref} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
      </div>
      {lib && <ImageLibraryGrid onPick={(u) => { onChange(u); setLib(false); }} />}
    </div>
  );
}

function SectionSelect({ value, onChange, cats, allowNone = true }: { value: string | null; onChange: (v: string | null) => void; cats: QCat[]; allowNone?: boolean }) {
  const { lang } = useBoot();
  const tx = useTx();
  return (
    <select className="field" value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      {allowNone && <option value="">{tx('No section', 'بدون قسم')}</option>}
      {cats.filter((c) => c.is_active || c.id === value).map((c) => <option key={c.id} value={c.id}>{c.emoji ? `${c.emoji} ` : ''}{nameOf(c, lang)}</option>)}
    </select>
  );
}

function priceInput(v: string, set: (v: string) => void, placeholder: string, label: string) {
  return (
    <div className="relative w-28 shrink-0" dir="ltr">
      <span className="pointer-events-none absolute inset-y-0 left-3 grid place-items-center text-sm text-muted">$</span>
      <input className="field !py-2.5 !pl-7 text-left tabular-nums" inputMode="decimal" aria-label={label}
        value={v} placeholder={placeholder} onChange={(e) => set(e.target.value.replace(/[^0-9.]/g, ''))} />
    </div>
  );
}

const num = (v: string): number | null => (v.trim() === '' ? null : Number(v));
const okPrice = (v: string) => v.trim() === '' || (Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 100000);

function Loading() {
  return <div className="grid h-40 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-accent" /></div>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Confirm
// ─────────────────────────────────────────────────────────────────────────────

function Confirm({ title, text, yes, onYes, onClose }: { title: string; text: string; yes: string; onYes: () => Promise<void>; onClose: () => void }) {
  const tx = useTx();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  return (
    <Sheet open onClose={onClose} title={title}>
      <div className="flex gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-red-500/10 text-red-400"><Trash2 className="h-5 w-5" /></span>
        <p className="text-[14.5px] leading-relaxed text-muted">{text}</p>
      </div>
      {err && <p className="mt-4 rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-400">{err}</p>}
      <div className="mt-6 flex gap-2">
        <button type="button" disabled={busy} className="btn flex-1 bg-red-500 text-white hover:bg-red-600"
          onClick={async () => {
            setBusy(true);
            setErr('');
            try {
              await onYes();
              onClose();
            } catch (e) {
              setErr(errText(e, tx));
              setBusy(false);
            }
          }}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} {yes}
        </button>
        <button type="button" disabled={busy} className="btn-outline" onClick={onClose}>{tx('Cancel', 'إلغاء')}</button>
      </div>
    </Sheet>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// A product: name, picture, section, its packs and their prices
// ─────────────────────────────────────────────────────────────────────────────

interface PackDraft { name: string; price: string; price0: string; on: boolean }

function ProductSheet({ kind, id, onClose }: { kind: 'group' | 'pack'; id: string; onClose: () => void }) {
  const { lang } = useBoot();
  const tx = useTx();
  const toast = useToast();
  const { q, refresh, market } = useStoreData();
  const d = q.data;
  const group = kind === 'group' ? d?.groups.find((g) => g.id === id) ?? null : null;
  const packs = useMemo(() => (d ? (kind === 'group' ? d.packs.filter((p) => p.group_id === id && p.here) : d.packs.filter((p) => p.id === id)) : []), [d, kind, id]);
  const [draft, setDraft] = useState<{ name: string; image: string | null; cat: string | null; packs: Record<string, PackDraft>; extra: { name: string; price: string }[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [ask, setAsk] = useState<{ title: string; text: string; yes: string; run: () => Promise<void> } | null>(null);

  useEffect(() => {
    if (!d || draft) return;
    const single = packs[0];
    setDraft({
      name: group ? nameOf(group, lang) : single ? nameOf(single, lang) : '',
      image: group ? group.image_url : single?.image_url ?? null,
      cat: group ? group.category_id : single?.category_id ?? null,
      // a hand-delivered pack always shows its price; a supplier's shows only a price set by hand
      packs: Object.fromEntries(packs.map((p) => {
        const price = p.set_price != null ? String(p.set_price) : p.manual && p.price != null ? String(p.price) : '';
        return [p.id, { name: nameOf(p, lang), price, price0: price, on: p.is_active }];
      })),
      extra: [],
    });
  }, [d, draft, group, packs, lang]);

  const title = tx('Edit product', 'تعديل المنتج');
  if (!d || !draft) return <Sheet open onClose={onClose} title={title}>{q.error ? <p className="text-sm text-red-400">{errText(q.error, tx)}</p> : <Loading />}</Sheet>;
  if (!group && !packs.length) return <Sheet open onClose={onClose} title={title}><p className="text-sm text-muted">{tx('This product is not in this store any more.', 'هالمنتج ما عاد موجود بهالمتجر.')}</p></Sheet>;

  const set = (patch: Partial<typeof draft>) => setDraft({ ...draft, ...patch });
  const setPack = (pid: string, patch: Partial<PackDraft>) => set({ packs: { ...draft.packs, [pid]: { ...draft.packs[pid], ...patch } } });

  const save = async () => {
    setErr('');
    if (!draft.name.trim()) return setErr(tx('Write a name.', 'اكتب اسم.'));
    const bad = [...Object.values(draft.packs).map((p) => p.price), ...draft.extra.map((p) => p.price)].some((v) => !okPrice(v));
    if (bad) return setErr(tx('A price is not a number.', 'في سعر مو رقم.'));
    for (const p of packs) if (p.manual && draft.packs[p.id]?.price.trim() === '') return setErr(tx('A hand-delivered package needs a price.', 'الباقة اليدوية بدها سعر.'));
    if (draft.extra.some((x) => !x.name.trim() || !x.price.trim())) return setErr(tx('A new package needs a name and a price.', 'الباقة الجديدة بدها اسم وسعر.'));
    setBusy(true);
    try {
      if (group) {
        const gp: Record<string, unknown> = {};
        if (draft.name.trim() !== nameOf(group, lang)) gp.name = draft.name.trim();
        if (draft.image !== group.image_url) gp.image_url = draft.image;
        if (draft.cat !== group.category_id) gp.category_id = draft.cat;
        if (Object.keys(gp).length) await editApi(`/quick/products/${group.id}`, { method: 'PATCH', body: { ...gp, lang } });
      }
      for (const p of packs) {
        const x = draft.packs[p.id];
        const pp: Record<string, unknown> = {};
        if (x.name.trim() && x.name.trim() !== nameOf(p, lang)) pp.name = x.name.trim();
        if (x.price.trim() !== x.price0) pp.price = num(x.price);
        if (x.on !== p.is_active) pp.is_active = x.on;
        if (!group && draft.image !== p.image_url) pp.image_url = draft.image;
        if (!group && draft.name.trim() !== nameOf(p, lang)) pp.name = draft.name.trim();
        if (Object.keys(pp).length) await editApi(`/quick/packs/${p.id}`, { method: 'PATCH', body: { ...pp, market, lang } });
      }
      if (group) for (const x of draft.extra) await editApi(`/quick/products/${group.id}/packs`, { body: { name: x.name.trim(), price: num(x.price), market, lang } });
      await refresh();
      toast(tx('Saved', 'تم الحفظ'));
      onClose();
    } catch (e) {
      setErr(errText(e, tx));
    } finally {
      setBusy(false);
    }
  };

  if (ask) return <Confirm title={ask.title} text={ask.text} yes={ask.yes} onYes={ask.run} onClose={() => setAsk(null)} />;

  return (
    <Sheet open onClose={onClose} title={title}>
      <div className="space-y-4">
        <ImagePick value={draft.image} name={draft.name} onChange={(image) => set({ image })} />
        <Field label={tx('Name', 'الاسم')}><input className="field" value={draft.name} onChange={(e) => set({ name: e.target.value })} maxLength={200} /></Field>
        {group && <Field label={tx('Section', 'القسم')}><SectionSelect value={draft.cat} onChange={(cat) => set({ cat })} cats={d.categories} /></Field>}

        <div>
          <span className="label !mb-2">{packs.length > 1 || draft.extra.length ? tx('Packages and prices', 'الباقات والأسعار') : tx('Price', 'السعر')}</span>
          <div className="space-y-2.5">
            {packs.map((p) => {
              const x = draft.packs[p.id];
              return (
                <div key={p.id} className={`anim-list rounded-2xl border border-line bg-surface-2/60 p-3 transition ${x.on ? '' : 'opacity-60'}`}>
                  <div className="flex items-center gap-2">
                    {group ? <input className="field min-w-0 flex-1 !py-2.5" value={x.name} onChange={(e) => setPack(p.id, { name: e.target.value })} aria-label={tx('Package name', 'اسم الباقة')} />
                      : <span className="min-w-0 flex-1 text-sm text-muted">{tx('Price in this store', 'السعر بهالمتجر')}</span>}
                    {priceInput(x.price, (price) => setPack(p.id, { price }), String(p.price ?? '0'), tx('Price', 'السعر'))}
                  </div>
                  <div className="mt-2 flex items-center gap-2 text-xs text-muted">
                    <span className="inline-flex min-w-0 flex-1 items-center gap-1 truncate">
                      {p.gone ? <span className="text-red-400">{tx('The supplier no longer sells this', 'المورد ما عاد يبيعها')}</span>
                        : p.manual ? <><Pencil className="h-3 w-3" /> {tx('Hand-delivered', 'يدوي')}</>
                        : <><Truck className="h-3 w-3" /> {tx('Automatic', 'تلقائي')}{p.provider ? ` · ${p.provider}` : ''} · {tx('cost', 'التكلفة')} {usd(p.cost)}{p.sold_out ? ` · ${tx('sold out', 'نفد')}` : p.available != null ? ` · ${p.available}` : ''}</>}
                      {!p.manual && x.price.trim() === '' && <span className="text-faint"> · {tx('price from the markup', 'السعر من النسبة')}</span>}
                    </span>
                    <Switch on={x.on} onChange={(on) => setPack(p.id, { on })} label={tx('Shown to customers', 'ظاهرة للزباين')} />
                    {group && packs.length > 1 && (
                      <button type="button" className="icon-btn h-8 w-8 text-red-400" aria-label={tx('Remove package', 'شيل الباقة')}
                        onClick={() => setAsk({
                          title: tx('Remove this package?', 'تشيل هالباقة؟'),
                          text: tx(`"${x.name}" leaves this store. You can add it back from "Add product".`, `"${x.name}" رح تنشال من هالمتجر. فيك ترجعها من "إضافة منتج".`),
                          yes: tx('Remove', 'شيلها'),
                          run: async () => {
                            await editApi(`/quick/packs/${p.id}`, { method: 'PATCH', body: { here: false, market, lang } });
                            await refresh();
                            toast(tx('Removed', 'انشالت'));
                          },
                        })}>
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {draft.extra.map((x, i) => (
              <div key={i} className="anim-list flex items-center gap-2 rounded-2xl border border-dashed border-accent/40 p-3">
                <input className="field min-w-0 flex-1 !py-2.5" autoFocus placeholder={tx('Package name', 'اسم الباقة')} value={x.name}
                  onChange={(e) => set({ extra: draft.extra.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)) })} />
                {priceInput(x.price, (price) => set({ extra: draft.extra.map((y, j) => (j === i ? { ...y, price } : y)) }), '0', tx('Price', 'السعر'))}
                <button type="button" className="icon-btn h-8 w-8" aria-label={tx('Cancel', 'إلغاء')} onClick={() => set({ extra: draft.extra.filter((_, j) => j !== i) })}><X className="h-4 w-4" /></button>
              </div>
            ))}
          </div>
          {group && (
            <button type="button" className="mt-2.5 inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-bold text-accent transition hover:bg-accent/10"
              onClick={() => set({ extra: [...draft.extra, { name: '', price: '' }] })}>
              <Plus className="h-4 w-4" /> {tx('Add a package', 'إضافة باقة')}
            </button>
          )}
        </div>

        <button type="button" className="inline-flex items-center gap-1.5 text-sm font-semibold text-red-400 hover:underline"
          onClick={() => setAsk({
            title: tx('Remove from this store?', 'تشيله من المتجر؟'),
            text: tx(`"${draft.name}" leaves this store (it stays in your catalog and your other stores).`, `"${draft.name}" رح ينشال من هالمتجر (بيضل بالكتالوج وبالمتاجر التانية).`),
            yes: tx('Remove', 'شيله'),
            run: async () => {
              if (group) await editApi(`/quick/products/${group.id}/remove`, { body: { market } });
              else await editApi(`/quick/packs/${packs[0].id}`, { method: 'PATCH', body: { here: false, market, lang } });
              await refresh();
              toast(tx('Removed', 'انشال'));
              onClose();
            },
          })}>
          <Trash2 className="h-4 w-4" /> {tx('Remove from this store', 'شيل المنتج من المتجر')}
        </button>
      </div>
      <SaveRow busy={busy} onSave={() => void save()} onCancel={onClose} error={err} />
    </Sheet>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Add a product: a new one of yours, or one from a supplier
// ─────────────────────────────────────────────────────────────────────────────

function NewProductSheet({ categoryId, onClose }: { categoryId: string | null; onClose: () => void }) {
  const { lang } = useBoot();
  const tx = useTx();
  const toast = useToast();
  const { q, refresh, market } = useStoreData();
  const d = q.data;
  const [tab, setTab] = useState<'new' | 'supplier'>('new');
  const [name, setName] = useState('');
  const [image, setImage] = useState<string | null>(null);
  const [cat, setCat] = useState<string | null>(categoryId);
  const [rows, setRows] = useState<{ name: string; price: string }[]>([{ name: '', price: '' }]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const multi = rows.length > 1;

  const create = async () => {
    setErr('');
    if (!name.trim()) return setErr(tx('Write the product name.', 'اكتب اسم المنتج.'));
    if (rows.some((r) => !okPrice(r.price) || r.price.trim() === '')) return setErr(tx('Write a price.', 'اكتب السعر.'));
    if (multi && rows.some((r) => !r.name.trim())) return setErr(tx('Every package needs a name.', 'كل باقة بدها اسم.'));
    setBusy(true);
    try {
      await editApi('/quick/products', {
        body: { market, category_id: cat, name: name.trim(), image_url: image, lang, packs: rows.map((r) => ({ name: multi ? r.name.trim() : name.trim(), price: Number(r.price) })) },
      });
      await refresh();
      toast(tx('Product added', 'انضاف المنتج'));
      onClose();
    } catch (e) {
      setErr(errText(e, tx));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open onClose={onClose} title={tx('Add a product', 'إضافة منتج')}>
      <div className="mb-4 grid grid-cols-2 gap-1 rounded-2xl bg-surface-2 p-1">
        {([['new', tx('Your own product', 'منتج جديد'), PackagePlus], ['supplier', tx('From a supplier', 'من المورد'), Truck]] as const).map(([k, label, Icon]) => (
          <button key={k} type="button" onClick={() => { setTab(k); setErr(''); }}
            className={`flex h-10 items-center justify-center gap-1.5 rounded-xl text-[13.5px] font-bold transition duration-200 ${tab === k ? 'bg-accent text-accent-fg shadow' : 'text-muted hover:text-ink'}`}>
            <Icon className="h-4 w-4" /> {label}
          </button>
        ))}
      </div>

      {!d ? (q.error ? <p className="text-sm text-red-400">{errText(q.error, tx)}</p> : <Loading />) : tab === 'new' ? (
        <div key="new" className="animate-fade-in space-y-4">
          <ImagePick value={image} name={name} onChange={setImage} />
          <Field label={tx('Product name', 'اسم المنتج')}><input className="field" autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={200} placeholder={tx('e.g. Netflix Premium', 'مثلاً: نتفليكس بريميوم')} /></Field>
          <Field label={tx('Section', 'القسم')}><SectionSelect value={cat} onChange={setCat} cats={d.categories} /></Field>
          <div>
            <span className="label !mb-2">{multi ? tx('Packages and prices', 'الباقات والأسعار') : tx('Price', 'السعر')}</span>
            <div className="space-y-2">
              {rows.map((r, i) => (
                <div key={i} className="anim-list flex items-center gap-2">
                  {multi ? <input className="field min-w-0 flex-1 !py-2.5" placeholder={tx('e.g. 1 month', 'مثلاً: شهر')} value={r.name}
                    onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} /> : <span className="flex-1 text-sm text-muted">{tx('Selling price', 'سعر البيع')}</span>}
                  {priceInput(r.price, (price) => setRows(rows.map((x, j) => (j === i ? { ...x, price } : x))), '0', tx('Price', 'السعر'))}
                  {multi && <button type="button" className="icon-btn h-8 w-8" aria-label={tx('Remove', 'شيل')} onClick={() => setRows(rows.filter((_, j) => j !== i))}><X className="h-4 w-4" /></button>}
                </div>
              ))}
            </div>
            <button type="button" className="mt-2 inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-bold text-accent transition hover:bg-accent/10"
              onClick={() => setRows([...rows, { name: '', price: '' }])}>
              <Plus className="h-4 w-4" /> {multi ? tx('Another package', 'باقة كمان') : tx('More than one package (e.g. 1 month, 3 months)', 'أكتر من باقة (مثلاً شهر، ٣ أشهر)')}
            </button>
          </div>
          <p className="text-xs text-muted">{tx('Delivered by hand: you get each order in the admin and send it.', 'تسليم يدوي: بيوصلك كل طلب باللوحة وبتسلّمه انت.')}</p>
          <SaveRow busy={busy} onSave={() => void create()} onCancel={onClose} label={tx('Add product', 'أضف المنتج')} error={err} />
        </div>
      ) : (
        <SupplierPicker key="supplier" cat={cat} setCat={setCat} cats={d.categories} />
      )}
    </Sheet>
  );
}

/** Anything a supplier sells, searched in the suppliers' own catalogs; "Add" puts it on sale here. */
interface SupplierItem { id: string; name: string; image_url: string | null; provider: string; cost: number | null; stock: number | null; available: boolean; min_price: number | null; here: boolean }

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function SupplierPicker({ cat, setCat, cats }: { cat: string | null; setCat: (v: string | null) => void; cats: QCat[] }) {
  const { lang } = useBoot();
  const tx = useTx();
  const toast = useToast();
  const { refresh, market } = useStoreData();
  const qc = useQueryClient();
  const [find, setFind] = useState('');
  const term = useDebounced(find.trim(), 300);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const own = market !== 'global';
  const q = useQuery({
    queryKey: ['edit', 'supplier', market, term],
    queryFn: () => editApi<{ items: SupplierItem[] }>(`/quick/supplier?market=${encodeURIComponent(market)}&q=${encodeURIComponent(term)}`),
    placeholderData: (prev) => prev,
    staleTime: 30_000,
  });

  const add = async (p: SupplierItem) => {
    const v = (prices[p.id] ?? '').trim();
    if (!okPrice(v)) return setErr(tx('A price is not a number.', 'في سعر مو رقم.'));
    if (own && !v) return setErr(tx(`Write your price for "${p.name}".`, `اكتب سعرك لـ "${p.name}".`));
    setErr('');
    setAdding(p.id);
    try {
      const r = await editApi<{ min_price: number | null }>('/quick/supplier/add', { body: { market, provider_product_id: p.id, price: num(v), category_id: cat, lang } });
      await Promise.all([refresh(), qc.invalidateQueries({ queryKey: ['edit', 'supplier'] })]);
      const low = r.min_price != null && num(v) != null && num(v)! < r.min_price;
      toast(low ? tx(`Added at ${usd(r.min_price)} (the lowest allowed)`, `انضاف بسعر ${usd(r.min_price)} (أقل سعر مسموح)`) : tx('Added to your store', 'انضاف لمتجرك'));
    } catch (e) {
      setErr(errText(e, tx));
    } finally {
      setAdding(null);
    }
  };

  const items = q.data?.items ?? [];
  return (
    <div className="animate-fade-in space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <input className="field ps-10" autoFocus value={find} onChange={(e) => setFind(e.target.value)} placeholder={tx('Search every supplier, e.g. ChatGPT UPI', 'ابحث بكل الموردين، مثلاً ChatGPT UPI')} />
        {q.isFetching && <Loader2 className="absolute end-3.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-accent" />}
      </div>
      <Field label={tx('Into section', 'بأي قسم')}><SectionSelect value={cat} onChange={setCat} cats={cats} /></Field>
      {err && <p className="animate-fade-in rounded-xl bg-red-500/10 px-3 py-2 text-sm text-red-400">{err}</p>}
      {q.error && !items.length ? <p className="text-sm text-red-400">{errText(q.error, tx)}</p> : q.isLoading ? <Loading /> : (
        <div className={`space-y-2 transition-opacity ${q.isFetching ? 'opacity-60' : ''}`}>
          {items.map((p) => (
            <div key={p.id} className="anim-list rounded-2xl border border-line bg-surface-2/60 p-3">
              <p className="break-words text-[13.5px] font-semibold leading-snug" dir="auto">{p.name}</p>
              <p className="mt-0.5 text-xs text-muted">
                {p.provider} · {tx('cost', 'التكلفة')} {usd(p.cost)} · {!p.available ? <span className="text-red-400">{tx('sold out now', 'خلصان حالياً')}</span> : p.stock != null ? tx(`${p.stock} in stock`, `متوفر ${p.stock}`) : tx('available', 'متوفر')}
              </p>
              {p.here ? (
                <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-accent/10 px-3 py-1 text-xs font-bold text-accent">✓ {tx('In your store', 'موجود بمتجرك')}</p>
              ) : (
                <div className="mt-2 flex items-center gap-2">
                  {priceInput(prices[p.id] ?? '', (v) => setPrices({ ...prices, [p.id]: v }), p.min_price != null ? String(p.min_price) : '0', tx('Your price', 'سعرك'))}
                  <button type="button" disabled={adding === p.id} className="btn-primary min-h-[42px] flex-1 px-4 text-[13.5px]" onClick={() => void add(p)}>
                    {adding === p.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} {tx('Add', 'أضف')}
                  </button>
                </div>
              )}
            </div>
          ))}
          {!items.length && <p className="py-6 text-center text-sm text-muted">{term ? tx('No supplier sells that.', 'ما في مورد بيبيع هيك.') : tx('Nothing yet.', 'ما في شي.')}</p>}
        </div>
      )}
      <p className="text-xs text-muted">
        {own ? tx('Delivered automatically by the supplier, at your fixed price. The grey number is the lowest price allowed (cost + minimum margin).', 'بيتسلّم تلقائي من المورد، بسعرك الثابت. الرقم الرمادي هو أقل سعر مسموح (التكلفة + أقل ربح).')
          : tx('Empty price = the price from your markup.', 'إذا تركت السعر فاضي بيطلع من النسبة.')}
      </p>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Sections
// ─────────────────────────────────────────────────────────────────────────────

function SectionSheet({ id, onClose, onCreated }: { id: string | null; onClose: () => void; onCreated: (id: string) => void }) {
  const { lang } = useBoot();
  const tx = useTx();
  const toast = useToast();
  const { q, refresh } = useStoreData();
  const cur = id ? q.data?.categories.find((c) => c.id === id) ?? null : null;
  const [name, setName] = useState<string | null>(null);
  const [emoji, setEmoji] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const shownName = name ?? (cur ? nameOf(cur, lang) : '');
  const shownEmoji = emoji ?? cur?.emoji ?? '';
  const title = id ? tx('Edit section', 'تعديل القسم') : tx('New section', 'قسم جديد');
  if (id && !cur) return <Sheet open onClose={onClose} title={title}>{q.error ? <p className="text-sm text-red-400">{errText(q.error, tx)}</p> : <Loading />}</Sheet>;

  const save = async () => {
    if (!shownName.trim()) return setErr(tx('Write a name.', 'اكتب اسم.'));
    setBusy(true);
    setErr('');
    try {
      if (cur) {
        await editApi(`/quick/categories/${cur.id}`, { method: 'PATCH', body: { name: shownName.trim(), emoji: shownEmoji.trim() || null, lang } });
        await refresh();
        toast(tx('Saved', 'تم الحفظ'));
        onClose();
      } else {
        const r = await editApi<{ category: { id: string } }>('/quick/categories', { body: { name: shownName.trim(), emoji: shownEmoji.trim() || null, lang } });
        await refresh();
        toast(tx('Section added: now add its first product', 'انضاف القسم، ضيف أول منتج فيه'));
        onCreated(r.category.id);
      }
    } catch (e) {
      setErr(errText(e, tx));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open onClose={onClose} title={title}>
      <div className="flex gap-2">
        <Field label={tx('Icon', 'رمز')}><input className="field w-20 text-center text-xl" value={shownEmoji} onChange={(e) => setEmoji(e.target.value)} maxLength={8} placeholder="✨" /></Field>
        <div className="min-w-0 flex-1"><Field label={tx('Section name', 'اسم القسم')}><input className="field" autoFocus value={shownName} onChange={(e) => setName(e.target.value)} maxLength={200} placeholder={tx('e.g. Games', 'مثلاً: الألعاب')} /></Field></div>
      </div>
      <SaveRow busy={busy} onSave={() => void save()} onCancel={onClose} label={id ? undefined : tx('Add section', 'أضف القسم')} error={err} />
    </Sheet>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// The store's words: hero lines and questions
// ─────────────────────────────────────────────────────────────────────────────

function useSiteText() {
  const { lang } = useBoot();
  return useQuery({ queryKey: ['edit', 'site', lang], queryFn: () => editApi<SiteText & { ok: true }>(`/quick/site?lang=${lang}`), staleTime: 0 });
}

/** Show the new words at once (other copies of the settings cache may lag a few minutes). */
function usePutSite() {
  const { lang } = useBoot();
  const qc = useQueryClient();
  return async (body: Record<string, unknown>) => {
    const r = await editApi<SiteText & { ok: true }>('/quick/site', { method: 'PATCH', body: { ...body, lang } });
    qc.setQueryData(['edit', 'site', lang], r);
    qc.setQueryData<Boot>(['boot'], (b) => b && {
      ...b,
      brand: { ...b.brand, tagline: r.tagline },
      hero: { ...b.hero, title: r.title || null, subtitle: r.subtitle || null },
    });
    qc.setQueriesData<CatalogData>({ queryKey: ['catalog'] }, (c) => c && { ...c, faq: r.faq.map(({ q, a }) => ({ q, a })) });
    return r;
  };
}

function HeroSheet({ onClose }: { onClose: () => void }) {
  const tx = useTx();
  const toast = useToast();
  const q = useSiteText();
  const put = usePutSite();
  const [v, setV] = useState<{ tagline: string; title: string; subtitle: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (q.data && !v) setV({ tagline: q.data.tagline, title: q.data.title, subtitle: q.data.subtitle });
  }, [q.data, v]);
  const title = tx('Front page words', 'نصوص الواجهة');
  if (!v) return <Sheet open onClose={onClose} title={title}>{q.error ? <p className="text-sm text-red-400">{errText(q.error, tx)}</p> : <Loading />}</Sheet>;
  const save = async () => {
    setBusy(true);
    setErr('');
    try {
      await put(v);
      toast(tx('Saved', 'تم الحفظ'));
      onClose();
    } catch (e) {
      setErr(errText(e, tx));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open onClose={onClose} title={title}>
      <div className="space-y-4">
        <Field label={tx('Small line above the name', 'السطر الصغير فوق الاسم')}><input className="field" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} maxLength={300} /></Field>
        <Field label={tx('Slogan', 'الشعار')}><input className="field" value={v.tagline} onChange={(e) => setV({ ...v, tagline: e.target.value })} maxLength={300} /></Field>
        <Field label={tx('Description', 'الوصف')}><textarea className="field min-h-[110px] resize-y" value={v.subtitle} onChange={(e) => setV({ ...v, subtitle: e.target.value })} maxLength={1000} /></Field>
      </div>
      <SaveRow busy={busy} onSave={() => void save()} onCancel={onClose} error={err} />
    </Sheet>
  );
}

function FaqSheet({ index, onClose }: { index: number | null; onClose: () => void }) {
  const tx = useTx();
  const toast = useToast();
  const q = useSiteText();
  const put = usePutSite();
  const item = index != null ? q.data?.faq[index] : null;
  const [v, setV] = useState<{ q: string; a: string } | null>(index == null ? { q: '', a: '' } : null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (item && !v) setV({ q: item.q, a: item.a });
  }, [item, v]);
  const title = index == null ? tx('New question', 'سؤال جديد') : tx('Edit question', 'تعديل السؤال');
  if (!v) return <Sheet open onClose={onClose} title={title}>{q.error ? <p className="text-sm text-red-400">{errText(q.error, tx)}</p> : <Loading />}</Sheet>;
  const save = async () => {
    if (!v.q.trim() || !v.a.trim()) return setErr(tx('Write the question and its answer.', 'اكتب السؤال والجواب.'));
    setBusy(true);
    setErr('');
    try {
      await put({ faq: item ? { op: 'set', i: item.i, q: v.q.trim(), a: v.a.trim() } : { op: 'add', q: v.q.trim(), a: v.a.trim() } });
      toast(tx('Saved', 'تم الحفظ'));
      onClose();
    } catch (e) {
      setErr(errText(e, tx));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open onClose={onClose} title={title}>
      <div className="space-y-4">
        <Field label={tx('Question', 'السؤال')}><input className="field" autoFocus value={v.q} onChange={(e) => setV({ ...v, q: e.target.value })} maxLength={300} /></Field>
        <Field label={tx('Answer', 'الجواب')}><textarea className="field min-h-[120px] resize-y" value={v.a} onChange={(e) => setV({ ...v, a: e.target.value })} maxLength={3000} /></Field>
      </div>
      <SaveRow busy={busy} onSave={() => void save()} onCancel={onClose} error={err} />
    </Sheet>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// The bar, and which sheet is open
// ─────────────────────────────────────────────────────────────────────────────

function EditBar() {
  const ed = useEditSession()!;
  const tx = useTx();
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+4.6rem)] z-40 flex justify-center px-3">
      <div className="edit-bar pointer-events-auto flex items-center gap-1 rounded-full border border-accent/40 bg-surface/95 p-1 ps-3 shadow-lift backdrop-blur-xl">
        <span className="relative me-1 flex h-2.5 w-2.5">
          {!ed.preview && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent opacity-60" />}
          <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${ed.preview ? 'bg-muted' : 'bg-accent'}`} />
        </span>
        <span className="me-1 whitespace-nowrap text-[12.5px] font-bold">{ed.preview ? tx('Customer view', 'معاينة كزبون') : tx('Editing', 'وضع التعديل')}</span>
        <button type="button" onClick={() => ed.setPreview(!ed.preview)}
          className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full bg-accent/12 px-3 text-[12.5px] font-bold text-accent transition hover:bg-accent/20 active:scale-95">
          {ed.preview ? <><Pencil className="h-3.5 w-3.5" /> {tx('Edit', 'تعديل')}</> : <><Eye className="h-3.5 w-3.5" /> {tx('See as customer', 'شوف كزبون')}</>}
        </button>
        <button type="button" onClick={() => void ed.exit()} aria-label={tx('Leave edit mode', 'خروج من التعديل')} title={tx('Leave edit mode', 'خروج من التعديل')}
          className="grid h-8 w-8 place-items-center rounded-full text-muted transition hover:bg-surface-2 hover:text-ink active:scale-95">
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

function ActionSheet({ action, close, open }: { action: EditAction; close: () => void; open: (a: EditAction) => void }) {
  const { lang } = useBoot();
  const tx = useTx();
  const toast = useToast();
  const { refresh, market } = useStoreData();
  const put = usePutSite();
  switch (action.type) {
    case 'product':
      return <ProductSheet key={action.id} kind={action.kind} id={action.id} onClose={close} />;
    case 'newProduct':
      return <NewProductSheet categoryId={action.categoryId ?? null} onClose={close} />;
    case 'section':
      return <SectionSheet key={action.id} id={action.id} onClose={close} onCreated={() => close()} />;
    case 'newSection':
      return <SectionSheet id={null} onClose={close} onCreated={(id) => open({ type: 'newProduct', categoryId: id })} />;
    case 'hero':
      return <HeroSheet onClose={close} />;
    case 'faq':
      return <FaqSheet index={action.index ?? null} onClose={close} />;
    case 'removeProduct':
      return (
        <Confirm title={tx('Remove from this store?', 'تشيله من المتجر؟')} yes={tx('Remove', 'شيله')} onClose={close}
          text={tx(`"${action.name}" leaves this store (it stays in your catalog and your other stores).`, `"${action.name}" رح ينشال من هالمتجر (بيضل بالكتالوج وبالمتاجر التانية، وفيك ترجعه من "إضافة منتج").`)}
          onYes={async () => {
            if (action.kind === 'group') await editApi(`/quick/products/${action.id}/remove`, { body: { market } });
            else await editApi(`/quick/packs/${action.id}`, { method: 'PATCH', body: { here: false, market } });
            await refresh();
            toast(tx('Removed', 'انشال'));
          }} />
      );
    case 'removeSection':
      return (
        <Confirm title={tx('Remove this section?', 'تشيل هالقسم؟')} yes={tx('Remove section', 'شيل القسم')} onClose={close}
          text={tx(`Every product in "${action.name}" leaves this store, so the section disappears from it. They stay in your catalog and other stores.`,
            `كل منتجات "${action.name}" رح تنشال من هالمتجر، فالقسم بيختفي منه. المنتجات بتضل بالكتالوج وبالمتاجر التانية.`)}
          onYes={async () => {
            await editApi(`/quick/categories/${action.id}/remove`, { body: { market } });
            await refresh();
            toast(tx('Section removed', 'انشال القسم'));
          }} />
      );
    case 'removeFaq':
      return (
        <Confirm title={tx('Delete this question?', 'تحذف هالسؤال؟')} yes={tx('Delete', 'احذفه')} onClose={close}
          text={`"${action.q}"`}
          onYes={async () => {
            const site = await editApi<SiteText>(`/quick/site?lang=${lang}`);
            const item = site.faq[action.index];
            if (!item) throw new ApiError('GONE', tx('This question changed, reload the page.', 'هالسؤال تغيّر، حدّث الصفحة.'), 409);
            await put({ faq: { op: 'remove', i: item.i } });
            toast(tx('Deleted', 'انحذف'));
          }} />
      );
  }
}

export default function EditLayer() {
  const ed = useEditSession();
  if (!ed) return null;
  return (
    <>
      <EditBar />
      {ed.action && !ed.preview && <ActionSheet action={ed.action} close={() => ed.open(null)} open={ed.open} />}
    </>
  );
}
