import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, Wallet, XCircle } from 'lucide-react';
import { api, ORDER_OPEN, type Order } from '../lib/api';
import { useBoot } from '../lib/boot';
import { fmtDate } from '../lib/i18n';
import { CopyButton, ErrorBox, Notice, PageLoading, Spinner, errorText } from '../components/ui';
import { orderTone } from './Account';
import { BackLink } from './Category';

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
    // keep looking while the order is being prepared or paid
    refetchInterval: (query) => {
      const o = query.state.data?.order;
      return o && (ORDER_OPEN.includes(o.status) || o.status === 'pending_payment') ? 4000 : false;
    },
  });

  if (q.isLoading) return <PageLoading />;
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
      <div className="panel overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line p-5 dark:border-line-dark">
          <div>
            <h1 className="text-xl font-bold tracking-tight">{o.product_name}</h1>
            <div className="mt-1 text-xs muted" dir="ltr">{t('order_title', { code: o.code })}</div>
          </div>
          <span className={`chip ${orderTone(o)}`}>
            {o.status === 'delivered' ? <CheckCircle2 className="h-3.5 w-3.5" /> : o.status === 'failed' || o.status === 'cancelled' ? <XCircle className="h-3.5 w-3.5" /> : <Clock className="h-3.5 w-3.5" />}
            {o.status_label}
          </span>
        </div>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 p-5 text-sm sm:grid-cols-4">
          <div><dt className="text-xs muted">{t('order_qty')}</dt><dd className="font-semibold">{o.quantity}</dd></div>
          <div><dt className="text-xs muted">{t('order_total')}</dt><dd className="font-semibold">{o.total_label}</dd></div>
          {o.discount_label && <div><dt className="text-xs muted">{t('order_discount')}</dt><dd className="font-semibold">{o.discount_label}</dd></div>}
          {o.refunded_label && <div><dt className="text-xs muted">{t('order_refunded')}</dt><dd className="font-semibold">{o.refunded_label}</dd></div>}
          <div><dt className="text-xs muted">{t('order_date')}</dt><dd className="font-semibold">{fmtDate(o.created_at, lang, true)}</dd></div>
        </dl>

        <div className="space-y-4 border-t border-line p-5 dark:border-line-dark">
          {o.status === 'pending_payment' && (
            <>
              <h2 className="font-semibold">{t('order_pay_title')}</h2>
              {o.missing_label ? (
                <>
                  <Notice tone="warn">{t('order_pay_missing', { amount: o.missing_label })}</Notice>
                  <Link to={`/topup?order=${encodeURIComponent(o.code)}`} className="btn-primary w-full py-3.5"><Wallet className="h-5 w-5" /> {t('account_topup')}</Link>
                </>
              ) : (
                <button className="btn-primary w-full py-3.5" onClick={pay} disabled={!!busy || boot.maintenance}>
                  {busy === 'pay' ? <Spinner className="h-5 w-5 border-white/30 border-t-white" /> : <><Wallet className="h-5 w-5" /> {t('order_pay_wallet')}</>}
                </button>
              )}
              <button className="btn-ghost w-full" onClick={cancel} disabled={!!busy}>{busy === 'cancel' ? <Spinner className="h-4 w-4" /> : t('order_cancel')}</button>
            </>
          )}
          {open && (
            <div className="flex items-center gap-3">
              <Spinner />
              <p className="text-sm">{o.status === 'manual_pending' ? t('order_manual') : t('order_wait')}</p>
            </div>
          )}
          {o.status === 'failed' && <Notice tone="bad">{t('order_failed')}</Notice>}
          {err && <Notice tone="bad">{err}</Notice>}

          {o.items.length > 0 && (
            <div>
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="font-semibold">{t('order_items')}</h2>
                {o.items.length > 1 && <CopyButton value={o.items.join('\n')} small />}
              </div>
              <ul className="space-y-2">
                {o.items.map((item, i) => (
                  <li key={i} className="flex items-start gap-3 rounded-2xl border border-line bg-paper/60 p-3 dark:border-line-dark dark:bg-black/20">
                    <pre className="min-w-0 flex-1 whitespace-pre-wrap break-all font-mono text-sm" dir="ltr">{item}</pre>
                    <CopyButton value={item} small />
                  </li>
                ))}
              </ul>
              {o.warranty_until && <p className="mt-3 text-xs muted">{t('order_warranty', { date: fmtDate(o.warranty_until, lang) })}</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
