import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Globe2, MailCheck } from 'lucide-react';
import { api } from '../lib/api';
import { useBoot } from '../lib/boot';
import { TelegramButton } from '../components/TelegramFlow';
import { Notice, Spinner, errorText } from '../components/ui';

/** Only same-site paths are followed after sign-in. */
function safeNext(v: string | null): string {
  return v && v.startsWith('/') && !v.startsWith('//') ? v : '/account';
}

type Mode = 'signin' | 'signup' | 'forgot' | 'check';
type SignedIn = { status: 'signed_in' | 'confirm_email'; redirect: string | null };

/** Email + password field with show / hide. */
function PasswordField({ value, onChange, label, autoComplete }: { value: string; onChange: (v: string) => void; label: string; autoComplete: string }) {
  const { t } = useBoot();
  const [show, setShow] = useState(false);
  return (
    <label className="block">
      <span className="label">{label}</span>
      <div className="relative">
        <input className="field pe-16" type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete} required minLength={autoComplete === 'new-password' ? 8 : undefined} maxLength={72} />
        <button type="button" onClick={() => setShow(!show)}
          className="absolute inset-y-0 end-0 px-4 text-xs font-semibold text-muted hover:text-ink">{show ? t('f_hide') : t('f_show')}</button>
      </div>
    </label>
  );
}

export function LoginPage() {
  const { boot, t } = useBoot();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const nav = useNavigate();
  const qc = useQueryClient();
  const [mode, setMode] = useState<Mode>(params.get('mode') === 'signup' ? 'signup' : 'signin');
  const [check, setCheck] = useState<'confirm' | 'reset'>('confirm');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');

  if (boot.user) return <Navigate to={next} replace />;

  const finish = async (r: { redirect?: string | null }) => {
    if (r.redirect) {
      location.href = `${r.redirect}${next}`;
      return;
    }
    await qc.invalidateQueries();
    nav(next, { replace: true });
  };

  const go = (m: Mode) => {
    setMode(m);
    setErr('');
    setInfo('');
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    setInfo('');
    try {
      if (mode === 'signin') {
        await finish(await api<SignedIn>('/auth/email/signin', { body: { email, password } }));
        return;
      }
      if (mode === 'signup') {
        const r = await api<SignedIn>('/auth/email/signup', { body: { name, email, password } });
        if (r.status === 'signed_in') return void (await finish(r));
        setCheck('confirm');
        setMode('check');
      } else if (mode === 'forgot') {
        await api('/auth/email/recover', { body: { email } });
        setCheck('reset');
        setMode('check');
      }
    } catch (e2) {
      const code = (e2 as { code?: string }).code;
      setErr(errorText(e2, t));
      // signed up but never opened the link: offer to send it again
      if (code === 'AUTH_NOT_CONFIRMED') {
        setCheck('confirm');
        setMode('check');
      }
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setBusy(true);
    setErr('');
    try {
      await api(check === 'reset' ? '/auth/email/recover' : '/auth/email/resend', { body: { email } });
      setInfo(t('sent_again'));
    } catch (e2) {
      setErr(errorText(e2, t));
    } finally {
      setBusy(false);
    }
  };

  const title = mode === 'signup' ? t('signup_title') : mode === 'forgot' ? t('forgot_title') : mode === 'check' ? t('check_title') : t('login_title');
  const sub = mode === 'signup' ? t('signup_sub') : mode === 'forgot' ? t('forgot_sub') : mode === 'check' ? '' : t('login_sub');

  return (
    <div className="relative mx-auto my-6 max-w-md overflow-hidden rounded-[22px] border border-line bg-surface p-6 sm:my-12 sm:p-8">
      <div className="pointer-events-none absolute -top-24 left-1/2 h-48 w-72 -translate-x-1/2 rounded-full bg-accent/15 blur-3xl" />
      <div className="relative text-center">
        <img src={boot.brand.logo} alt="" className="mx-auto mb-5 h-14 w-14 rounded-2xl object-cover" />
        <h1 className="text-3xl font-bold">{title}</h1>
        {sub && <p className="mt-2.5 text-[15px] leading-relaxed text-muted">{sub}</p>}
      </div>

      {mode === 'check' ? (
        <div className="relative mt-7 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-accent/15 text-accent"><MailCheck className="h-7 w-7" /></div>
          <p className="text-[15px] leading-relaxed">{t(check === 'reset' ? 'check_reset' : 'check_confirm', { email })}</p>
          <p className="mt-3 text-sm text-muted">{t('check_spam')}</p>
          {info && <div className="mt-4"><Notice tone="ok">{info}</Notice></div>}
          {err && <div className="mt-4"><Notice tone="bad">{err}</Notice></div>}
          <button type="button" className="btn-secondary mt-5 w-full" onClick={resend} disabled={busy}>{busy ? <Spinner /> : t('btn_resend')}</button>
          <button type="button" className="mt-4 text-sm font-semibold text-accent hover:underline" onClick={() => go('signin')}>{t('link_back_signin')}</button>
        </div>
      ) : (
        <div className="relative mt-7">
          {mode !== 'forgot' && boot.market.bot && (
            <>
              <TelegramButton kind="login" label={t('tg_continue')} onDone={finish} />
              <p className="mt-2 text-center text-xs text-faint">{t('tg_hint')}</p>
              <div className="my-6 flex items-center gap-3 text-xs uppercase tracking-wider text-faint">
                <span className="h-px flex-1 bg-line" />{t('or_email')}<span className="h-px flex-1 bg-line" />
              </div>
            </>
          )}

          <form onSubmit={submit} className="space-y-4">
            {mode === 'signup' && (
              <label className="block">
                <span className="label">{t('f_name')}</span>
                <input className="field" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={64} />
              </label>
            )}
            <label className="block">
              <span className="label">{t('f_email')}</span>
              <input className="field" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required maxLength={254} dir="ltr" />
            </label>
            {mode !== 'forgot' && (
              <div>
                <PasswordField value={password} onChange={setPassword} label={t('f_password')} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} />
                {mode === 'signup' && <p className="mt-1.5 text-xs text-faint">{t('f_password_hint')}</p>}
                {mode === 'signin' && (
                  <button type="button" className="mt-2 text-sm font-semibold text-accent hover:underline" onClick={() => go('forgot')}>{t('link_forgot')}</button>
                )}
              </div>
            )}
            {err && <Notice tone="bad">{err}</Notice>}
            <button className="btn-primary w-full" disabled={busy}>
              {busy ? <Spinner /> : mode === 'signup' ? t('btn_signup') : mode === 'forgot' ? t('btn_send_link') : t('btn_signin')}
            </button>
          </form>

          {mode === 'signup' && (
            <p className="mt-3 text-center text-xs leading-relaxed text-faint">
              {t('agree_pre')} <Link to="/terms" className="font-semibold text-muted underline hover:text-ink">{t('page_terms')}</Link> {t('agree_and')}{' '}
              <Link to="/privacy" className="font-semibold text-muted underline hover:text-ink">{t('page_privacy')}</Link>.
            </p>
          )}
          <div className="mt-5 text-center text-sm">
            {mode === 'signin' && <button type="button" className="font-semibold text-accent hover:underline" onClick={() => go('signup')}>{t('link_to_signup')}</button>}
            {mode === 'signup' && <button type="button" className="font-semibold text-accent hover:underline" onClick={() => go('signin')}>{t('link_to_signin')}</button>}
            {mode === 'forgot' && <button type="button" className="font-semibold text-accent hover:underline" onClick={() => go('signin')}>{t('link_back_signin')}</button>}
          </div>
        </div>
      )}
      <p className="relative mt-7 border-t border-line pt-5 text-center text-xs leading-relaxed text-faint">{t('login_note')}</p>
    </div>
  );
}

