import { useState, type ReactNode } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, LogOut, Plus, Receipt, Send, Wallet } from 'lucide-react';
import { api, DEPOSIT_OPEN, ORDER_OPEN, type Deposit, type Order } from '../lib/api';
import { useBoot } from '../lib/boot';
import { fmtDate } from '../lib/i18n';
import { ErrorBox, Skeleton, useToast } from '../components/ui';
import { TelegramButton } from '../components/TelegramFlow';

interface Account {
  balance: number;
  balance_label: string;
  spent_label: string;
  orders_count: number;
  market: { slug: string; name: string };
  bot_link: string | null;
}

export function orderTone(o: Order): string {
  if (o.status === 'delivered') return 'bg-emerald-500/10 text-emerald-300';
  if (o.status === 'pending_payment' || ORDER_OPEN.includes(o.status)) return 'bg-accent/10 text-accent';
  if (o.status === 'failed' || o.status === 'cancelled') return 'bg-red-500/10 text-red-300';
  return 'bg-surface-2 text-muted';
}

export function depositTone(d: Deposit): string {
  if (d.status === 'paid') return 'bg-emerald-500/10 text-emerald-300';
  if (DEPOSIT_OPEN.includes(d.status)) return 'bg-accent/10 text-accent';
  return 'bg-surface-2 text-muted';
}

function ListSkeleton() {
  return <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-[68px]" />)}</div>;
}

