import { type BusinessDate, addBusinessDays, businessWeekday } from '../dates';
import { type DecimalInput, MoneyDecimal, ZERO, dec, round2, toMoneyString } from '../money';

/**
 * Pure payroll arithmetic (docs/modules/payroll.md, docs/05 §18). No I/O: the services fetch the employee, the active tax
 * rule set and the run's adjustments and hand them in. Every figure is a Decimal, rounded to kobo (two places) where the
 * rules say so, and leaves as a string (CLAUDE.md rule 3).
 *
 * The tax settings are data, not code (CLAUDE.md rule 9): they arrive as a `TaxRules` read from the active tax rule set.
 * TODO(GDAS): the seed bands and rates follow the Nigeria Tax Act 2025 and must be confirmed by GDAS's accountant before
 * the first live run (docs/12-open-items.md).
 */

export type PayFrequencyCode = 'MONTHLY' | 'WEEKLY';
export type RateBasisCode = 'FIXED' | 'DAILY' | 'HOURLY';
export type PensionBaseCode = 'GROSS' | 'BASIC_HOUSING_TRANSPORT' | 'PENSIONABLE_COMPONENTS';
export type NhfBaseCode = 'GROSS' | 'BASIC';
export type WeeklyMethodCode = 'ANNUALISE_52' | 'CUMULATIVE_MONTH';
export type AdvancePlanCode = 'LUMP_SUM' | 'INSTALMENTS';

export interface TaxBand {
  /** Annual upper limit of the band, as a string; null for the open top band. */
  upTo: string | null;
  /** The rate as a fraction ("0.15" is 15%). */
  rate: string;
}

export interface TaxRules {
  bands: readonly TaxBand[];
  rentReliefPct: string;
  rentReliefCap: string;
  pensionEmployeePct: string;
  pensionEmployerPct: string;
  pensionBase: PensionBaseCode;
  nhfPct: string;
  nhfBase: NhfBaseCode;
  nsitfEmployerPct: string;
  minimumWageAnnual: string;
  exemptAtOrBelowMinimumWage: boolean;
  weeklyMethod: WeeklyMethodCode;
  /** `payroll.workingDaysPerMonth` (22): the divisor for a monthly absence deduction. */
  workingDaysPerMonth: number;
}

export interface FixedComponents {
  basic: DecimalInput;
  housing: DecimalInput;
  transport: DecimalInput;
  otherAllowance: DecimalInput;
}

export interface AttendanceInput {
  daysWorked?: DecimalInput;
  hoursWorked?: DecimalInput;
  overtimeHours?: DecimalInput;
  absenceDays?: DecimalInput;
}

export interface AdjustmentsInput {
  /** Bonus, commission and allowance adjustments, added up by the caller. */
  bonus?: DecimalInput;
  otherEarnings?: DecimalInput;
  /** An overtime amount entered as an adjustment; wins over overtime hours times the rate. */
  overtimeAmount?: DecimalInput;
  otherDeductions?: DecimalInput;
}

export interface ActiveAdvance {
  id: string;
  balance: DecimalInput;
  plan: AdvancePlanCode;
  instalmentAmount?: DecimalInput;
}

export interface PayrollEmployeeInput {
  payFrequency: PayFrequencyCode;
  rateBasis: RateBasisCode;
  /** Per-period fixed components (FIXED basis). */
  components: FixedComponents;
  dailyRate?: DecimalInput;
  hourlyRate?: DecimalInput;
  overtimeRate?: DecimalInput;
  attendance?: AttendanceInput;
  pensionApplies: boolean;
  /** Needed only when the tax rules use PENSIONABLE_COMPONENTS as the pension base. */
  pensionableAmount?: DecimalInput;
  nhfOptIn: boolean;
  nhisAmount?: DecimalInput;
  annualRentPaid?: DecimalInput;
  /** Rent relief is given only with evidence on file. */
  rentEvidence: boolean;
  adjustments: AdjustmentsInput;
  /** Active advances, oldest first. */
  advances: readonly ActiveAdvance[];
}

export type LineFlag = 'NO_ATTENDANCE';

export interface AdvanceRecoveryItem {
  id: string;
  amount: string;
  balanceAfter: string;
}

export interface PayrollLineResult {
  basic: string;
  allowances: string;
  overtime: string;
  bonus: string;
  otherEarnings: string;
  absenceDeduction: string;
  gross: string;
  pensionEmployee: string;
  pensionEmployer: string;
  nhf: string;
  nhis: string;
  /** Annual rent relief used. */
  rentRelief: string;
  chargeableAnnual: string;
  annualTax: string;
  paye: string;
  otherDeductions: string;
  advanceRecovery: string;
  advanceRepayments: AdvanceRecoveryItem[];
  netPay: string;
  nsitf: string;
  /** Gross plus employer pension plus NSITF: what the line costs the employee's unit. */
  employerCost: string;
  flags: LineFlag[];
}

