import { describe, expect, it } from 'vitest';
import {
  BUSINESS_TZ,
  addBusinessDays,
  businessDate,
  businessWeekday,
  endOfBusinessDay,
  formatBusinessDate,
  formatBusinessDateTime,
  isBusinessDate,
  startOfBusinessDay,
  startOfBusinessWeek,
} from '../src';

describe('business date (Africa/Lagos, UTC+1, no DST)', () => {
  it('uses the Lagos timezone', () => {
    expect(BUSINESS_TZ).toBe('Africa/Lagos');
  });

  it('rolls to the next day at 23:00 UTC', () => {
    expect(businessDate(new Date('2026-11-19T22:59:59Z'))).toBe('2026-11-19');
    expect(businessDate(new Date('2026-11-19T23:00:00Z'))).toBe('2026-11-20');
  });

  it('starts a business day at 00:00 WAT (23:00 UTC the day before)', () => {
    expect(startOfBusinessDay('2026-11-20').toISOString()).toBe('2026-11-19T23:00:00.000Z');
    expect(endOfBusinessDay('2026-11-20').toISOString()).toBe('2026-11-20T23:00:00.000Z');
  });

  it('validates dates strictly', () => {
    expect(isBusinessDate('2026-02-28')).toBe(true);
    expect(isBusinessDate('2026-02-30')).toBe(false);
    expect(isBusinessDate('26-02-28')).toBe(false);
    expect(() => startOfBusinessDay('nope')).toThrow(RangeError);
  });

  it('adds days across month and year ends', () => {
    expect(addBusinessDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addBusinessDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('finds the Monday-Sunday week', () => {
    expect(businessWeekday('2026-11-23')).toBe(1); // Monday
    expect(businessWeekday('2026-11-22')).toBe(7); // Sunday
    expect(startOfBusinessWeek('2026-11-22')).toBe('2026-11-16');
    expect(startOfBusinessWeek('2026-11-23')).toBe('2026-11-23');
  });

  it('formats for the UI', () => {
    expect(formatBusinessDate('2026-11-19')).toBe('19 Nov 2026');
    expect(formatBusinessDateTime(new Date('2026-11-19T13:05:00Z'))).toBe('19 Nov 2026, 14:05');
  });
});
