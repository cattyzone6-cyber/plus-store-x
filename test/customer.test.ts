import { describe, expect, it } from 'vitest';
import { durationDaysFromText, endsAtFor, parseCredentials } from '../src/services/customer';
import { customerEn } from '../src/lib/i18n/customer_en';
import { customerAr } from '../src/lib/i18n/customer_ar';

describe('delivered credentials → copy fields', () => {
  it('splits email:password', () => {
    expect(parseCredentials('john@mail.com:Secret123')).toEqual([{ kind: 'email', value: 'john@mail.com' }, { kind: 'password', value: 'Secret123' }]);
  });
  it('splits "login | pass" and "user / pass"', () => {
    expect(parseCredentials('mylogin | p@ss word')).toEqual([{ kind: 'login', value: 'mylogin' }, { kind: 'password', value: 'p@ss word' }]);
    expect(parseCredentials('user1 / hunter2')).toEqual([{ kind: 'login', value: 'user1' }, { kind: 'password', value: 'hunter2' }]);
    expect(parseCredentials('a@b.co | x')).toEqual([{ kind: 'email', value: 'a@b.co' }, { kind: 'password', value: 'x' }]);
  });
  it('keeps codes and links whole', () => {
    expect(parseCredentials('ABCD-EFGH-1234')).toEqual([{ kind: 'item', value: 'ABCD-EFGH-1234' }]);
    expect(parseCredentials('https://example.com/invite/xyz')).toEqual([{ kind: 'item', value: 'https://example.com/invite/xyz' }]);
    expect(parseCredentials('  ')).toEqual([]);
  });
});

describe('pack length', () => {
  it('reads the duration text', () => {
    expect(durationDaysFromText('1 year')).toBe(365);
    expect(durationDaysFromText('2 years')).toBe(730);
    expect(durationDaysFromText('3 months')).toBe(90);
    expect(durationDaysFromText('12 months')).toBe(365);
    expect(durationDaysFromText('9 days')).toBe(9);
    expect(durationDaysFromText('Lifetime')).toBe(0);
    expect(durationDaysFromText('soon')).toBeNull();
    expect(durationDaysFromText(null)).toBeNull();
  });
  it('end date: none for lifetime or unknown', () => {
    const d = new Date('2026-10-24T00:00:00Z');
    expect(endsAtFor(d, 30)).toBe('2026-11-23T00:00:00.000Z');
    expect(endsAtFor(d, 0)).toBeNull();
    expect(endsAtFor(d, null)).toBeNull();
  });
});

describe('customer texts', () => {
  it('Arabic has every English key', () => {
    expect(Object.keys(customerAr).sort()).toEqual(Object.keys(customerEn).sort());
  });
});
