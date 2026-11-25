import { describe, expect, it } from 'vitest';
import { deliveriesDue, shiftFromEarlierDay } from '../src/calc/counter';

describe('is a till still open from an earlier day? (the red "Close the day" tile)', () => {
  const today = '2026-11-25';

  it('is false for a shift opened earlier today, in Lagos time', () => {
    expect(shiftFromEarlierDay('2026-11-25T07:02:00Z', today)).toBe(false); // 08:02 WAT
    expect(shiftFromEarlierDay(new Date('2026-11-25T14:00:00Z'), today)).toBe(false);
  });

  it('is true for a shift opened on an earlier business day', () => {
    expect(shiftFromEarlierDay('2026-11-24T08:00:00Z', today)).toBe(true);
    expect(shiftFromEarlierDay('2026-11-20T08:00:00Z', today)).toBe(true);
  });

  it('goes by the Lagos day, not the UTC day, around midnight', () => {
    // 22:30 UTC on the 24th is 23:30 WAT on the 24th: yesterday.
    expect(shiftFromEarlierDay('2026-11-24T22:30:00Z', today)).toBe(true);
    // 23:30 UTC on the 24th is 00:30 WAT on the 25th: today.
    expect(shiftFromEarlierDay('2026-11-24T23:30:00Z', today)).toBe(false);
  });

  it('is false for a shift that has not happened yet, so a clock slip never turns the tile red', () => {
    expect(shiftFromEarlierDay('2026-11-26T08:00:00Z', today)).toBe(false);
  });
});

describe('deliveries due', () => {
  const today = '2026-11-25';

  it('counts those expected today or already late, and not those still to come', () => {
    expect(deliveriesDue(['2026-11-25', '2026-11-24', '2026-11-26', '2026-12-01'], today)).toBe(2);
  });

  it('leaves out orders with no date', () => {
    expect(deliveriesDue([null, '2026-11-25'], today)).toBe(1);
    expect(deliveriesDue([null, null], today)).toBe(0);
  });

  it('is zero when nothing is on its way', () => {
    expect(deliveriesDue([], today)).toBe(0);
  });
});
