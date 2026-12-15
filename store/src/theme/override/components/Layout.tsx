/* Plus Store X shell: sticky header everywhere, a floating dock on phones, in his black and gold. */
import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Home, LayoutGrid, MessageCircle, Plus, Search, UserRound, Wallet } from 'lucide-react';
import { useBoot } from '@base/lib/boot';
import { Notice } from '@base/components/ui';
import { POLICY_PAGES } from '@base/pages/Policy';
import { LangSwitch } from '@base/components/Layout';
import './plusx.css';

export { SearchBox, LangSwitch } from '@base/components/Layout';

/** Inline EN / AR text for the theme's own words. */
export function useTx() {
  const { lang } = useBoot();
  return (en: string, ar: string) => (lang === 'ar' ? ar : en);
}

/** "Plus Store X" with the middle word in gold, like his logo line. */
export function BrandName({ className = '' }: { className?: string }) {
  const { boot } = useBoot();
  const words = boot.brand.name.trim().split(/\s+/);
  if (words.length < 2) return <span className={`font-en font-black ${className}`}>{boot.brand.name}</span>;
  const mid = words.length === 3 ? 1 : words.length - 1;
  return (
    <span className={`font-en font-black ${className}`} dir="ltr">
      {words.map((w, i) => <span key={i} className={i === mid ? 'gold-text' : ''}>{i ? ' ' : ''}{w}</span>)}
    </span>
  );
}

type NavItem = { to: string; label: string; short?: string; icon: typeof Home; active: boolean; external?: boolean };

