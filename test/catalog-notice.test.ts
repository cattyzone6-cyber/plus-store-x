import { describe, expect, it } from 'vitest';
import { CATALOG_NOTICE_INTERVAL_MS, catalogNoticeDue, catalogNoticeLines } from '../src/services/sync';

const hoursAgo = (h: number, now = Date.UTC(2026, 10, 20, 12, 0)) => new Date(now - h * 3_600_000).toISOString();
const now = Date.UTC(2026, 10, 20, 12, 0);

const empty = {
  added: 0,
  linkedRemoved: [],
  linkedCostChanges: [],
  jumps: [],
  belowMargin: [],
  resumed: [],
};

describe('catalog change notifications', () => {
  it('does not notify about provider products that are not in the store', () => {
    expect(catalogNoticeLines({ ...empty, added: 500 })).toEqual([]);
  });

  it('keeps notices about linked removals and cost jumps', () => {
    const lines = catalogNoticeLines({
      ...empty,
      linkedRemoved: [{ name: 'Netflix' }],
      linkedCostChanges: [{ name: 'Spotify', from: 10, to: 13 }],
    });
    expect(lines).toHaveLength(2);
    expect(lines.join(' ')).toContain('Netflix');
    expect(lines.join(' ')).toContain('Spotify');
  });

  it('throttles repeated notices to one per interval', () => {
    expect(catalogNoticeDue(null, now)).toBe(true);
    expect(catalogNoticeDue(hoursAgo(5), now)).toBe(false);
    expect(catalogNoticeDue(hoursAgo(CATALOG_NOTICE_INTERVAL_MS / 3_600_000), now)).toBe(true);
  });

  it('does not get stuck on an unparseable timestamp', () => {
    expect(catalogNoticeDue('not a date', now)).toBe(true);
  });
});
