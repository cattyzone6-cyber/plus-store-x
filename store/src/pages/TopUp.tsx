import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Check, Zap } from 'lucide-react';
import { api, type Currency, type Deposit, type Method } from '../lib/api';
import { useBoot } from '../lib/boot';
import { ErrorBox, Notice, Skeleton, Spinner, errorText } from '../components/ui';
import { BackLink } from './Category';

interface Methods {
  methods: Method[];
  max: number;
  max_label: string;
  presets: { usd: number; label: string }[];
  currency: Currency;
}

function Radio({ on }: { on: boolean }) {
  return (
    <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 transition ${on ? 'border-accent bg-accent text-accent-fg' : 'border-line'}`}>
      {on && <Check className="h-3 w-3" strokeWidth={3.5} />}
    </span>
  );
}

export function TopUpPage() {
  const { t, lang, money, boot } = useBoot();
  const [params] = useSearchParams();
  const orderCode = params.get('order');
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['topup-methods', lang], queryFn: () => api<Methods>('/topup/methods') });
  const [method, setMethod] = useState('');
  const [variant, setVariant] = useState('');
  const [preset, setPreset] = useState<number | null>(() => (Number(params.get('usd')) > 0 ? Number(params.get('usd')) : null));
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

  if (q.isLoading) return <div className="mx-auto max-w-xl space-y-4"><Skeleton className="h-10 w-56" /><Skeleton className="h-96 rounded-[22px]" /></div>;
  if (q.error || !q.data) return <ErrorBox error={q.error} retry={() => void q.refetch()} />;
  const data = q.data;
  const customNum = Number(custom.replace(/[,\s]/g, ''));
  const addUsd = custom.trim() ? (data.currency === 'SYP' ? customNum / boot.market.rate : customNum) : preset;

  const submit = async () => {
    setErr('');
    const body: Record<string, unknown> = { method };
    if (variant) body.variant = variant;
    if (orderCode) body.order_code = orderCode;
    else if (custom.trim()) body.amount = customNum;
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
      <span className="eyebrow"><span className="dot" />{t('nav_wallet')} · {boot.user?.balance_label}</span>
      <h1 className="mb-7 mt-3 text-3xl font-bold sm:text-4xl">{orderCode ? t('topup_for_order', { code: orderCode }) : t('topup_title')}</h1>

      {!data.methods.length ? <Notice tone="warn">{t('topup_none')}</Notice> : (
        <div className="space-y-7">
          <fieldset>
            <legend className="label">{t('topup_method')}</legend>
            <div className="overflow-hidden rounded-[18px] border border-line bg-surface">
              {data.methods.map((x, i) => (
                <button key={x.method} type="button" onClick={() => setMethod(x.method)} aria-pressed={method === x.method}
                  className={`flex w-full items-center gap-3.5 px-4 py-4 text-start transition ${i ? 'border-t border-line' : ''} ${method === x.method ? 'bg-accent/[.05]' : 'hover:bg-surface-2'}`}>
                  <Radio on={method === x.method} />
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line bg-surface-2 font-display text-sm font-bold text-accent">{x.name.slice(0, 2).toUpperCase()}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{x.name}</span>
                    <span className="block text-xs text-muted">{t('topup_min', { amount: x.min_label })}</span>
                  </span>
                  {x.automatic
                    ? <span className="chip bg-emerald-500/10 text-emerald-300"><Zap className="h-3 w-3" /> {t('topup_auto')}</span>
                    : <span className="chip bg-surface-2 text-muted">{t('topup_manual')}</span>}
                </button>
              ))}
            </div>
          </fieldset>

          {m && m.variants.length > 1 && (
            <fieldset>
              <legend className="label">{t('topup_variant')}</legend>
              <div className="flex flex-wrap gap-2">
                {m.variants.map((v) => (
                  <button key={v.id} type="button" onClick={() => setVariant(v.id)} aria-pressed={variant === v.id}
                    className={`h-10 rounded-full border px-4 text-sm font-semibold transition ${variant === v.id ? 'border-accent bg-accent text-accent-fg' : 'border-line text-muted hover:border-ink/50 hover:text-ink'}`}>
                    {v.label}
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          {!orderCode && (
            <fieldset>
              <legend className="label">{t('topup_amount')}</legend>
              {data.presets.length > 0 && (
                <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {data.presets.map((p) => {
                    const on = preset === p.usd && !custom.trim();
                    return (
                      <button key={p.usd} type="button" onClick={() => { setPreset(p.usd); setCustom(''); }} aria-pressed={on}
                        className={`h-14 rounded-2xl border font-display text-base font-bold tabular-nums transition ${on ? 'border-accent bg-accent/[.06] text-accent' : 'border-line bg-surface hover:border-ink/40'}`}>
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              )}
              <input className="field h-14" inputMode="decimal" dir="ltr" placeholder={t('topup_custom', { currency: data.currency })}
                value={custom} onChange={(e) => setCustom(e.target.value)} />
            </fieldset>
          )}

          {err && <Notice tone="bad">{err}</Notice>}

          <div className="flex items-center gap-4 rounded-[18px] border border-line bg-surface p-4">
            {!orderCode && addUsd != null && Number.isFinite(addUsd) && addUsd > 0 ? (
              <div className="min-w-0 flex-1">
                <div className="text-xs text-muted">{t('topup_you_add')}</div>
                <div className="font-display text-xl font-bold tabular-nums">{money(addUsd)}</div>
              </div>
            ) : <div className="flex-1" />}
            <button className="btn-primary min-w-[10rem]" onClick={submit} disabled={busy || !method}>
              {busy ? <Spinner /> : t('topup_continue')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
