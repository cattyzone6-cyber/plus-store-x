import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Home, Search, Send, ShoppingBag, UserRound, Wallet } from 'lucide-react';
import { api } from '../lib/api';
import { useBoot } from '../lib/boot';
import { Notice } from './ui';
import { POLICY_PAGES } from '../pages/Policy';

export function LangSwitch() {
  const { lang } = useBoot();
  const qc = useQueryClient();
  const toggle = async () => {
    await api('/lang', { body: { lang: lang === 'ar' ? 'en' : 'ar' } }).catch(() => null);
    await qc.invalidateQueries();
  };
  return (
    <button onClick={toggle} className="icon-btn w-auto min-w-10 px-3 text-[13px] font-bold" aria-label={lang === 'ar' ? 'English' : 'العربية'}>
      {lang === 'ar' ? 'EN' : 'ع'}
    </button>
  );
}

/** The search box: typing shows live results on the search page. */
export function SearchBox({ className = '', autoFocus = false, big = false }: { className?: string; autoFocus?: boolean; big?: boolean }) {
  const { t } = useBoot();
  const nav = useNavigate();
  const loc = useLocation();
  const onSearch = loc.pathname === '/search';
  const [q, setQ] = useState(() => (onSearch ? new URLSearchParams(loc.search).get('q') ?? '' : ''));

  useEffect(() => {
    if (!onSearch) setQ('');
  }, [onSearch]);

  useEffect(() => {
    const v = q.trim();
    if (!onSearch && v.length < 2) return;
    const id = setTimeout(() => nav(`/search?q=${encodeURIComponent(v)}`, { replace: onSearch }), 250);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  return (
    <form role="search" className={`relative ${className}`} onSubmit={(e) => {
      e.preventDefault();
      (document.activeElement as HTMLElement | null)?.blur();
    }}>
      <Search className={`pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 text-muted ${big ? 'h-5 w-5' : 'h-4 w-4'}`} />
      <input value={q} onChange={(e) => setQ(e.target.value)} autoFocus={autoFocus} type="search" enterKeyHint="search"
        placeholder={t('search_placeholder')} aria-label={t('nav_search')}
        className={`field rounded-full ps-11 ${big ? 'h-14 text-base shadow-soft' : 'h-11 border-transparent bg-surface-2 text-sm focus:bg-surface'}`} />
    </form>
  );
}

export function BottomNav() {
  const { boot, t } = useBoot();
  const item = (to: string, icon: ReactNode, label: string, end = false, highlight = true) => (
    <NavLink to={to} end={end} className={({ isActive }) =>
      `flex flex-1 flex-col items-center gap-1 pb-1.5 pt-2.5 text-[11px] font-semibold transition ${isActive && highlight ? 'text-accent' : 'text-muted'}`}>
      {icon}
      {label}
    </NavLink>
  );
  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-line/80 bg-surface/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden">
      <div className="mx-auto flex max-w-md">
        {item('/', <Home className="h-[22px] w-[22px]" />, t('nav_home'), true)}
        {item('/search', <Search className="h-[22px] w-[22px]" />, t('search_title'))}
        {item(boot.user ? '/topup' : '/login?next=%2Ftopup', <Wallet className="h-[22px] w-[22px]" />, t('nav_wallet'), false, !!boot.user)}
        {item(boot.user ? '/account' : '/login', <UserRound className="h-[22px] w-[22px]" />, boot.user ? t('nav_account') : t('nav_sign_in'))}
      </div>
    </nav>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { boot, t } = useBoot();
  const { brand, user, market } = boot;
  const { pathname } = useLocation();
  const otherRegions = boot.regions.filter((r) => r.slug !== market.slug && r.url);
  // product pages have their own sticky buy bar on phones
  const productPage = /^\/(g|p)\//.test(pathname);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-line/70 bg-bg/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4">
          <Link to="/" className="flex shrink-0 items-center gap-2.5">
            <img src={brand.logo} alt="" className="h-9 w-9 rounded-xl object-cover shadow-sm" />
            <span className="text-[17px] font-extrabold tracking-tight">{brand.name}</span>
            {boot.regions.length > 1 && <span className="chip hidden bg-accent/10 text-accent sm:inline-flex">{market.name}</span>}
          </Link>
          <SearchBox className="mx-auto hidden w-full max-w-md md:block" />
          <div className="ms-auto flex items-center gap-1 md:ms-0">
            <LangSwitch />
            {user ? (
              <>
                <Link to="/topup" className="hidden h-10 items-center gap-2 rounded-xl bg-surface-2 px-3 text-sm font-bold tabular-nums transition hover:bg-line md:inline-flex">
                  <Wallet className="h-4 w-4 text-accent" /> {user.balance_label}
                </Link>
                <Link to="/account" className="hidden h-10 items-center rounded-xl px-1.5 transition hover:bg-surface-2 md:inline-flex" aria-label={t('nav_account')}>
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-accent text-sm font-bold text-accent-fg">{user.name.trim()[0]?.toUpperCase()}</span>
                </Link>
                <Link to="/topup" className="inline-flex h-9 items-center gap-1.5 rounded-full bg-accent/10 px-3 text-[13px] font-bold tabular-nums text-accent md:hidden">
                  <Wallet className="h-4 w-4" /> {user.balance_label}
                </Link>
              </>
            ) : (
              <Link to="/login" className="btn-primary h-10 min-h-0 rounded-xl px-4">
                <Send className="h-4 w-4" /> <span>{t('nav_sign_in')}</span>
              </Link>
            )}
          </div>
        </div>
      </header>

      {boot.maintenance && (
        <div className="mx-auto mt-4 w-full max-w-6xl px-4"><Notice tone="warn">{t('maintenance')}</Notice></div>
      )}

      <main key={pathname} className={`mx-auto w-full max-w-6xl flex-1 animate-fade-in px-4 pt-6 sm:pt-8 pb-10 md:pb-16`}>{children}</main>

      <footer className={`border-t border-line/70 ${productPage ? 'mb-[calc(6.5rem+env(safe-area-inset-bottom))]' : 'mb-[calc(4.25rem+env(safe-area-inset-bottom))]'} md:mb-0`}>
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-6 text-sm text-muted md:py-8">
          <span className="flex items-center gap-2 font-semibold text-ink"><ShoppingBag className="h-4 w-4 text-accent" /> {brand.name}</span>
          <span>© {new Date().getFullYear()}</span>
          <span className="flex-1" />
          {(brand.landing || market.bot) && <a className="hover:text-ink" href={brand.landing ?? `https://t.me/${market.bot}`} target="_blank" rel="noreferrer">{t('footer_bot')}</a>}
          {brand.support && <a className="hover:text-ink" href={brand.support} target="_blank" rel="noreferrer">{t('footer_support')}</a>}
          {brand.channel && <a className="hover:text-ink" href={brand.channel} target="_blank" rel="noreferrer">{t('footer_channel')}</a>}
          {!user && otherRegions.map((r) => <a key={r.slug} className="hover:text-ink" href={r.url!}>{t('footer_region')}: {r.name}</a>)}
          {POLICY_PAGES.map((p) => <Link key={p} className="hover:text-ink" to={`/${p}`}>{t(`page_${p}`)}</Link>)}
        </div>
      </footer>

      {!productPage && <BottomNav />}
    </div>
  );
}
