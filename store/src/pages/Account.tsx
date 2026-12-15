import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LogOut, Plus, Send } from 'lucide-react';
import { api, DEPOSIT_OPEN, ORDER_OPEN, type Deposit, type Order } from '../lib/api';
import { useBoot } from '../lib/boot';
import { fmtDate } from '../lib/i18n';
import { ErrorBox, PageLoading, SectionTitle } from '../components/ui';

interface Account {
  balance: number;
  balance_label: string;
  spent_label: string;
  orders_count: number;
  market: { slug: string; name: string };
  bot_link: string | null;
}

export function orderTone(o: Order): string {
  if (o.status === 'delivered') return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
  if (o.status === 'pending_payment' || ORDER_OPEN.includes(o.status)) return 'bg-amber-500/10 text-amber-700 dark:text-amber-300';
  if (o.status === 'failed' || o.status === 'cancelled') return 'bg-red-500/10 text-red-700 dark:text-red-300';
  return 'bg-zinc-500/10 text-zinc-700 dark:text-zinc-300';
}

export function depositTone(d: Deposit): string {
  if (d.status === 'paid') return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
  if (DEPOSIT_OPEN.includes(d.status)) return 'bg-amber-500/10 text-amber-700 dark:text-amber-300';
  return 'bg-zinc-500/10 text-zinc-600 dark:text-zinc-300';
}

export function AccountPage() {
  const { boot, t, lang } = useBoot();
  const nav = useNavigate();
  const qc = useQueryClient();
  const acc = useQuery({ queryKey: ['account', lang], queryFn: () => api<Account>('/account') });
  const orders = useQuery({ queryKey: ['orders', lang], queryFn: () => api<{ orders: Order[] }>('/orders') });
  const deposits = useQuery({ queryKey: ['deposits', lang], queryFn: () => api<{ deposits: Deposit[] }>('/deposits') });

  const logout = async () => {
    await api('/auth/logout', { body: {} }).catch(() => null);
    await qc.invalidateQueries();
    nav('/', { replace: true });
  };

  if (acc.isLoading) return <PageLoading />;
  if (acc.error || !acc.data) return <ErrorBox error={acc.error} retry={() => void acc.refetch()} />;
  const a = acc.data;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{boot.user?.name}</h1>
          {boot.regions.length > 1 && <div className="text-sm muted">{t('account_region')}: {a.market.name}</div>}
        </div>
        <div className="flex gap-2">
          {a.bot_link && <a href={a.bot_link} target="_blank" rel="noreferrer" className="btn-ghost px-4 py-2"><Send className="h-4 w-4" /> {t('account_bot')}</a>}
          <button onClick={logout} className="btn-ghost px-4 py-2"><LogOut className="h-4 w-4" /> {t('account_logout')}</button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="relative overflow-hidden rounded-3xl bg-accent p-5 text-white sm:col-span-1">
          <div className="text-xs font-medium uppercase tracking-wide text-white/80">{t('account_balance')}</div>
          <div className="mt-1 text-3xl font-extrabold tracking-tight">{a.balance_label}</div>
          <Link to="/topup" className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-white/20 px-3 py-2 text-sm font-semibold hover:bg-white/25">
            <Plus className="h-4 w-4" /> {t('account_topup')}
          </Link>
        </div>
        <div className="panel p-5">
          <div className="text-xs font-medium uppercase tracking-wide muted">{t('account_spent')}</div>
          <div className="mt-1 text-2xl font-bold">{a.spent_label}</div>
        </div>
        <div className="panel p-5">
          <div className="text-xs font-medium uppercase tracking-wide muted">{t('account_orders')}</div>
          <div className="mt-1 text-2xl font-bold">{a.orders_count}</div>
        </div>
      </div>

      <section>
        <SectionTitle>{t('account_my_orders')}</SectionTitle>
        {orders.isLoading ? <PageLoading /> : orders.error ? <ErrorBox error={orders.error} retry={() => void orders.refetch()} />
          : orders.data?.orders.length ? (
            <div className="panel divide-y divide-line overflow-hidden dark:divide-line-dark">
              {orders.data.orders.map((o) => (
                <Link key={o.code} to={`/orders/${o.code}`} className="flex items-center gap-3 px-4 py-3.5 transition hover:bg-zinc-50 dark:hover:bg-white/5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold">{o.product_name}{o.quantity > 1 ? ` × ${o.quantity}` : ''}</div>
                    <div className="text-xs muted" dir="ltr">{o.code} · {fmtDate(o.created_at, lang)}</div>
                  </div>
                  <div className="shrink-0 text-sm font-bold">{o.total_label}</div>
                  <span className={`chip shrink-0 ${orderTone(o)}`}>{o.status_label}</span>
                </Link>
              ))}
            </div>
          ) : <p className="muted">{t('account_no_orders')}</p>}
      </section>

      <section>
        <SectionTitle>{t('account_topups')}</SectionTitle>
        {deposits.isLoading ? <PageLoading /> : deposits.error ? <ErrorBox error={deposits.error} retry={() => void deposits.refetch()} />
          : deposits.data?.deposits.length ? (
            <div className="panel divide-y divide-line overflow-hidden dark:divide-line-dark">
              {deposits.data.deposits.map((d) => (
                <Link key={d.id} to={`/topup/${d.id}`} className="flex items-center gap-3 px-4 py-3.5 transition hover:bg-zinc-50 dark:hover:bg-white/5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold">{d.method_name}</div>
                    <div className="text-xs muted">{fmtDate(d.created_at, lang, true)}</div>
                  </div>
                  <div className="shrink-0 text-sm font-bold">{d.credited_label ?? d.amount_label}</div>
                  <span className={`chip shrink-0 ${depositTone(d)}`}>{d.status_label}</span>
                </Link>
              ))}
            </div>
          ) : <p className="muted">{t('account_no_topups')}</p>}
      </section>
    </div>
  );
}

