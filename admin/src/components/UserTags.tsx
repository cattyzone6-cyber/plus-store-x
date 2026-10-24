import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { useApi } from '../lib/hooks';
import { useTx } from '../lib/i18n';
import { Badge, Button, Input, cx } from './ui';

const FALLBACK = ['VIP', 'reseller', 'suspicious', 'wholesale'];

/** Quick tag options (Settings → users.tag_options). */
export function useTagOptions(): string[] {
  const q = useApi<{ settings: { users?: { tag_options?: string[] } } }>('/settings');
  return q.data?.settings.users?.tag_options?.length ? q.data.settings.users.tag_options : FALLBACK;
}

export function TagBadges({ tags }: { tags?: string[] | null }) {
  if (!tags?.length) return null;
  return <>{tags.map((t) => <Badge key={t} tone={t.toLowerCase() === 'suspicious' ? 'red' : t.toUpperCase() === 'VIP' ? 'gold' : 'gray'}>{t}</Badge>)}</>;
}

/** Toggle quick tags and add custom ones; saves through onSave. */
export function TagEditor({ tags, onSave, busy }: { tags: string[]; onSave: (tags: string[]) => Promise<unknown>; busy?: boolean }) {
  const tx = useTx();
  const options = useTagOptions();
  const [custom, setCustom] = useState('');
  const all = [...options, ...tags.filter((t) => !options.includes(t))];
  const toggle = (t: string) => void onSave(tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t]);
  const add = () => {
    const t = custom.trim().replace(/\s+/g, ' ').slice(0, 30);
    if (!t || tags.includes(t)) return;
    void onSave([...tags, t]).then(() => setCustom(''));
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {all.map((t) => {
          const on = tags.includes(t);
          return (
            <button key={t} disabled={busy} onClick={() => toggle(t)}
              className={cx('inline-flex items-center gap-1 rounded-full border px-3 py-1 text-sm transition', on ? 'border-gold bg-gold/15 text-gold' : 'border-ink-700 text-ink-300 hover:border-ink-600')}>
              {on && <X className="h-3 w-3" />}{t}
            </button>
          );
        })}
      </div>
      <div className="flex gap-2">
        <Input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder={tx('Custom tag…', 'وسم آخر…')} onKeyDown={(e) => e.key === 'Enter' && add()} className="max-w-xs" />
        <Button size="sm" disabled={!custom.trim() || busy} onClick={add}><Plus className="h-4 w-4" /> {tx('Add', 'إضافة')}</Button>
      </div>
    </div>
  );
}
