// Live editing of the store on its own site, by its owner (docs/MARKETS.md, "Edit the store on its site").
// Admin → My store → "Edit on the site" opens this site with #edit=<link token>; the site trades it
// for an edit cookie (/api/store-edit/start). While it lasts, every page shows a pencil, a plus and a
// bin on what the owner can change. Customers never load the editor (EditLayer is its own chunk).

import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { ApiError } from './api';
import { useBoot } from './boot';
import { useToast } from '../components/ui';

export type EditAction =
  | { type: 'product'; kind: 'group' | 'pack'; id: string }
  | { type: 'removeProduct'; kind: 'group' | 'pack'; id: string; name: string }
  | { type: 'newProduct'; categoryId?: string | null }
  | { type: 'section'; id: string }
  | { type: 'removeSection'; id: string; name: string }
  | { type: 'newSection' }
  | { type: 'hero' }
  | { type: 'faq'; index?: number }
  | { type: 'removeFaq'; index: number; q: string };

export interface EditSession { market: string; own_catalog: boolean }

interface EditCtx {
  session: EditSession;
  preview: boolean;
  setPreview: (v: boolean) => void;
  exit: () => Promise<void>;
  action: EditAction | null;
  open: (a: EditAction | null) => void;
}

const Ctx = createContext<EditCtx | null>(null);
const FLAG = 'boti-edit';

/** The editor's API: the same "My store" endpoints as the admin panel, on this site. */
export async function editApi<T>(path: string, opts: { method?: 'GET' | 'POST' | 'PATCH'; body?: unknown; form?: FormData } = {}): Promise<T> {
  const method = opts.method ?? (opts.body !== undefined || opts.form ? 'POST' : 'GET');
  let res: Response;
  try {
    res = await fetch(`/api/store-edit${path}`, {
      method,
      credentials: 'same-origin',
      headers: opts.body !== undefined ? { 'content-type': 'application/json' } : {},
      body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
    });
  } catch {
    throw new ApiError('NETWORK', '', 0);
  }
  const json = await res.json().catch(() => ({ ok: false, error: `HTTP_${res.status}` })) as { ok?: boolean; error?: string } & Record<string, unknown>;
  if (!res.ok || json.ok === false) throw new ApiError(json.error ?? `HTTP_${res.status}`, json.error ?? '', res.status, json);
  return json as T;
}

const EditLayer = lazy(() => import('../edit/EditLayer'));

