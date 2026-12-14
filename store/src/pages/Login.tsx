import { useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Globe2 } from 'lucide-react';
import { api } from '../lib/api';
import { useBoot } from '../lib/boot';
import { TelegramLogin, type TelegramUser } from '../components/TelegramLogin';
import { Notice, Spinner, errorText } from '../components/ui';

/** Only same-site paths are followed after sign-in. */
function safeNext(v: string | null): string {
  return v && v.startsWith('/') && !v.startsWith('//') ? v : '/account';
}

export function LoginPage() {
  const { boot, t, lang } = useBoot();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const nav = useNavigate();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  if (boot.user) return <Navigate to={next} replace />;

  const onAuth = async (u: TelegramUser) => {
    setBusy(true);
    setErr('');
    try {
      const r = await api<{ status: 'signed_in' | 'choose_region'; redirect: string | null }>('/auth/telegram', { body: u });
      if (r.status === 'choose_region') {
        await qc.invalidateQueries({ queryKey: ['boot'] });
        nav(`/welcome?next=${encodeURIComponent(next)}`);
        return;
      }
      if (r.redirect) {
        location.href = `${r.redirect}${next}`;
        return;
      }
      await qc.invalidateQueries();
      nav(next, { replace: true });
    } catch (e) {
      setErr(errorText(e, t));
      setBusy(false);
    }
  };

  return (
    <div className="panel mx-auto my-6 max-w-md p-8 text-center sm:my-12">
      <img src={boot.brand.logo} alt="" className="mx-auto mb-5 h-16 w-16 rounded-2xl object-cover" />
      <h1 className="text-xl font-bold tracking-tight">{t('login_title')}</h1>
      <p className="mt-2 text-sm muted">{t('login_sub')}</p>
      <div className="mt-7">
        {busy ? <div className="flex items-center justify-center gap-2 text-sm"><Spinner /> {t('login_working')}</div>
          : boot.login_bot ? <TelegramLogin bot={boot.login_bot} lang={lang} onAuth={onAuth} />
          : <Notice tone="warn">{t('login_no_bot')}</Notice>}
      </div>
      {err && <div className="mt-4"><Notice tone="bad">{err}</Notice></div>}
      <p className="mt-7 text-xs muted">{t('login_note')}</p>
    </div>
  );
}

/** First sign-in: the customer picks their region once (Syria → sy.…, everyone else → Global). */
export function RegionPage() {
  const { boot, t } = useBoot();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const nav = useNavigate();
  const qc = useQueryClient();
  const [pick, setPick] = useState(boot.market.slug);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  if (boot.user) return <Navigate to={next} replace />;
  if (!boot.signup_pending) return <Navigate to="/login" replace />;

  const go = async () => {
    setBusy(true);
    setErr('');
    try {
      const r = await api<{ redirect: string | null }>('/auth/region', { body: { market: pick } });
      if (r.redirect) {
        location.href = `${r.redirect}${next}`;
        return;
      }
      await qc.invalidateQueries();
      nav(next, { replace: true });
    } catch (e) {
      setErr(errorText(e, t));
      setBusy(false);
    }
  };

  return (
    <div className="panel mx-auto my-6 max-w-md p-8 sm:my-12">
      <Globe2 className="mb-4 h-9 w-9 text-accent" />
      {boot.signup_pending.first_name && <div className="text-sm font-medium text-accent">{t('region_hello', { name: boot.signup_pending.first_name })}</div>}
      <h1 className="mt-1 text-xl font-bold tracking-tight">{t('region_title')}</h1>
      <p className="mt-2 text-sm muted">{t('region_sub')}</p>
      <div className="mt-6 space-y-2">
        {boot.regions.map((r) => (
          <button key={r.slug} type="button" onClick={() => setPick(r.slug)}
            className={`flex w-full items-center justify-between rounded-2xl border px-4 py-3.5 text-start text-sm font-semibold transition ${
              pick === r.slug ? 'border-accent bg-accent/5 ring-4 ring-accent/10' : 'border-line hover:border-accent/40 dark:border-line-dark'}`}>
            {r.name}
            <span className={`h-4 w-4 rounded-full border-2 ${pick === r.slug ? 'border-accent bg-accent' : 'border-line dark:border-line-dark'}`} />
          </button>
        ))}
      </div>
      {err && <div className="mt-4"><Notice tone="bad">{err}</Notice></div>}
      <button className="btn-primary mt-6 w-full py-3.5" onClick={go} disabled={busy}>
        {busy ? <Spinner className="h-5 w-5 border-white/30 border-t-white" /> : t('region_continue')}
      </button>
    </div>
  );
}
