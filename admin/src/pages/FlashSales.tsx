import { useMemo, useState } from 'react';
import { Flame, Plus, Square, Play } from 'lucide-react';
import { api, qs } from '../lib/api';
import { useAction, useApi, useIsOwner } from '../lib/hooks';
import { useTx } from '../lib/i18n';
import { dt, fromLocalInput, toLocalInput } from '../lib/format';
import { Badge, Button, Card, Dialog, Empty, ErrorBox, Field, Input, Loading, NumberInput, PageHeader, Select } from '../components/ui';

interface Sale {
  id: string; scope: 'all' | 'category' | 'group' | 'product'; target_id: string | null; percent: number;
  starts_at: string; ends_at: string; active: boolean; title_en: string | null; title_ar: string | null;
}
interface Named { id: string; name_en: string }

function SaleDialog({ onClose }: { onClose: () => void }) {
  const tx = useTx();
  const [scope, setScope] = useState<Sale['scope']>('all');
  const [target, setTarget] = useState('');
  const [percent, setPercent] = useState<number | null>(20);
  const [starts, setStarts] = useState(toLocalInput(new Date().toISOString()));
  const [ends, setEnds] = useState(toLocalInput(new Date(Date.now() + 24 * 3600_000).toISOString()));
  const [titleEn, setTitleEn] = useState('');
  const [titleAr, setTitleAr] = useState('');
  const [q, setQ] = useState('');
  const cats = useApi<{ categories: Named[] }>(scope === 'category' ? '/categories' : null);
  const groups = useApi<{ groups: Named[] }>(scope === 'group' ? '/groups' : null);
  const packs = useApi<{ items: Named[] }>(scope === 'product' ? `/products${qs({ q, limit: 30, active: 'true' })}` : null);
  const { run, busy } = useAction();

  const options = useMemo(() => {
    const list = scope === 'category' ? cats.data?.categories : scope === 'group' ? groups.data?.groups : scope === 'product' ? packs.data?.items : [];
    return (list ?? []).map((x) => ({ value: x.id, label: x.name_en }));
  }, [scope, cats.data, groups.data, packs.data]);

  const save = async () => {
    const ok = await run('save', () => api('/flash-sales', {
      body: {
        scope, target_id: scope === 'all' ? null : target || null, percent: percent ?? 0,
        starts_at: fromLocalInput(starts) ?? undefined, ends_at: fromLocalInput(ends),
        title_en: titleEn || null, title_ar: titleAr || null,
      },
    }), { success: tx('Flash sale created', 'تم إنشاء العرض'), invalidate: ['/flash-sales'] });
    if (ok) onClose();
  };

  return (
    <Dialog open onClose={onClose} title={tx('New flash sale', 'عرض جديد')}
      footer={<><Button onClick={onClose}>{tx('Cancel', 'إلغاء')}</Button><Button variant="primary" loading={busy === 'save'} disabled={!percent || (scope !== 'all' && !target)} onClick={save}>{tx('Create', 'إنشاء')}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tx('Sale on', 'العرض على')}>
          <Select value={scope} onChange={(e) => { setScope(e.target.value as Sale['scope']); setTarget(''); }} options={[
            { value: 'all', label: tx('The whole store', 'كل المتجر') },
            { value: 'category', label: tx('A category', 'قسم') },
            { value: 'group', label: tx('A product', 'منتج') },
            { value: 'product', label: tx('One pack', 'باقة واحدة') },
          ]} />
        </Field>
        <Field label={tx('Discount %', 'الخصم %')} hint={tx('Never below cost + minimum margin', 'لا ينزل السعر عن التكلفة + أقل هامش ربح')}>
          <NumberInput dir="ltr" value={percent} onChange={setPercent} />
        </Field>
        {scope === 'product' && (
          <Field label={tx('Search packs', 'بحث في الباقات')} className="sm:col-span-2"><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="CapCut…" /></Field>
        )}
        {scope !== 'all' && (
          <Field label={tx('Choose', 'اختر')} className="sm:col-span-2">
            <Select value={target} onChange={(e) => setTarget(e.target.value)} options={[{ value: '', label: tx('— choose —', '— اختر —') }, ...options]} />
          </Field>
        )}
        <Field label={tx('Starts', 'يبدأ')}><Input type="datetime-local" dir="ltr" value={starts} onChange={(e) => setStarts(e.target.value)} /></Field>
        <Field label={tx('Ends', 'ينتهي')}><Input type="datetime-local" dir="ltr" value={ends} onChange={(e) => setEnds(e.target.value)} /></Field>
        <Field label={tx('Name (EN, optional)', 'الاسم (إنجليزي، اختياري)')}><Input value={titleEn} onChange={(e) => setTitleEn(e.target.value)} placeholder="Weekend sale" /></Field>
        <Field label={tx('Name (AR, optional)', 'الاسم (عربي، اختياري)')}><Input dir="rtl" value={titleAr} onChange={(e) => setTitleAr(e.target.value)} placeholder="عرض نهاية الأسبوع" /></Field>
      </div>
    </Dialog>
  );
}

