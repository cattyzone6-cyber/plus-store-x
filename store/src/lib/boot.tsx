import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type Boot, type Lang } from './api';
import { translate, type TKey } from './i18n';
import { fmtMoney } from './money';

interface BootCtx {
  boot: Boot;
  lang: Lang;
  t: (key: TKey, vars?: Record<string, string | number>) => string;
  money: (usd: number) => string;
  refresh: () => Promise<void>;
}

const Ctx = createContext<BootCtx | null>(null);

function hexToRgb(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '37 99 235';
  const n = parseInt(m[1], 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}

export function BootProvider({ children, fallback }: { children: ReactNode; fallback: (error: unknown, retry: () => void) => ReactNode }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['boot'], queryFn: () => api<Boot>('/boot'), staleTime: 60_000 });
  const boot = q.data;

  useEffect(() => {
    if (!boot) return;
    // a signed-in customer of another market belongs on that market's site
    if (boot.redirect) {
      location.replace(`${boot.redirect}${location.pathname}${location.search}`);
      return;
    }
    document.documentElement.lang = boot.lang;
    document.documentElement.dir = boot.lang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.style.setProperty('--accent', hexToRgb(boot.brand.accent));
  }, [boot]);

  const value = useMemo<BootCtx | null>(() => {
    if (!boot) return null;
    return {
      boot,
      lang: boot.lang,
      t: (key, vars) => translate(boot.lang, key, vars),
      money: (usd) => fmtMoney(usd, boot.market.currency, boot.market.rate),
      refresh: async () => {
        await qc.invalidateQueries();
      },
    };
  }, [boot, qc]);

  if (q.error) return <>{fallback(q.error, () => void q.refetch())}</>;
  if (!value || boot?.redirect) {
    return (
      <div className="grid min-h-screen place-items-center">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-accent/20 border-t-accent" />
      </div>
    );
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useBoot(): BootCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useBoot outside BootProvider');
  return v;
}
