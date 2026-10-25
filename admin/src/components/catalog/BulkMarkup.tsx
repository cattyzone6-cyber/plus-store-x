import { useState } from 'react';
import { Percent } from 'lucide-react';
import { api } from '../../lib/api';
import { useAction, useApi } from '../../lib/hooks';
import { useTx } from '../../lib/i18n';
import { Button, Dialog, Field, NumberInput, Select, useToast } from '../ui';

type Action = 'set' | 'adjust' | 'clear';

/**
 * Bulk markup: set a markup %, raise / lower it by some points, or clear custom markup so the
 * pack follows its provider's (or the store's) default again. For the selected packs, or every
 * pack of a category or a provider. Packs with a fixed (manual) price are left alone.
 */
export function BulkMarkupButton({ ids, onDone }: { ids?: string[]; onDone?: () => void }) {
  const tx = useTx();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}><Percent className="h-4 w-4" /> {ids?.length ? tx('Markup…', 'نسبة الربح…') : tx('Bulk markup', 'نسبة ربح جماعية')}</Button>
      {open && <BulkMarkupDialog ids={ids} onClose={() => setOpen(false)} onDone={() => { setOpen(false); onDone?.(); }} />}
    </>
  );
}

function BulkMarkupDialog({ ids, onClose, onDone }: { ids?: string[]; onClose: () => void; onDone: () => void }) {
  const tx = useTx();
  const toast = useToast();
  const { run, busy } = useAction();
  const cats = useApi<{ categories: { id: string; name_en: string }[] }>('/categories');
  const provs = useApi<{ providers: { id: string; name: string }[] }>('/providers');
  const hasSel = !!ids?.length;
  const [scope, setScope] = useState<'selected' | 'category' | 'provider'>(hasSel ? 'selected' : 'category');
  const [target, setTarget] = useState('');
  const [action, setAction] = useState<Action>('set');
  const [value, setValue] = useState<number | null>(50);

  const ready = (scope === 'selected' ? hasSel : !!target) && (action === 'clear' || value != null);
  const apply = async () => {
    const body = {
      action, value: action === 'clear' ? undefined : value,
      ...(scope === 'selected' ? { ids } : scope === 'category' ? { category_id: target } : { provider_id: target }),
    };
    const r = await run('markup', () => api<{ updated: number; skipped_manual: number }>('/pricing/bulk', { body }), { invalidate: ['/products', '/groups', '/catalog'] });
    if (r) {
      toast(r.skipped_manual
        ? tx(`Updated ${r.updated} packs, skipped ${r.skipped_manual} with a fixed price`, `تم تحديث ${r.updated} باقة، وتُركت ${r.skipped_manual} بسعر ثابت`)
        : tx(`Updated ${r.updated} packs`, `تم تحديث ${r.updated} باقة`));
      onDone();
    }
  };

  return (
    <Dialog open onClose={onClose} title={tx('Bulk markup', 'نسبة ربح جماعية')}
      footer={<><Button onClick={onClose}>{tx('Cancel', 'إلغاء')}</Button><Button variant="primary" disabled={!ready} loading={busy === 'markup'} onClick={apply}>{tx('Apply', 'تطبيق')}</Button></>}>
      <div className="space-y-3">
        <Field label={tx('Which packs', 'أي باقات')}>
          <Select value={scope} onChange={(e) => { setScope(e.target.value as typeof scope); setTarget(''); }} options={[
            ...(hasSel ? [{ value: 'selected', label: tx(`Selected (${ids!.length})`, `المحددة (${ids!.length})`) }] : []),
            { value: 'category', label: tx('Every pack in a category', 'كل باقات قسم') },
            { value: 'provider', label: tx('Every pack from a provider', 'كل باقات مزوّد') },
          ]} />
        </Field>
        {scope === 'category' && (
          <Field label={tx('Category', 'القسم')}>
            <Select value={target} onChange={(e) => setTarget(e.target.value)} options={[{ value: '', label: tx('Choose…', 'اختر…') }, ...(cats.data?.categories ?? []).map((c) => ({ value: c.id, label: c.name_en }))]} />
          </Field>
        )}
        {scope === 'provider' && (
          <Field label={tx('Provider', 'المزوّد')}>
            <Select value={target} onChange={(e) => setTarget(e.target.value)} options={[{ value: '', label: tx('Choose…', 'اختر…') }, ...(provs.data?.providers ?? []).map((p) => ({ value: p.id, label: p.name.trim() }))]} />
          </Field>
        )}
        <Field label={tx('Change', 'التغيير')}>
          <Select value={action} onChange={(e) => setAction(e.target.value as Action)} options={[
            { value: 'set', label: tx('Set the markup to…', 'اجعل نسبة الربح…') },
            { value: 'adjust', label: tx('Raise or lower the markup by… (e.g. 10 or -5)', 'ارفع أو اخفض النسبة بمقدار… (مثل 10 أو ‎-5)') },
            { value: 'clear', label: tx("Clear custom markup (use the provider's default)", 'إلغاء النسبة الخاصة (استخدم نسبة المزوّد)') },
          ]} />
        </Field>
        {action !== 'clear' && (
          <Field label={action === 'set' ? tx('Markup %', 'نسبة الربح %') : tx('Points (+/−)', 'نقاط (+/−)')}>
            <NumberInput value={value} onChange={setValue} />
          </Field>
        )}
        <p className="text-xs text-ink-400">{tx('Packs with a fixed price are not changed. The price rounding setting still applies.', 'الباقات ذات السعر الثابت لا تتغير. إعداد تقريب السعر يبقى مطبّقاً.')}</p>
      </div>
    </Dialog>
  );
}