export default function FlashSales() {
  const tx = useTx();
  const owner = useIsOwner();
  const [open, setOpen] = useState(false);
  const q = useApi<{ sales: Sale[] }>('/flash-sales');
  const { run, busy } = useAction();
  const now = Date.now();

  const status = (s: Sale) => {
    if (!s.active) return <Badge tone="gray">{tx('stopped', 'متوقف')}</Badge>;
    if (new Date(s.ends_at).getTime() <= now) return <Badge tone="gray">{tx('ended', 'انتهى')}</Badge>;
    if (new Date(s.starts_at).getTime() > now) return <Badge tone="blue">{tx('scheduled', 'مجدول')}</Badge>;
    return <Badge tone="green">{tx('live', 'يعمل الآن')}</Badge>;
  };
  const scopeLabel = (s: Sale) => ({ all: tx('Whole store', 'كل المتجر'), category: tx('Category', 'قسم'), group: tx('Product', 'منتج'), product: tx('Pack', 'باقة') })[s.scope];

  return (
    <div className="space-y-4">
      <PageHeader title={tx('Flash sales', 'العروض')}
        sub={tx('A % off for a limited time. The bot shows “🔥 −20% · ends in 3h 20m” on the pack.', 'خصم لفترة محدودة. البوت يعرض «🔥 −20% · ينتهي خلال 3 س 20 د» على الباقة.')}
        actions={owner ? <Button variant="primary" onClick={() => setOpen(true)}><Plus className="h-4 w-4" /> {tx('New sale', 'عرض جديد')}</Button> : undefined} />
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} /> : !q.data?.sales.length ? <Empty>{tx('No flash sales yet.', 'لا توجد عروض بعد.')}</Empty> : (
        <div className="space-y-2">
          {q.data.sales.map((s) => (
            <Card key={s.id}>
              <div className="flex flex-wrap items-center gap-3">
                <Flame className="h-5 w-5 text-gold" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <b dir="ltr">−{Number(s.percent)}%</b>
                    <span>{tx(s.title_en || '', s.title_ar || s.title_en || '') || scopeLabel(s)}</span>
                    {status(s)}
                  </div>
                  <p className="text-xs text-ink-400"><span dir="ltr">{dt(s.starts_at)}</span> → <span dir="ltr">{dt(s.ends_at)}</span> · {scopeLabel(s)}</p>
                </div>
                {owner && new Date(s.ends_at).getTime() > now && (
                  <Button size="sm" variant={s.active ? 'danger' : 'success'} loading={busy === s.id}
                    onClick={() => void run(s.id, () => api(`/flash-sales/${s.id}`, { method: 'PATCH', body: { active: !s.active } }), { success: tx('Saved', 'تم الحفظ'), invalidate: ['/flash-sales'] })}>
                    {s.active ? <><Square className="h-4 w-4" /> {tx('Stop', 'إيقاف')}</> : <><Play className="h-4 w-4" /> {tx('Resume', 'استئناف')}</>}
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
      {open && <SaleDialog onClose={() => setOpen(false)} />}
    </div>
  );
}
