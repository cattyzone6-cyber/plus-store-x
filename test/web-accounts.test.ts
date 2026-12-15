import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import { isWebOnlyId, sendMessage, sendTextDocument, tg, TelegramError, WEB_USER_ID_MAX } from '../src/lib/telegram';
import { authErrorCode, isLinkPayload, normEmail, validEmail, validPassword } from '../src/web/accounts';
import { isDeepLink } from '../src/bot/router';

// Website email accounts and Telegram codes (migration 20261216000001, src/web/accounts.ts).

const env = {
  TELEGRAM_BOT_TOKEN: '1:abc', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k', SUPABASE_ANON_KEY: 'a',
} as unknown as Env;

afterEach(() => vi.unstubAllGlobals());

describe('email-only customer ids', () => {
  it('are below every Telegram chat id and still safe JS integers', () => {
    expect(isWebOnlyId(-5_000_000_000_000_001)).toBe(true);
    expect(isWebOnlyId(WEB_USER_ID_MAX)).toBe(true);
    expect(isWebOnlyId('-5000000000000001')).toBe(true);
    expect(Number.isSafeInteger(-9_000_000_000_000_000)).toBe(true);
    // real Telegram ids: users, basic groups, supergroups / channels
    for (const id of [777, 7_123_456_789, -123456789, -1001234567890, -1009999999999999]) expect(isWebOnlyId(id)).toBe(false);
    expect(isWebOnlyId('@channel')).toBe(false);
    expect(isWebOnlyId(undefined)).toBe(false);
  });

  it('never reach Telegram: every send fails as "unreachable" without a request', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const id = -5_000_000_000_000_042;
    for (const p of [
      tg(env, 'sendMessage', { chat_id: id, text: 'x' }),
      sendMessage(env, id, 'x'),
      sendTextDocument(env, id, 'a.txt', 'x'),
    ]) {
      const e = await p.then(() => null, (err: unknown) => err);
      expect(e).toBeInstanceOf(TelegramError);
      expect((e as TelegramError).isUnreachable).toBe(true);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('Telegram codes from the website', () => {
  it('are a /start payload the bot remembers through the language / join gates', () => {
    const p = `w_${'a1'.repeat(16)}`;
    expect(isLinkPayload(p)).toBe(true);
    expect(isDeepLink(p)).toBe(true);
    expect(p.length).toBeLessThanOrEqual(64); // Telegram's /start payload limit
    expect(`wl:${p.slice(2)}`.length).toBeLessThanOrEqual(64); // callback data limit
    for (const bad of ['w_', `w_${'A1'.repeat(16)}`, `w_${'a1'.repeat(15)}`, `x_${'a1'.repeat(16)}`, `w_${'a1'.repeat(16)}0`]) {
      expect(isLinkPayload(bad)).toBe(false);
    }
  });
});

describe('email sign-up input', () => {
  it('normalises and checks emails and passwords', () => {
    expect(normEmail('  Sam@Example.COM ')).toBe('sam@example.com');
    expect(validEmail('sam@example.com')).toBe(true);
    for (const bad of ['sam', 'sam@', 'sam@x', '@x.com', 'a b@x.com']) expect(validEmail(bad)).toBe(false);
    expect(validPassword('12345678')).toBe(true);
    expect(validPassword('1234567')).toBe(false);
    expect(validPassword('x'.repeat(73))).toBe(false);
    expect(validPassword(12345678)).toBe(false);
  });

  it('maps Supabase Auth errors to codes the store explains', () => {
    expect(authErrorCode(400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' })).toBe('AUTH_BAD_LOGIN');
    expect(authErrorCode(400, { error_code: 'email_not_confirmed' })).toBe('AUTH_NOT_CONFIRMED');
    expect(authErrorCode(422, { error_code: 'user_already_exists' })).toBe('AUTH_EMAIL_TAKEN');
    expect(authErrorCode(422, { error_code: 'weak_password' })).toBe('AUTH_WEAK_PASSWORD');
    expect(authErrorCode(429, { error_code: 'over_email_send_rate_limit' })).toBe('AUTH_RATE_LIMIT');
    expect(authErrorCode(422, { error_code: 'signup_disabled' })).toBe('AUTH_SIGNUP_OFF');
    expect(authErrorCode(403, { error_code: 'bad_jwt' })).toBe('AUTH_LINK_EXPIRED');
    expect(authErrorCode(500, {})).toBe('AUTH_FAILED');
  });
});
