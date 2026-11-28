import { describe, expect, it } from 'vitest';
import { CRON_STEPS, FAST_CRON_STEPS, SLOW_CRON_STEPS, stepsDue } from '../src/cron';

const at = (minute: number) => Date.UTC(2026, 10, 20, 12, minute);

describe('cron schedules', () => {
  it('runs nothing on prime minutes (1, 7) to spare Supabase free-tier egress', () => {
    expect(stepsDue(at(1))).toEqual([]);
    expect(stepsDue(at(7))).toEqual([]);
  });

  it('runs deposits every 2 min and orders every 3 min', () => {
    expect(stepsDue(at(2))).toEqual(['deposits']);
    expect(stepsDue(at(3))).toEqual(['orders']);
    expect(stepsDue(at(6))).toEqual(['orders', 'deposits']);
  });

  it('runs orders and maintenance work every quarter hour', () => {
    expect(stepsDue(at(0))).toEqual(['orders', 'deposits', ...SLOW_CRON_STEPS]);
    expect(stepsDue(at(30))).toEqual(['orders', 'deposits', ...SLOW_CRON_STEPS]);
    expect(stepsDue(at(15))).toEqual(['orders', ...SLOW_CRON_STEPS]);
    expect(stepsDue(at(45))).toEqual(['orders', ...SLOW_CRON_STEPS]);
  });

  it('covers every step exactly once', () => {
    const all = [...FAST_CRON_STEPS, ...SLOW_CRON_STEPS];
    expect(all.sort()).toEqual(Object.keys(CRON_STEPS).sort());
    expect(new Set(all).size).toBe(all.length);
  });
});
