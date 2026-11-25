import { describe, expect, it } from 'vitest';
import { datesBetween, isLastDayOfMonth, monthOf, summaryWindow } from '../src/calc/summaries';

describe('the Saturday summary window (docs/05 §15)', () => {
  const base = { firstDate: '2026-11-21', today: '2026-11-28' };

  it('covers every business date from the first uncovered one to today when all tills are closed', () => {
    const w = summaryWindow({ ...base, previouslyIncluded: [], openDates: [] });
    expect(w.included).toEqual([
      '2026-11-21',
      '2026-11-22',
      '2026-11-23',
      '2026-11-24',
      '2026-11-25',
      '2026-11-26',
      '2026-11-27',
      '2026-11-28',
    ]);
    expect(w.deferred).toEqual([]);
    expect(w.from).toBe('2026-11-21');
    expect(w.to).toBe('2026-11-28');
  });

  it('leaves out a date with a till still open and reports it as deferred, to be picked up next time', () => {
    const w = summaryWindow({
      ...base,
      previouslyIncluded: [],
      openDates: ['2026-11-27', '2026-11-28'],
    });
    expect(w.included).not.toContain('2026-11-27');
    expect(w.included).not.toContain('2026-11-28');
    expect(w.deferred).toEqual(['2026-11-27', '2026-11-28']);
    expect(w.to).toBe('2026-11-26');
  });

  it('never repeats a date that an earlier summary already covered', () => {
    const w = summaryWindow({
      ...base,
      previouslyIncluded: ['2026-11-21', '2026-11-22', '2026-11-23'],
      openDates: [],
    });
    expect(w.included[0]).toBe('2026-11-24');
    expect(w.included).toHaveLength(5);
  });

  it('picks up a date deferred last week now that its till is closed', () => {
    const w = summaryWindow({
      firstDate: '2026-11-21',
      today: '2026-12-05',
      previouslyIncluded: [
        '2026-11-21',
        '2026-11-22',
        '2026-11-23',
        '2026-11-24',
        '2026-11-25',
        '2026-11-26',
      ],
      openDates: [],
    });
    expect(w.included[0]).toBe('2026-11-27');
    expect(w.included).toContain('2026-11-28');
  });

  it('is empty, with no start or end, when nothing is ready', () => {
    const w = summaryWindow({
      firstDate: '2026-11-28',
      today: '2026-11-28',
      previouslyIncluded: [],
      openDates: ['2026-11-28'],
    });
    expect(w.included).toEqual([]);
    expect(w.from).toBeNull();
    expect(w.to).toBeNull();
  });

  it('is empty when the first date is after today', () => {
    const w = summaryWindow({
      firstDate: '2026-12-01',
      today: '2026-11-28',
      previouslyIncluded: [],
      openDates: [],
    });
    expect(w.included).toEqual([]);
  });
});

describe('dates and months', () => {
  it('lists dates inclusively', () => {
    expect(datesBetween('2026-11-29', '2026-12-01')).toEqual([
      '2026-11-29',
      '2026-11-30',
      '2026-12-01',
    ]);
    expect(datesBetween('2026-12-02', '2026-12-01')).toEqual([]);
  });

  it('knows the last day of a month, including February and leap years', () => {
    expect(isLastDayOfMonth('2026-11-30')).toBe(true);
    expect(isLastDayOfMonth('2026-11-29')).toBe(false);
    expect(isLastDayOfMonth('2027-02-28')).toBe(true);
    expect(isLastDayOfMonth('2028-02-28')).toBe(false);
    expect(isLastDayOfMonth('2028-02-29')).toBe(true);
    expect(isLastDayOfMonth('2026-12-31')).toBe(true);
  });

  it('gives the month a date is in', () => {
    expect(monthOf('2026-11-30')).toBe('2026-11');
  });
});
