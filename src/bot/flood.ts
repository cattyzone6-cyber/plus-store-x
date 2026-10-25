import type { AppSettings } from '../lib/settings';
import { t } from '../lib/i18n';

// Per-user flood control for the bot. Counts are kept per isolate (good enough to stop one
// user hammering buttons; a burst spread over isolates is still bounded by each isolate).

export interface FloodConfig {
  enabled: boolean;
  max: number;
  window_sec: number;
}

/** 'ok' = handle it; 'drop' = ignore silently; 'notify' = ignore and tell the user once a minute. */
export type FloodVerdict = 'ok' | 'drop' | 'notify';

interface Entry { start: number; count: number; notifiedAt: number }

const NOTICE_EVERY_MS = 60_000;
const MAX_TRACKED = 5_000;

export class FloodLimiter {
  private entries = new Map<number, Entry>();

  check(userId: number, cfg: FloodConfig, now = Date.now()): FloodVerdict {
    if (!cfg.enabled || !(cfg.max > 0) || !(cfg.window_sec > 0)) return 'ok';
    const windowMs = cfg.window_sec * 1000;
    let e = this.entries.get(userId);
    if (!e || now - e.start >= windowMs) {
      e = { start: now, count: 0, notifiedAt: e?.notifiedAt ?? 0 };
      this.entries.set(userId, e);
    }
    e.count++;
    if (this.entries.size > MAX_TRACKED) this.prune(now, windowMs);
    if (e.count <= cfg.max) return 'ok';
    if (now - e.notifiedAt >= NOTICE_EVERY_MS) {
      e.notifiedAt = now;
      return 'notify';
    }
    return 'drop';
  }

  private prune(now: number, windowMs: number): void {
    for (const [id, e] of this.entries) {
      if (now - e.start >= windowMs && now - e.notifiedAt >= NOTICE_EVERY_MS) this.entries.delete(id);
    }
  }
}

export const floodLimiter = new FloodLimiter();

interface FloodCtx {
  from?: { id: number; language_code?: string };
  callbackQuery?: unknown;
  answerCallbackQuery(o?: { text?: string; show_alert?: boolean }): Promise<unknown>;
  reply(text: string, o?: Record<string, unknown>): Promise<unknown>;
}

/** Tell a flooding user to slow down (once a minute); later updates in the burst are dropped. */
export async function floodReply(ctx: FloodCtx, verdict: Exclude<FloodVerdict, 'ok'>, s: AppSettings): Promise<void> {
  const lang = ctx.from?.language_code?.toLowerCase().startsWith('ar') ? 'ar' : 'en';
  const text = verdict === 'notify' ? t(s, lang, 'flood_slow_down') : undefined;
  try {
    if (ctx.callbackQuery) await ctx.answerCallbackQuery(text ? { text: text.replace(/<[^>]+>/g, ''), show_alert: false } : undefined);
    else if (text) await ctx.reply(text, { parse_mode: 'HTML' });
  } catch {
    // ignore
  }
}
