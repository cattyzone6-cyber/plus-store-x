import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ExternalLink, Info } from 'lucide-react';
import { api, DEPOSIT_OPEN, type Deposit } from '../lib/api';
import { useBoot } from '../lib/boot';
import { fmtDate } from '../lib/i18n';
import { sanitizeHtml } from '../lib/sanitize';
import { CopyButton, ErrorBox, Notice, Skeleton, Spinner, errorText } from '../components/ui';
import { depositTone } from './Account';
import { BackLink } from './Category';

function StepHead({ n, title }: { n: number; title: string }) {
  return (
    <div className="mb-4 flex items-center gap-3">
      <span className="grid h-7 w-7 place-items-center rounded-full border border-accent font-display text-xs font-bold text-accent">{n}</span>
      <h2 className="text-lg font-semibold">{title}</h2>
    </div>
  );
}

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

  if (q.isLoading) return <div className="mx-auto max-w-xl space-y-4"><Skeleton className="h-8 w-40" /><Skeleton className="h-96 rounded-[22px]" /></div>;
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

      <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <span className="eyebrow"><span className="dot" />{d.method_name}</span>
          <div className="mt-3 font-display text-4xl font-bold tabular-nums">{d.credited_label ?? d.amount_label}</div>
          {open && d.expires_at && <div className="mt-1 text-xs text-muted">{t('dep_expires', { time: fmtDate(d.expires_at, lang, true) })}</div>}
        </div>
        <span className={`chip ${depositTone(d)}`}>{d.status_label}</span>
      </header>

      {d.status === 'paid' && (
        <div className="space-y-4 rounded-[22px] border border-emerald-500/30 bg-emerald-500/[.06] p-6 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-400" />
          <div className="font-display text-xl font-semibold">{t('dep_paid', { amount: d.credited_label ?? d.amount_label })}</div>
          {d.order_code
            ? <Link to={`/orders/${d.order_code}`} className="btn-primary w-full">{t('dep_back_order')}</Link>
            : <Link to="/" className="btn-primary w-full">{t('nav_shop')}</Link>}
        </div>
      )}

      {open && (
        <div className="space-y-4">
          <section className="rounded-[22px] border border-line bg-surface p-5 sm:p-6">
            <StepHead n={1} title={t('dep_step_send')} />
            {html && <div className="rich text-[15px] leading-relaxed text-muted" dangerouslySetInnerHTML={{ __html: html }} />}
            {d.image_url && <img src={d.image_url} alt="" className="mx-auto mt-4 max-h-64 rounded-2xl bg-white p-3" />}
            {d.copy.length > 0 && (
              <ul className="mt-4 space-y-2">
                {d.copy.map((c, i) => (
                  <li key={i} className="flex items-center gap-3 rounded-2xl border border-line bg-bg px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-xs text-muted">{c.label}</div>
                      <div className="break-all font-mono text-[15px] font-semibold" dir="ltr">{c.value}</div>
                    </div>
                    <CopyButton value={c.value} />
                  </li>
                ))}
              </ul>
            )}
            {d.pay_url && (
              <a href={d.pay_url} target="_blank" rel="noopener noreferrer" className="btn-primary mt-4 w-full">
                <ExternalLink className="h-5 w-5" /> {t('dep_open_pay')}
              </a>
            )}
          </section>

          <section className="rounded-[22px] border border-line bg-surface p-5 sm:p-6">
            <StepHead n={2} title={t('dep_step_confirm')} />
            <div className="space-y-3">
              {d.can_check && (
                <button className="btn-secondary w-full" onClick={() => act('check')} disabled={!!busy}>
                  {busy === 'check' ? <><Spinner className="h-4 w-4" /> {t('dep_checking')}</> : t('dep_check')}
                </button>
              )}
              {d.needs_proof && (d.proof_sent ? <Notice tone="ok">{t('dep_proof_sent')}</Notice> : (
                <div>
                  <label htmlFor="proof" className="label">{t('dep_proof_title')}</label>
                  <div className="flex gap-2">
                    <input id="proof" className="field" dir="ltr" value={proof} onChange={(e) => setProof(e.target.value)} placeholder={t('dep_proof_placeholder')} maxLength={300} />
                    <button className="btn-primary shrink-0 px-5" onClick={() => act('proof')} disabled={!!busy || proof.trim().length < 3}>
                      {busy === 'proof' ? <Spinner /> : t('dep_proof_send')}
                    </button>
                  </div>
                  <p className="mt-2 text-xs text-muted">{t('dep_proof_hint')}</p>
                </div>
              ))}
              {note && <Notice tone={note.tone} icon={note.tone === 'info' ? <Info className="h-4 w-4 text-accent" /> : undefined}>{note.text}</Notice>}
            </div>
          </section>

          {d.status === 'pending' && (
            <button className="btn-ghost w-full" onClick={() => act('cancel')} disabled={!!busy}>
              {busy === 'cancel' ? <Spinner /> : t('dep_cancel')}
            </button>
          )}
        </div>
      )}

      {!open && d.status !== 'paid' && <Link to="/topup" className="btn-outline w-full">{t('account_topup')}</Link>}
    </div>
  );
}