const periodsPerYear = (f: PayFrequencyCode): number => (f === 'MONTHLY' ? 12 : 52);
const pos = (v: DecimalInput | undefined): MoneyDecimal => (v === undefined ? ZERO : dec(v));

/**
 * Tax on an annual chargeable income: each band charges only the slice of income that falls inside it.
 * `upTo` of the last band is null (open ended).
 */
export function progressiveTax(chargeable: DecimalInput, bands: readonly TaxBand[]): MoneyDecimal {
  const income = dec(chargeable);
  if (income.lte(0)) return ZERO;
  let tax = ZERO;
  let lower = ZERO;
  for (const band of bands) {
    const upper = band.upTo === null ? null : dec(band.upTo);
    if (income.lte(lower)) break;
    const top = upper === null || income.lt(upper) ? income : upper;
    tax = tax.plus(top.minus(lower).times(dec(band.rate)));
    if (upper === null) break;
    lower = upper;
  }
  return tax;
}

/**
 * Recovers advances from the net pay, oldest first. A lump sum takes the whole balance, an instalment plan takes the
 * instalment; neither takes more than the balance or more than the net pay that is left, so pay never goes negative and
 * any shortfall stays on the balance (docs/modules/payroll.md §5).
 */
export function recoverAdvances(
  advances: readonly ActiveAdvance[],
  netBeforeAdvance: DecimalInput,
): { total: string; items: AdvanceRecoveryItem[] } {
  let room = dec(netBeforeAdvance);
  if (room.lt(0)) room = ZERO;
  let total = ZERO;
  const items: AdvanceRecoveryItem[] = [];
  for (const a of advances) {
    const balance = dec(a.balance);
    const scheduled =
      a.plan === 'LUMP_SUM' || a.instalmentAmount === undefined ? balance : dec(a.instalmentAmount);
    let take = MoneyDecimal.min(scheduled, balance, room);
    if (take.lt(0)) take = ZERO;
    take = round2(take);
    room = room.minus(take);
    total = total.plus(take);
    items.push({
      id: a.id,
      amount: toMoneyString(take),
      balanceAfter: toMoneyString(balance.minus(take)),
    });
  }
  return { total: toMoneyString(total), items };
}

