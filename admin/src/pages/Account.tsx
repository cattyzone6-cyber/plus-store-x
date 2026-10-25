import { useEffect, useState } from 'react';
import { ShieldCheck, Trash2 } from 'lucide-react';
import { api, getSupabase } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useTx } from '../lib/i18n';
import { Badge, Button, Card, ErrorBox, Field, Input, Loading, PageHeader } from '../components/ui';

interface Factor { id: string; friendly_name?: string; status: string; created_at: string }

/** My account: who am I, and the optional authenticator app (two-factor sign-in). */
export default function Account() {
  const tx = useTx();
  const { admin } = useAuth();
  const [factors, setFactors] = useState<Factor[] | null>(null);
  const [enroll, setEnroll] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const load = async () => {
    const { data, error } = await getSupabase().auth.mfa.listFactors();
    if (error) return setErr(error.message);
    setFactors(((data?.all ?? []) as Factor[]).filter((f) => f.status === 'verified'));
  };
  useEffect(() => { void load(); }, []);

  const step = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      await fn();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const start = () => step(async () => {
    const sb = getSupabase();
    // a half-finished earlier attempt blocks a new one
    const { data: list } = await sb.auth.mfa.listFactors();
    for (const f of (list?.all ?? []) as Factor[]) if (f.status !== 'verified') await sb.auth.mfa.unenroll({ factorId: f.id });
    const { data, error } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: `Authenticator ${new Date().toISOString().slice(0, 16)}` });
    if (error) throw error;
    setEnroll({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
    setCode('');
  });

  const verify = () => step(async () => {
    if (!enroll) return;
    const { error } = await getSupabase().auth.mfa.challengeAndVerify({ factorId: enroll.id, code: code.trim() });
    if (error) throw error;
    await api('/me/mfa-changed', { method: 'POST' }).catch(() => undefined); // server forgets the cached "no authenticator"
    setEnroll(null);
    setOk(tx('Authenticator added. You will be asked for a code when two-factor sign-in is required.', 'تمت إضافة تطبيق المصادقة. سيُطلب منك الرمز عندما يكون التحقق بخطوتين مفعّلاً.'));
    await load();
  });

  const remove = (f: Factor) => step(async () => {
    if (!confirm(tx('Remove this authenticator?', 'إزالة تطبيق المصادقة هذا؟'))) return;
    const { error } = await getSupabase().auth.mfa.unenroll({ factorId: f.id });
    if (error) throw error;
    await api('/me/mfa-changed', { method: 'POST' }).catch(() => undefined); // otherwise locked out for up to 5 min
    await load();
  });

  return (
    <>
      <PageHeader title={tx('My account', 'حسابي')} sub={<span dir="ltr">{admin?.email}</span>} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={<span className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-gold" /> {tx('Two-factor sign-in', 'التحقق بخطوتين')}</span>}>
          <p className="text-sm text-ink-300">{tx(
            'Add an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…). When the owner turns on “Require two-factor sign-in” in System, you enter its 6-digit code after your password.',
            'أضف تطبيق مصادقة (Google Authenticator أو Microsoft Authenticator أو 1Password…). عندما يفعّل المالك «إلزام التحقق بخطوتين» في صفحة النظام، تُدخل الرمز المكوّن من 6 أرقام بعد كلمة المرور.',
          )}</p>
          {err && <div className="mt-3"><ErrorBox error={err} /></div>}
          {ok && <div className="mt-3 rounded-lg border border-green-500/40 bg-green-500/10 p-2 text-sm text-green-200">{ok}</div>}
          {factors === null ? <Loading /> : (
            <div className="mt-3 space-y-2">
              {factors.map((f) => (
                <div key={f.id} className="flex items-center justify-between gap-2 rounded-lg border border-ink-700 px-3 py-2 text-sm">
                  <span className="min-w-0 truncate"><Badge tone="green">{tx('active', 'مفعّل')}</Badge> <span dir="ltr" className="ms-2">{f.friendly_name ?? 'Authenticator'}</span></span>
                  <Button size="sm" variant="ghost" aria-label={tx('Remove', 'إزالة')} loading={busy} onClick={() => void remove(f)}><Trash2 className="h-3.5 w-3.5" /></Button>
                </div>
              ))}
              {!factors.length && !enroll && <div className="text-sm text-ink-400">{tx('No authenticator yet.', 'لا يوجد تطبيق مصادقة بعد.')}</div>}
            </div>
          )}
          {enroll ? (
            <div className="mt-4 space-y-3">
              <div className="text-sm">{tx('1. Scan this code with the app.', '1. امسح هذا الرمز بالتطبيق.')}</div>
              <img src={enroll.qr} alt="QR" className="mx-auto h-44 w-44 rounded-lg bg-white p-2" />
              <div className="break-all text-center text-xs text-ink-400">{tx('Or type this key:', 'أو اكتب هذا المفتاح:')} <code dir="ltr">{enroll.secret}</code></div>
              <Field label={tx('2. Enter the 6-digit code from the app', '2. أدخل الرمز المكوّن من 6 أرقام من التطبيق')}>
                <Input dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" loading={busy} disabled={code.length !== 6} onClick={() => void verify()}>{tx('Verify and turn on', 'تحقق وفعّل')}</Button>
                <Button onClick={() => setEnroll(null)}>{tx('Cancel', 'إلغاء')}</Button>
              </div>
            </div>
          ) : (
            <div className="mt-4"><Button variant="primary" loading={busy} onClick={() => void start()}>{tx('Add authenticator app', 'إضافة تطبيق مصادقة')}</Button></div>
          )}
        </Card>
      </div>
    </>
  );
}
