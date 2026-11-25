import { describe, expect, it } from 'vitest';
import {
  averageSale,
  bulletScale,
  progressPct,
  stockAlertLevel,
  trendDays,
} from '../src/calc/dashboard';

describe('stock alert level (the chip on the dashboard)', () => {
  const half = '0.5';
  it('is nothing when the item has no reorder level, or is above it', () => {
    expect(stockAlertLevel({ qty: '3', minLevel: null, outSoonFraction: half })).toBeNull();
    expect(stockAlertLevel({ qty: '11', minLevel: '10', outSoonFraction: half })).toBeNull();
  });

  it('is LOW at or below the reorder level', () => {
    expect(stockAlertLevel({ qty: '10', minLevel: '10', outSoonFraction: half })).toBe('LOW');
    expect(stockAlertLevel({ qty: '9', minLevel: '10', outSoonFraction: half })).toBe('LOW');
    expect(stockAlertLevel({ qty: '5.001', minLevel: '10', outSoonFraction: half })).toBe('LOW');
  });

  it('is OUT_SOON at or below the set fraction of the reorder level', () => {
    expect(stockAlertLevel({ qty: '5', minLevel: '10', outSoonFraction: half })).toBe('OUT_SOON');
    expect(stockAlertLevel({ qty: '4', minLevel: '10', outSoonFraction: half })).toBe('OUT_SOON');
    expect(stockAlertLevel({ qty: '1', minLevel: '10', outSoonFraction: '0.25' })).toBe('OUT_SOON');
    expect(stockAlertLevel({ qty: '3', minLevel: '10', outSoonFraction: '0.25' })).toBe('LOW');
  });

  it('is OUT when nothing is left, whatever the fraction', () => {
    expect(stockAlertLevel({ qty: '0', minLevel: '10', outSoonFraction: half })).toBe('OUT');
    expect(stockAlertLevel({ qty: '-2', minLevel: '10', outSoonFraction: half })).toBe('OUT');
    expect(stockAlertLevel({ qty: '0', minLevel: '10', outSoonFraction: '0' })).toBe('OUT');
  });
});

describe('average sale', () => {
  it('is revenue over the number of sales, to the kobo, rounded half up', () => {
    expect(averageSale('1842350.00', 214)).toBe('8609.11'); // 8609.1121...
    expect(averageSale('629450.00', 76)).toBe('8282.24'); // 8282.2368...
    expect(averageSale('100.00', 3)).toBe('33.33');
    expect(averageSale('200.00', 3)).toBe('66.67');
    expect(averageSale('0.05', 2)).toBe('0.03'); // 0.025 rounds up
  });

  it('is nothing when there were no sales, never a divide by zero', () => {
    expect(averageSale('0.00', 0)).toBeNull();
    expect(averageSale('500.00', 0)).toBeNull();
  });
});

describe('the days of the sales trend', () => {
  it('lists n business days ending today, oldest first', () => {
    const d = trendDays('2026-11-25', 14);
    expect(d).toHaveLength(14);
    expect(d[0]).toBe('2026-11-12');
    expect(d[13]).toBe('2026-11-25');
  });

  it('crosses a month and a year end', () => {
    expect(trendDays('2027-01-02', 4)).toEqual([
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
  });

  it('is one day for n = 1', () => {
    expect(trendDays('2026-11-25', 1)).toEqual(['2026-11-25']);
  });
});

describe('the bullet chart scale', () => {
  it('runs from 0 to one and a half times the target, as in the design (18.4% against 20% on 0 to 30)', () => {
    const s = bulletScale({ value: 18.4, target: 20 });
    expect(s.max).toBe(30);
    expect(s.valuePct).toBeCloseTo(61.33, 1);
    expect(s.targetPct).toBeCloseTo(66.67, 1);
  });

  it('stretches when the value goes past the scale, so the bar never overflows', () => {
    const s = bulletScale({ value: 41, target: 20 });
    expect(s.max).toBeGreaterThanOrEqual(41);
    expect(s.valuePct).toBeLessThanOrEqual(100);
    expect(s.targetPct).toBeLessThan(s.valuePct);
  });

  it('shows an empty bar for a zero or negative value, and a tick for the target', () => {
    expect(bulletScale({ value: 0, target: 20 }).valuePct).toBe(0);
    expect(bulletScale({ value: -4, target: 20 }).valuePct).toBe(0);
    expect(bulletScale({ value: 0, target: 20 }).targetPct).toBeCloseTo(66.67, 1);
  });

  it('copes with a target of zero', () => {
    const s = bulletScale({ value: 5, target: 0 });
    expect(s.max).toBeGreaterThan(0);
    expect(s.targetPct).toBe(0);
  });
});

describe('progress percentage', () => {
  it('is the part over the whole, to a whole number, kept between 0 and 100', () => {
    expect(progressPct('620', '1000')).toBe(62);
    expect(progressPct('1', '3')).toBe(33);
    expect(progressPct('2', '3')).toBe(67);
    expect(progressPct('1200', '1000')).toBe(100);
    expect(progressPct('-5', '1000')).toBe(0);
  });

  it('is nothing when there is no whole to measure against', () => {
    expect(progressPct('5', '0')).toBeNull();
  });
});
