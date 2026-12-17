import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Check, Eye, EyeOff, ExternalLink, ImagePlus, Pencil, Plus, RotateCw, Search, Smartphone, Trash2, X, Zap, Hand, FolderPlus, ListPlus } from 'lucide-react';
import { api, uploadImage } from '../lib/api';
import { useAction, useApi } from '../lib/hooks';
import { useLiveEdit } from '../lib/liveEdit';
import { useT } from '../lib/i18n';
import { usd } from '../lib/format';
import { Badge, Button, Dialog, ErrorBox, Input, Loading, NumberInput, Select, Spinner, Switch, cx, useToast } from '../components/ui';

// "My store": the everyday edits on one page, for one store (market) at a time:
// sections, products, packs, prices, on/off, and a live look at the store as a customer sees it.

interface QMarket { slug: string; name_en: string; name_ar: string | null; url: string | null }
interface QCategory { id: string; name_en: string; name_ar: string | null; emoji: string | null; image_url: string | null; is_active: boolean }
interface QGroup { id: string; category_id: string | null; name_en: string; name_ar: string | null; emoji: string | null; image_url: string | null; is_active: boolean }
interface QPack {
  id: string; group_id: string | null; category_id: string | null; name_en: string; name_ar: string | null; image_url: string | null;
  is_active: boolean; here: boolean; manual: boolean; gone?: boolean; provider: string | null; stock: boolean;
  cost: number | null; price: number | null; set_price: number | null; available: number | null; sold_out: boolean; paused: boolean;
}
interface QData {
  market: QMarket & { own_catalog: boolean };
  markets: QMarket[];
  categories: QCategory[];
  groups: QGroup[];
  packs: QPack[];
}

const MARKET_KEY = 'quick-market';
const INVALIDATE = ['/quick', '/groups', '/products', '/categories'];

function useNames() {
  const { lang, tx } = useT();
  const nm = (r: { name_en: string; name_ar: string | null }) => (lang === 'ar' ? r.name_ar || r.name_en : r.name_en);
  return { lang, tx, nm };
}

// ─────────────────────────────────────────────────────────────────────────────
// Small inline editors
// ─────────────────────────────────────────────────────────────────────────────

/** Text that turns into an input when tapped (Enter saves, Esc cancels). */
function InlineName({ value, onSave, className }: { value: string; onSave: (v: string) => Promise<unknown>; className?: string }) {
  const { tx } = useNames();
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(value);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!edit) setV(value); }, [value, edit]);
  const save = async () => {
    const next = v.trim();
    if (!next || next === value) { setEdit(false); return; }
    setBusy(true);
    await onSave(next);
    setBusy(false);
    setEdit(false);
  };
  if (!edit) {
    return (
      <button type="button" onClick={() => setEdit(true)} title={tx('Rename', 'تعديل الاسم')}
        className={cx('group inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md text-start hover:text-gold', className)}>
        <span className="min-w-0 break-words">{value}</span>
        <Pencil className="h-3 w-3 shrink-0 text-ink-500 group-hover:text-gold" />
      </button>
    );
  }
  return (
    <span className="flex min-w-0 flex-1 items-center gap-1">
      <Input autoFocus value={v} onChange={(e) => setV(e.target.value)} className="min-w-0 flex-1 py-1.5"
        onKeyDown={(e) => { if (e.key === 'Enter') void save(); if (e.key === 'Escape') setEdit(false); }} />
      <Button size="sm" variant="primary" loading={busy} onClick={() => void save()} aria-label={tx('Save', 'حفظ')}><Check className="h-3.5 w-3.5" /></Button>
      <Button size="sm" variant="ghost" onClick={() => setEdit(false)} aria-label={tx('Cancel', 'إلغاء')}><X className="h-3.5 w-3.5" /></Button>
    </span>
  );
}

/** Price box: saves when it loses focus or on Enter; shows a tick once saved. */
function PriceBox({ value, onSave, placeholder }: { value: number | null; onSave: (v: number | null) => Promise<unknown>; placeholder?: string }) {
  const { tx } = useNames();
  const [v, setV] = useState<number | null>(value);
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  useEffect(() => setV(value), [value]);
  const save = async () => {
    if ((v ?? null) === (value ?? null)) return;
    setState('busy');
    await onSave(v && v > 0 ? v : null);
    setState('done');
    setTimeout(() => setState('idle'), 1500);
  };
  return (
    <span className="relative inline-flex w-28 shrink-0 items-center">
      <span className="pointer-events-none absolute start-2.5 text-sm text-ink-400">$</span>
      <NumberInput allowNull value={v} onChange={setV} min={0} step="0.01" inputMode="decimal" aria-label={tx('Price', 'السعر')} placeholder={placeholder}
        className="w-full py-1.5 ps-6 pe-7 text-sm" dir="ltr"
        onBlur={() => void save()} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
      <span className="absolute end-2">
        {state === 'busy' ? <Spinner className="h-3.5 w-3.5" /> : state === 'done' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : null}
      </span>
    </span>
  );
}

