import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, type Currency, type Deposit, type Method } from '../lib/api';
import { useBoot } from '../lib/boot';
import { ErrorBox, Notice, PageLoading, Spinner, errorText } from '../components/ui';
import { BackLink } from './Category';

interface Methods {
  methods: Method[];
  max: number;
  max_label: string;
  presets: { usd: number; label: string }[];
  currency: Currency;
}

export function TopUpPage() {
  const { t, lang } = useBoot();
  const [params] = useSearchParams();
  const orderCode = params.get('order');
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['topup-methods', lang], queryFn: () => api<Methods>('/topup/methods') });
  const [method, setMethod] = useState('');
  const [variant, setVariant] = useState('');
  const [preset, setPreset] = useState<number | null>(null);
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const m = q.data?.methods.find((x) => x.method === method);
  useEffect(() => {
    if (q.data && !method && q.data.methods.length) setMethod(q.data.methods[0].method);
  }, [q.data, method]);
  useEffect(() => {
    setVariant(m?.variants[0]?.id ?? '');
  }, [m]);

  if (q.isLoading) return <PageLoading />;
  if (q.error || !q.data) return <ErrorBox error={q.error} retry={() => void q.refetch()} />;
  const data = q.data;

  const submit = async () => {
    setErr('');
    const body: Record<string, unknown> = { method };
    if (variant) body.variant = variant;
    if (orderCode) body.order_code = orderCode;
    else if (custom.trim()) body.amount = Number(custom.replace(/[,\s]/g, ''));
    else if (preset != null) body.amount_usd = preset;
    else {
      setErr(t('topup_amount'));
      return;
    }
    setBusy(true);
    try {
      const r = await api<{ deposit: Deposit }>('/deposits', { body });
      nav(`/topup/${r.deposit.id}`);
    } catch (e) {
      setErr(errorText(e, t));
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl">
      <BackLink to={orderCode ? `/orders/${orderCode}` : '/account'} label={t('back')} />
      <h1 className="mb-6 text-2xl font-bold tracking-tight">{orderCode ? t('topup_for_order', { code: orderCode }) : t('topup_title')}</h1>
      {!data.methods.length ? <Notice tone="warn">{t('topup_none')}</Notice> : (
        <div className="panel space-y-6 p-5">
          <div>
            <div className="mb-2 text-sm font-semibold">{t('topup_method')}</div>
            <div className="grid gap-2 sm:grid-cols-2">
              {data.methods.map((x) => (
                <button key={x.method} type="button" onClick={() => setMethod(x.method)}
                  className={`rounded-2xl border px-4 py-3 text-start transition ${method === x.method ? 'border-accent bg-accent/5 ring-4 ring-accent/10' : 'border-line hover:border-accent/40 dark:border-line-dark'}`}>
                  <div className="text-sm font-semibold">{x.name}</div>
                  <div className="mt-0.5 text-xs muted">{x.automatic ? t('topup_auto') : t('topup_manual')} · {t('topup_min', { amount: x.min_label })}</div>
                </button>
              ))}
            </div>
          </div>

          {m && m.variants.length > 1 && (
            <div>
              <div className="mb-2 text-sm font-semibold">{t('topup_variant')}</div>
              <div className="flex flex-wrap gap-2">
                {m.variants.map((v) => (
                  <button key={v.id} type="button" onClick={() => setVariant(v.id)}
                    className={`rounded-full border px-4 py-2 text-sm font-medium transition ${variant === v.id ? 'border-accent bg-accent text-white' : 'border-line hover:border-accent/40 dark:border-line-dark'}`}>
                    {v.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {!orderCode && (
            <div>
              <div className="mb-2 text-sm font-semibold">{t('topup_amount')}</div>
              {data.presets.length > 0 && (
                <div className="mb-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {data.presets.map((p) => (
                    <button key={p.usd} type="button" onClick={() => { setPreset(p.usd); setCustom(''); }}
                      className={`rounded-2xl border px-2 py-3 text-sm font-semibold transition ${preset === p.usd && !custom ? 'border-accent bg-accent/5 text-accent ring-4 ring-accent/10' : 'border-line hover:border-accent/40 dark:border-line-dark'}`}>
                      {p.label}
                    </button>
                  ))}
                </div>
              )}
              <input className="field" inputMode="decimal" dir="ltr" placeholder={t('topup_custom', { currency: data.currency })}
                value={custom} onChange={(e) => setCustom(e.target.value)} />
            </div>
          )}

          {err && <Notice tone="bad">{err}</Notice>}
          <button className="btn-primary w-full py-3.5" onClick={submit} disabled={busy || !method}>
            {busy ? <Spinner className="h-5 w-5 border-white/30 border-t-white" /> : t('topup_continue')}
          </button>
        </div>
      )}
    </div>
  );
}