/** One employee's line for one run (docs/05 §18). */
export function calculateLine(emp: PayrollEmployeeInput, rules: TaxRules): PayrollLineResult {
  if (emp.payFrequency === 'WEEKLY' && rules.weeklyMethod !== 'ANNUALISE_52') {
    throw new RangeError(`The weekly method ${rules.weeklyMethod} is not supported yet.`);
  }
  const att = emp.attendance ?? {};
  const flags: LineFlag[] = [];

  // Earnings for the period.
  const c = emp.components;
  const fixedSum = round2(
    pos(c.basic).plus(pos(c.housing)).plus(pos(c.transport)).plus(pos(c.otherAllowance)),
  );
  let basicPay: MoneyDecimal;
  let allowances: MoneyDecimal;
  if (emp.rateBasis === 'FIXED') {
    basicPay = round2(pos(c.basic));
    allowances = round2(fixedSum.minus(basicPay));
  } else {
    const hasAttendance =
      emp.rateBasis === 'DAILY' ? att.daysWorked !== undefined : att.hoursWorked !== undefined;
    if (!hasAttendance) flags.push('NO_ATTENDANCE');
    const quantity = emp.rateBasis === 'DAILY' ? pos(att.daysWorked) : pos(att.hoursWorked);
    const rate = emp.rateBasis === 'DAILY' ? pos(emp.dailyRate) : pos(emp.hourlyRate);
    basicPay = round2(quantity.times(rate));
    allowances = ZERO;
  }
  const overtime =
    emp.adjustments.overtimeAmount !== undefined
      ? round2(pos(emp.adjustments.overtimeAmount))
      : round2(pos(att.overtimeHours).times(pos(emp.overtimeRate)));
  const bonus = round2(pos(emp.adjustments.bonus));
  const otherEarnings = round2(pos(emp.adjustments.otherEarnings));

  // Absence is deducted only from monthly fixed pay.
  const absenceDeduction =
    emp.rateBasis === 'FIXED' && emp.payFrequency === 'MONTHLY' && pos(att.absenceDays).gt(0)
      ? round2(fixedSum.div(rules.workingDaysPerMonth).times(pos(att.absenceDays)))
      : ZERO;

  let gross = basicPay
    .plus(allowances)
    .plus(overtime)
    .plus(bonus)
    .plus(otherEarnings)
    .minus(absenceDeduction);
  if (gross.lt(0)) gross = ZERO;
  gross = round2(gross);

  // Statutory deductions for the period.
  const pensionBase = (): MoneyDecimal => {
    if (rules.pensionBase === 'GROSS') return gross;
    if (rules.pensionBase === 'BASIC_HOUSING_TRANSPORT')
      return round2(pos(c.basic).plus(pos(c.housing)).plus(pos(c.transport)));
    return round2(pos(emp.pensionableAmount));
  };
  const pensionEmployee = emp.pensionApplies
    ? round2(pensionBase().times(dec(rules.pensionEmployeePct)))
    : ZERO;
  const pensionEmployer = emp.pensionApplies
    ? round2(pensionBase().times(dec(rules.pensionEmployerPct)))
    : ZERO;
  const nhfBase = rules.nhfBase === 'GROSS' ? gross : round2(pos(c.basic));
  const nhf = emp.nhfOptIn ? round2(nhfBase.times(dec(rules.nhfPct))) : ZERO;
  const nhis = round2(pos(emp.nhisAmount));
  const nsitf = round2(gross.times(dec(rules.nsitfEmployerPct)));

  // PAYE.
  const periods = periodsPerYear(emp.payFrequency);
  const annualGross = gross.times(periods);
  const rentRelief =
    emp.rentEvidence && emp.annualRentPaid !== undefined
      ? round2(
          MoneyDecimal.min(
            dec(rules.rentReliefPct).times(dec(emp.annualRentPaid)),
            dec(rules.rentReliefCap),
          ),
        )
      : ZERO;
  let chargeable = annualGross
    .minus(pensionEmployee.plus(nhf).plus(nhis).times(periods))
    .minus(rentRelief);
  if (chargeable.lt(0)) chargeable = ZERO;
  chargeable = round2(chargeable);
  const exempt = rules.exemptAtOrBelowMinimumWage && annualGross.lte(dec(rules.minimumWageAnnual));
  const annualTax = exempt ? ZERO : round2(progressiveTax(chargeable, rules.bands));
  const paye = round2(annualTax.div(periods));

  // Net pay.
  const otherDeductions = round2(pos(emp.adjustments.otherDeductions));
  let netBeforeAdvance = gross
    .minus(paye)
    .minus(pensionEmployee)
    .minus(nhf)
    .minus(nhis)
    .minus(otherDeductions);
  if (netBeforeAdvance.lt(0)) netBeforeAdvance = ZERO;
  const recovery = recoverAdvances(emp.advances, netBeforeAdvance);
  const netPay = round2(netBeforeAdvance.minus(dec(recovery.total)));

  return {
    basic: toMoneyString(basicPay),
    allowances: toMoneyString(allowances),
    overtime: toMoneyString(overtime),
    bonus: toMoneyString(bonus),
    otherEarnings: toMoneyString(otherEarnings),
    absenceDeduction: toMoneyString(absenceDeduction),
    gross: toMoneyString(gross),
    pensionEmployee: toMoneyString(pensionEmployee),
    pensionEmployer: toMoneyString(pensionEmployer),
    nhf: toMoneyString(nhf),
    nhis: toMoneyString(nhis),
    rentRelief: toMoneyString(rentRelief),
    chargeableAnnual: toMoneyString(chargeable),
    annualTax: toMoneyString(annualTax),
    paye: toMoneyString(paye),
    otherDeductions: toMoneyString(otherDeductions),
    advanceRecovery: recovery.total,
    advanceRepayments: recovery.items,
    netPay: toMoneyString(netPay),
    nsitf: toMoneyString(nsitf),
    employerCost: toMoneyString(gross.plus(pensionEmployer).plus(nsitf)),
    flags,
  };
}

/**
 * What is due and what is carried forward: salaryDue = netPay + broughtForward; balanceRetained = salaryDue - amountPaid.
 * Paying more than is due is refused (docs/modules/payroll.md §4).
 */
export function settleLine(i: {
  netPay: DecimalInput;
  broughtForward: DecimalInput;
  amountPaid: DecimalInput;
}): { salaryDue: string; balanceRetained: string } {
  const due = round2(dec(i.netPay).plus(dec(i.broughtForward)));
  const paid = round2(dec(i.amountPaid));
  if (paid.gt(due)) throw new RangeError('That is more than is due to this employee.');
  return { salaryDue: toMoneyString(due), balanceRetained: toMoneyString(due.minus(paid)) };
}

