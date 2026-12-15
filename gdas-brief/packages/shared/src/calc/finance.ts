import { type BusinessDate, addBusinessDays, businessWeekday, startOfBusinessWeek } from '../dates';
import { type DecimalInput, type MoneyDecimal, ZERO, dec, round2, toMoneyString } from '../money';

/**
 * Pure finance arithmetic (docs/modules/finance.md, docs/05 §17). No I/O: the services fetch revenue, cost of sales,
 * approved expenses and payroll cost for a unit and period and hand the numbers in.
 */

export interface UnitPnlInput {
  unitId: string;
  /** External revenue only (docs/05 §17); internal transfers are never revenue. */
  revenue: DecimalInput;
  costOfSales: DecimalInput;
  /** Approved expenses for the unit in the period, by category name. */
  expensesByCategory: Readonly<Record<string, DecimalInput>>;
  /** Gross plus employer pension plus NSITF for the unit's employees (run pay date in the period). */
  payrollCost: DecimalInput;
  /** Farm and supply units: stock moved out to another unit at cost. A cost recovery for the sender. */
  internalTransfersOutAtCost: DecimalInput;
  /** The same movements seen from the receiving unit; used only to check that the two sides agree. */
  internalTransfersInAtCost: DecimalInput;
  /**
   * Farm units: the cost of the inputs used on the farm in the period (FARM_USE movements at its locations, net of
   * reversals), whether or not a crop cycle was recorded (docs/13 #1). Zero for other units.
   */
  inputsUsed?: DecimalInput;
  /** The part of `inputsUsed` with no crop cycle on record. Shown, not charged twice. */
  inputsNotLinkedToCycle?: DecimalInput;
  /**
   * D32 true-up at cycle close: the farm side (more, or less, cost recovered on what it shared out earlier) and the
   * receiving side (the same amount as a cost). An internal line: it cancels in the consolidated P&L.
   */
  trueUpOut?: DecimalInput;
  trueUpIn?: DecimalInput;
}

export interface ExpenseLine {
  category: string;
  amount: string;
}

export interface UnitPnl {
  unitId: string;
  revenue: string;
  costOfSales: string;
  grossProfit: string;
  /** Gross profit as a percentage of revenue, one decimal; null when there is no revenue. */
  grossMarginPct: string | null;
  expenses: ExpenseLine[];
  expensesTotal: string;
  payrollCost: string;
  internalTransfersOutAtCost: string;
  internalTransfersInAtCost: string;
  inputsUsed: string;
  inputsNotLinkedToCycle: string;
  /** Farm: extra cost recovered on earlier share-outs at cycle close (D32). */
  trueUpRecovered: string;
  /** Receiver: the same, borne as a cost (D32). */
  trueUpCost: string;
  operatingResult: string;
}

const sortedExpenses = (m: Readonly<Record<string, DecimalInput>>): ExpenseLine[] =>
  Object.entries(m)
    .map(([category, amount]) => ({ category, amount: round2(dec(amount)) }))
    .sort((a, b) => b.amount.comparedTo(a.amount) || a.category.localeCompare(b.category))
    .map((e) => ({ category: e.category, amount: toMoneyString(e.amount) }));

/**
 * revenue − costOfSales − approvedExpenses − payrollCost − inputsUsed + internalTransfersOutAtCost = operating result.
 * Farm costs are expenses, so a farm that hands produce to a store at cost recovers that cost and shows no loss for it.
 */
export function unitPnl(i: UnitPnlInput): UnitPnl {
  const revenue = round2(dec(i.revenue));
  const cos = round2(dec(i.costOfSales));
  const expenses = sortedExpenses(i.expensesByCategory);
  const expensesTotal = expenses.reduce<MoneyDecimal>((a, e) => a.plus(dec(e.amount)), ZERO);
  const payroll = round2(dec(i.payrollCost));
  const out = round2(dec(i.internalTransfersOutAtCost));
  const into = round2(dec(i.internalTransfersInAtCost));
  const inputs = round2(dec(i.inputsUsed ?? 0));
  const tuOut = round2(dec(i.trueUpOut ?? 0));
  const tuIn = round2(dec(i.trueUpIn ?? 0));
  const gross = revenue.minus(cos);
  return {
    unitId: i.unitId,
    revenue: toMoneyString(revenue),
    costOfSales: toMoneyString(cos),
    grossProfit: toMoneyString(gross),
    grossMarginPct: revenue.isZero() ? null : gross.div(revenue).times(100).toFixed(1),
    expenses,
    expensesTotal: toMoneyString(expensesTotal),
    payrollCost: toMoneyString(payroll),
    // The true-up travels with the internal transfers, so the two sides still balance.
    internalTransfersOutAtCost: toMoneyString(out.plus(tuOut)),
    internalTransfersInAtCost: toMoneyString(into.plus(tuIn)),
    inputsUsed: toMoneyString(inputs),
    inputsNotLinkedToCycle: toMoneyString(round2(dec(i.inputsNotLinkedToCycle ?? 0))),
    trueUpRecovered: toMoneyString(tuOut),
    trueUpCost: toMoneyString(tuIn),
    operatingResult: toMoneyString(
      gross.minus(expensesTotal).minus(payroll).minus(inputs).minus(tuIn).plus(out).plus(tuOut),
    ),
  };
}

