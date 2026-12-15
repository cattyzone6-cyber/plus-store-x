import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { Check, CircleAlert, Copy, PackageSearch, X } from 'lucide-react';
import { ApiError } from '../lib/api';
import { useBoot } from '../lib/boot';

// ─── feedback ────────────────────────────────────────────────────────────────

export function Spinner({ className = '' }: { className?: string }) {
  return <span className={`inline-block h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent ${className}`} />;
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
    <div className="card mx-auto my-10 max-w-md p-8 text-center animate-fade-up">
      <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-amber-500/10 text-amber-600"><CircleAlert className="h-6 w-6" /></div>
      <p className="mb-6 text-[15px]">{errorText(error, t)}</p>
      {retry && <button className="btn-secondary" onClick={retry}>{t('retry')}</button>}
    </div>
  );
}

export function NotFoundBox() {
  const { t } = useBoot();
  return (
    <div className="card mx-auto my-10 max-w-md p-8 text-center animate-fade-up">
      <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-2xl bg-accent/10 text-accent"><PackageSearch className="h-6 w-6" /></div>
      <p className="mb-6 text-[15px]">{t('not_found')}</p>
      <Link to="/" className="btn-primary">{t('go_home')}</Link>
    </div>
  );
}

export function Notice({ tone = 'info', icon, children }: { tone?: 'info' | 'warn' | 'ok' | 'bad'; icon?: ReactNode; children: ReactNode }) {
  const cls = {
    info: 'bg-accent/[.07] text-ink border-accent/20',
    warn: 'bg-amber-500/[.08] text-amber-800 border-amber-500/25 dark:text-amber-200',
    ok: 'bg-emerald-500/[.08] text-emerald-800 border-emerald-500/25 dark:text-emerald-200',
    bad: 'bg-red-500/[.07] text-red-700 border-red-500/25 dark:text-red-300',
  }[tone];
  return <div className={`flex gap-3 rounded-xl border px-4 py-3 text-sm leading-relaxed ${cls}`}>{icon && <span className="mt-0.5 shrink-0">{icon}</span>}<div className="min-w-0">{children}</div></div>;
}

// ─── toasts ──────────────────────────────────────────────────────────────────

const ToastCtx = createContext<(text: string) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: number; text: string }[]>([]);
  const push = useCallback((text: string) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x.slice(-2), { id, text }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 2200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-24 z-[60] flex flex-col items-center gap-2 px-4 md:bottom-8" aria-live="polite">
        {items.map((i) => (
          <div key={i.id} className="flex animate-pop-in items-center gap-2 rounded-full bg-ink px-4 py-2.5 text-sm font-semibold text-bg shadow-lift">
            <Check className="h-4 w-4" /> {i.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx);

export async function copyText(value: string) {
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
}

export function CopyButton({ value, label }: { value: string; label?: string }) {
  const { t } = useBoot();
  const toast = useToast();
  const [done, setDone] = useState(false);
  return (
    <button type="button" aria-label={t('copy')}
      onClick={async () => {
        await copyText(value);
        toast(t('copied'));
        setDone(true);
        setTimeout(() => setDone(false), 1400);
      }}
      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-line px-3.5 text-xs font-semibold text-ink transition hover:border-accent/60 hover:text-accent active:scale-95">
      {done ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
      {label ?? (done ? t('copied') : t('copy'))}
    </button>
  );
}

// ─── bottom sheet / dialog ───────────────────────────────────────────────────

export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', esc);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', esc);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 animate-fade-in bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative max-h-[92vh] w-full overflow-y-auto rounded-t-[28px] border border-line bg-surface p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-lift animate-sheet-in sm:max-w-md sm:rounded-3xl sm:animate-pop-in">
        <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-line sm:hidden" />
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold tracking-tight">{title}</h2>
          <button className="icon-btn -me-2" onClick={onClose} aria-label="close"><X className="h-5 w-5" /></button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

// ─── product art ─────────────────────────────────────────────────────────────

function hueOf(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % 360;
}

/**
 * The picture of a product, or — when it has none — a cover in a colour of its own with its
 * emoji (or first letter) on a glass tile, so a catalog without photos still looks finished.
 */
export function Cover({ image, emoji, name, size = 'md', className = '' }: {
  image: string | null; emoji: string | null; name: string; size?: 'sm' | 'md' | 'lg'; className?: string;
}) {
  const [broken, setBroken] = useState(false);
  if (image && !broken) {
    return <img src={image} alt={name} loading="lazy" decoding="async" onError={() => setBroken(true)} className={`h-full w-full object-cover ${className}`} />;
  }
  const h = hueOf(name);
  const tile = { sm: 'h-8 w-8 rounded-lg text-lg', md: 'h-16 w-16 rounded-2xl text-4xl', lg: 'h-24 w-24 rounded-[28px] text-6xl' }[size];
  return (
    <div className={`relative grid h-full w-full place-items-center overflow-hidden ${className}`}
      style={{
        background: `radial-gradient(120% 90% at 0% 0%, hsl(${h} 45% 30% / .9), transparent 62%),
          radial-gradient(90% 80% at 100% 100%, rgb(var(--accent) / .14), transparent 60%),
          linear-gradient(155deg, hsl(${h} 28% 17%), rgb(21 19 16))`,
      }}>
      <div className={`relative grid place-items-center ${size === 'sm' ? '' : 'border border-white/10 bg-white/[.06] shadow-[inset_0_1px_0_rgb(255_255_255/.12),0_20px_40px_-20px_rgb(0_0_0/.8)] backdrop-blur-md'} ${tile}`}>
        <span className="leading-none">{emoji || <span className="font-display font-bold text-ink">{(name.trim()[0] ?? '•').toUpperCase()}</span>}</span>
      </div>
    </div>
  );
}

export function SectionHead({ title, action, sub }: { title: string; action?: ReactNode; sub?: string }) {
  return (
    <div className="mb-4 flex items-end justify-between gap-3">
      <div>
        <h2 className="text-2xl font-bold sm:text-3xl">{title}</h2>
        {sub && <p className="mt-0.5 text-sm text-muted">{sub}</p>}
      </div>
      {action}
    </div>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton ${className}`} />;
}

export function GridSkeleton({ n = 10 }: { n?: number }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-5">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="space-y-2.5">
          <Skeleton className="aspect-[5/4] rounded-2xl" />
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/3" />
        </div>
      ))}
    </div>
  );
}

export function PageSkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-8 w-56" />
      <GridSkeleton />
    </div>
  );
}
