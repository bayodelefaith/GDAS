import { describe, expect, it } from 'vitest';
import { nextAllowedSendTime } from '../src/calc/messaging';

// Africa/Lagos is UTC+1 all year (no daylight saving), so 10:00 WAT is 09:00Z.
const wat = (iso: string) => new Date(`${iso}+01:00`);
const next = (iso: string) => nextAllowedSendTime(wat(iso), '07:00', '20:00').toISOString();

describe('quiet hours for customer SMS (docs/05 §20)', () => {
  it('sends straight away inside the window', () => {
    for (const t of [
      '2026-11-21T10:00:00',
      '2026-11-21T07:00:00',
      '2026-11-21T19:59:59',
      '2026-11-21T12:34:56',
    ]) {
      expect(nextAllowedSendTime(wat(t)).toISOString(), t).toBe(wat(t).toISOString());
    }
  });

  it('07:00 itself is allowed, 20:00 itself is not', () => {
    expect(next('2026-11-21T07:00:00')).toBe(wat('2026-11-21T07:00:00').toISOString());
    expect(next('2026-11-21T20:00:00')).toBe(wat('2026-11-22T07:00:00').toISOString());
  });

  it('before opening time waits for 07:00 the same day', () => {
    expect(next('2026-11-21T06:59:59')).toBe(wat('2026-11-21T07:00:00').toISOString());
    expect(next('2026-11-21T00:00:00')).toBe(wat('2026-11-21T07:00:00').toISOString());
    expect(next('2026-11-21T03:30:00')).toBe(wat('2026-11-21T07:00:00').toISOString());
  });

  it('after closing time waits for 07:00 the next day, across month and year ends', () => {
    expect(next('2026-11-21T20:00:01')).toBe(wat('2026-11-22T07:00:00').toISOString());
    expect(next('2026-11-21T23:59:59')).toBe(wat('2026-11-22T07:00:00').toISOString());
    expect(next('2026-11-30T21:00:00')).toBe(wat('2026-12-01T07:00:00').toISOString());
    expect(next('2026-12-31T23:30:00')).toBe(wat('2027-01-01T07:00:00').toISOString());
  });

  it('reads the local day in Lagos, not in UTC', () => {
    // 23:30 UTC on the 21st is 00:30 WAT on the 22nd: before opening time on the 22nd.
    const at = new Date('2026-11-21T23:30:00Z');
    expect(nextAllowedSendTime(at).toISOString()).toBe(wat('2026-11-22T07:00:00').toISOString());
  });

  it('follows the configured window, not fixed hours', () => {
    const at = wat('2026-11-21T09:30:00');
    expect(nextAllowedSendTime(at, '08:00', '18:00').toISOString()).toBe(at.toISOString());
    expect(nextAllowedSendTime(at, '10:00', '18:00').toISOString()).toBe(
      wat('2026-11-21T10:00:00').toISOString(),
    );
    expect(nextAllowedSendTime(wat('2026-11-21T18:30:00'), '08:00', '18:00').toISOString()).toBe(
      wat('2026-11-22T08:00:00').toISOString(),
    );
  });

  it('a window that makes no sense (end not after start) means no quiet hours', () => {
    const at = wat('2026-11-21T03:00:00');
    expect(nextAllowedSendTime(at, '20:00', '07:00').toISOString()).toBe(at.toISOString());
    expect(nextAllowedSendTime(at, '07:00', '07:00').toISOString()).toBe(at.toISOString());
  });

  it('rejects a time that is not HH:mm', () => {
    expect(() => nextAllowedSendTime(new Date(), '7am', '20:00')).toThrow(/HH:mm/);
  });
});