export interface Reconciliation {
  externalRevenue: string;
  /** Cost of sales, expenses, payroll and farm inputs used, less the costs recovered on internal transfers. */
  externalCosts: string;
  /** Consolidated result minus (external revenue − external costs); zero when the books agree. */
  differenceFromResult: string;
  /** Transfers out at cost equal transfers in at cost across all units. */
  transfersBalanced: boolean;
  ok: boolean;
}

export interface ConsolidatedPnl {
  revenue: string;
  costOfSales: string;
  grossProfit: string;
  expenses: ExpenseLine[];
  expensesTotal: string;
  payrollCost: string;
  inputsUsed: string;
  internalTransfersOutAtCost: string;
  operatingResult: string;
  reconciliation: Reconciliation;
}

/**
 * Consolidated P&L: the sum of the units, with the internal lines cancelling. The check at the bottom is the reconciliation
 * test the module asks for: consolidated equals external revenue minus external costs, and the transfers out at cost equal
 * the transfers in at cost (docs/05 §17).
 */
export function consolidate(units: readonly UnitPnl[]): ConsolidatedPnl {
  const sum = (pick: (u: UnitPnl) => string): MoneyDecimal =>
    units.reduce<MoneyDecimal>((a, u) => a.plus(dec(pick(u))), ZERO);
  const byCategory: Record<string, MoneyDecimal> = {};
  for (const u of units)
    for (const e of u.expenses)
      byCategory[e.category] = (byCategory[e.category] ?? ZERO).plus(dec(e.amount));

  const revenue = sum((u) => u.revenue);
  const cos = sum((u) => u.costOfSales);
  const expensesTotal = sum((u) => u.expensesTotal);
  const payroll = sum((u) => u.payrollCost);
  const inputs = sum((u) => u.inputsUsed);
  const trueUpCost = sum((u) => u.trueUpCost);
  const out = sum((u) => u.internalTransfersOutAtCost);
  const into = sum((u) => u.internalTransfersInAtCost);
  const result = sum((u) => u.operatingResult);

  const externalCosts = cos
    .plus(expensesTotal)
    .plus(payroll)
    .plus(inputs)
    .plus(trueUpCost)
    .minus(out);
  const difference = result.minus(revenue.minus(externalCosts));
  const transfersBalanced = out.equals(into);
  return {
    revenue: toMoneyString(revenue),
    costOfSales: toMoneyString(cos),
    grossProfit: toMoneyString(revenue.minus(cos)),
    expenses: sortedExpenses(byCategory),
    expensesTotal: toMoneyString(expensesTotal),
    payrollCost: toMoneyString(payroll),
    inputsUsed: toMoneyString(inputs),
    internalTransfersOutAtCost: toMoneyString(out),
    operatingResult: toMoneyString(result),
    reconciliation: {
      externalRevenue: toMoneyString(revenue),
      externalCosts: toMoneyString(externalCosts),
      differenceFromResult: toMoneyString(difference),
      transfersBalanced,
      ok: difference.isZero() && transfersBalanced,
    },
  };
}

/** Change from an earlier period as a percentage of it, one decimal; null when the earlier period was zero. */
export function changePct(current: DecimalInput, previous: DecimalInput): string | null {
  const p = dec(previous);
  if (p.isZero()) return null;
  return dec(current).minus(p).div(p.abs()).times(100).toFixed(1);
}

// ------------------------------------------------------------------------------------------------ revenue grid

export interface WeekSpan {
  start: BusinessDate;
  end: BusinessDate;
}

