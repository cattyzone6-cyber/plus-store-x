import { useMemo, useState } from 'react';
import { Minus, Pencil, Plus, Trash2, X } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useAction, useApi } from '../lib/hooks';
import { useTx } from '../lib/i18n';
import { usd } from '../lib/format';
import { Badge, Button, Card, Dialog, Empty, ErrorBox, Field, ImageInput, Input, Loading, NumberInput, PageHeader, Select, Switch, Textarea } from '../components/ui';
import type { Category } from './Categories';

interface BundleItem { product_id: string; qty: number; name: string | null; unit_price: number | null; sold_out: boolean; needs_input: boolean; active: boolean }
interface Bundle {
  id: string; name_en: string; name_ar: string | null; description_en: string | null; description_ar: string | null;
  emoji: string | null; image_url: string | null; category_id: string | null; discount_percent: number; is_active: boolean; sort: number;
  price: { normal: number | null; price: number | null; savePercent: number; soldOut: boolean };
  unavailable: boolean;
  items: BundleItem[];
}
interface Pack { id: string; name: string; price: number | null; sold_out: boolean; needs_input: boolean }

/** Bundle price preview: sum of the packs × (1 − discount). */
function preview(items: { unit_price: number | null; qty: number }[], discount: number) {
  if (!items.length || items.some((i) => i.unit_price == null)) return null;
  const normal = items.reduce((a, i) => a + (i.unit_price ?? 0) * i.qty, 0);
  return { normal, price: Math.round(normal * (1 - Math.min(Math.max(discount, 0), 90) / 100) * 100) / 100 };
}

