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
    <div className="relative mx-auto my-6 max-w-md overflow-hidden rounded-[22px] border border-line bg-surface p-8 text-center sm:my-12">
      <div className="pointer-events-none absolute -top-24 left-1/2 h-48 w-72 -translate-x-1/2 rounded-full bg-accent/15 blur-3xl" />
      <img src={boot.brand.logo} alt="" className="relative mx-auto mb-6 h-16 w-16 rounded-2xl object-cover" />
      <h1 className="relative text-3xl font-bold">{t('login_title')}</h1>
      <p className="relative mt-3 text-[15px] leading-relaxed text-muted">{t('login_sub')}</p>
      <div className="relative mt-8">
        {busy ? <div className="flex items-center justify-center gap-2 text-sm text-muted"><Spinner /> {t('login_working')}</div>
          : boot.login_bot ? <TelegramLogin bot={boot.login_bot} lang={lang} onAuth={onAuth} />
          : <Notice tone="warn">{t('login_no_bot')}</Notice>}
      </div>
      {err && <div className="mt-4"><Notice tone="bad">{err}</Notice></div>}
      <p className="relative mt-8 border-t border-line pt-5 text-xs leading-relaxed text-faint">{t('login_note')}</p>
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
    <div className="mx-auto my-6 max-w-md rounded-[22px] border border-line bg-surface p-8 sm:my-12">
      <Globe2 className="mb-5 h-9 w-9 text-accent" />
      {boot.signup_pending.first_name && <div className="eyebrow"><span className="dot" />{t('region_hello', { name: boot.signup_pending.first_name })}</div>}
      <h1 className="mt-3 text-3xl font-bold">{t('region_title')}</h1>
      <p className="mt-3 text-[15px] leading-relaxed text-muted">{t('region_sub')}</p>
      <div className="mt-6 space-y-2">
        {boot.regions.map((r) => (
          <button key={r.slug} type="button" onClick={() => setPick(r.slug)}
            className={`flex w-full items-center justify-between rounded-2xl border px-5 py-4 text-start font-display text-lg font-semibold transition ${
              pick === r.slug ? 'border-accent bg-accent/[.06]' : 'border-line hover:border-ink/40'}`}>
            {r.name}
            <span className={`h-4 w-4 rounded-full border-2 ${pick === r.slug ? 'border-accent bg-accent' : 'border-line'}`} />
          </button>
        ))}
      </div>
      {err && <div className="mt-4"><Notice tone="bad">{err}</Notice></div>}
      <button className="btn-primary mt-6 w-full" onClick={go} disabled={busy}>
        {busy ? <Spinner /> : t('region_continue')}
      </button>
    </div>
  );
}