/** Where email links land (/auth/callback#access_token=…&type=signup|recovery). */
export function AuthCallbackPage() {
  const { t } = useBoot();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [hash] = useState(() => new URLSearchParams(location.hash.slice(1)));
  const token = hash.get('access_token') ?? '';
  const type = hash.get('type') ?? '';
  const linkError = hash.get('error_description') || hash.get('error') || '';
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(linkError || (!token ? 'missing' : ''));
  const started = useRef(false);

  // the token must not stay in the address bar or history
  useEffect(() => {
    if (location.hash) history.replaceState(null, '', location.pathname);
  }, []);

  const done = async (r: { redirect?: string | null }) => {
    if (r.redirect) {
      location.href = `${r.redirect}/account`;
      return;
    }
    await qc.invalidateQueries();
    nav('/account', { replace: true });
  };

  useEffect(() => {
    if (!token || type === 'recovery' || started.current) return;
    started.current = true;
    api<{ redirect: string | null }>('/auth/email/session', { body: { access_token: token } })
      .then(done)
      .catch((e) => setErr(errorText(e, t)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const savePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      await done(await api<{ redirect: string | null }>('/auth/email/password', { body: { access_token: token, password } }));
    } catch (e2) {
      setErr(errorText(e2, t));
      setBusy(false);
    }
  };

  const box = 'relative mx-auto my-6 max-w-md overflow-hidden rounded-[22px] border border-line bg-surface p-6 sm:my-12 sm:p-8';
  if (err && (!token || type !== 'recovery' || linkError)) {
    return (
      <div className={`${box} text-center`}>
        <h1 className="text-2xl font-bold">{t('cb_failed')}</h1>
        <p className="mt-2 text-muted">{t('cb_failed_sub')}</p>
        {err !== 'missing' && <div className="mt-4"><Notice tone="bad">{err}</Notice></div>}
        <Link to="/login" className="btn-primary mt-6 w-full">{t('link_back_signin')}</Link>
      </div>
    );
  }
  if (type === 'recovery') {
    return (
      <form onSubmit={savePassword} className={box}>
        <h1 className="text-3xl font-bold">{t('reset_title')}</h1>
        <p className="mt-2 text-muted">{t('reset_sub')}</p>
        <div className="mt-6"><PasswordField value={password} onChange={setPassword} label={t('f_password_new')} autoComplete="new-password" /></div>
        <p className="mt-1.5 text-xs text-faint">{t('f_password_hint')}</p>
        {err && <div className="mt-4"><Notice tone="bad">{err}</Notice></div>}
        <button className="btn-primary mt-6 w-full" disabled={busy}>{busy ? <Spinner /> : t('btn_save_password')}</button>
      </form>
    );
  }
  return <div className={`${box} flex items-center justify-center gap-2 text-muted`}><Spinner /> {t('cb_working')}</div>;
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