function Empty({ text, action }: { text: string; action?: React.ReactNode }) {
  return (
    <div className="rounded-[18px] border border-dashed border-line px-6 py-10 text-center">
      <Receipt className="mx-auto mb-3 h-7 w-7 text-faint" />
      <p className="text-sm text-muted">{text}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** The account page; a guest is sent to sign in (a store theme may show guests its own page). */
export function AccountPage() {
  const { boot } = useBoot();
  if (!boot.user) return <Navigate to="/login?next=%2Faccount" replace />;
  return <AccountBody />;
}

/** The signed-in account page. `extra`: more sections above the bot / sign-out row (store themes). */
export function AccountBody({ extra }: { extra?: ReactNode } = {}) {
  const { boot, t, lang, money } = useBoot();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<'orders' | 'topups'>('orders');
  const Chev = lang === 'ar' ? ChevronLeft : ChevronRight;
  const acc = useQuery({ queryKey: ['account', lang], queryFn: () => api<Account>('/account') });
  const orders = useQuery({ queryKey: ['orders', lang], queryFn: () => api<{ orders: Order[] }>('/orders') });
  const deposits = useQuery({ queryKey: ['deposits', lang], queryFn: () => api<{ deposits: Deposit[] }>('/deposits'), enabled: tab === 'topups' });

  const logout = async () => {
    await api('/auth/logout', { body: {} }).catch(() => null);
    await qc.invalidateQueries();
    nav('/', { replace: true });
  };

  if (acc.error) return <ErrorBox error={acc.error} retry={() => void acc.refetch()} />;
  const a = acc.data;

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <header className="flex items-center gap-4">
        <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-accent font-display text-xl font-bold text-accent-fg">{boot.user?.name.trim()[0]?.toUpperCase()}</span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-2xl font-bold sm:text-3xl">{t('account_hi', { name: boot.user?.name.split(' ')[0] ?? '' })}</h1>
          <div className="truncate text-sm text-muted" dir="auto">
            {[boot.user?.username ? `@${boot.user.username}` : '', boot.user?.email ?? '', boot.regions.length > 1 && a ? a.market.name : ''].filter(Boolean).join(' · ')}
          </div>
        </div>
      </header>

      {/* email-only account: connect Telegram (order messages, same wallet in the bot) */}
      {boot.user && !boot.user.telegram && boot.market.bot && (
        <section className="flex flex-col gap-4 rounded-[22px] border border-[#229ED9]/40 bg-[#229ED9]/[.07] p-5 sm:flex-row sm:items-center">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#229ED9] text-white"><Send className="h-5 w-5" /></span>
          <div className="flex-1">
            <div className="font-display text-lg font-semibold">{t('acct_connect_title')}</div>
            <p className="mt-0.5 text-sm leading-relaxed text-muted">{t('acct_connect_sub')}</p>
          </div>
          <div className="sm:w-56">
            <TelegramButton kind="link" label={t('acct_connect_btn')} onDone={() => { void qc.invalidateQueries(); toast(t('acct_connected')); }} />
          </div>
        </section>
      )}

      {/* wallet */}
      <section className="relative overflow-hidden rounded-[22px] border border-line bg-surface p-6">
        <div className="pointer-events-none absolute -end-16 -top-24 h-64 w-64 rounded-full bg-accent/15 blur-3xl" />
        <div className="relative flex flex-wrap items-end justify-between gap-5">
          <div>
            <span className="eyebrow"><span className="dot" />{t('account_balance')}</span>
            {a ? <div className="mt-3 font-display text-4xl font-bold tabular-nums sm:text-5xl">{a.balance_label}</div> : <Skeleton className="mt-3 h-12 w-40" />}
          </div>
          <Link to="/topup" className="btn-primary"><Plus className="h-5 w-5" /> {t('account_topup')}</Link>
        </div>
        <div className="relative mt-6 border-t border-line pt-5">
          <div className="mb-3 text-xs font-semibold text-muted">{t('account_quick_topup')}</div>
          <div className="flex flex-wrap gap-2">
            {[5, 10, 25, 50].map((u) => (
              <Link key={u} to={`/topup?usd=${u}`} className="rounded-full border border-line px-4 py-2 text-sm font-semibold tabular-nums transition hover:border-accent/60 hover:text-accent">+{money(u)}</Link>
            ))}
          </div>
        </div>
        {a && (
          <dl className="relative mt-5 grid grid-cols-2 gap-4 border-t border-line pt-5 text-sm">
            <div><dt className="text-muted">{t('account_spent')}</dt><dd className="mt-0.5 font-display text-lg font-semibold tabular-nums">{a.spent_label}</dd></div>
            <div><dt className="text-muted">{t('account_orders')}</dt><dd className="mt-0.5 font-display text-lg font-semibold tabular-nums">{a.orders_count}</dd></div>
          </dl>
        )}
      </section>

      {/* history */}
      <section>
        <div className="mb-4 inline-flex rounded-full border border-line p-1" role="tablist">
          {(['orders', 'topups'] as const).map((k) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={`h-9 rounded-full px-4 text-sm font-semibold transition ${tab === k ? 'bg-ink text-bg' : 'text-muted hover:text-ink'}`}>
              {k === 'orders' ? t('account_my_orders') : t('account_topups')}
            </button>
          ))}
        </div>

        {tab === 'orders' ? (
          orders.isLoading ? <ListSkeleton /> : orders.error ? <ErrorBox error={orders.error} retry={() => void orders.refetch()} />
            : orders.data?.orders.length ? (
              <div className="divide-y divide-line overflow-hidden rounded-[18px] border border-line bg-surface">
                {orders.data.orders.map((o) => (
                  <Link key={o.code} to={`/orders/${o.code}`} className="flex items-center gap-3 px-4 py-3.5 transition hover:bg-surface-2">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[15px] font-semibold">{o.product_name}{o.quantity > 1 ? ` ×${o.quantity}` : ''}</div>
                      <div className="mt-0.5 text-xs text-muted"><span dir="ltr">{o.code}</span> · {fmtDate(o.created_at, lang)}</div>
                    </div>
                    <div className="hidden text-end sm:block"><div className="font-display font-semibold tabular-nums">{o.total_label}</div></div>
                    <span className={`chip ${orderTone(o)}`}>{o.status_label}</span>
                    <Chev className="h-4 w-4 shrink-0 text-faint" />
                  </Link>
                ))}
              </div>
            ) : <Empty text={t('account_no_orders')} action={<Link to="/" className="btn-outline">{t('nav_shop')}</Link>} />
        ) : (
          deposits.isLoading ? <ListSkeleton /> : deposits.error ? <ErrorBox error={deposits.error} retry={() => void deposits.refetch()} />
            : deposits.data?.deposits.length ? (
              <div className="divide-y divide-line overflow-hidden rounded-[18px] border border-line bg-surface">
                {deposits.data.deposits.map((d) => (
                  <Link key={d.id} to={`/topup/${d.id}`} className="flex items-center gap-3 px-4 py-3.5 transition hover:bg-surface-2">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line text-accent"><Wallet className="h-5 w-5" /></span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[15px] font-semibold">{d.method_name}</div>
                      <div className="mt-0.5 text-xs text-muted">{fmtDate(d.created_at, lang, true)}</div>
                    </div>
                    <div className="font-display font-semibold tabular-nums">{d.credited_label ?? d.amount_label}</div>
                    <span className={`chip ${depositTone(d)}`}>{d.status_label}</span>
                  </Link>
                ))}
              </div>
            ) : <Empty text={t('account_no_topups')} />
        )}
      </section>

      {extra}

      <div className="flex flex-wrap gap-2 border-t border-line pt-6">
        {a?.bot_link && <a href={a.bot_link} target="_blank" rel="noreferrer" className="btn-outline"><Send className="h-4 w-4" /> {t('account_bot')}</a>}
        <button onClick={logout} className="btn-ghost"><LogOut className="h-4 w-4" /> {t('account_logout')}</button>
      </div>
    </div>
  );
}
