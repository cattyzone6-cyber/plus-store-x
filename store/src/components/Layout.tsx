import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Globe, Search, Send, UserRound, Wallet } from 'lucide-react';
import { api } from '../lib/api';
import { useBoot } from '../lib/boot';
import { Notice } from './ui';

function LangSwitch() {
  const { t, lang } = useBoot();
  const qc = useQueryClient();
  const toggle = async () => {
    await api('/lang', { body: { lang: lang === 'ar' ? 'en' : 'ar' } }).catch(() => null);
    await qc.invalidateQueries();
  };
  return (
    <button onClick={toggle} className="btn-ghost px-3 py-2 text-xs" aria-label="language">
      <Globe className="h-4 w-4" /> <span className="hidden sm:inline">{t('lang_switch')}</span>
    </button>
  );
}

function SearchBox({ className = '' }: { className?: string }) {
  const { t } = useBoot();
  const nav = useNavigate();
  const loc = useLocation();
  const [q, setQ] = useState(() => (loc.pathname === '/search' ? new URLSearchParams(loc.search).get('q') ?? '' : ''));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (q.trim()) nav(`/search?q=${encodeURIComponent(q.trim())}`);
  };
  return (
    <form onSubmit={submit} className={`relative ${className}`} role="search">
      <Search className="pointer-events-none absolute start-4 top-1/2 h-4 w-4 -translate-y-1/2 muted" />
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('search_placeholder')} aria-label={t('nav_search')}
        className="field rounded-full py-2.5 ps-10" />
    </form>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { boot, t } = useBoot();
  const { brand, user, market } = boot;
  const otherRegions = boot.regions.filter((r) => r.slug !== market.slug && r.url);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-line/80 bg-paper/85 backdrop-blur-md dark:border-line-dark/80 dark:bg-paper-dark/85">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3">
          <Link to="/" className="flex shrink-0 items-center gap-2.5">
            <img src={brand.logo} alt="" className="h-9 w-9 rounded-xl object-cover" />
            <div className="leading-tight">
              <div className="font-bold tracking-tight">{brand.name}</div>
              {boot.regions.length > 1 && <div className="text-[11px] font-medium text-accent">{market.name}</div>}
            </div>
          </Link>
          <SearchBox className="mx-2 hidden flex-1 md:block" />
          <div className="ms-auto flex items-center gap-2">
            <LangSwitch />
            {user ? (
              <>
                <NavLink to="/topup" className="btn-soft hidden px-3 py-2 text-xs sm:inline-flex">
                  <Wallet className="h-4 w-4" /> {user.balance_label}
                </NavLink>
                <NavLink to="/account" className="btn-ghost px-3 py-2 text-xs" aria-label={t('nav_account')}>
                  <UserRound className="h-4 w-4" /> <span className="hidden max-w-[9rem] truncate sm:inline">{user.name}</span>
                </NavLink>
              </>
            ) : (
              <Link to="/login" className="btn-primary px-4 py-2 text-xs">
                <Send className="h-4 w-4" /> {t('nav_sign_in')}
              </Link>
            )}
          </div>
        </div>
        <div className="px-4 pb-3 md:hidden">
          <SearchBox />
        </div>
      </header>

      {boot.maintenance && (
        <div className="mx-auto mt-4 w-full max-w-6xl px-4"><Notice tone="warn">{t('maintenance')}</Notice></div>
      )}

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:py-8">{children}</main>

      <footer className="border-t border-line dark:border-line-dark">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-6 text-sm muted">
          <span>© {new Date().getFullYear()} {brand.name}</span>
          {(brand.landing || market.bot) && (
            <a className="hover:text-accent" href={brand.landing ?? `https://t.me/${market.bot}`} target="_blank" rel="noreferrer">{t('footer_bot')}</a>
          )}
          {brand.support && <a className="hover:text-accent" href={brand.support} target="_blank" rel="noreferrer">{t('footer_support')}</a>}
          {brand.channel && <a className="hover:text-accent" href={brand.channel} target="_blank" rel="noreferrer">{t('footer_channel')}</a>}
          {!user && otherRegions.map((r) => (
            <a key={r.slug} className="hover:text-accent" href={r.url!}>{t('footer_region')}: {r.name}</a>
          ))}
        </div>
      </footer>
    </div>
  );
}
