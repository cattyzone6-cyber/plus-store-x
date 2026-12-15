import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Headphones, Wallet, X } from 'lucide-react';
import { api, ORDER_OPEN, type Order } from '../lib/api';
import { useBoot } from '../lib/boot';
import { fmtDate } from '../lib/i18n';
import { CopyButton, ErrorBox, Notice, Skeleton, Spinner, errorText } from '../components/ui';
import { orderTone } from './Account';
import { BackLink } from './Category';

/** Ordered → Paid → Delivered. */
function Steps({ o }: { o: Order }) {
  const { t } = useBoot();
  const failed = o.status === 'failed' || o.status === 'cancelled';
  const reached = o.status === 'pending_payment' ? 1 : ORDER_OPEN.includes(o.status) ? 2 : failed ? 1 : 3;
  const steps = [t('step_ordered'), t('step_paid'), t('step_delivered')];
  return (
    <ol className="flex items-center gap-2">
      {steps.map((label, i) => {
        const done = i < reached;
        const current = i === reached && !failed;
        return (
          <li key={label} className="flex flex-1 items-center gap-2 last:flex-none">
            <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border text-xs font-bold transition ${
              done ? 'border-accent bg-accent text-accent-fg' : current ? 'border-accent text-accent' : 'border-line text-faint'}`}>
              {done ? <Check className="h-4 w-4" strokeWidth={3} /> : failed && i === reached ? <X className="h-4 w-4" /> : current ? <Spinner className="h-3.5 w-3.5" /> : i + 1}
            </span>
            <span className={`whitespace-nowrap text-xs font-semibold ${done || current ? 'text-ink' : 'text-faint'}`}>{label}</span>
            {i < steps.length - 1 && <span className={`h-px flex-1 ${done && i + 1 < reached ? 'bg-accent' : 'bg-line'}`} />}
          </li>
        );
      })}
    </ol>
  );
}

export function OrderPage() {
  const { code = '' } = useParams();
  const { boot, t, lang } = useBoot();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<'' | 'pay' | 'cancel'>('');
  const [err, setErr] = useState('');
  const q = useQuery({
    queryKey: ['order', code, lang],
    queryFn: () => api<{ order: Order }>(`/orders/${encodeURIComponent(code)}`),
    refetchInterval: (query) => {
      const o = query.state.data?.order;
      return o && (ORDER_OPEN.includes(o.status) || o.status === 'pending_payment') ? 4000 : false;
    },
  });

  if (q.isLoading) return <div className="mx-auto max-w-2xl space-y-4"><Skeleton className="h-8 w-40" /><Skeleton className="h-80 rounded-[22px]" /></div>;
  if (q.error || !q.data) return <ErrorBox error={q.error} retry={() => void q.refetch()} />;
  const o = q.data.order;
  const open = ORDER_OPEN.includes(o.status);

  const pay = async () => {
    setBusy('pay');
    setErr('');
    try {
      const r = await api<{ order: Order }>(`/orders/${encodeURIComponent(o.code)}/pay`, { body: {} });
      qc.setQueryData(['order', code, lang], r);
      await qc.invalidateQueries({ queryKey: ['boot'] });
    } catch (e) {
      setErr(errorText(e, t));
    }
    setBusy('');
  };
  const cancel = async () => {
    setBusy('cancel');
    try {
      await api(`/orders/${encodeURIComponent(o.code)}/cancel`, { body: {} });
      nav('/account', { replace: true });
    } catch (e) {
      setErr(errorText(e, t));
      setBusy('');
    }
  };

  return (
    <div className="mx-auto max-w-2xl">
      <BackLink to="/account" label={t('account_my_orders')} />
      <div className="overflow-hidden rounded-[22px] border border-line bg-surface">
        <header className="space-y-5 border-b border-line p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs text-muted" dir="ltr">{o.code}</div>
              <h1 className="mt-1 text-2xl font-bold sm:text-3xl">{o.product_name}</h1>
            </div>
            <span className={`chip ${orderTone(o)}`}>{o.status_label}</span>
          </div>
          <Steps o={o} />
        </header>

        <dl className="grid grid-cols-2 gap-4 border-b border-line p-5 text-sm sm:grid-cols-4 sm:p-6">
          <div><dt className="text-muted">{t('order_qty')}</dt><dd className="mt-0.5 font-display text-lg font-semibold tabular-nums">{o.quantity}</dd></div>
          <div><dt className="text-muted">{t('order_total')}</dt><dd className="mt-0.5 font-display text-lg font-semibold tabular-nums">{o.total_label}</dd></div>
          {o.discount_label && <div><dt className="text-muted">{t('order_discount')}</dt><dd className="mt-0.5 font-display text-lg font-semibold tabular-nums">{o.discount_label}</dd></div>}
          {o.refunded_label && <div><dt className="text-muted">{t('order_refunded')}</dt><dd className="mt-0.5 font-display text-lg font-semibold tabular-nums">{o.refunded_label}</dd></div>}
          <div className="col-span-2 sm:col-span-1"><dt className="text-muted">{t('order_date')}</dt><dd className="mt-0.5 font-medium">{fmtDate(o.created_at, lang, true)}</dd></div>
        </dl>

        <div className="space-y-4 p-5 sm:p-6">
          {o.status === 'pending_payment' && (
            <>
              {o.missing_label ? (
                <>
                  <Notice tone="warn" icon={<Wallet className="h-4 w-4" />}>{t('order_pay_missing', { amount: o.missing_label })}</Notice>
                  <Link to={`/topup?order=${encodeURIComponent(o.code)}`} className="btn-primary w-full"><Wallet className="h-5 w-5" /> {t('account_topup')}</Link>
                </>
              ) : (
                <button className="btn-primary w-full" onClick={pay} disabled={!!busy || boot.maintenance}>
                  {busy === 'pay' ? <Spinner /> : <><Wallet className="h-5 w-5" /> {t('order_pay_wallet')}</>}
                </button>
              )}
              <button className="btn-ghost w-full" onClick={cancel} disabled={!!busy}>{busy === 'cancel' ? <Spinner /> : t('order_cancel')}</button>
            </>
          )}
          {open && <Notice tone="info" icon={<Spinner className="h-4 w-4 text-accent" />}>{o.status === 'manual_pending' ? t('order_manual') : t('order_wait')}</Notice>}
          {o.status === 'failed' && <Notice tone="bad">{t('order_failed')}</Notice>}
          {err && <Notice tone="bad">{err}</Notice>}

          {o.items.length > 0 && (
            <div>
              <div className="mb-3 flex items-center justify-between gap-3">
                <span className="eyebrow"><span className="dot" />{t('order_items')}</span>
                {o.items.length > 1 && <CopyButton value={o.items.join('\n\n')} label={t('order_copy_all')} />}
              </div>
              <ul className="space-y-2.5">
                {o.items.map((item, i) => (
                  <li key={i} className="flex items-start gap-3 rounded-2xl border border-line bg-bg p-4">
                    <pre className="min-w-0 flex-1 whitespace-pre-wrap break-all font-mono text-[13px] leading-relaxed text-ink" dir="ltr">{item}</pre>
                    <CopyButton value={item} />
                  </li>
                ))}
              </ul>
              {o.warranty_until && <p className="mt-3 text-xs text-muted">{t('order_warranty', { date: fmtDate(o.warranty_until, lang) })}</p>}
            </div>
          )}
        </div>
      </div>

      {boot.brand.support && (
        <a href={boot.brand.support} target="_blank" rel="noreferrer" className="mt-4 flex items-center gap-3 rounded-[18px] border border-line px-5 py-4 text-sm transition hover:border-accent/40">
          <Headphones className="h-5 w-5 text-accent" />
          <span className="flex-1 text-muted">{t('order_help')}</span>
          <span className="font-semibold">{t('contact_support')}</span>
        </a>
      )}
    </div>
  );
}