function BundleDialog({ bundle, cats, onClose }: { bundle: Partial<Bundle> | null; cats: Category[]; onClose: () => void }) {
  const tx = useTx();
  const [f, setF] = useState<Partial<Bundle>>(bundle ?? { is_active: true, discount_percent: 10 });
  const [items, setItems] = useState<BundleItem[]>(bundle?.items ?? []);
  const [q, setQ] = useState('');
  const packs = useApi<{ packs: Pack[] }>(`/bundles/packs${qs({ q })}`);
  const { run, busy } = useAction();
  const set = <K extends keyof Bundle>(k: K, v: Bundle[K] | null) => setF({ ...f, [k]: v });
  const p = preview(items, Number(f.discount_percent ?? 0));
  const warn = items.some((i) => i.needs_input);

  const add = (pk: Pack) => {
    if (items.some((i) => i.product_id === pk.id)) return;
    setItems([...items, { product_id: pk.id, qty: 1, name: pk.name, unit_price: pk.price, sold_out: pk.sold_out, needs_input: pk.needs_input, active: true }]);
  };
  const qty = (id: string, d: number) => setItems(items.map((i) => (i.product_id === id ? { ...i, qty: Math.min(Math.max(i.qty + d, 1), 100) } : i)));

  const save = async () => {
    const payload = {
      name_en: f.name_en ?? '', name_ar: f.name_ar || null, description_en: f.description_en || null, description_ar: f.description_ar || null,
      emoji: f.emoji || null, image_url: f.image_url || null, category_id: f.category_id || null,
      discount_percent: Number(f.discount_percent ?? 0), is_active: f.is_active ?? true,
      items: items.map((i) => ({ product_id: i.product_id, qty: i.qty })),
    };
    const ok = await run('save', () => (bundle?.id ? api(`/bundles/${bundle.id}`, { method: 'PATCH', body: payload }) : api('/bundles', { body: payload })), { success: tx('Saved', 'تم الحفظ'), invalidate: ['/bundles'] });
    if (ok) onClose();
  };

  return (
    <Dialog open onClose={onClose} wide title={bundle?.id ? tx('Edit bundle', 'تعديل الحزمة') : tx('New bundle', 'حزمة جديدة')}
      footer={<><Button onClick={onClose}>{tx('Cancel', 'إلغاء')}</Button><Button variant="primary" loading={busy === 'save'} disabled={items.length < 2 || !f.name_en} onClick={save}>{tx('Save', 'حفظ')}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tx('Name (EN)', 'الاسم (إنجليزي)')}><Input value={f.name_en ?? ''} onChange={(e) => set('name_en', e.target.value)} placeholder="AI Starter Pack" /></Field>
        <Field label={tx('Name (AR)', 'الاسم (عربي)')}><Input dir="rtl" value={f.name_ar ?? ''} onChange={(e) => set('name_ar', e.target.value)} /></Field>
        <Field label={tx('Description (EN)', 'الوصف (إنجليزي)')}><Textarea value={f.description_en ?? ''} onChange={(e) => set('description_en', e.target.value)} /></Field>
        <Field label={tx('Description (AR)', 'الوصف (عربي)')}><Textarea dir="rtl" value={f.description_ar ?? ''} onChange={(e) => set('description_ar', e.target.value)} /></Field>
        <Field label={tx('Discount %', 'الخصم %')} hint={tx('Off the sum of the packs', 'من مجموع أسعار الباقات')}><NumberInput dir="ltr" value={f.discount_percent ?? 0} onChange={(v) => set('discount_percent', v ?? 0)} /></Field>
        <Field label={tx('Category', 'القسم')} hint={tx('Also listed under Shop → 🎁 Bundles', 'تظهر أيضاً في المتجر ← 🎁 الحزم')}>
          <Select value={f.category_id ?? ''} onChange={(e) => set('category_id', e.target.value || null)} options={[{ value: '', label: tx('— no category —', '— بدون قسم —') }, ...cats.map((c) => ({ value: c.id, label: c.name_en }))]} />
        </Field>
        <Field label={tx('Image', 'الصورة')} className="sm:col-span-2"><ImageInput value={f.image_url} onChange={(v) => set('image_url', v)} placeholder={tx('https://… or upload', 'https://… أو ارفع صورة')} /></Field>
        <Switch checked={f.is_active ?? true} onChange={(v) => set('is_active', v)} label={tx('Visible in the bot', 'ظاهرة في البوت')} />
      </div>

      <h3 className="mt-5 font-medium">{tx('Packs in this bundle', 'الباقات في هذه الحزمة')} <span className="text-sm text-ink-400">({tx('at least 2', '2 على الأقل')})</span></h3>
      <div className="mt-2 space-y-2">
        {items.map((i) => (
          <div key={i.product_id} className="flex flex-wrap items-center gap-2 rounded-lg border border-ink-700 p-2">
            <div className="min-w-0 flex-1 break-words text-sm">{i.name ?? i.product_id}
              <span className="ms-2 text-ink-400" dir="ltr">{i.unit_price != null ? usd(i.unit_price) : '—'}</span>
              {i.sold_out && <Badge tone="red" className="ms-2">{tx('sold out', 'نافدة')}</Badge>}
              {i.needs_input && <Badge tone="gold" className="ms-2">{tx('asks customer input', 'تطلب بيانات من الزبون')}</Badge>}
            </div>
            <div className="flex items-center gap-1">
              <Button size="sm" variant="ghost" onClick={() => qty(i.product_id, -1)} aria-label="−"><Minus className="h-3.5 w-3.5" /></Button>
              <span className="w-8 text-center" dir="ltr">{i.qty}×</span>
              <Button size="sm" variant="ghost" onClick={() => qty(i.product_id, 1)} aria-label="+"><Plus className="h-3.5 w-3.5" /></Button>
              <Button size="sm" variant="ghost" onClick={() => setItems(items.filter((x) => x.product_id !== i.product_id))} aria-label={tx('Remove', 'إزالة')}><X className="h-3.5 w-3.5" /></Button>
            </div>
          </div>
        ))}
        {!items.length && <p className="text-sm text-ink-400">{tx('Add packs from the list below.', 'أضف باقات من القائمة بالأسفل.')}</p>}
      </div>
      {warn && <p className="mt-2 text-sm text-amber-300">{tx('Packs that ask the customer for input (email, account…) cannot be sold in a bundle — the bot shows it as unavailable.', 'الباقات التي تطلب بيانات من الزبون (إيميل، حساب…) لا يمكن بيعها في حزمة — يعرضها البوت كغير متاحة.')}</p>}
      {p && (
        <div className="mt-3 rounded-lg bg-ink-800/60 p-3 text-sm">
          {tx('One by one', 'منفردة')}: <s dir="ltr">{usd(p.normal)}</s> · {tx('Bundle price', 'سعر الحزمة')}: <b className="text-gold" dir="ltr">{usd(p.price)}</b>
          <span className="block text-xs text-ink-400">{tx('Public prices; resellers and discounts apply on top of each pack in the bot.', 'أسعار عامة؛ الموزّعون والخصومات تُطبّق على كل باقة في البوت.')}</span>
        </div>
      )}

      <div className="mt-4">
        <Field label={tx('Find packs', 'ابحث عن باقات')}><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tx('Name…', 'الاسم…')} /></Field>
        <div className="mt-2 max-h-64 space-y-1 overflow-y-auto">
          {packs.isLoading && <Loading />}
          {packs.data?.packs.map((pk) => (
            <button key={pk.id} type="button" onClick={() => add(pk)} disabled={items.some((i) => i.product_id === pk.id)}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-start text-sm hover:bg-ink-800 disabled:opacity-40">
              <span className="min-w-0 break-words">{pk.name} {pk.sold_out && <Badge tone="red">{tx('sold out', 'نافدة')}</Badge>}{pk.needs_input && <Badge tone="gold">{tx('input', 'بيانات')}</Badge>}</span>
              <span className="shrink-0 text-ink-400" dir="ltr">{pk.price != null ? usd(pk.price) : '—'} <Plus className="inline h-3.5 w-3.5" /></span>
            </button>
          ))}
        </div>
      </div>
    </Dialog>
  );
}