function useNav(): NavItem[] {
  const { boot } = useBoot();
  const tx = useTx();
  const { pathname } = useLocation();
  const user = boot.user;
  const items: NavItem[] = [
    { to: '/', label: tx('Home', 'الرئيسية'), icon: Home, active: pathname === '/' },
    { to: '/search', label: tx('Subscriptions', 'الاشتراكات'), short: tx('Shop', 'الاشتراكات'), icon: LayoutGrid, active: pathname.startsWith('/search') || /^\/(c|g|p)\//.test(pathname) },
    { to: user ? '/topup' : '/login?next=%2Ftopup', label: tx('Wallet', 'المحفظة'), icon: Wallet, active: pathname.startsWith('/topup') },
  ];
  if (boot.brand.support) items.push({ to: boot.brand.support, label: tx('Support', 'الدعم'), icon: MessageCircle, active: false, external: true });
  items.push({
    to: user ? '/account' : '/login',
    label: user ? tx('Account', 'حسابي') : tx('Sign in', 'دخول'),
    icon: UserRound,
    active: pathname.startsWith('/account') || pathname.startsWith('/orders') || pathname.startsWith('/login'),
  });
  return items;
}

function NavTarget({ item, className, children }: { item: NavItem; className: string; children: ReactNode }) {
  if (item.external) return <a href={item.to} target="_blank" rel="noreferrer" className={className}>{children}</a>;
  return <Link to={item.to} aria-current={item.active ? 'page' : undefined} className={className}>{children}</Link>;
}

/** Sticky header on every screen: brand, the main links (computers), language, wallet or sign in. */
function Header() {
  const { boot } = useBoot();
  const tx = useTx();
  const nav = useNav();
  const user = boot.user;
  return (
    <header className="plusx-header sticky top-0 z-30 pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 md:px-6">
        <Link to="/" className="flex min-w-0 items-center gap-2.5">
          <img src={boot.brand.logo} alt="" className="h-9 w-9 shrink-0 rounded-xl object-cover ring-1 ring-accent/25" />
          <span className="min-w-0">
            <BrandName className="block truncate text-[16px] leading-tight text-white" />
            {boot.brand.tagline && <span className="hidden truncate text-[11px] leading-tight text-white/45 sm:block">{boot.brand.tagline}</span>}
          </span>
        </Link>

        <nav className="mx-auto hidden items-center gap-1 rounded-2xl border border-white/[.07] bg-white/[.02] p-1 lg:flex">
          {nav.filter((n) => !n.external && n.to !== '/login' && !n.to.startsWith('/login?')).map((n) => (
            <NavTarget key={n.label} item={n}
              className={`flex h-9 items-center gap-2 rounded-xl px-3.5 text-[13.5px] font-bold transition ${n.active ? 'bg-accent/12 text-accent' : 'text-white/60 hover:text-white'}`}>
              <n.icon size={16} strokeWidth={n.active ? 2.3 : 1.9} /> {n.label}
            </NavTarget>
          ))}
        </nav>

        <div className="ms-auto flex shrink-0 items-center gap-2 lg:ms-0">
          <Link to="/search" aria-label={tx('Search', 'بحث')} className="icon-btn hidden lg:inline-flex"><Search size={18} /></Link>
          <LangSwitch />
          {user ? (
            <Link to="/topup" aria-label={tx('Wallet: top up', 'المحفظة: شحن')}
              className="font-en inline-flex h-10 items-center gap-1.5 rounded-xl border border-accent/35 bg-accent/10 pe-1.5 ps-3 text-[13.5px] font-extrabold text-accent transition hover:bg-accent/15">
              {user.balance_label}
              <span className="grid h-7 w-7 place-items-center rounded-lg bg-accent text-accent-fg"><Plus size={15} strokeWidth={3} /></span>
            </Link>
          ) : (
            <Link to="/login" className="btn-primary h-10 min-h-0 rounded-xl px-4 text-[13.5px]">{tx('Sign in', 'دخول')}</Link>
          )}
        </div>
      </div>
    </header>
  );
}

/** Phones and tablets: a floating dock (support is one tap, nothing floats over the page). */
function Dock() {
  const nav = useNav();
  return (
    <nav className="plusx-dock fixed inset-x-3 bottom-[calc(.625rem+env(safe-area-inset-bottom))] z-40 lg:hidden">
      <div className="mx-auto flex h-[3.875rem] max-w-md items-stretch gap-0.5 p-1.5">
        {nav.map((n) => (
          <NavTarget key={n.label} item={n}
            className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-[14px] transition active:scale-95 ${n.active ? 'bg-accent/12 text-accent' : 'text-white/50'}`}>
            <n.icon size={20} strokeWidth={n.active ? 2.3 : 1.8} />
            <span className="max-w-full truncate px-0.5 text-[10.5px] font-bold leading-none">{n.short ?? n.label}</span>
          </NavTarget>
        ))}
      </div>
    </nav>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { boot, t } = useBoot();
  const { pathname } = useLocation();
  // product pages have their own sticky buy bar on phones instead of the dock
  const productPage = /^\/(g|p)\//.test(pathname);

  return (
    <div className={`flex min-h-screen flex-col bg-bg ${productPage ? 'plusx-buybar' : 'plusx-has-dock'}`}>
      <Header />
      {boot.maintenance && <div className="mx-auto mt-4 w-full max-w-6xl px-4 md:px-6"><Notice tone="warn">{t('maintenance')}</Notice></div>}
      <main key={pathname} className="mx-auto w-full max-w-6xl flex-1 animate-fade-in px-4 pb-8 pt-5 md:px-6 md:pb-14 md:pt-8">{children}</main>
      <footer className="plusx-footer border-t border-white/[.07]">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-6 text-[13px] text-white/50 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-5 md:px-6">
          <span>© {new Date().getFullYear()} {boot.brand.name}</span>
          <span className="hidden flex-1 sm:block" />
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {POLICY_PAGES.map((p) => <Link key={p} className="hover:text-accent" to={`/${p}`}>{t(`page_${p}`)}</Link>)}
            {(boot.brand.landing || boot.market.bot) && <a className="hover:text-accent" href={boot.brand.landing ?? `https://t.me/${boot.market.bot}`} target="_blank" rel="noreferrer">{t('footer_bot')}</a>}
          </div>
        </div>
      </footer>
      {!productPage && <Dock />}
    </div>
  );
}
