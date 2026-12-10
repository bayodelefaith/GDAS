import { type DecimalInput, dec } from '../money';

/**
 * The checks the Admin clears before approving a payroll run (docs/design/screen-behaviour.md §6). Pure: the service fetches the line,
 * the previous run's line and the two settings, and hands them in.
 *
 * Both limits are settings, not code (CLAUDE.md rule 9): `payroll.reviewPayChangePct` and `payroll.reviewOvertimeSpikeHours`.
 */

export type RunCheckCode =
  | 'NO_PAY'
  | 'MISSING_BANK'
  | 'OVERTIME_SPIKE'
  | 'PAY_CHANGED'
  | 'NEW_BANK'
  | 'NO_ATTENDANCE'
  | 'OWN_PAY';

export interface RunCheck {
  code: RunCheckCode;
  /** Plain words for the chip and the row. */
  text: string;
}

export interface LineCheckInput {
  netPay: DecimalInput;
  /** Gross pay on the line. Zero with attendance recorded (or not needed) means no pay is set up for the person. */
  grossPay?: DecimalInput;
  /** Net pay on the same person's line in the previous run; null for a new starter. */
  previousNetPay: DecimalInput | null;
  /** Overtime hours recorded for this run; null when none were recorded. */
  overtimeHours: DecimalInput | null;
  /** Overtime hours in the previous run, null when there was no previous line to compare with. */
  previousOvertimeHours: DecimalInput | null;
  flags: readonly string[];
  /** The Operations Manager's own pay changed (docs/11 D22). */
  highlightForAdmin: boolean;
  hasBankDetails: boolean;
  bankDetailsChanged: boolean;
}

export interface LineCheckRules {
  /** A fraction: 0.10 flags net pay that moved by 10% or more. */
  payChangePct: DecimalInput;
  /** Hours: flags overtime that rose by this many hours or more since the previous run. */
  overtimeSpikeHours: DecimalInput;
}

/** Checks for one line, in the order the Admin should act on them. */
export function lineChecks(i: LineCheckInput, rules: LineCheckRules): RunCheck[] {
  const out: RunCheck[] = [];
  // Nothing to pay and not for want of attendance: the person has no pay set up (salary or rate on their record).
  if (i.grossPay !== undefined && dec(i.grossPay).isZero() && !i.flags.includes('NO_ATTENDANCE'))
    out.push({ code: 'NO_PAY', text: 'No pay set up' });
  if (!i.hasBankDetails) out.push({ code: 'MISSING_BANK', text: 'Missing bank details' });

  if (i.previousOvertimeHours !== null) {
    const rise = dec(i.overtimeHours ?? 0).minus(dec(i.previousOvertimeHours));
    if (rise.gt(0) && rise.gte(dec(rules.overtimeSpikeHours))) {
      out.push({ code: 'OVERTIME_SPIKE', text: `Overtime up ${rise.toString()} h` });
    }
  }

  if (i.previousNetPay !== null && !dec(i.previousNetPay).isZero()) {
    const prev = dec(i.previousNetPay);
    const move = dec(i.netPay).minus(prev).div(prev);
    if (move.abs().gte(dec(rules.payChangePct))) {
      const pct = move.abs().times(100).toDecimalPlaces(1).toString(); // 12.3, or 15 rather than 15.0
      out.push({ code: 'PAY_CHANGED', text: move.gt(0) ? `Pay up ${pct}%` : `Pay down ${pct}%` });
    }
  }

  if (i.hasBankDetails && i.bankDetailsChanged)
    out.push({ code: 'NEW_BANK', text: 'New bank details' });
  if (i.flags.includes('NO_ATTENDANCE')) out.push({ code: 'NO_ATTENDANCE', text: 'No attendance' });
  if (i.highlightForAdmin) out.push({ code: 'OWN_PAY', text: "Operations Manager's own pay" });
  return out;
}
