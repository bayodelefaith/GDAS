import { addDays, parseISO } from 'date-fns';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';

/** Business timezone (CLAUDE.md rule 7). All business dates, day-close and reports use it. */
export const BUSINESS_TZ = 'Africa/Lagos';

/** A calendar date `YYYY-MM-DD` in the business timezone. */
export type BusinessDate = string;

const BUSINESS_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isBusinessDate(value: string): value is BusinessDate {
  if (!BUSINESS_DATE_RE.test(value)) return false;
  const d = parseISO(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(value);
}

function assertBusinessDate(value: string): void {
  if (!isBusinessDate(value)) throw new RangeError(`Invalid business date: ${value}`);
}

/** The Africa/Lagos calendar date of an instant. */
export function businessDate(at: Date = new Date()): BusinessDate {
  return formatInTimeZone(at, BUSINESS_TZ, 'yyyy-MM-dd');
}

/** The instant at which a business day starts (00:00 WAT). */
export function startOfBusinessDay(date: BusinessDate): Date {
  assertBusinessDate(date);
  return fromZonedTime(`${date}T00:00:00`, BUSINESS_TZ);
}

export function addBusinessDays(date: BusinessDate, days: number): BusinessDate {
  assertBusinessDate(date);
  return addDays(parseISO(`${date}T00:00:00Z`), days)
    .toISOString()
    .slice(0, 10);
}

/** Exclusive end of a business day (00:00 WAT the next day). */
export function endOfBusinessDay(date: BusinessDate): Date {
  return startOfBusinessDay(addBusinessDays(date, 1));
}

/** ISO weekday of a business date: 1 = Monday ... 7 = Sunday. */
export function businessWeekday(date: BusinessDate): number {
  assertBusinessDate(date);
  const d = parseISO(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/** Reports use Monday-Sunday weeks (rules §1). */
export function startOfBusinessWeek(date: BusinessDate): BusinessDate {
  return addBusinessDays(date, -(businessWeekday(date) - 1));
}

/** UI format, e.g. `19 Nov 2026`. */
export function formatBusinessDate(date: BusinessDate): string {
  assertBusinessDate(date);
  return formatInTimeZone(parseISO(`${date}T00:00:00Z`), 'UTC', 'd MMM yyyy');
}

/** UI format for instants in WAT, e.g. `19 Nov 2026, 14:05`. */
export function formatBusinessDateTime(at: Date): string {
  return formatInTimeZone(at, BUSINESS_TZ, 'd MMM yyyy, HH:mm');
}
