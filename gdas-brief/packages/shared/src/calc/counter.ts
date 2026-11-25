import { type BusinessDate, businessDate } from '../dates';

/**
 * Pure helpers for the cashier's counter screen. No I/O: the server fetches the shift and the open orders and hands the facts in.
 */

/**
 * Was this shift opened on an earlier business day than today (Africa/Lagos)? A till left open overnight makes the "Close the
 * day" tile red. A shift stamped in the future (a clock slip) is never "earlier".
 */
export function shiftFromEarlierDay(openedAt: Date | string, today: BusinessDate): boolean {
  return businessDate(new Date(openedAt)) < today;
}

/** How many orders are expected today or already late. An order with no expected date is not counted. */
export function deliveriesDue(
  dates: readonly (BusinessDate | null)[],
  today: BusinessDate,
): number {
  return dates.filter((d): d is BusinessDate => d !== null && d <= today).length;
}
