import { useState } from 'react';
import { Copy, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { useAction, useApi } from '../lib/hooks';
import { useTx } from '../lib/i18n';
import { Badge, Button, Card, Dialog, Empty, ErrorBox, Field, Input, Loading, NumberInput, Switch, Textarea, useToast } from './ui';
import type { ApiSpecJson } from './SpecDialog';

interface Gateway {
  id: string; method: string; name_en: string; name_ar: string; enabled: boolean; fee_percent: number; min_amount: number;
  base_url: string; spec: ApiSpecJson; webhook_url: string;
  token: { set: boolean; masked: string }; webhook_secret: { set: boolean; masked: string };
}

type Draft = Omit<Gateway, 'method' | 'webhook_url' | 'token' | 'webhook_secret' | 'spec'> & { spec: unknown };

const ID_RE = /^[a-z0-9][a-z0-9-]{1,30}$/;

function GatewayDialog({ initial, existing, onClose }: { initial: Draft; existing: Gateway | null; onClose: () => void }) {
  const tx = useTx();
  const { run, busy } = useAction();
  const [d, setD] = useState<Draft>(initial);
  const [specText, setSpecText] = useState(initial.spec ? JSON.stringify(initial.spec, null, 2) : '');
  const [token, setToken] = useState('');
  const [secret, setSecret] = useState('');
  const [errors, setErrors] = useState<string[]>([]);

  const parseSpec = (): unknown => {
    try { return JSON.parse(specText); } catch { return specText; }
  };
  const validate = async (): Promise<boolean> => {
    const r = await run('check', () => api<{ valid: boolean; errors: string[] }>('/specs/validate', { body: { spec: parseSpec() } }));
    if (!r) return false;
    setErrors(r.errors);
    return r.valid;
  };
  const save = async () => {
    if (!ID_RE.test(d.id)) return setErrors([tx('The id must be 2-31 characters: a-z, 0-9 and -', 'المعرّف من 2 إلى 31 حرفاً: a-z و0-9 و-')]);
    if (!(await validate())) return;
    const ok = await run('save', async () => {
      await api(`/payments/custom/${d.id}`, { method: 'PUT', body: { ...d, spec: parseSpec() } });
      if (token.trim()) await api(`/payments/custom/${d.id}/secret`, { method: 'PUT', body: { which: 'token', value: token.trim() } });
      if (secret.trim()) await api(`/payments/custom/${d.id}/secret`, { method: 'PUT', body: { which: 'webhook_secret', value: secret.trim() } });
      return true;
    }, { success: tx('Payment method saved', 'تم حفظ طريقة الدفع'), invalidate: ['/payments/custom', '/settings'] });
    if (ok) onClose();
  };

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD({ ...d, [k]: v });
  return (
    <Dialog open onClose={onClose} wide title={existing ? tx(`Edit ${existing.name_en}`, `تعديل ${existing.name_ar || existing.name_en}`) : tx('Add custom payment method', 'إضافة طريقة دفع مخصّصة')}
      footer={<><Button onClick={onClose}>{tx('Cancel', 'إلغاء')}</Button><Button variant="primary" loading={busy === 'save'} onClick={() => void save()}>{tx('Save', 'حفظ')}</Button></>}>
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={tx('Id', 'المعرّف')} hint={tx('a-z, 0-9, -', 'a-z و0-9 و-')}><Input dir="ltr" value={d.id} disabled={!!existing} onChange={(e) => set('id', e.target.value.toLowerCase())} /></Field>
          <Field label={tx('Name (English)', 'الاسم (إنجليزي)')}><Input value={d.name_en} onChange={(e) => set('name_en', e.target.value)} /></Field>
          <Field label={tx('Name (Arabic)', 'الاسم (عربي)')}><Input dir="rtl" value={d.name_ar} onChange={(e) => set('name_ar', e.target.value)} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label={tx('Fee %', 'الرسوم %')}><NumberInput value={d.fee_percent} onChange={(v) => set('fee_percent', v ?? 0)} min={0} /></Field>
          <Field label={tx('Minimum ($)', 'الحد الأدنى ($)')}><NumberInput value={d.min_amount} onChange={(v) => set('min_amount', v ?? 0)} min={0} /></Field>
          <Field label={tx('Base URL (optional)', 'الرابط الأساسي (اختياري)')} hint={tx('Empty = the one in the definition', 'فارغ = الموجود في التعريف')}><Input dir="ltr" value={d.base_url} onChange={(e) => set('base_url', e.target.value)} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={tx('API token', 'توكن الـ API')} hint={existing?.token.set ? tx(`Current: ${existing.token.masked} — leave empty to keep`, `الحالي: ${existing.token.masked} — اتركه فارغاً للإبقاء عليه`) : undefined}>
            <Input dir="ltr" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
          </Field>
          <Field label={tx('Webhook secret', 'سر الـ Webhook')} hint={existing?.webhook_secret.set ? tx(`Current: ${existing.webhook_secret.masked}`, `الحالي: ${existing.webhook_secret.masked}`) : tx('Needed when the definition signs its webhooks', 'مطلوب إذا كان التعريف يوقّع الـ webhook')}>
            <Input dir="ltr" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
          </Field>
        </div>
        <Switch checked={d.enabled} onChange={(v) => set('enabled', v)} label={tx('Show to customers', 'إظهار للزبائن')} />
        <Field label={tx('API definition (JSON)', 'تعريف الـ API (JSON)')} hint={tx('Paste the definition. Checked when you save.', 'الصق التعريف. يُفحص عند الحفظ.')}>
          <Textarea dir="ltr" rows={12} className="font-mono text-xs" value={specText} onChange={(e) => setSpecText(e.target.value)} />
        </Field>
        <Button size="sm" loading={busy === 'check'} onClick={() => void validate().then((ok) => ok && setErrors([]))}>{tx('Check definition', 'فحص التعريف')}</Button>
        {errors.length > 0 && <ErrorBox error={errors.join(' · ')} />}
      </div>
    </Dialog>
  );
}

const EMPTY: Draft = { id: '', name_en: '', name_ar: '', enabled: false, fee_percent: 0, min_amount: 0, base_url: '', spec: null };

/** Settings → Payments: payment methods run from API definitions (JSON) pasted by the owner. */
export function CustomGateways() {
  const tx = useTx();
  const toast = useToast();
  const q = useApi<{ gateways: Gateway[] }>('/payments/custom');
  const { run, busy } = useAction();
  const [edit, setEdit] = useState<{ draft: Draft; existing: Gateway | null } | null>(null);
  const [tests, setTests] = useState<Record<string, { ok: boolean; message: string }>>({});
  const gateways = q.data?.gateways ?? [];

  const draftOf = (g: Gateway): Draft => ({ id: g.id, name_en: g.name_en, name_ar: g.name_ar, enabled: g.enabled, fee_percent: g.fee_percent, min_amount: g.min_amount, base_url: g.base_url, spec: g.spec });

  return (
    <Card title={tx('Custom payment methods', 'طرق دفع مخصّصة')} actions={<>
      <Button size="sm" variant="primary" onClick={() => setEdit({ draft: EMPTY, existing: null })}><Plus className="h-3.5 w-3.5" /> {tx('Paste definition', 'لصق تعريف')}</Button>
    </>}>
      <p className="mb-3 text-xs text-ink-400">{tx('Any payment API described by a JSON definition you paste. Customers see it in the deposit methods with its own name.',
        'أي واجهة دفع موصوفة بتعريف JSON تلصقه. يراها الزبون ضمن طرق الشحن باسمها.')}</p>
      {q.isLoading && <Loading />}
      <ErrorBox error={q.error} />
      {!q.isLoading && gateways.length === 0 && <Empty>{tx('None yet.', 'لا يوجد بعد.')}</Empty>}
      <div className="space-y-3">
        {gateways.map((g) => (
          <div key={g.id} className="rounded-lg border border-ink-700 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{g.name_en}{g.name_ar ? ` · ${g.name_ar}` : ''}</span>
                <Badge tone={g.enabled ? 'green' : 'gray'}>{g.enabled ? tx('on', 'مفعّلة') : tx('off', 'متوقفة')}</Badge>
                <Badge>{`${g.spec?.name ?? '?'} v${g.spec?.version ?? '?'}`}</Badge>
                {!g.token.set && <Badge tone="red">{tx('no token', 'بلا توكن')}</Badge>}
              </div>
              <div className="flex flex-wrap gap-1">
                <Button size="sm" loading={busy === `t${g.id}`} onClick={async () => {
                  const r = await run(`t${g.id}`, () => api<{ result: { ok: boolean; message: string } }>(`/payments/test/${g.method}`, { method: 'POST' }));
                  if (r) setTests({ ...tests, [g.id]: r.result });
                }}>{tx('Test', 'اختبار')}</Button>
                <Button size="sm" variant="ghost" aria-label={tx('Edit', 'تعديل')} onClick={() => setEdit({ draft: draftOf(g), existing: g })}><Pencil className="h-3.5 w-3.5" /></Button>
                <Button size="sm" variant="ghost" aria-label={tx('Delete', 'حذف')} onClick={() => {
                  if (confirm(tx(`Delete ${g.name_en}? Its saved token is removed too.`, `حذف ${g.name_ar || g.name_en}؟ سيُحذف التوكن المحفوظ أيضاً.`))) void run(`d${g.id}`, () => api(`/payments/custom/${g.id}`, { method: 'DELETE' }), { success: tx('Deleted', 'تم الحذف'), invalidate: ['/payments/custom', '/settings'] });
                }}><Trash2 className="h-3.5 w-3.5" /></Button>
              </div>
            </div>
            {g.webhook_url && g.spec && 'webhook' in g.spec && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-400">
                {tx('Webhook URL for the provider:', 'رابط الـ Webhook للمزوّد:')} <code dir="ltr" className="break-all">{g.webhook_url}</code>
                <Button size="sm" variant="ghost" aria-label={tx('Copy', 'نسخ')} onClick={() => void navigator.clipboard.writeText(g.webhook_url).then(() => toast(tx('Copied', 'تم النسخ')))}><Copy className="h-3 w-3" /></Button>
              </div>
            )}
            {tests[g.id] && <div className={`mt-2 text-sm ${tests[g.id].ok ? 'text-emerald-400' : 'text-red-400'}`}>{tests[g.id].ok ? '✓' : '✗'} {tests[g.id].message}</div>}
          </div>
        ))}
      </div>

      {edit && <GatewayDialog initial={edit.draft} existing={edit.existing} onClose={() => setEdit(null)} />}
    </Card>
  );
}