function Delivery({ p }: { p: QPack }) {
  const { tx } = useNames();
  if (p.gone) return <Badge tone="red">{tx('The supplier no longer sells this', 'المورد ما عاد يبيعها')}</Badge>;
  if (p.manual) return <Badge><Hand className="me-1 inline h-3 w-3" />{tx('By hand', 'يدوي')}</Badge>;
  return <Badge tone="green"><Zap className="me-1 inline h-3 w-3" />{tx('Automatic', 'تلقائي')}{p.provider ? ` · ${p.provider}` : p.stock ? tx(' · stock', ' · مخزون') : ''}</Badge>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Pack row, product card, section
// ─────────────────────────────────────────────────────────────────────────────

function PackRow({ p, market, label }: { p: QPack; market: string; label: string }) {
  const { tx, lang } = useNames();
  const { run } = useAction();
  const patch = (b: Record<string, unknown>, success?: string) => run('pack', () => api(`/quick/packs/${p.id}`, { method: 'PATCH', body: { market, lang, ...b } }), { invalidate: INVALIDATE, success });
  return (
    <div className={cx('flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5', !p.is_active && 'opacity-60')}>
      <div className="min-w-0 flex-1 basis-40">
        <InlineName value={label} onSave={(name) => patch({ name }, tx('Saved', 'تم الحفظ'))} className="text-sm" />
        <div className="mt-1 flex flex-wrap items-center gap-1">
          <Delivery p={p} />
          {p.cost != null && !p.manual && <span className="text-[11px] text-ink-400">{tx('cost', 'التكلفة')} {usd(p.cost)}</span>}
          {p.available != null && !p.manual && <span className="text-[11px] text-ink-400">· {p.available} {tx('left', 'متوفر')}</span>}
          {p.sold_out && p.is_active && <Badge tone="red">{tx('sold out', 'نفد')}</Badge>}
          {p.set_price == null && p.price != null && !p.manual && <span className="text-[11px] text-ink-400">· {tx('price from the % rule', 'السعر من النسبة')}</span>}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <PriceBox value={p.set_price ?? p.price} placeholder="0.00" onSave={(price) => patch({ price })} />
        <Switch checked={p.is_active} onChange={(v) => void patch({ is_active: v })} label={<span className="hidden text-xs text-ink-400 sm:inline">{p.is_active ? tx('On', 'ظاهر') : tx('Off', 'مخفي')}</span>} />
        <button type="button" onClick={() => { if (confirm(tx('Take this pack out of this store? You can add it back from “Add from list”.', 'شيل هالباقة من هالمتجر؟ فيك ترجعها من "إضافة من القائمة".'))) void patch({ here: false }, tx('Removed from this store', 'انشالت من هالمتجر')); }}
          title={tx('Remove from this store', 'شيل من هالمتجر')} className="grid h-9 w-9 place-items-center rounded-lg text-ink-400 hover:bg-ink-800 hover:text-red-300">
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

function AddPack({ groupId, market, onDone }: { groupId: string; market: string; onDone: () => void }) {
  const { tx, lang } = useNames();
  const [name, setName] = useState('');
  const [price, setPrice] = useState<number | null>(null);
  const { run, busy } = useAction();
  const ok = name.trim() && price && price > 0;
  const add = async () => {
    if (!ok) return;
    const r = await run('add', () => api(`/quick/products/${groupId}/packs`, { body: { market, lang, name: name.trim(), price } }), { invalidate: INVALIDATE, success: tx('Pack added', 'انضافت الباقة') });
    if (r) onDone();
  };
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-ink-600 p-2">
      <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={tx('Pack name, e.g. 1 month', 'اسم الباقة، مثلاً شهر')} className="min-w-0 flex-1 basis-40 py-1.5"
        onKeyDown={(e) => e.key === 'Enter' && void add()} />
      <span className="relative inline-flex w-28 items-center">
        <span className="pointer-events-none absolute start-2.5 text-sm text-ink-400">$</span>
        <NumberInput allowNull value={price} onChange={setPrice} min={0} step="0.01" inputMode="decimal" placeholder="0.00" className="w-full py-1.5 ps-6 text-sm" dir="ltr"
          onKeyDown={(e) => e.key === 'Enter' && void add()} />
      </span>
      <Button size="sm" variant="primary" disabled={!ok} loading={busy === 'add'} onClick={() => void add()}><Plus className="h-3.5 w-3.5" /> {tx('Add', 'إضافة')}</Button>
      <Button size="sm" variant="ghost" onClick={onDone}><X className="h-3.5 w-3.5" /></Button>
    </div>
  );
}

function ImageButton({ url, emoji, onPick }: { url: string | null; emoji?: string | null; onPick: (url: string) => Promise<unknown> }) {
  const { tx } = useNames();
  const toast = useToast();
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button type="button" onClick={() => ref.current?.click()} title={tx('Change picture', 'تغيير الصورة')}
        className="group relative grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-xl border border-ink-700 bg-ink-800 text-2xl">
        {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : <span>{emoji || '📦'}</span>}
        <span className="absolute inset-0 grid place-items-center bg-black/55 opacity-0 transition group-hover:opacity-100">
          {busy ? <Spinner className="h-4 w-4" /> : <ImagePlus className="h-4 w-4 text-white" />}
        </span>
        {busy && <span className="absolute inset-0 grid place-items-center bg-black/55"><Spinner className="h-4 w-4" /></span>}
      </button>
      <input ref={ref} type="file" accept="image/*" className="hidden" onChange={async (e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (!f) return;
        setBusy(true);
        try { await onPick(await uploadImage(f)); } catch (err) { toast((err as Error).message, 'err'); } finally { setBusy(false); }
      }} />
    </>
  );
}

function ProductCard({ g, packs, market }: { g: QGroup; packs: QPack[]; market: string }) {
  const { tx, nm, lang } = useNames();
  const { run, busy } = useAction();
  const [adding, setAdding] = useState(false);
  const patch = (b: Record<string, unknown>, success?: string) => run('g', () => api(`/quick/products/${g.id}`, { method: 'PATCH', body: { lang, ...b } }), { invalidate: INVALIDATE, success });
  const title = nm(g);
  return (
    <div className={cx('rounded-xl border border-ink-700 bg-ink-900/50 p-3', !g.is_active && 'opacity-70')}>
      <div className="flex items-start gap-3">
        <ImageButton url={g.image_url} emoji={g.emoji} onPick={(image_url) => patch({ image_url }, tx('Picture changed', 'تغيّرت الصورة'))} />
        <div className="min-w-0 flex-1">
          <InlineName value={title} onSave={(name) => patch({ name }, tx('Saved', 'تم الحفظ'))} className="font-semibold" />
          <div className="mt-1 text-xs text-ink-400">{packs.length} {tx('packs', 'باقات')}{!g.is_active && <> · <span className="text-red-300">{tx('hidden', 'مخفي')}</span></>}</div>
        </div>
        <Button size="sm" variant="ghost" loading={busy === 'g'} onClick={() => void patch({ is_active: !g.is_active })}
          title={g.is_active ? tx('Hide this product', 'إخفاء المنتج') : tx('Show this product', 'إظهار المنتج')}>
          {g.is_active ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
        </Button>
      </div>
      <div className="mt-2 divide-y divide-ink-800">
        {packs.map((p) => <PackRow key={p.id} p={p} market={market} label={packLabel(nm(p), title)} />)}
      </div>
      <div className="mt-2">
        {adding ? <AddPack groupId={g.id} market={market} onDone={() => setAdding(false)} /> : (
          <Button size="sm" variant="ghost" onClick={() => setAdding(true)}><Plus className="h-3.5 w-3.5" /> {tx('Add a pack', 'إضافة باقة')}</Button>
        )}
      </div>
    </div>
  );
}

/** A pack name without its product's name ("YouTube Premium · 1 month" → "1 month"). */
function packLabel(name: string, product: string): string {
  const p = product.trim();
  if (p.length < 2) return name;
  const esc = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rest = name.replace(new RegExp(esc, 'iu'), ' ').replace(/\s{2,}/g, ' ').replace(/^[\s·•|:,،–—-]+|[\s·•|:,،–—-]+$/g, '').trim();
  return rest && rest !== name ? rest : name;
}

function Section({ cat, groups, loose, packsOf, market }: { cat: QCategory | null; groups: QGroup[]; loose: QPack[]; packsOf: (g: string) => QPack[]; market: string }) {
  const { tx, nm, lang } = useNames();
  const { run, busy } = useAction();
  const patch = (b: Record<string, unknown>, success?: string) => cat && run('c', () => api(`/quick/categories/${cat.id}`, { method: 'PATCH', body: { lang, ...b } }), { invalidate: INVALIDATE, success });
  return (
    <section className={cx('card overflow-hidden', cat && !cat.is_active && 'opacity-75')}>
      <header className="flex items-center gap-2 border-b border-ink-700 px-3 py-3 sm:px-4">
        <span className="text-xl">{cat ? cat.emoji || '📁' : '🗂️'}</span>
        <div className="min-w-0 flex-1">
          {cat ? <InlineName value={nm(cat)} onSave={(name) => patch({ name }, tx('Saved', 'تم الحفظ')) as Promise<unknown>} className="text-base font-semibold" />
            : <span className="font-semibold">{tx('Without a section', 'بدون قسم')}</span>}
          <div className="text-xs text-ink-400">{groups.length + loose.length} {tx('products', 'منتجات')}{cat && !cat.is_active && <> · <span className="text-red-300">{tx('section hidden', 'القسم مخفي')}</span></>}</div>
        </div>
        {cat && (
          <Button size="sm" variant="ghost" loading={busy === 'c'} onClick={() => void patch({ is_active: !cat.is_active })}
            title={cat.is_active ? tx('Hide this section', 'إخفاء القسم') : tx('Show this section', 'إظهار القسم')}>
            {cat.is_active ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
          </Button>
        )}
      </header>
      <div className="space-y-2 p-3 sm:p-4">
        {groups.map((g) => <ProductCard key={g.id} g={g} packs={packsOf(g.id)} market={market} />)}
        {loose.length > 0 && (
          <div className="rounded-xl border border-ink-700 bg-ink-900/50 px-3">
            <div className="divide-y divide-ink-800">{loose.map((p) => <PackRow key={p.id} p={p} market={market} label={nm(p)} />)}</div>
          </div>
        )}
        {!groups.length && !loose.length && <div className="rounded-lg border border-dashed border-ink-700 px-3 py-4 text-center text-sm text-ink-400">{tx('Empty section — add a product to it.', 'قسم فاضي — ضيف منتج عليه.')}</div>}
      </div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Dialogs: new product, new section, add from list
// ─────────────────────────────────────────────────────────────────────────────

function NewProduct({ data, market, onClose }: { data: QData; market: string; onClose: () => void }) {
  const { tx, nm, lang } = useNames();
  const { run, busy } = useAction();
  const [name, setName] = useState('');
  const [cat, setCat] = useState<string>(data.categories[0]?.id ?? '');
  const [image, setImage] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [packs, setPacks] = useState<{ name: string; price: number | null }[]>([{ name: '', price: null }]);
  const toast = useToast();
  const ref = useRef<HTMLInputElement>(null);
  const single = packs.length === 1;
  const ready = name.trim() && packs.every((p) => p.price && p.price > 0 && (single || p.name.trim()));
  const save = async () => {
    if (!ready) return;
    const body = {
      market, lang, name: name.trim(), image_url: image, category_id: cat || null,
      packs: packs.map((p) => ({ name: p.name.trim() || name.trim(), price: p.price })),
    };
    const r = await run('save', () => api('/quick/products', { body }), { invalidate: INVALIDATE, success: tx('Product added', 'انضاف المنتج') });
    if (r) onClose();
  };
  return (
    <Dialog open onClose={onClose} title={tx('New product', 'منتج جديد')}
      footer={<><Button variant="ghost" onClick={onClose}>{tx('Cancel', 'إلغاء')}</Button><Button variant="primary" disabled={!ready} loading={busy === 'save'} onClick={() => void save()}><Check className="h-4 w-4" /> {tx('Add product', 'أضف المنتج')}</Button></>}>
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <button type="button" onClick={() => ref.current?.click()} className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-xl border border-dashed border-ink-600 bg-ink-800 text-ink-400 hover:border-gold hover:text-gold">
            {uploading ? <Spinner className="h-4 w-4" /> : image ? <img src={image} alt="" className="h-full w-full object-cover" /> : <ImagePlus className="h-5 w-5" />}
          </button>
          <input ref={ref} type="file" accept="image/*" className="hidden" onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setUploading(true);
            try { setImage(await uploadImage(f)); } catch (err) { toast((err as Error).message, 'err'); } finally { setUploading(false); }
          }} />
          <label className="min-w-0 flex-1">
            <span className="mb-1 block text-xs text-ink-400">{tx('Product name', 'اسم المنتج')}</span>
            <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={tx('e.g. Netflix Premium', 'مثلاً نتفليكس بريميوم')} />
          </label>
        </div>
        <label className="block">
          <span className="mb-1 block text-xs text-ink-400">{tx('Section', 'القسم')}</span>
          <Select value={cat} onChange={(e) => setCat(e.target.value)} options={[...data.categories.map((c) => ({ value: c.id, label: `${c.emoji ?? ''} ${nm(c)}`.trim() })), { value: '', label: tx('Without a section', 'بدون قسم') }]} />
        </label>
        <div>
          <div className="mb-1 text-xs text-ink-400">{single ? tx('Price', 'السعر') : tx('Packs and prices', 'الباقات والأسعار')}</div>
          <div className="space-y-2">
            {packs.map((p, i) => (
              <div key={i} className="flex items-center gap-2">
                {!single && <Input value={p.name} onChange={(e) => setPacks(packs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} placeholder={tx('e.g. 1 month', 'مثلاً شهر')} className="min-w-0 flex-1" />}
                <span className={cx('relative inline-flex items-center', single ? 'w-40' : 'w-28')}>
                  <span className="pointer-events-none absolute start-2.5 text-sm text-ink-400">$</span>
                  <NumberInput allowNull value={p.price} onChange={(v) => setPacks(packs.map((x, j) => (j === i ? { ...x, price: v } : x)))} min={0} step="0.01" inputMode="decimal" placeholder="0.00" className="w-full ps-6" dir="ltr" />
                </span>
                {!single && <button type="button" onClick={() => setPacks(packs.filter((_, j) => j !== i))} className="grid h-10 w-10 place-items-center rounded-lg text-ink-400 hover:bg-ink-800 hover:text-red-300" aria-label={tx('Remove', 'حذف')}><X className="h-4 w-4" /></button>}
              </div>
            ))}
          </div>
          <Button size="sm" variant="ghost" className="mt-2" onClick={() => setPacks(single && !packs[0].name ? [{ name: '', price: packs[0].price }, { name: '', price: null }] : [...packs, { name: '', price: null }])}>
            <Plus className="h-3.5 w-3.5" /> {single ? tx('It has several packs (1 month, 3 months…)', 'إلو أكتر من باقة (شهر، 3 أشهر…)') : tx('Another pack', 'باقة كمان')}
          </Button>
        </div>
        <p className="rounded-lg bg-ink-800/60 p-3 text-xs leading-relaxed text-ink-300">
          {tx('Customers pay the price you set here. Orders come to you to deliver by hand (Manual queue).', 'الزبون بيدفع السعر يلي بتكتبه هون، والطلب بيوصلك لتسلّمه بإيدك (التسليم اليدوي).')}
        </p>
      </div>
    </Dialog>
  );
}

function NewSection({ onClose }: { onClose: () => void }) {
  const { tx, lang } = useNames();
  const { run, busy } = useAction();
  const [name, setName] = useState('');
  const [emoji, setEmoji] = useState('');
  const save = async () => {
    if (!name.trim()) return;
    const r = await run('save', () => api('/quick/categories', { body: { lang, name: name.trim(), emoji: emoji.trim() || null } }), { invalidate: INVALIDATE, success: tx('Section added', 'انضاف القسم') });
    if (r) onClose();
  };
  return (
    <Dialog open onClose={onClose} title={tx('New section', 'قسم جديد')}
      footer={<><Button variant="ghost" onClick={onClose}>{tx('Cancel', 'إلغاء')}</Button><Button variant="primary" disabled={!name.trim()} loading={busy === 'save'} onClick={() => void save()}><Check className="h-4 w-4" /> {tx('Add section', 'أضف القسم')}</Button></>}>
      <div className="flex gap-2">
        <Input value={emoji} onChange={(e) => setEmoji(e.target.value)} placeholder="🎮" className="w-16 text-center" aria-label={tx('Emoji', 'إيموجي')} />
        <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={tx('e.g. Games', 'مثلاً ألعاب')} className="flex-1" onKeyDown={(e) => e.key === 'Enter' && void save()} />
      </div>
      <p className="mt-3 text-xs text-ink-400">{tx('A section shows in the store once it has a product.', 'القسم بيبين بالمتجر لما يصير فيه منتج.')}</p>
    </Dialog>
  );
}

interface SupplierItem { id: string; name: string; provider: string; cost: number | null; stock: number | null; available: boolean; min_price: number | null; here: boolean }

/** Add to this store: anything a supplier sells (searched in the suppliers' own catalogs), or one of your own products. */
function AddFromList({ data, market, onClose }: { data: QData; market: string; onClose: () => void }) {
  const { tx, nm, lang } = useNames();
  const { run, busy } = useAction();
  const [tab, setTab] = useState<'supplier' | 'own'>('supplier');
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const [prices, setPrices] = useState<Record<string, number | null>>({});
  const own = market !== 'global';
  const sup = useApi<{ items: SupplierItem[] }>(tab === 'supplier' ? `/quick/supplier?market=${encodeURIComponent(market)}&q=${encodeURIComponent(term)}` : null);
  const groupName = new Map(data.groups.map((g) => [g.id, nm(g)]));
  // your own (hand-delivered) products this store does not sell yet
  const mine = data.packs
    .filter((p) => !p.here && p.manual)
    .filter((p) => {
      const s = term.toLowerCase();
      return !s || [p.name_en, p.name_ar ?? '', p.group_id ? groupName.get(p.group_id) ?? '' : ''].some((x) => x.toLowerCase().includes(s));
    })
    .slice(0, 60);

  const addSupplier = (p: SupplierItem) => run(p.id, () => api('/quick/supplier/add', { body: { market, lang, provider_product_id: p.id, price: prices[p.id] ?? null } }),
    { invalidate: [...INVALIDATE, '/quick/supplier'], success: tx('Added to this store', 'انضاف لهالمتجر') });
  const addMine = (p: QPack) => {
    const price = prices[p.id] ?? p.set_price ?? null;
    return run(p.id, () => api(`/quick/packs/${p.id}`, { method: 'PATCH', body: { market, lang, here: true, ...(price ? { price } : {}) } }), { invalidate: INVALIDATE, success: tx('Added to this store', 'انضاف لهالمتجر') });
  };
  const priceBox = (id: string, value: number | null, placeholder: string) => (
    <span className="relative inline-flex w-28 items-center" dir="ltr">
      <span className="pointer-events-none absolute left-2.5 text-sm text-ink-400">$</span>
      <NumberInput allowNull value={value} onChange={(v) => setPrices({ ...prices, [id]: v })} min={0} step="0.01" inputMode="decimal" placeholder={placeholder} className="w-full py-1.5 pl-6 text-sm" />
    </span>
  );

  return (
    <Dialog wide open onClose={onClose} title={tx('Add to this store', 'إضافة لهالمتجر')}>
      <div className="mb-3 grid grid-cols-2 gap-1 rounded-xl border border-ink-700 bg-ink-900 p-1">
        {([['supplier', tx('From suppliers', 'من الموردين')], ['own', tx('Your own products', 'من منتجاتك')]] as const).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setTab(k)} className={cx('min-h-9 rounded-lg text-sm transition', tab === k ? 'bg-gold font-semibold text-black' : 'text-ink-300 hover:bg-ink-800')}>{label}</button>
        ))}
      </div>
      <p className="mb-3 text-xs leading-relaxed text-ink-400">
        {tab === 'supplier'
          ? own ? tx('Everything your suppliers sell (ready accounts and more), delivered automatically. Set your fixed price: the grey number is the lowest allowed.', 'كل شي بيبيعه الموردين (حسابات جاهزة وغيرها)، بيتسلّم تلقائي. حط سعرك الثابت: الرقم الرمادي هو أقل سعر مسموح.')
            : tx('Everything your suppliers sell, delivered automatically. Empty price = your markup.', 'كل شي بيبيعه الموردين، بيتسلّم تلقائي. السعر الفاضي = النسبة.')
          : tx('Your hand-delivered products that this store does not sell yet.', 'منتجاتك اليدوية اللي ما بتنباع بهالمتجر لسا.')}
      </p>
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
        <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={tx('Search, e.g. ChatGPT UPI, KAST', 'ابحث، مثلاً ChatGPT UPI أو KAST')} className="ps-9" />
        {sup.isFetching && tab === 'supplier' && <Spinner className="absolute end-3 top-1/2 h-4 w-4 -translate-y-1/2" />}
      </div>
      {tab === 'supplier' ? (
        <div className={cx('divide-y divide-ink-800 transition-opacity', sup.isFetching && 'opacity-60')}>
          {sup.error && <ErrorBox error={sup.error} />}
          {(sup.data?.items ?? []).map((p) => (
            <div key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
              <div className="min-w-0 flex-1 basis-48">
                <div className="break-words text-sm" dir="auto">{p.name}</div>
                <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-ink-400">
                  <Badge tone="green"><Zap className="me-1 inline h-3 w-3" />{p.provider}</Badge>
                  <span>{tx('cost', 'التكلفة')} {usd(p.cost)}</span>
                  {p.available ? p.stock != null && <span>· {p.stock} {tx('left', 'متوفر')}</span> : <Badge tone="red">{tx('sold out now', 'خلصان حالياً')}</Badge>}
                </div>
              </div>
              {p.here ? <Badge tone="gold">✓ {tx('In this store', 'موجود بهالمتجر')}</Badge> : (
                <>
                  {priceBox(p.id, prices[p.id] ?? null, p.min_price != null ? String(p.min_price) : '0.00')}
                  <Button size="sm" variant="primary" loading={busy === p.id} disabled={own && !prices[p.id]} onClick={() => void addSupplier(p)}><Plus className="h-3.5 w-3.5" /> {tx('Add', 'أضف')}</Button>
                </>
              )}
            </div>
          ))}
          {sup.data && !sup.data.items.length && <div className="py-8 text-center text-sm text-ink-400">{tx('No supplier sells that.', 'ما في مورد بيبيع هيك.')}</div>}
          {!sup.data && !sup.error && <div className="py-8 text-center"><Spinner /></div>}
        </div>
      ) : (
        <div className="divide-y divide-ink-800">
          {mine.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
              <div className="min-w-0 flex-1 basis-48">
                <div className="break-words text-sm">{p.group_id && groupName.get(p.group_id) ? <span className="text-ink-400">{groupName.get(p.group_id)} · </span> : null}{nm(p)}</div>
                <div className="mt-1"><Delivery p={p} /></div>
              </div>
              {priceBox(p.id, prices[p.id] ?? p.set_price ?? null, p.price != null ? String(p.price) : '0.00')}
              <Button size="sm" variant="primary" loading={busy === p.id} disabled={!(prices[p.id] ?? p.set_price ?? p.price)} onClick={() => void addMine(p)}><Plus className="h-3.5 w-3.5" /> {tx('Add', 'أضف')}</Button>
            </div>
          ))}
          {!mine.length && <div className="py-8 text-center text-sm text-ink-400">{tx('Nothing to add.', 'ما في شي لتضيفه.')}</div>}
        </div>
      )}
    </Dialog>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Customer view
// ─────────────────────────────────────────────────────────────────────────────

function Preview({ url, onClose, docked }: { url: string; onClose: () => void; docked: boolean }) {
  const { tx } = useNames();
  const [n, setN] = useState(0);
  const bar = (
    <div className="flex items-center gap-1 border-b border-ink-700 px-2 py-1.5">
      <Smartphone className="ms-1 h-4 w-4 text-gold" />
      <span className="min-w-0 flex-1 truncate text-xs text-ink-300">{tx('As a customer sees it', 'متل ما بيشوفه الزبون')}</span>
      <button type="button" onClick={() => setN(n + 1)} title={tx('Reload', 'تحديث')} className="grid h-9 w-9 place-items-center rounded-lg text-ink-300 hover:bg-ink-800"><RotateCw className="h-4 w-4" /></button>
      <a href={url} target="_blank" rel="noreferrer" title={tx('Open in a new tab', 'افتح بصفحة جديدة')} className="grid h-9 w-9 place-items-center rounded-lg text-ink-300 hover:bg-ink-800"><ExternalLink className="h-4 w-4" /></a>
      <button type="button" onClick={onClose} title={tx('Close', 'إغلاق')} className="grid h-9 w-9 place-items-center rounded-lg text-ink-300 hover:bg-ink-800"><X className="h-4 w-4" /></button>
    </div>
  );
  const frame = <iframe key={n} src={url} title={tx('Store preview', 'معاينة المتجر')} className="h-full w-full flex-1 bg-black" />;
  if (docked) {
    return (
      <aside className="sticky top-0 flex h-[calc(100dvh-3rem)] w-[400px] shrink-0 flex-col overflow-hidden rounded-2xl border border-ink-700 bg-ink-900">
        {bar}{frame}
      </aside>
    );
  }
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-ink-950">
      {bar}{frame}
    </div>
  );
}

