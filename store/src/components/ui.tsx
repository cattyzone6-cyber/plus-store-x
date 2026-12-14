import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy, PackageSearch, TriangleAlert } from 'lucide-react';
import { ApiError } from '../lib/api';
import { useBoot } from '../lib/boot';

export function Spinner({ className = '' }: { className?: string }) {
  return <div className={`h-6 w-6 animate-spin rounded-full border-[3px] border-accent/20 border-t-accent ${className}`} />;
}

export function PageLoading() {
  return (
    <div className="grid place-items-center py-24">
      <Spinner className="h-9 w-9" />
    </div>
  );
}

export function errorText(e: unknown, t: ReturnType<typeof useBoot>['t']): string {
  if (e instanceof ApiError) {
    if (e.code === 'NETWORK') return t('error_network');
    if (e.message) return e.message;
  }
  return t('error_generic');
}

export function ErrorBox({ error, retry }: { error: unknown; retry?: () => void }) {
  const { t } = useBoot();
  if (error instanceof ApiError && error.status === 404) return <NotFoundBox />;
  return (
    <div className="panel mx-auto my-10 max-w-md p-8 text-center">
      <TriangleAlert className="mx-auto mb-3 h-8 w-8 text-amber-500" />
      <p className="mb-5">{errorText(error, t)}</p>
      {retry && <button className="btn-soft" onClick={retry}>{t('retry')}</button>}
    </div>
  );
}

export function NotFoundBox() {
  const { t } = useBoot();
  return (
    <div className="panel mx-auto my-10 max-w-md p-8 text-center">
      <PackageSearch className="mx-auto mb-3 h-9 w-9 text-accent" />
      <p className="mb-5">{t('not_found')}</p>
      <Link to="/" className="btn-primary">{t('go_home')}</Link>
    </div>
  );
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn' | 'ok' | 'bad'; children: ReactNode }) {
  const cls = {
    info: 'bg-accent/10 text-accent',
    warn: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
    ok: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    bad: 'bg-red-500/10 text-red-700 dark:text-red-300',
  }[tone];
  return <div className={`rounded-2xl px-4 py-3 text-sm ${cls}`}>{children}</div>;
}

export function CopyButton({ value, small = false }: { value: string; small?: boolean }) {
  const { t } = useBoot();
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = value;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setDone(true);
    setTimeout(() => setDone(false), 1500);
  };
  return (
    <button type="button" onClick={copy} className={small ? 'chip bg-accent/10 text-accent hover:bg-accent/15' : 'btn-soft px-3 py-2'} aria-label={t('copy')}>
      {done ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      {done ? t('copied') : t('copy')}
    </button>
  );
}

/** A product picture, or its emoji on a soft tinted square when there is none. */
export function Art({ image, emoji, name, className = '' }: { image: string | null; emoji: string | null; name: string; className?: string }) {
  const [broken, setBroken] = useState(false);
  if (image && !broken) {
    return <img src={image} alt={name} loading="lazy" onError={() => setBroken(true)} className={`h-full w-full object-cover ${className}`} />;
  }
  const letter = (name.trim()[0] ?? '•').toUpperCase();
  return (
    <div className={`grid h-full w-full place-items-center bg-gradient-to-br from-accent/15 via-accent/5 to-transparent ${className}`}>
      <span className="text-4xl leading-none sm:text-5xl">{emoji || <span className="font-bold text-accent/70">{letter}</span>}</span>
    </div>
  );
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-4 flex items-end justify-between gap-3">
      <h2 className="text-lg font-bold tracking-tight sm:text-xl">{children}</h2>
      {action}
    </div>
  );
}
