import { useState } from 'react';
import { api } from './api';
import { useToast } from '../components/ui';

/**
 * Open a store's own site in edit mode (docs/MARKETS.md, "Edit the store on its site"): the admin
 * API signs a 2-minute link for that site; the site turns it into its own edit session.
 */
export function useLiveEdit() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const open = async (market: string) => {
    // a window opened right on the tap is not blocked; it gets its address once the link is ready
    const w = window.open('about:blank', '_blank');
    setBusy(true);
    try {
      const r = await api<{ url: string }>('/quick/edit-link', { body: { market } });
      if (w) {
        w.opener = null;
        w.location.href = r.url;
      }
      else window.location.href = r.url;
    } catch (e) {
      w?.close();
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return { open, busy };
}