/** Wide screens show the customer view beside the editor; smaller ones open it full screen. */
function useWide(): boolean {
  const query = '(min-width: 1280px)';
  const [wide, setWide] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return wide;
}

// ─────────────────────────────────────────────────────────────────────────────
// Page
// ─────────────────────────────────────────────────────────────────────────────

export default function Quick() {
  const { tx, nm } = useNames();
  const [market, setMarket] = useState<string>(() => localStorage.getItem(MARKET_KEY) || '');
  const q = useApi<QData>(`/quick${market ? `?market=${encodeURIComponent(market)}` : ''}`);
  const [dialog, setDialog] = useState<'product' | 'section' | 'list' | null>(null);
  const [preview, setPreview] = useState(false);
  const [search, setSearch] = useState('');
  const wide = useWide();
  const live = useLiveEdit();

  // first visit: open the first store that sells only its own list (e.g. Syria), else the main one
  useEffect(() => {
    if (market || !q.data) return;
    const own = q.data.markets.length > 1 ? q.data.markets.find((m) => m.slug !== 'global' && m.url) : null;
    if (own) setMarket(own.slug);
  }, [q.data, market]);
  useEffect(() => { if (market) localStorage.setItem(MARKET_KEY, market); }, [market]);

  const view = useMemo(() => {
    const d = q.data;
    if (!d) return null;
    const s = search.trim().toLowerCase();
    const groupName = new Map(d.groups.map((g) => [g.id, `${g.name_en} ${g.name_ar ?? ''}`.toLowerCase()]));
    const packs = d.packs.filter((p) => p.here && (!s || `${p.name_en} ${p.name_ar ?? ''} ${p.group_id ? groupName.get(p.group_id) ?? '' : ''}`.toLowerCase().includes(s)));
    const byGroup = new Map<string, QPack[]>();
    for (const p of packs) if (p.group_id) byGroup.set(p.group_id, [...(byGroup.get(p.group_id) ?? []), p]);
    const groupsIn = (cat: string | null) => d.groups.filter((g) => g.category_id === cat && byGroup.has(g.id));
    const looseIn = (cat: string | null) => packs.filter((p) => !p.group_id && p.category_id === cat);
    const used = new Set(d.packs.map((p) => p.category_id));
    const sections = [...d.categories, null]
      .map((c) => ({ cat: c, groups: groupsIn(c?.id ?? null), loose: looseIn(c?.id ?? null) }))
      // a section of this store, or a new empty one (nothing in any store yet)
      .filter((x) => x.groups.length || x.loose.length || (!s && x.cat && !used.has(x.cat.id)));
    return { sections, packsOf: (g: string) => byGroup.get(g) ?? [], count: packs.length };
  }, [q.data, search]);

  if (q.isLoading && !q.data) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const d = q.data!;
  const url = d.market.url ?? `${window.location.origin}/`;
  const slug = d.market.slug;

  const actions: ReactNode = (
    <>
      <Button variant="primary" onClick={() => setDialog('product')}><Plus className="h-4 w-4" /> {tx('New product', 'منتج جديد')}</Button>
      <Button onClick={() => setDialog('list')}><ListPlus className="h-4 w-4" /> {tx('From suppliers', 'من الموردين')}</Button>
      <Button onClick={() => setDialog('section')}><FolderPlus className="h-4 w-4" /> {tx('New section', 'قسم جديد')}</Button>
      <Button onClick={() => setPreview(!preview)} className={cx(preview && 'border-gold/50 text-gold')}><Smartphone className="h-4 w-4" /> {tx('View as customer', 'شوف كزبون')}</Button>
    </>
  );

  return (
    <div className="flex gap-5">
      <div className="min-w-0 flex-1 pb-24 sm:pb-0">
        <div className="mb-4">
          <h1 className="text-xl font-semibold">{tx('My store', 'متجري')}</h1>
          <p className="mt-0.5 text-sm text-ink-400">{tx('Tap a name to rename it, type a price and it saves. Changes reach customers right away.', 'اضغط على أي اسم لتعدّله، واكتب السعر وبيتحفظ لحاله. التغيير بيوصل للزبائن فوراً.')}</p>
        </div>

        {/* the simplest way: edit right on the store's own page */}
        {d.market.url && (
          <div className="card mb-4 flex flex-col gap-3 border-gold/40 bg-gradient-to-br from-gold/[.12] to-transparent p-4 sm:flex-row sm:items-center">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-gold text-black"><Pencil className="h-5 w-5" /></span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{tx('Edit right on your store', 'عدّل مباشرة على متجرك')}</span>
              <span className="block text-sm text-ink-300">{tx('Opens your site with a pencil, + and bin on everything. Only you see them.', 'بيفتح موقعك وعلى كل شي قلم و + وسلة. انت بس بتشوفهن.')}</span>
            </span>
            <Button variant="primary" loading={live.busy} onClick={() => void live.open(slug)}><ExternalLink className="h-4 w-4" /> {tx('Open in edit mode', 'افتح وضع التعديل')}</Button>
          </div>
        )}

        {d.markets.length > 1 && (
          <div className="mb-4 flex gap-1 overflow-x-auto rounded-xl border border-ink-700 bg-ink-900 p-1">
            {d.markets.map((m) => (
              <button key={m.slug} type="button" onClick={() => setMarket(m.slug)}
                className={cx('min-h-10 flex-1 whitespace-nowrap rounded-lg px-3 text-sm transition', m.slug === slug ? 'bg-gold font-semibold text-black' : 'text-ink-300 hover:bg-ink-800')}>
                {nm(m)}
              </button>
            ))}
          </div>
        )}

        <div className="mb-4 hidden flex-wrap gap-2 sm:flex">{actions}</div>

        <div className="relative mb-4">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tx(`Search ${view?.count ?? 0} packs in this store`, `ابحث بين ${view?.count ?? 0} باقة بهالمتجر`)} className="ps-9" />
        </div>

        {q.isFetching && <div className="mb-2 flex justify-end"><Spinner className="h-3.5 w-3.5" /></div>}
        <div className="space-y-3">
          {view!.sections.map((x) => <Section key={x.cat?.id ?? 'none'} cat={x.cat} groups={x.groups} loose={x.loose} packsOf={view!.packsOf} market={slug} />)}
          {!view!.sections.length && (
            <div className="card p-8 text-center text-sm text-ink-400">
              {search ? tx('Nothing matches.', 'ما في شي بهالاسم.') : tx('This store has nothing yet — add a product.', 'هالمتجر فاضي لسا — ضيف منتج.')}
            </div>
          )}
        </div>

        <p className="mt-6 text-center text-xs text-ink-500">
          {tx('Need more (descriptions, delivery details, stock)?', 'بدك تفاصيل أكتر (وصف، تفاصيل التسليم، مخزون)؟')} <Link to="/catalog" className="text-gold hover:underline">{tx('Open the full catalog', 'افتح الكتالوج الكامل')}</Link>
        </p>
      </div>

      {preview && <Preview url={url} docked={wide} onClose={() => setPreview(false)} />}

      {/* phones: the main actions stay at the bottom */}
      <div className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-2 gap-2 border-t border-ink-700 bg-ink-900/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur sm:hidden">
        <Button variant="primary" onClick={() => setDialog('product')}><Plus className="h-4 w-4" /> {tx('New product', 'منتج جديد')}</Button>
        <Button onClick={() => setPreview(true)}><Smartphone className="h-4 w-4" /> {tx('View as customer', 'شوف كزبون')}</Button>
        <Button onClick={() => setDialog('list')}><ListPlus className="h-4 w-4" /> {tx('From suppliers', 'من الموردين')}</Button>
        <Button onClick={() => setDialog('section')}><FolderPlus className="h-4 w-4" /> {tx('New section', 'قسم جديد')}</Button>
      </div>

      {dialog === 'product' && <NewProduct data={d} market={slug} onClose={() => setDialog(null)} />}
      {dialog === 'section' && <NewSection onClose={() => setDialog(null)} />}
      {dialog === 'list' && <AddFromList data={d} market={slug} onClose={() => setDialog(null)} />}
    </div>
  );
}
