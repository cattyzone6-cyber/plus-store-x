import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, Send } from 'lucide-react';
import { api } from '../lib/api';
import { useBoot } from '../lib/boot';
import { Notice, Spinner, errorText } from './ui';

// Telegram through the bot (src/web/accounts.ts): the site gets a t.me link with a one-time code,
// the customer confirms in the bot, this page polls until the bot says yes. No BotFather domain needed.

type Kind = 'login' | 'link';
type Done = { redirect?: string | null };

export function useTelegramFlow(kind: Kind, onDone: (r: Done) => void) {
  const { t } = useBoot();
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const until = useRef(0);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  const start = useCallback(async () => {
    setBusy(true);
    setErr('');
    // open a tab now, inside the tap, so browsers do not block it as a pop-up
    const tab = window.open('', '_blank');
    try {
      const r = await api<{ url: string; expires_in: number }>('/auth/telegram/start', { body: { kind } });
      until.current = Date.now() + r.expires_in * 1000;
      setUrl(r.url);
      if (tab) tab.location.href = r.url;
    } catch (e) {
      tab?.close();
      setErr(errorText(e, t));
    } finally {
      setBusy(false);
    }
  }, [kind, t]);

  const cancel = useCallback(() => setUrl(null), []);

  useEffect(() => {
    if (!url) return;
    let stop = false;
    let timer = 0;
    const check = async () => {
      if (stop) return;
      if (Date.now() > until.current) {
        setUrl(null);
        setErr(t('tg_expired'));
        return;
      }
      try {
        const r = await api<{ state: 'waiting' | 'expired' | 'done'; redirect?: string | null }>('/auth/telegram/poll');
        if (stop) return;
        if (r.state === 'done') {
          stop = true;
          doneRef.current({ redirect: r.redirect ?? null });
          return;
        }
        if (r.state === 'expired') {
          setUrl(null);
          setErr(t('tg_expired'));
          return;
        }
      } catch (e) {
        if (stop) return;
        setUrl(null);
        setErr(errorText(e, t));
        return;
      }
      timer = window.setTimeout(check, 2000);
    };
    // check right away when the customer comes back from Telegram
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        window.clearTimeout(timer);
        void check();
      }
    };
    timer = window.setTimeout(check, 2000);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stop = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [url, t]);

  return { url, busy, err, start, cancel };
}

/** The "Continue with Telegram" button, then the waiting panel. */
export function TelegramButton({ kind, label, onDone }: { kind: Kind; label: string; onDone: (r: Done) => void }) {
  const { t } = useBoot();
  const flow = useTelegramFlow(kind, onDone);

  if (flow.url) {
    return (
      <div className="rounded-2xl border border-accent/40 bg-accent/[.06] p-5 text-center animate-pop-in">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#229ED9] text-white">
          <Send className="h-5 w-5 -translate-x-px" />
        </div>
        <div className="font-display text-lg font-semibold">{t('tg_waiting_title')}</div>
        <p className="mt-1.5 text-sm leading-relaxed text-muted">{t('tg_waiting_sub')}</p>
        <div className="mt-3 flex items-center justify-center gap-2 text-xs text-faint"><Spinner /> …</div>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:justify-center">
          <a href={flow.url} target="_blank" rel="noreferrer" className="btn-primary">
            <ExternalLink className="h-4 w-4" /> {t('tg_open')}
          </a>
          <button type="button" className="btn-ghost" onClick={flow.cancel}>{t('tg_cancel')}</button>
        </div>
      </div>
    );
  }
  return (
    <div>
      <button type="button" onClick={flow.start} disabled={flow.busy}
        className="btn w-full bg-[#229ED9] text-white hover:brightness-110 disabled:opacity-60">
        {flow.busy ? <Spinner /> : <Send className="h-4 w-4" />} {label}
      </button>
      {flow.err && <div className="mt-3"><Notice tone="bad">{flow.err}</Notice></div>}
    </div>
  );
}