export default function Bundles() {
  const tx = useTx();
  const q = useApi<{ bundles: Bundle[] }>('/bundles');
  const cats = useApi<{ categories: Category[] }>('/categories');
  const { run } = useAction();
  const [edit, setEdit] = useState<Partial<Bundle> | null | undefined>(undefined);
  const catName = useMemo(() => new Map((cats.data?.categories ?? []).map((c) => [c.id, c.name_en])), [cats.data]);
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const list = q.data!.bundles;

  return (
    <>
      <PageHeader title={tx('Bundles', 'الحزم')} sub={tx('Several packs sold together at a discount. Paid from the wallet; each pack is delivered as its own order.', 'عدة باقات تُباع معاً بخصم. الدفع من المحفظة، وكل باقة تُسلَّم كطلب مستقل.')}
        actions={<Button variant="primary" onClick={() => setEdit(null)}><Plus className="h-4 w-4" /> {tx('New bundle', 'حزمة جديدة')}</Button>} />
      {!list.length ? <Card><Empty>{tx('No bundles yet.', 'لا توجد حزم بعد.')}</Empty></Card> : (
        <div className="grid gap-3 md:grid-cols-2">
          {list.map((b) => (
            <Card key={b.id} title={<span className="break-words">{b.emoji ?? '🎁'} {b.name_en}</span>}
              actions={<>
                <Button size="sm" variant="ghost" onClick={() => setEdit(b)} aria-label={tx('Edit', 'تعديل')}><Pencil className="h-3.5 w-3.5" /></Button>
                <Button size="sm" variant="ghost" aria-label={tx('Delete', 'حذف')} onClick={() => {
                  if (confirm(tx(`Delete the bundle "${b.name_en}"? Its packs stay in the store.`, `حذف الحزمة "${b.name_en}"؟ باقاتها تبقى في المتجر.`))) void run('del', () => api(`/bundles/${b.id}`, { method: 'DELETE' }), { success: tx('Deleted', 'تم الحذف'), invalidate: ['/bundles'] });
                }}><Trash2 className="h-3.5 w-3.5" /></Button>
              </>}>
              <div className="flex flex-wrap gap-1">
                {b.is_active ? <Badge tone="green">{tx('visible', 'ظاهرة')}</Badge> : <Badge>{tx('hidden', 'مخفية')}</Badge>}
                {b.unavailable && <Badge tone="red">{tx('not buyable', 'غير قابلة للشراء')}</Badge>}
                {!b.unavailable && b.price.soldOut && <Badge tone="red">{tx('sold out', 'نافدة')}</Badge>}
                <Badge tone="gold"><span dir="ltr">−{b.discount_percent}%</span></Badge>
                {b.category_id && <Badge>{catName.get(b.category_id) ?? ''}</Badge>}
              </div>
              <ul className="mt-2 space-y-0.5 text-sm">
                {b.items.map((i) => <li key={i.product_id} className="break-words">{i.qty}× {i.name ?? '—'} <span className="text-ink-400" dir="ltr">{i.unit_price != null ? usd(i.unit_price) : '—'}</span></li>)}
              </ul>
              {b.price.price != null && (
                <p className="mt-2 text-sm">{tx('Price', 'السعر')}: <s className="text-ink-400" dir="ltr">{usd(b.price.normal)}</s> <b className="text-gold" dir="ltr">{usd(b.price.price)}</b></p>
              )}
            </Card>
          ))}
        </div>
      )}
      {edit !== undefined && <BundleDialog bundle={edit} cats={cats.data?.categories ?? []} onClose={() => setEdit(undefined)} />}
    </>
  );
}
