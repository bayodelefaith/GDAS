import { describe, expect, it } from 'vitest';
import { bdToDate, dateToBd } from './business-date';

describe('business dates (Africa/Lagos, UTC+1)', () => {
  it('reads a @db.Date value as its own day', () => {
    expect(dateToBd(bdToDate('2026-12-15'))).toBe('2026-12-15');
  });

  it('dates a moment by the Lagos clock, also between 00:00 and 01:00 WAT', () => {
    expect(dateToBd(new Date('2026-12-15T23:20:00Z'))).toBe('2026-12-16');
    expect(dateToBd(new Date('2026-12-15T22:59:59Z'))).toBe('2026-12-15');
  });
});
