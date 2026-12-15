/* Plus Store X account page: the standard account (wallet, orders) plus settings, support and
   questions; guests get settings, support and questions with a sign-in card. */
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronLeft, ChevronRight, FileText, Globe, MapPin, MessageCircle, Send, UserRound } from 'lucide-react';
import { api } from '@base/lib/api';
import { useBoot } from '@base/lib/boot';
import { POLICY_PAGES } from '@base/pages/Policy';
import { AccountBody } from '@base/pages/Account';
import { useTx } from '../components/Layout';

export { orderTone, depositTone } from '@base/pages/Account';

export function AccountPage() {
  const { boot } = useBoot();
  const extra = <><SettingsCard /><HelpCard /></>;
  if (boot.user) return <AccountBody extra={extra} />;
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <GuestCard />
      {extra}
    </div>
  );
}

function GuestCard() {
  const { boot } = useBoot();
  const tx = useTx();
  return (
    <section className="card-surface anim-up relative overflow-hidden rounded-3xl p-6 text-center sm:p-8">
      <div className="glow-radial pointer-events-none absolute inset-0 opacity-60" />
      <div className="relative">
        <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl border border-accent/30 bg-accent/10 text-accent"><UserRound size={28} /></span>
        <h1 className="mt-4 text-2xl font-bold text-white">{tx('Your account', 'حسابك')}</h1>
        <p className="mx-auto mt-2 max-w-sm text-[14px] leading-relaxed text-white/60">
          {tx(`Sign in to ${boot.brand.name} to top up your wallet, order in one tap and follow your orders.`, `سجّل الدخول إلى ${boot.brand.name} لتشحن محفظتك وتطلب بضغطة وتتابع طلباتك.`)}
        </p>
        <Link to="/login?next=%2Faccount" className="btn-primary mx-auto mt-5 h-12 w-full max-w-xs rounded-2xl text-[15px]">
          <Send size={17} /> {tx('Sign in', 'تسجيل الدخول')}
        </Link>
      </div>
    </section>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 text-lg font-bold text-white">{title}</h2>
      <div className="card-surface divide-y divide-white/[.06] overflow-hidden rounded-3xl">{children}</div>
    </section>
  );
}

function Row({ icon, label, hint, children }: { icon: ReactNode; label: string; hint?: string; children?: ReactNode }) {
  return (
    <div className="flex min-h-[64px] items-center gap-3 px-4 py-3 sm:px-5">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-accent/25 bg-accent/[.08] text-accent">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className="text-[14.5px] font-bold text-white">{label}</div>
        {hint && <div className="mt-0.5 truncate text-[12.5px] text-white/50">{hint}</div>}
      </div>
      {children}
    </div>
  );
}

/** Language (with the globe) and the customer's region. */
function SettingsCard() {
  const { boot, lang } = useBoot();
  const tx = useTx();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const setLang = async (to: 'ar' | 'en') => {
    if (to === lang || busy) return;
    setBusy(true);
    await api('/lang', { body: { lang: to } }).catch(() => null);
    await qc.invalidateQueries();
    setBusy(false);
  };
  const opt = (to: 'ar' | 'en', label: string) => (
    <button type="button" onClick={() => void setLang(to)} aria-pressed={lang === to}
      className={`h-9 min-w-[4.5rem] rounded-lg px-3 text-[13px] font-bold transition ${lang === to ? 'bg-accent text-accent-fg shadow-[0_6px_18px_-8px_rgb(212_175_55/.8)]' : 'text-white/60 hover:text-white'}`}>
      {label}
    </button>
  );
  return (
    <Section title={tx('Settings', 'الإعدادات')}>
      <Row icon={<Globe size={19} />} label={tx('Language', 'اللغة')}>
        <div className="flex shrink-0 rounded-xl border border-white/10 bg-black/30 p-1" dir="ltr">
          {opt('ar', 'العربية')}
          {opt('en', 'English')}
        </div>
      </Row>
      <Row icon={<MapPin size={19} />} label={tx('Region', 'المنطقة')}
        hint={`${boot.market.name} · ${tx('prices in', 'الأسعار بـ')} ${boot.market.currency}`} />
    </Section>
  );
}

/** Support and the store's questions (admin → Landing page / Support FAQ). */
function HelpCard() {
  const { boot, t, lang } = useBoot();
  const tx = useTx();
  const Chev = lang === 'ar' ? ChevronLeft : ChevronRight;
  const q = useQuery({
    queryKey: ['catalog', lang, boot.market.slug, boot.user?.id ?? 0],
    queryFn: () => api<{ faq: { q: string; a: string }[] }>('/catalog'),
  });
  const faq = q.data?.faq ?? [];
  return (
    <>
      <Section title={tx('Help', 'المساعدة')}>
        {boot.brand.support && (
          <a href={boot.brand.support} target="_blank" rel="noreferrer" className="block transition hover:bg-white/[.02]">
            <Row icon={<MessageCircle size={19} />} label={tx('Contact support', 'تواصل مع الدعم')} hint={tx('A real person answers you', 'يرد عليك شخص حقيقي')}>
              <Chev size={18} className="shrink-0 text-white/40" />
            </Row>
          </a>
        )}
        {POLICY_PAGES.map((p) => (
          <Link key={p} to={`/${p}`} className="block transition hover:bg-white/[.02]">
            <Row icon={<FileText size={19} />} label={t(`page_${p}`)}><Chev size={18} className="shrink-0 text-white/40" /></Row>
          </Link>
        ))}
      </Section>

      {faq.length > 0 && (
        <section>
          <h2 className="mb-3 text-lg font-bold text-white">{t('faq_title')}</h2>
          <div className="space-y-2.5">
            {faq.map((f) => (
              <details key={f.q} className="card-surface group rounded-2xl px-4 py-3.5 sm:px-5 [&_summary::-webkit-details-marker]:hidden">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-[14.5px] font-bold text-white">
                  {f.q}
                  <ChevronDown size={18} className="shrink-0 text-accent transition group-open:rotate-180" />
                </summary>
                <p className="mt-2.5 whitespace-pre-line text-[13.5px] leading-relaxed text-white/65">{f.a}</p>
              </details>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
