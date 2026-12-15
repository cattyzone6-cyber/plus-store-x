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

function hexToRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return [245, 179, 1];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Black or white, whichever reads better on the brand colour (gold needs dark text). */
export function textOn(rgb: [number, number, number]): string {
  const lin = (c: number) => {
    const x = c / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  const L = 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
  return (L + 0.05) / 0.05 > 1.05 / (L + 0.05) ? '26 18 0' : '255 255 255';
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
    const rgb = hexToRgb(boot.brand.accent);
    document.documentElement.style.setProperty('--accent', rgb.join(' '));
    document.documentElement.style.setProperty('--accent-fg', textOn(rgb));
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
        <div className="h-9 w-9 animate-spin rounded-full border-[3px] border-line border-t-accent" />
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
