import { describe, expect, it } from 'vitest';
import { customRange, periodRange } from '../src/calc/periods';
import { dashboardQuerySchema } from '../src/report-schemas';

describe('dashboard periods and what they are compared with (docs/modules/dashboards-reports §1)', () => {
  it('today is compared with yesterday', () => {
    expect(periodRange('today', '2026-11-21')).toEqual({
      from: '2026-11-21',
      to: '2026-11-21',
      prevFrom: '2026-11-20',
      prevTo: '2026-11-20',
    });
  });

  it('this week runs from Monday to today and is compared with the same days of last week', () => {
    // Saturday 21 Nov 2026: the week began on Monday 16 Nov
    expect(periodRange('week', '2026-11-21')).toEqual({
      from: '2026-11-16',
      to: '2026-11-21',
      prevFrom: '2026-11-09',
      prevTo: '2026-11-14',
    });
    // on the Monday itself it is one day long
    expect(periodRange('week', '2026-11-16')).toEqual({
      from: '2026-11-16',
      to: '2026-11-16',
      prevFrom: '2026-11-09',
      prevTo: '2026-11-09',
    });
    // on a Sunday the week that began six days earlier is complete
    expect(periodRange('week', '2026-11-22')).toEqual({
      from: '2026-11-16',
      to: '2026-11-22',
      prevFrom: '2026-11-09',
      prevTo: '2026-11-15',
    });
  });

  it('this month runs from the 1st to today and is compared with the same days of last month', () => {
    expect(periodRange('month', '2026-11-21')).toEqual({
      from: '2026-11-01',
      to: '2026-11-21',
      prevFrom: '2026-10-01',
      prevTo: '2026-10-21',
    });
  });

  it('the comparison stops at the end of a shorter month', () => {
    // 31 March against February, which has 28 days in 2026
    expect(periodRange('month', '2026-03-31')).toEqual({
      from: '2026-03-01',
      to: '2026-03-31',
      prevFrom: '2026-02-01',
      prevTo: '2026-02-28',
    });
    // 30 March against a leap February
    expect(periodRange('month', '2028-03-30')).toEqual({
      from: '2028-03-01',
      to: '2028-03-30',
      prevFrom: '2028-02-01',
      prevTo: '2028-02-29',
    });
  });

  it('works across a year end', () => {
    expect(periodRange('month', '2027-01-15')).toEqual({
      from: '2027-01-01',
      to: '2027-01-15',
      prevFrom: '2026-12-01',
      prevTo: '2026-12-15',
    });
    expect(periodRange('week', '2027-01-01')).toEqual({
      from: '2026-12-28',
      to: '2027-01-01',
      prevFrom: '2026-12-21',
      prevTo: '2026-12-25',
    });
    expect(periodRange('today', '2027-01-01').prevFrom).toBe('2026-12-31');
  });
});

describe('a custom dashboard period (Admin and Operations Manager)', () => {
  it('is compared with the same number of days just before it', () => {
    expect(customRange('2027-03-01', '2027-03-10')).toEqual({
      from: '2027-03-01',
      to: '2027-03-10',
      prevFrom: '2027-02-19',
      prevTo: '2027-02-28',
    });
  });

  it('one day is compared with the day before, across a year end', () => {
    expect(customRange('2027-01-01', '2027-01-01')).toEqual({
      from: '2027-01-01',
      to: '2027-01-01',
      prevFrom: '2026-12-31',
      prevTo: '2026-12-31',
    });
  });

  it('needs both dates, in order, at most 366 days apart, and only for a custom period', () => {
    const ok = (q: object) => dashboardQuerySchema.safeParse(q).success;
    expect(ok({ period: 'custom', from: '2026-01-01', to: '2026-12-31' })).toBe(true);
    expect(ok({ period: 'custom', from: '2026-01-01' })).toBe(false);
    expect(ok({ period: 'custom', from: '2026-02-01', to: '2026-01-01' })).toBe(false);
    expect(ok({ period: 'custom', from: '2025-01-01', to: '2026-12-31' })).toBe(false);
    expect(ok({ period: 'week', from: '2026-01-01', to: '2026-01-02' })).toBe(false);
    expect(ok({ period: 'week' })).toBe(true);
  });
});
