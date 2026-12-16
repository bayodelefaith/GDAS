import { addBusinessDays, startOfBusinessWeek, type BusinessDate } from '../dates';

export type DashboardPeriod = 'today' | 'week' | 'month' | 'custom';

export interface PeriodRange {
  from: BusinessDate;
  to: BusinessDate;
  /** The period it is compared with, covering the same stretch of the previous day, week or month. */
  prevFrom: BusinessDate;
  prevTo: BusinessDate;
}

const pad = (n: number) => String(n).padStart(2, '0');
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate(); // month is 1-12

/**
 * The date range for a dashboard period, and the range it is compared with (docs/modules/dashboards-reports §1). "Today"
 * is compared with yesterday; "this week" (Monday to today) with the same days of last week; "this month" (the 1st to
 * today) with the same days of last month, stopping at the end of a shorter month.
 */
export function periodRange(
  period: Exclude<DashboardPeriod, 'custom'>,
  today: BusinessDate,
): PeriodRange {
  if (period === 'today') {
    const y = addBusinessDays(today, -1);
    return { from: today, to: today, prevFrom: y, prevTo: y };
  }
  if (period === 'week') {
    const from = startOfBusinessWeek(today);
    return {
      from,
      to: today,
      prevFrom: addBusinessDays(from, -7),
      prevTo: addBusinessDays(today, -7),
    };
  }
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  return {
    from: `${y}-${pad(m)}-01`,
    to: today,
    prevFrom: `${py}-${pad(pm)}-01`,
    prevTo: `${py}-${pad(pm)}-${pad(Math.min(d, daysIn(py, pm)))}`,
  };
}

/**
 * A period the person chose, from one date to another, both included. It is compared with the same number of days just
 * before it: 1 to 10 March against 19 to 28 February.
 */
export function customRange(from: BusinessDate, to: BusinessDate): PeriodRange {
  const days =
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  return { from, to, prevFrom: addBusinessDays(from, -days), prevTo: addBusinessDays(from, -1) };
}
