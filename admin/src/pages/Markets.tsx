import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, KeyRound, Link2, Plus, Save, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { useAction, useApi } from '../lib/hooks';
import { useTx } from '../lib/i18n';
import { Badge, Button, Card, ErrorBox, Field, Input, Loading, NumberInput, PageHeader, Select, Switch } from '../components/ui';

// Markets (docs/MARKETS.md): regions with their own bot, prices and payment methods.

interface Market {
  slug: string; name_en: string; name_ar: string; bot_username: string; hosts: string[];
  markup_percent: number; markup_fixed: number; payment_methods: string[]; default_lang: '' | 'en' | 'ar'; active: boolean; display_currency?: 'USD' | 'USDT' | 'SYP'; main_bot?: boolean; own_catalog?: boolean;
}
interface MarketItem extends Market {
  token_set: boolean; token_masked: string; expected_webhook: string; users: number;
  bot: { username?: string; first_name?: string; error?: string } | null;
  webhook: { url: string | null; pending_update_count: number; last_error_message: string | null; error: string | null } | null;
}

const BUILT_IN = [
  { value: 'binance_pay', label: 'Binance Pay' },
  { value: 'binance_id', label: 'Binance Pay ID' },
  { value: 'bybit_uid', label: 'Bybit UID' },
  { value: 'nowpayments', label: 'NOWPayments (USDT / USDC)' },
  { value: 'shamcash', label: 'ShamCash' },
];

function blank(): Market {
  return { slug: '', name_en: '', name_ar: '', bot_username: '', hosts: [], markup_percent: 15, markup_fixed: 0, payment_methods: [], default_lang: 'ar', active: true, display_currency: 'USD', main_bot: true };
}

function strip(m: MarketItem | Market): Market {
  const { slug, name_en, name_ar, bot_username, hosts, markup_percent, markup_fixed, payment_methods, default_lang, active, display_currency, main_bot, own_catalog } = m;
  return { slug, name_en, name_ar, bot_username, hosts, markup_percent, markup_fixed, payment_methods, default_lang, active, display_currency: display_currency ?? 'USD', main_bot: !!main_bot, own_catalog: !!own_catalog };
}

function BotBox({ m }: { m: MarketItem }) {
  const tx = useTx();
  const { run, busy } = useAction();
  const [token, setToken] = useState('');
  const global = m.slug === 'global';
  const webhookOk = !!m.webhook?.url && m.webhook.url === m.expected_webhook;
  return (
    <div className="space-y-2 rounded-lg border border-ink-700 p-3 text-sm">
      <div className="font-medium">{tx('Bot', 'البوت')}</div>
      {m.bot?.username
        ? <div><a className="text-gold" dir="ltr" href={`https://t.me/${m.bot.username}`} target="_blank" rel="noreferrer">@{m.bot.username}</a> {m.bot.first_name ? `(${m.bot.first_name})` : ''}</div>
        : m.bot?.error ? <div className="text-red-300">{tx('Token problem:', 'مشكلة في التوكن:')} <span dir="ltr">{m.bot.error}</span></div>
          : <div className="text-ink-400">{tx('No bot token yet. Create a bot with @BotFather and paste its token.', 'لا يوجد توكن بعد. أنشئ بوتاً عبر @BotFather والصق التوكن.')}</div>}
      {global
        ? <div className="text-xs text-ink-400">{tx('The global market is the main bot (TELEGRAM_BOT_TOKEN).', 'السوق العالمي هو البوت الرئيسي (TELEGRAM_BOT_TOKEN).')}</div>
        : (
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input dir="ltr" type="password" autoComplete="off" placeholder={m.token_set ? m.token_masked : '123456789:AA…'} value={token} onChange={(e) => setToken(e.target.value)} />
            <Button loading={busy === 'tok'} disabled={!token.trim()} onClick={() => void run('tok', () => api(`/markets/${m.slug}/token`, { method: 'PUT', body: { token: token.trim() } }), { success: tx('Bot token saved', 'تم حفظ التوكن'), invalidate: ['/markets'] }).then(() => setToken(''))}><KeyRound className="h-4 w-4" /> {tx('Save token', 'حفظ التوكن')}</Button>
          </div>
        )}
      {m.token_set && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-ink-400">{tx('Webhook:', 'الويب هوك:')}</span>
            {webhookOk ? <Badge tone="green"><CheckCircle2 className="h-3 w-3" /> {tx('connected', 'متصل')}</Badge> : <Badge tone="red"><AlertTriangle className="h-3 w-3" /> {tx('not set to this deployment', 'غير موجّه لهذا النشر')}</Badge>}
            {!!m.webhook?.pending_update_count && <span className="text-xs text-gold">{m.webhook.pending_update_count} {tx('pending', 'معلّق')}</span>}
          </div>
          {m.webhook?.last_error_message && <div className="break-words text-xs text-red-300" dir="ltr">{m.webhook.last_error_message}</div>}
          <Button variant="primary" loading={busy === 'wh'} onClick={() => void run('wh', () => api(`/markets/${m.slug}/webhook`, { method: 'POST' }), { success: tx('Webhook set', 'تم ضبط الويب هوك'), invalidate: ['/markets'] })}><Link2 className="h-4 w-4" /> {tx('Set webhook + commands', 'ضبط الويب هوك والأوامر')}</Button>
        </>
      )}
    </div>
  );
}