export interface RunTotals {
  gross: string;
  netPay: string;
  paye: string;
  advanceRecovery: string;
  employerCost: string;
  remittances: {
    paye: string;
    pensionEmployee: string;
    pensionEmployer: string;
    nhf: string;
    nsitf: string;
  };
  /** Payroll cost per unit: gross plus employer pension plus NSITF, for the employees of that unit. */
  costByUnit: Record<string, string>;
}

/** The run's totals, the statutory remittances (PAYE, pension, NHF, NSITF) and the cost per unit. */
export function payrollRunTotals(
  lines: readonly { unitId: string; line: PayrollLineResult }[],
): RunTotals {
  const sum = (pick: (l: PayrollLineResult) => string): MoneyDecimal =>
    lines.reduce<MoneyDecimal>((a, x) => a.plus(dec(pick(x.line))), ZERO);
  const byUnit = new Map<string, MoneyDecimal>();
  for (const { unitId, line } of lines)
    byUnit.set(unitId, (byUnit.get(unitId) ?? ZERO).plus(dec(line.employerCost)));
  const costByUnit: Record<string, string> = {};
  for (const [unit, v] of byUnit) costByUnit[unit] = toMoneyString(v);
  return {
    gross: toMoneyString(sum((l) => l.gross)),
    netPay: toMoneyString(sum((l) => l.netPay)),
    paye: toMoneyString(sum((l) => l.paye)),
    advanceRecovery: toMoneyString(sum((l) => l.advanceRecovery)),
    employerCost: toMoneyString(sum((l) => l.employerCost)),
    remittances: {
      paye: toMoneyString(sum((l) => l.paye)),
      pensionEmployee: toMoneyString(sum((l) => l.pensionEmployee)),
      pensionEmployer: toMoneyString(sum((l) => l.pensionEmployer)),
      nhf: toMoneyString(sum((l) => l.nhf)),
      nsitf: toMoneyString(sum((l) => l.nsitf)),
    },
    costByUnit,
  };
}

// ------------------------------------------------------------------------------------------------ runs and tax rules

const dayOfYear = (date: BusinessDate): number => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86_400_000) + 1;
};

/**
 * `PAY-M-2026-11` for a monthly run, `PAY-W-2026-W47` for a weekly one (docs/05 §12). The ISO week belongs to the year that holds
 * its Thursday, so the week of 29 Dec 2025 is week 1 of 2026.
 */
export function payrollRunNumber(frequency: PayFrequencyCode, periodStart: BusinessDate): string {
  if (frequency === 'MONTHLY') return `PAY-M-${periodStart.slice(0, 7)}`;
  const thursday = addBusinessDays(periodStart, 4 - businessWeekday(periodStart));
  const week = Math.floor((dayOfYear(thursday) - 1) / 7) + 1;
  return `PAY-W-${thursday.slice(0, 4)}-W${String(week).padStart(2, '0')}`;
}

const lastDayOf = (month: string): BusinessDate => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};

/** A message when the dates are not a valid period for the frequency, else null. */
export function validateRunPeriod(
  frequency: PayFrequencyCode,
  periodStart: BusinessDate,
  periodEnd: BusinessDate,
): string | null {
  if (frequency === 'MONTHLY')
    return periodStart.endsWith('-01') && periodEnd === lastDayOf(periodStart.slice(0, 7))
      ? null
      : 'A monthly run covers a whole calendar month.';
  if (businessWeekday(periodStart) !== 1) return 'A weekly run starts on a Monday.';
  return periodEnd === addBusinessDays(periodStart, 6)
    ? null
    : 'A weekly run covers seven days, Monday to Sunday.';
}

/** A message when the bands are not usable (docs/05 §18), else null. Limits are annual naira, rates are fractions. */
export function validateTaxBands(bands: readonly TaxBand[]): string | null {
  if (bands.length === 0) return 'Give at least one tax band.';
  let previous = ZERO;
  for (const [i, band] of bands.entries()) {
    const rate = dec(band.rate);
    if (rate.lt(0) || rate.gt(1)) return 'Each rate is a fraction between 0 and 1 (0.15 is 15%).';
    if (band.upTo === null) {
      if (i !== bands.length - 1) return 'Only the last band can be open ended.';
      continue;
    }
    if (i === bands.length - 1) return 'The last band must be open ended (no upper limit).';
    const upTo = dec(band.upTo);
    if (upTo.lte(previous)) return 'The band limits must rise from one band to the next.';
    previous = upTo;
  }
  return null;
}
