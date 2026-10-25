import { useState } from 'react';
import { api } from '../lib/api';
import { useAction } from '../lib/hooks';
import { useTx } from '../lib/i18n';
import { Button, Dialog, ErrorBox, Field, Textarea } from './ui';

/** An API definition (JSON) pasted by the owner. See src/lib/spec.ts for the format. */
export interface ApiSpecJson {
  kind: 'provider' | 'payment';
  id: string;
  name: string;
  version: number;
  base_url?: string;
  [k: string]: unknown;
}

/** Paste a JSON definition, check it on the server, then hand the valid spec to `onDone`. */
export function SpecDialog({ open, title, initial, confirmLabel, onClose, onDone }: {
  open: boolean;
  title: string;
  initial?: unknown;
  confirmLabel: string;
  onClose: () => void;
  onDone: (spec: ApiSpecJson) => void | Promise<void>;
}) {
  const tx = useTx();
  const { run, busy } = useAction();
  const [text, setText] = useState(initial ? JSON.stringify(initial, null, 2) : '');
  const [errors, setErrors] = useState<string[]>([]);

  const confirm = async () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return setErrors([tx('This is not valid JSON', 'هذا ليس JSON صالحاً')]);
    }
    const r = await run('check', () => api<{ valid: boolean; errors: string[]; spec: ApiSpecJson | null }>('/specs/validate', { body: { spec: parsed } }));
    if (!r) return;
    setErrors(r.errors);
    if (r.valid && r.spec) await onDone(r.spec);
  };

  return (
    <Dialog open={open} onClose={onClose} wide title={title}
      footer={<><Button onClick={onClose}>{tx('Cancel', 'إلغاء')}</Button><Button variant="primary" loading={busy === 'check'} disabled={!text.trim()} onClick={() => void confirm()}>{confirmLabel}</Button></>}>
      <div className="space-y-3">
        <p className="text-sm text-ink-300">{tx('Paste the API definition (JSON). It is checked before anything is saved; the API token is entered afterwards.',
          'الصق تعريف الـ API (JSON). يُفحص قبل الحفظ، وتُدخل توكن الـ API بعدها.')}</p>
        <Field label={tx('API definition (JSON)', 'تعريف الـ API (JSON)')}>
          <Textarea dir="ltr" rows={16} className="font-mono text-xs" value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        {errors.length > 0 && <ErrorBox error={errors.join(' · ')} />}
      </div>
    </Dialog>
  );
}
