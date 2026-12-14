import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ExternalLink } from 'lucide-react';
import { api, DEPOSIT_OPEN, type Deposit } from '../lib/api';
import { useBoot } from '../lib/boot';
import { fmtDate } from '../lib/i18n';
import { sanitizeHtml } from '../lib/sanitize';
import { CopyButton, ErrorBox, Notice, PageLoading, Spinner, errorText } from '../components/ui';
import { depositTone } from './Account';
import { BackLink } from './Category';

export function DepositPage() {
  const { id = '' } = useParams();
  const { t, lang } = useBoot();
  const qc = useQueryClient();
  const key = ['deposit', id, lang];
  const q = useQuery({
    queryKey: key,
    queryFn: () => api<{ deposit: Deposit }>(`/deposits/${encodeURIComponent(id)}`),
    refetchInterval: (query) => (query.state.data && DEPOSIT_OPEN.includes(query.state.data.deposit.status) ? 8000 : false),
  });
  const [busy, setBusy] = useState<'' | 'check' | 'proof' | 'cancel'>('');
  const [note, setNote] = useState<{ tone: 'info' | 'bad'; text: string } | null>(null);
  const [proof, setProof] = useState('');
  const html = useMemo(() => (q.data?.deposit.html ? sanitizeHtml(q.data.deposit.html) : ''), [q.data?.deposit.html]);

  if (q.isLoading) return <PageLoading />;
  if (q.error || !q.data) return <ErrorBox error={q.error} retry={() => void q.refetch()} />;
  const d = q.data.deposit;
  const open = DEPOSIT_OPEN.includes(d.status);

  const act = async (what: 'check' | 'proof' | 'cancel') => {
    setBusy(what);
    setNote(null);
    try {
      const r = await api<{ deposit: Deposit }>(`/deposits/${encodeURIComponent(d.id)}/${what}`, { body: what === 'proof' ? { text: proof } : {} });
      qc.setQueryData(key, r);
      if (r.deposit.status === 'paid') await qc.invalidateQueries({ queryKey: ['boot'] });
      else if (what === 'check' && DEPOSIT_OPEN.includes(r.deposit.status)) setNote({ tone: 'info', text: t('dep_not_yet') });
    } catch (e) {
      setNote({ tone: 'bad', text: errorText(e, t) });
    }
    setBusy('');
  };

  return (
    <div className="mx-auto max-w-xl">
      <BackLink to={d.order_code ? `/orders/${d.order_code}` : '/account'} label={d.order_code ? t('dep_back_order') : t('back')} />
      <div className="panel overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line p-5 dark:border-line-dark">
          <div>
            <h1 className="text-xl font-bold tracking-tight">{d.method_name}</h1>
            <div className="mt-1 text-sm muted">{t('dep_amount')}: <b className="text-zinc-900 dark:text-zinc-100">{d.credited_label ?? d.amount_label}</b></div>
            {open && d.expires_at && <div className="mt-0.5 text-xs muted">{t('dep_expires', { time: fmtDate(d.expires_at, lang, true) })}</div>}
          </div>
          <span className={`chip ${depositTone(d)}`}>{d.status_label}</span>
        </div>

        <div className="space-y-5 p-5">
          {d.status === 'paid' && (
            <div className="flex items-center gap-3 rounded-2xl bg-emerald-500/10 p-4 text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-6 w-6 shrink-0" />
              <div className="text-sm font-semibold">{t('dep_paid', { amount: d.credited_label ?? d.amount_label })}</div>
            </div>
          )}
          {d.status === 'paid' && d.order_code && <Link to={`/orders/${d.order_code}`} className="btn-primary w-full">{t('dep_back_order')}</Link>}

          {open && (
            <>
              {html && <div className="rich text-sm leading-relaxed" dangerouslySetInnerHTML={{ __html: html }} />}
              {d.image_url && <img src={d.image_url} alt="" className="mx-auto max-h-64 rounded-2xl border border-line bg-white p-2 dark:border-line-dark" />}
              {d.copy.length > 0 && (
                <ul className="space-y-2">
                  {d.copy.map((c, i) => (
                    <li key={i} className="flex items-center gap-3 rounded-2xl border border-line p-3 dark:border-line-dark">
                      <div className="min-w-0 flex-1">
                        <div className="text-xs muted">{c.label}</div>
                        <div className="break-all font-mono text-sm font-semibold" dir="ltr">{c.value}</div>
                      </div>
                      <CopyButton value={c.value} small />
                    </li>
                  ))}
                </ul>
              )}
              {d.pay_url && (
                <a href={d.pay_url} target="_blank" rel="noopener noreferrer" className="btn-primary w-full py-3.5">
                  <ExternalLink className="h-5 w-5" /> {t('dep_open_pay')}
                </a>
              )}
              {d.can_check && (
                <button className="btn-soft w-full" onClick={() => act('check')} disabled={!!busy}>
                  {busy === 'check' ? <><Spinner className="h-4 w-4" /> {t('dep_checking')}</> : t('dep_check')}
                </button>
              )}
              {d.needs_proof && (
                d.proof_sent ? <Notice tone="info">{t('dep_proof_sent')}</Notice> : (
                  <div className="rounded-2xl border border-line p-4 dark:border-line-dark">
                    <div className="text-sm font-semibold">{t('dep_proof_title')}</div>
                    <p className="mt-1 text-xs muted">{t('dep_proof_hint')}</p>
                    <div className="mt-3 flex gap-2">
                      <input className="field" dir="ltr" value={proof} onChange={(e) => setProof(e.target.value)} placeholder={t('dep_proof_placeholder')} maxLength={300} />
                      <button className="btn-primary shrink-0" onClick={() => act('proof')} disabled={!!busy || proof.trim().length < 3}>
                        {busy === 'proof' ? <Spinner className="h-4 w-4 border-white/30 border-t-white" /> : t('dep_proof_send')}
                      </button>
                    </div>
                  </div>
                )
              )}
              {note && <Notice tone={note.tone}>{note.text}</Notice>}
              {d.status === 'pending' && (
                <button className="btn-ghost w-full" onClick={() => act('cancel')} disabled={!!busy}>
                  {busy === 'cancel' ? <Spinner className="h-4 w-4" /> : t('dep_cancel')}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