export function EditorProvider({ children }: { children: ReactNode }) {
  const { lang } = useBoot();
  const toast = useToast();
  const [session, setSession] = useState<EditSession | null>(null);
  const [preview, setPreview] = useState(false);
  const [action, setAction] = useState<EditAction | null>(null);

  useEffect(() => {
    let gone = false;
    const ar = lang === 'ar';
    const code = /(?:^#|&)edit=([A-Za-z0-9_.-]+)/.exec(location.hash)?.[1];
    const me = () => editApi<EditSession & { ok: true }>('/me')
      .then((r) => { if (!gone) setSession({ market: r.market, own_catalog: r.own_catalog }); })
      .catch(() => localStorage.removeItem(FLAG));
    if (code) {
      // drop the token from the address right away (history, screenshots, sharing)
      history.replaceState(history.state, '', location.pathname + location.search);
      editApi('/start', { body: { code } })
        .then(() => {
          localStorage.setItem(FLAG, '1');
          toast(ar ? 'وضع التعديل شغّال' : 'Edit mode is on');
          return me();
        })
        .catch(() => toast(ar ? 'الرابط انتهى، افتحه من جديد من لوحة الإدارة' : 'This link expired: open it again from the admin'));
    } else if (localStorage.getItem(FLAG)) {
      void me();
    }
    return () => { gone = true; };
    // once per page load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const exit = useCallback(async () => {
    await editApi('/stop', { body: {} }).catch(() => undefined);
    localStorage.removeItem(FLAG);
    setAction(null);
    setPreview(false);
    setSession(null);
  }, []);

  const value = useMemo<EditCtx | null>(() => session && { session, preview, setPreview, exit, action, open: setAction }, [session, preview, exit, action]);

  return (
    <Ctx.Provider value={value}>
      {children}
      {value && <Suspense fallback={null}><EditLayer /></Suspense>}
    </Ctx.Provider>
  );
}

/** The whole edit session (the bar and the sheets). */
export function useEditSession(): EditCtx | null {
  return useContext(Ctx);
}

/** What a page needs to show its edit buttons: null for customers and in "see as a customer". */
export function useEditor(): { open: (a: EditAction) => void; tx: (en: string, ar: string) => string } | null {
  const v = useContext(Ctx);
  const { lang } = useBoot();
  if (!v || v.preview) return null;
  return { open: v.open, tx: (en, ar) => (lang === 'ar' ? ar : en) };
}

const stop = (fn: () => void) => (e: React.MouseEvent) => {
  e.preventDefault();
  e.stopPropagation();
  fn();
};

const toolBtn = 'grid h-9 w-9 place-items-center rounded-full border backdrop-blur-md transition duration-200 hover:scale-110 active:scale-95 shadow-[0_6px_18px_-6px_rgb(0_0_0/.8)]';

/** A pencil and a bin in the corner of a card (the card needs `relative`). */
export function EditTools({ onEdit, onDelete, className = '' }: { onEdit?: () => void; onDelete?: () => void; className?: string }) {
  const { lang } = useBoot();
  const ar = lang === 'ar';
  return (
    <span className={`edit-pop absolute end-2 top-2 z-10 flex gap-1.5 ${className}`}>
      {onEdit && (
        <button type="button" onClick={stop(onEdit)} aria-label={ar ? 'تعديل' : 'Edit'} title={ar ? 'تعديل' : 'Edit'}
          className={`${toolBtn} border-accent/50 bg-bg/80 text-accent`}>
          <Pencil size={15} strokeWidth={2.4} />
        </button>
      )}
      {onDelete && (
        <button type="button" onClick={stop(onDelete)} aria-label={ar ? 'حذف' : 'Delete'} title={ar ? 'حذف' : 'Delete'}
          className={`${toolBtn} border-red-400/40 bg-bg/80 text-red-400`}>
          <Trash2 size={15} strokeWidth={2.2} />
        </button>
      )}
    </span>
  );
}

/** A small pencil next to a text. */
export function EditPen({ onClick, label, className = '' }: { onClick: () => void; label?: string; className?: string }) {
  const { lang } = useBoot();
  return (
    <button type="button" onClick={stop(onClick)} aria-label={label ?? (lang === 'ar' ? 'تعديل' : 'Edit')}
      className={`edit-pop inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-accent/50 bg-accent/10 px-3 align-middle text-[12.5px] font-bold text-accent transition hover:bg-accent/20 active:scale-95 ${className}`}>
      <Pencil size={13} strokeWidth={2.4} /> {label}
    </button>
  );
}

/** "+ add" as a card at the end of a grid. */
export function AddCard({ label, onClick, className = '' }: { label: string; onClick: () => void; className?: string }) {
  return (
    <button type="button" onClick={onClick}
      className={`edit-pop group flex min-h-[132px] flex-col items-center justify-center gap-2 rounded-3xl border-2 border-dashed border-accent/35 bg-accent/[.04] p-4 text-center text-[13.5px] font-bold text-accent transition duration-200 hover:border-accent/70 hover:bg-accent/[.08] active:scale-[.98] ${className}`}>
      <span className="grid h-11 w-11 place-items-center rounded-full bg-accent text-accent-fg transition duration-300 group-hover:rotate-90"><Plus size={22} strokeWidth={2.6} /></span>
      {label}
    </button>
  );
}

/** "Edit product" and "Remove" under a product page's title (live editing). */
export function ProductEditButtons({ kind, id, name, className = '' }: { kind: 'group' | 'pack'; id: string; name: string; className?: string }) {
  const ed = useEditor();
  if (!ed) return null;
  return (
    <div className={`flex flex-wrap gap-2 ${className}`}>
      <EditPen label={ed.tx('Edit product and prices', 'تعديل المنتج والأسعار')} onClick={() => ed.open({ type: 'product', kind, id })} />
      <button type="button" onClick={() => ed.open({ type: 'removeProduct', kind, id, name })}
        className="edit-pop inline-flex h-8 items-center gap-1.5 rounded-full border border-red-400/40 px-3 text-[12.5px] font-bold text-red-400 transition hover:bg-red-500/10 active:scale-95">
        <Trash2 size={13} strokeWidth={2.2} /> {ed.tx('Remove', 'حذف من المتجر')}
      </button>
    </div>
  );
}