export default function Markets() {
  const tx = useTx();
  const q = useApi<{ enabled: boolean; items: MarketItem[] }>('/markets');
  const settings = useApi<{ settings: { payments: { custom?: { id: string; name_en?: string; name?: string }[] } } }>('/settings');
  const { run, busy } = useAction();
  const [enabled, setEnabled] = useState(false);
  const [list, setList] = useState<Market[]>([]);

  useEffect(() => {
    if (q.data) {
      setEnabled(q.data.enabled);
      setList(q.data.items.map(strip));
    }
  }, [q.data]);

  if (q.isLoading || settings.isLoading) return <Loading />;
  if (q.error) return <ErrorBox error={q.error} />;
  const items = q.data!.items;
  const custom = (settings.data?.settings.payments.custom ?? []).map((g) => ({ value: `c_${g.id}`, label: g.name_en || g.name || g.id }));
  const methods = [...BUILT_IN, ...custom];
  const set = (i: number, patch: Partial<Market>) => setList((l) => l.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  const saved = new Set(items.map((m) => m.slug));
  const save = () => run('save', () => api('/markets', { method: 'PUT', body: { enabled, list } }), { success: tx('Markets saved', 'تم حفظ الأسواق'), invalidate: ['/markets', '/settings'] });

  return (
    <>
      <PageHeader
        title={tx('Markets', 'الأسواق')}
        sub={tx('Sell to several regions from one store: each market has its own prices, currency and payment methods, and its own bot or the main bot. A customer belongs to one market.', 'بِع لعدة مناطق من متجر واحد: لكل سوق أسعار وعملة وطرق دفع خاصة، وبوت خاص أو البوت الرئيسي. كل عميل يتبع سوقاً واحداً.')}
        actions={<Button variant="primary" loading={busy === 'save'} onClick={() => void save()}><Save className="h-4 w-4" /> {tx('Save', 'حفظ')}</Button>}
      />
      <Card className="mb-4">
        <Switch checked={enabled} onChange={setEnabled} label={tx('Markets on (off = one store, everyone in Global)', 'تفعيل الأسواق (عند الإيقاف: متجر واحد والجميع في العالمي)')} />
      </Card>
      <div className="grid gap-4 xl:grid-cols-2">
        {list.map((m, i) => {
          const item = items.find((x) => x.slug === m.slug && saved.has(m.slug));
          const global = m.slug === 'global';
          return (
            <Card
              key={i}
              title={<span>{m.name_en || tx('New market', 'سوق جديد')} <code className="text-xs text-ink-400" dir="ltr">{m.slug}</code>{item ? <Link to={`/users?market=${m.slug}`} className="ms-2 text-xs text-ink-400 underline-offset-2 hover:text-gold hover:underline">{item.users} {tx('customers', 'عميل')}</Link> : null}</span>}
              actions={!global && (!item || item.users === 0) ? <Button variant="ghost" onClick={() => setList((l) => l.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button> : undefined}
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={tx('Slug', 'المعرّف')} hint={tx('Short id, e.g. sy. Cannot change after saving.', 'معرّف قصير مثل sy. لا يتغير بعد الحفظ.')}>
                  <Input dir="ltr" value={m.slug} disabled={global || saved.has(m.slug)} onChange={(e) => set(i, { slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })} />
                </Field>
                <Field label={tx('Language for new customers', 'لغة العملاء الجدد')}>
                  <Select value={m.default_lang} onChange={(e) => set(i, { default_lang: e.target.value as Market['default_lang'] })} options={[{ value: '', label: tx('Bot default', 'افتراضي البوت') }, { value: 'ar', label: 'العربية' }, { value: 'en', label: 'English' }]} />
                </Field>
                <Field label={tx('Prices shown in', 'عرض الأسعار بـ')} hint={tx('The wallet stays in USD. SYP uses the rate in Settings → Payments → ShamCash.', 'المحفظة تبقى بالدولار. الليرة تستخدم السعر في الإعدادات ← الدفع ← شام كاش.')}>
                  <Select value={m.display_currency ?? 'USD'} onChange={(e) => set(i, { display_currency: e.target.value as Market['display_currency'] })} options={[{ value: 'USDT', label: 'USDT' }, { value: 'SYP', label: tx('SYP (Syrian pounds)', 'ل.س (ليرة سورية)') }, { value: 'USD', label: 'USD ($)' }]} />
                </Field>
                <Field label={tx('Name (EN)', 'الاسم (إنجليزي)')}><Input value={m.name_en} onChange={(e) => set(i, { name_en: e.target.value })} /></Field>
                <Field label={tx('Name (AR)', 'الاسم (عربي)')}><Input value={m.name_ar} onChange={(e) => set(i, { name_ar: e.target.value })} /></Field>
                <Field label={tx('Markup %', 'نسبة الزيادة %')} hint={global ? tx('Global is the normal price; keep 0.', 'العالمي هو السعر الأساسي؛ اتركه 0.') : tx('Added on top of the global price.', 'تُضاف فوق السعر العالمي.')}>
                  <NumberInput value={m.markup_percent} onChange={(v) => set(i, { markup_percent: v ?? 0 })} />
                </Field>
                <Field label={tx('Fixed markup ($)', 'زيادة ثابتة ($)')}><NumberInput value={m.markup_fixed} onChange={(v) => set(i, { markup_fixed: v ?? 0 })} /></Field>
                <Field className="sm:col-span-2" label={tx('Website addresses', 'عناوين الموقع')} hint={tx('Comma separated, e.g. sy.example.com (used by the website).', 'مفصولة بفواصل، مثل sy.example.com (للموقع).')}>
                  <Input dir="ltr" value={m.hosts.join(', ')} onChange={(e) => set(i, { hosts: e.target.value.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean) })} />
                </Field>
                <Field className="sm:col-span-2" label={tx('Payment methods', 'طرق الدفع')} hint={tx('None ticked = every enabled method.', 'بدون تحديد = كل الطرق المفعّلة.')}>
                  <div className="flex flex-wrap gap-2">
                    {methods.map((pm) => {
                      const on = m.payment_methods.includes(pm.value);
                      return (
                        <button key={pm.value} type="button" onClick={() => set(i, { payment_methods: on ? m.payment_methods.filter((x) => x !== pm.value) : [...m.payment_methods, pm.value] })}
                          className={`rounded-full border px-3 py-1 text-xs ${on ? 'border-gold bg-gold/15 text-gold' : 'border-ink-600 text-ink-300'}`}>{pm.label}</button>
                      );
                    })}
                  </div>
                </Field>
                <div className="space-y-1 sm:col-span-2">
                  <Switch checked={!!m.own_catalog} onChange={(v) => set(i, { own_catalog: v })} label={tx('Only products added to this market', 'فقط المنتجات المضافة لهذا السوق')} />
                  <div className="text-xs text-ink-400">
                    {m.own_catalog
                      ? tx('Products show here only when marked "Sold here" (product editor, or select products → Markets). New products stay out until you add them.', 'تظهر المنتجات هنا فقط عند تحديد "يُباع هنا" (محرر المنتج، أو حدد المنتجات ← الأسواق). المنتجات الجديدة لا تظهر حتى تضيفها.')
                      : tx('Every product shows here, except those hidden for this market.', 'كل المنتجات تظهر هنا، إلا المخفية لهذا السوق.')}
                    {saved.has(m.slug) && <> <Link to={`/products?market=${m.slug}`} className="text-gold hover:underline">{tx('See its products', 'عرض منتجاته')}</Link></>}
                  </div>
                </div>
                {!global && <div className="sm:col-span-2"><Switch checked={m.active} onChange={(v) => set(i, { active: v })} label={tx('Open to new customers', 'مفتوح للعملاء الجدد')} /></div>}
                {!global && (
                  <div className="space-y-1 sm:col-span-2">
                    <Switch checked={!!m.main_bot} onChange={(v) => set(i, { main_bot: v })} label={tx('Use the main bot (no bot of its own)', 'استخدام البوت الرئيسي (بدون بوت خاص)')} />
                    <div className="text-xs text-ink-400">{tx('New customers of the main bot choose their region once; customers from this market\'s website are put here automatically.', 'العملاء الجدد في البوت الرئيسي يختارون منطقتهم مرة واحدة؛ والقادمون من موقع هذا السوق يُضافون إليه تلقائياً.')}</div>
                  </div>
                )}
              </div>
              <div className="mt-3">
                {!global && m.main_bot
                  ? <div className="rounded-lg border border-ink-700 p-3 text-xs text-ink-400">{tx('Served by the main bot: nothing to set up here.', 'يُخدَم عبر البوت الرئيسي: لا يوجد ما يُضبط هنا.')}</div>
                  : item ? <BotBox m={item} /> : <div className="text-xs text-ink-400">{tx('Save to add this market\'s bot.', 'احفظ لإضافة بوت هذا السوق.')}</div>}
              </div>
            </Card>
          );
        })}
      </div>
      <div className="mt-4">
        <Button onClick={() => setList((l) => [...l, blank()])}><Plus className="h-4 w-4" /> {tx('Add market', 'إضافة سوق')}</Button>
      </div>
    </>
  );
}
