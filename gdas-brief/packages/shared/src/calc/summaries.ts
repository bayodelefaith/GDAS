import { type BusinessDate, addBusinessDays } from '../dates';

/**
 * Pure rules for the scheduled summaries (docs/05 §15, docs/modules/notifications-jobs.md §5). No I/O: the services fetch which
 * dates earlier summaries covered and which dates still have a till open, and hand them in.
 */

/** Every date from `from` to `to`, both included; empty when `from` is after `to`. */
export function datesBetween(from: BusinessDate, to: BusinessDate): BusinessDate[] {
  const out: BusinessDate[] = [];
  for (let d = from; d <= to; d = addBusinessDays(d, 1)) out.push(d);
  return out;
}

export const monthOf = (date: BusinessDate): string => date.slice(0, 7);

/** True when the next day is in a different month. */
export function isLastDayOfMonth(date: BusinessDate): boolean {
  return monthOf(addBusinessDays(date, 1)) !== monthOf(date);
}

export interface SummaryWindowInput {
  /** The first date nobody has summarised yet (the day after the last covered date, or the start of the first week). */
  firstDate: BusinessDate;
  today: BusinessDate;
  /** Dates an earlier summary already covered. They are never repeated. */
  previouslyIncluded: readonly BusinessDate[];
  /** Dates on which at least one store shift is still open. */
  openDates: readonly BusinessDate[];
}

export interface SummaryWindow {
  /** Dates this summary covers, in order. */
  included: BusinessDate[];
  /** Dates left out because a till was still open; the next summary picks them up. */
  deferred: BusinessDate[];
  from: BusinessDate | null;
  to: BusinessDate | null;
}

/**
 * The window of a weekly summary: every business date not in an earlier summary and with every store shift closed, up to today
 * (docs/05 §15). A date with an open shift is deferred, not skipped.
 */
export function summaryWindow(i: SummaryWindowInput): SummaryWindow {
  const done = new Set(i.previouslyIncluded);
  const open = new Set(i.openDates);
  const included: BusinessDate[] = [];
  const deferred: BusinessDate[] = [];
  for (const d of datesBetween(i.firstDate, i.today)) {
    if (done.has(d)) continue;
    (open.has(d) ? deferred : included).push(d);
  }
  return {
    included,
    deferred,
    from: included[0] ?? null,
    to: included[included.length - 1] ?? null,
  };
}
