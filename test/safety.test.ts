import { describe, expect, it } from 'vitest';
import { FloodLimiter } from '../src/bot/flood';
import { can, cleanPermissions } from '../src/lib/permissions';
import { proofKey, riskOf, depositWarnings } from '../src/services/payment-risk';
import { DEFAULT_SETTINGS } from '../src/lib/settings';
import { tokenAal } from '../src/http/admin/auth';

describe('flood control', () => {
  const cfg = { enabled: true, max: 3, window_sec: 10 };
  it('lets bursts up to the limit through, then notifies once and drops', () => {
    const f = new FloodLimiter();
    const t0 = 1_000_000;
    expect([1, 2, 3].map((i) => f.check(7, cfg, t0 + i))).toEqual(['ok', 'ok', 'ok']);
    expect(f.check(7, cfg, t0 + 4)).toBe('notify');
    expect(f.check(7, cfg, t0 + 5)).toBe('drop');
    expect(f.check(8, cfg, t0 + 5)).toBe('ok'); // other users unaffected
  });
  it('resets after the window, and stays quiet about it for a minute', () => {
    const f = new FloodLimiter();
    for (let i = 0; i < 4; i++) f.check(1, cfg, i);
    expect(f.check(1, cfg, 11_000)).toBe('ok');
    for (let i = 0; i < 3; i++) f.check(1, cfg, 11_001 + i);
    expect(f.check(1, cfg, 11_010)).toBe('drop'); // notified < 60 s ago
  });
  it('does nothing when off', () => {
    const f = new FloodLimiter();
    for (let i = 0; i < 50; i++) expect(f.check(1, { ...cfg, enabled: false }, i)).toBe('ok');
  });
});

describe('duplicate payment proof', () => {
  it('normalises transaction ids', () => {
    expect(proofKey('tx: 1234-5678 90')).toBe('1234567890');
    expect(proofKey('Order ID 3456789012345')).toBe('3456789012345');
    expect(proofKey('  ab12cd34ef ')).toBe('AB12CD34EF');
    expect(proofKey('paid')).toBeNull();
    expect(proofKey('12')).toBeNull();
    expect(proofKey(null)).toBeNull();
  });
  it('shows warnings for flagged deposits', () => {
    expect(depositWarnings({ meta: { duplicate_of: 'DABC123' } })).toEqual(['⚠️ Duplicate proof — already used by DABC123']);
    expect(depositWarnings({ meta: { risk: 'first_big' } })).toEqual(['🟠 First big top-up']);
    expect(depositWarnings({ meta: {} })).toEqual([]);
  });
});

describe('first big top-up', () => {
  const s = DEFAULT_SETTINGS;
  const old = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const fresh = new Date(Date.now() - 2 * 3_600_000).toISOString();
  it('flags a first top-up at the threshold', () => {
    expect(riskOf(s, { total_deposited: 0, joined_at: old }, 50)).toBe('first_big');
    expect(riskOf(s, { total_deposited: 0, joined_at: old }, 49)).toBeNull();
    expect(riskOf(s, { total_deposited: 10, joined_at: old }, 80)).toBeNull();
  });
  it('flags half the threshold from a new account', () => {
    expect(riskOf(s, { total_deposited: 10, joined_at: fresh }, 25)).toBe('first_big');
    expect(riskOf(s, { total_deposited: 10, joined_at: fresh }, 24)).toBeNull();
  });
  it('is off at 0', () => {
    const off = { ...s, payments: { ...s.payments, risk: { first_deposit_review_usd: 0, new_account_hours: 24 } } };
    expect(riskOf(off, { total_deposited: 0, joined_at: fresh }, 1000)).toBeNull();
  });
});

describe('support permissions', () => {
  it('owner can do everything', () => {
    expect(can({ role: 'owner', permissions: { deliver: false } }, 'deliver')).toBe(true);
  });
  it('support uses defaults unless set', () => {
    expect(can({ role: 'support' }, 'deliver')).toBe(true);
    expect(can({ role: 'support' }, 'broadcasts')).toBe(false);
    expect(can({ role: 'support', permissions: { deliver: false, broadcasts: true } }, 'deliver')).toBe(false);
    expect(can({ role: 'support', permissions: { broadcasts: true } }, 'broadcasts')).toBe(true);
    expect(can(null, 'deliver')).toBe(false);
  });
  it('keeps only known boolean flags', () => {
    expect(cleanPermissions({ deliver: false, nope: true, stock: 'yes' })).toEqual({ deliver: false });
    expect(cleanPermissions({})).toBeNull();
  });
});

describe('two-factor session level', () => {
  const jwt = (payload: object) => `x.${btoa(JSON.stringify(payload)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}.y`;
  it('reads aal from the token', () => {
    expect(tokenAal(jwt({ aal: 'aal2', sub: 'u' }))).toBe('aal2');
    expect(tokenAal(jwt({ aal: 'aal1' }))).toBe('aal1');
    expect(tokenAal('garbage')).toBeNull();
  });
});