const lastDayOfMonth = (month: string): BusinessDate => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(d).padStart(2, '0')}`;
};

/** The Monday-to-Sunday weeks of a month (`YYYY-MM`), the first and last clipped to the month, as in the Revenue tracker sheet. */
export function monthWeeks(month: string): WeekSpan[] {
  const first: BusinessDate = `${month}-01`;
  const last = lastDayOfMonth(month);
  const weeks: WeekSpan[] = [];
  let monday = startOfBusinessWeek(first);
  while (monday <= last) {
    const sunday = addBusinessDays(monday, 6);
    weeks.push({ start: monday < first ? first : monday, end: sunday > last ? last : sunday });
    monday = addBusinessDays(monday, 7);
  }
  return weeks;
}

export interface RevenueRow {
  unitId: string;
  date: BusinessDate;
  amount: DecimalInput;
}

export interface RevenueGrid {
  weeks: {
    start: BusinessDate;
    end: BusinessDate;
    byUnit: Record<string, string>;
    total: string;
  }[];
  unitTotals: Record<string, string>;
  grandTotal: string;
}

/** Revenue by week (rows) and unit (columns) for a month, with week, unit and grand totals. */
export function revenueGrid(
  rows: readonly RevenueRow[],
  month: string,
  unitIds: readonly string[],
): RevenueGrid {
  const spans = monthWeeks(month);
  const cells = spans.map(() => new Map<string, MoneyDecimal>());
  for (const r of rows) {
    if (!unitIds.includes(r.unitId)) continue;
    const i = spans.findIndex((s) => r.date >= s.start && r.date <= s.end);
    if (i < 0) continue;
    const cell = cells[i] as Map<string, MoneyDecimal>;
    cell.set(r.unitId, (cell.get(r.unitId) ?? ZERO).plus(dec(r.amount)));
  }
  const unitSums = new Map<string, MoneyDecimal>(unitIds.map((u) => [u, ZERO]));
  let grand = ZERO;
  const weeks = spans.map((s, i) => {
    const cell = cells[i] as Map<string, MoneyDecimal>;
    const byUnit: Record<string, string> = {};
    let total = ZERO;
    for (const u of unitIds) {
      const v = cell.get(u) ?? ZERO;
      byUnit[u] = toMoneyString(v);
      total = total.plus(v);
      unitSums.set(u, (unitSums.get(u) ?? ZERO).plus(v));
    }
    grand = grand.plus(total);
    return { start: s.start, end: s.end, byUnit, total: toMoneyString(total) };
  });
  const unitTotals: Record<string, string> = {};
  for (const [u, v] of unitSums) unitTotals[u] = toMoneyString(v);
  return { weeks, unitTotals, grandTotal: toMoneyString(grand) };
}

// ------------------------------------------------------------------------------------------------ recurring expenses

export interface RecurringDueInput {
  frequency: 'MONTHLY' | 'WEEKLY';
  /** Day of the month (1 to 28) for MONTHLY; ISO weekday (1 Monday to 7 Sunday) for WEEKLY. */
  dayOfPeriod: number;
  startDate: BusinessDate;
  endDate: BusinessDate | null;
  /** The last date this rule already generated an expense for. */
  lastRunDate: BusinessDate | null;
}

const MAX_CATCH_UP = 60;

/**
 * The dates a recurring rule is due on, after the last one it generated and up to `asOf` (docs/modules/finance.md §2). A date
 * is only ever returned once, because the caller records the last one it generated.
 */
export function recurringDueDates(rule: RecurringDueInput, asOf: BusinessDate): BusinessDate[] {
  const first = rule.lastRunDate ? addBusinessDays(rule.lastRunDate, 1) : rule.startDate;
  const begin = first < rule.startDate ? rule.startDate : first;
  const end = rule.endDate && rule.endDate < asOf ? rule.endDate : asOf;
  const due: BusinessDate[] = [];
  if (begin > end) return due;

  if (rule.frequency === 'MONTHLY') {
    let month = begin.slice(0, 7);
    for (;;) {
      const date = `${month}-${String(rule.dayOfPeriod).padStart(2, '0')}`;
      if (date > end) break;
      if (date >= begin) due.push(date);
      if (due.length > MAX_CATCH_UP) throw new RangeError('Too many dates to catch up at once.');
      const [y, mo] = month.split('-').map(Number) as [number, number];
      month = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
    }
    return due;
  }

  let day = begin;
  const offset = (rule.dayOfPeriod - businessWeekday(day) + 7) % 7;
  day = addBusinessDays(day, offset);
  while (day <= end) {
    due.push(day);
    if (due.length > MAX_CATCH_UP) throw new RangeError('Too many dates to catch up at once.');
    day = addBusinessDays(day, 7);
  }
  return due;
}
