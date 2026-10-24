import { useState, type ReactNode } from 'react';
import { BookOpen } from 'lucide-react';
import { api } from '../lib/api';
import { useAction, useApi } from '../lib/hooks';
import { useTx } from '../lib/i18n';
import { Badge, Button, Dialog, Empty, ErrorBox, Field, Input, Loading } from './ui';

/** An API definition from the coder's library (boti.ghawi.app). See src/lib/spec.ts. */
export interface LibrarySpec {
  kind: 'provider' | 'payment';
  id: string;
  name: string;
  version: number;
  base_url?: string;
  [k: string]: unknown;
}

export interface LibraryListing {
  url: string;
  configured: boolean;
  specs: LibrarySpec[];
  error: string | null;
  installed: {
    providers: { provider_id: string; name: string; spec_id: string | null; version: number }[];
    gateways: { gateway_id: string; name: string; spec_id: string | null; version: number }[];
  };
}

/** Library connection: URL (Settings → System) + key (secret library_key). */
function LibraryAccess({ listing }: { listing: LibraryListing }) {
  const tx = useTx();
  const { run, busy } = useAction();
  const settings = useApi<{ settings: { system: Record<string, unknown> } }>('/settings');
  const [url, setUrl] = useState(listing.url);
  const [key, setKey] = useState('');
  const save = async () => {
    const system = settings.data?.settings.system ?? {};
    if (url.trim() !== listing.url) await run('url', () => api('/settings/system', { method: 'PUT', body: { ...system, library_url: url.trim() } }));
    if (key.trim()) await run('key', () => api('/secrets', { method: 'PUT', body: { key: 'library_key', value: key.trim() } }));
    await run('reload', async () => undefined, { invalidate: ['/library', '/settings', '/secrets'] });
    setKey('');
  };
  return (
    <div className="space-y-3 rounded-lg border border-ink-700 p-3">
      <p className="text-sm text-ink-300">{tx('Connect the API library: the coder gives you its address and a key.', 'اربط مكتبة الواجهات: يعطيك المبرمج رابطها ومفتاحاً لها.')}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={tx('Library URL', 'رابط المكتبة')}><Input dir="ltr" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://boti.ghawi.app/api/library" /></Field>
        <Field label={tx('Library key', 'مفتاح المكتبة')} hint={listing.configured ? tx('A key is saved — type a new one to replace it', 'يوجد مفتاح محفوظ — اكتب مفتاحاً جديداً لاستبداله') : undefined}>
          <Input dir="ltr" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
        </Field>
      </div>
      <Button size="sm" variant="primary" loading={busy === 'url' || busy === 'key'} disabled={!key.trim() && url.trim() === listing.url} onClick={() => void save()}>{tx('Save', 'حفظ')}</Button>
    </div>
  );
}

/**
 * Lists the library's definitions of one kind; the page decides what each row's buttons do
 * (add / update) through `actions`.
 */
export function LibraryDialog({ open, onClose, kind, actions }: {
  open: boolean;
  onClose: () => void;
  kind: 'provider' | 'payment';
  actions: (spec: LibrarySpec, listing: LibraryListing) => ReactNode;
}) {
  const tx = useTx();
  const q = useApi<LibraryListing>(open ? '/library' : null);
  const listing = q.data;
  const specs = (listing?.specs ?? []).filter((s) => s.kind === kind);
  return (
    <Dialog open={open} onClose={onClose} wide
      title={<span className="flex items-center gap-2"><BookOpen className="h-4 w-4" /> {kind === 'provider' ? tx('Providers from the library', 'مزوّدون من المكتبة') : tx('Payment methods from the library', 'طرق دفع من المكتبة')}</span>}
      footer={<Button onClick={onClose}>{tx('Close', 'إغلاق')}</Button>}>
      {q.isLoading && <Loading />}
      <ErrorBox error={q.error} />
      {listing && (
        <div className="space-y-4">
          <LibraryAccess listing={listing} />
          {listing.error && <ErrorBox error={listing.error} />}
          {listing.configured && !listing.error && specs.length === 0 && <Empty>{tx('Nothing of this kind in the library yet.', 'لا يوجد شيء من هذا النوع في المكتبة بعد.')}</Empty>}
          <div className="space-y-2">
            {specs.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ink-700 p-3">
                <div className="min-w-0">
                  <div className="font-medium">{s.name}</div>
                  <div className="flex flex-wrap items-center gap-1 text-xs text-ink-400">
                    <code dir="ltr">{s.id}</code> <Badge>v{s.version}</Badge>
                    {s.base_url && <span dir="ltr" className="truncate">{s.base_url}</span>}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">{actions(s, listing)}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </Dialog>
  );
}
