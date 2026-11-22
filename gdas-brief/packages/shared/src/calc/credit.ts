import { addBusinessDays, type BusinessDate } from '../dates';
import { dec, round2, ZERO, type DecimalInput, type MoneyDecimal } from '../money';

/** Pure credit and receivables rules (docs/05 §9). No I/O, so every rule has a unit test. */

export type CreditStatusValue = 'CASH_ONLY' | 'APPROVED' | 'PAUSED';

/** `available = creditLimit − outstanding`. It can be negative for an over-extended customer. */
export function creditAvailable(
  creditLimit: DecimalInput,
  outstanding: DecimalInput,
): MoneyDecimal {
  return round2(creditLimit).minus(round2(outstanding));
}

export type CreditCheck =
  | { ok: true }
  | {
      ok: false;
      reason: 'NOT_APPROVED' | 'PAUSED';
      available: MoneyDecimal;
      amountOver: MoneyDecimal;
    }
  | { ok: false; reason: 'OVER_LIMIT'; available: MoneyDecimal; amountOver: MoneyDecimal };

/**
 * Can this customer put `creditPortion` of a sale on credit? Only APPROVED customers can; the portion must fit in
 * what is available. A zero portion never needs credit. `amountOver` is what a CREDIT_EXCEPTION would have to cover.
 */
export function checkCredit(input: {
  creditStatus: CreditStatusValue;
  creditLimit: DecimalInput;
  outstanding: DecimalInput;
  creditPortion: DecimalInput;
}): CreditCheck {
  const portion = round2(input.creditPortion);
  if (portion.lte(0)) return { ok: true };
  const available = creditAvailable(input.creditLimit, input.outstanding);
  if (input.creditStatus === 'PAUSED') {
    return { ok: false, reason: 'PAUSED', available, amountOver: portion };
  }
  if (input.creditStatus !== 'APPROVED') {
    return { ok: false, reason: 'NOT_APPROVED', available, amountOver: portion };
  }
  if (portion.gt(available)) {
    const over = portion.minus(available.gt(0) ? available : ZERO);
    return { ok: false, reason: 'OVER_LIMIT', available, amountOver: over };
  }
  return { ok: true };
}

export interface OpenInvoice {
  id: string;
  dueDate: BusinessDate;
  balance: DecimalInput;
}
export interface Allocation {
  invoiceId: string;
  amount: MoneyDecimal;
}
export interface AllocationResult {
  allocations: Allocation[];
  unallocated: MoneyDecimal;
}

/**
 * Spreads a customer payment over invoices (docs/05 §9).
 * - With `explicit` allocations: exactly those, each within the invoice's balance, total within the payment. The
 *   remainder stays unallocated (customer credit, allocatable later). Nothing is auto-spread.
 * - Without: oldest due date first; ties keep the order given (callers pass invoices in issue order). The remainder
 *   after every open invoice is paid stays unallocated.
 */
export function allocatePayment(
  amount: DecimalInput,
  invoices: readonly OpenInvoice[],
  explicit?: readonly { invoiceId: string; amount: DecimalInput }[],
): AllocationResult {
  const payment = round2(amount);
  if (payment.lte(0)) throw new RangeError('A payment must be more than zero');

  if (explicit && explicit.length > 0) {
    const byId = new Map(invoices.map((i) => [i.id, i]));
    const seen = new Set<string>();
    let total = ZERO;
    const allocations: Allocation[] = [];
    for (const e of explicit) {
      const inv = byId.get(e.invoiceId);
      if (!inv)
        throw new RangeError(`Invoice ${e.invoiceId} is unknown or not open for this customer`);
      if (seen.has(e.invoiceId)) throw new RangeError(`Invoice ${e.invoiceId} is listed twice`);
      seen.add(e.invoiceId);
      const part = round2(e.amount);
      if (part.lte(0)) throw new RangeError('Each allocation must be more than zero');
      if (part.gt(round2(inv.balance))) {
        throw new RangeError(`Allocation to ${e.invoiceId} is more than the invoice balance`);
      }
      total = total.plus(part);
      allocations.push({ invoiceId: e.invoiceId, amount: part });
    }
    if (total.gt(payment)) throw new RangeError('Allocations are more than the payment');
    return { allocations, unallocated: payment.minus(total) };
  }

  const ordered = invoices
    .map((inv, index) => ({ inv, index }))
    .filter(({ inv }) => round2(inv.balance).gt(0))
    .sort((a, b) =>
      a.inv.dueDate < b.inv.dueDate ? -1 : a.inv.dueDate > b.inv.dueDate ? 1 : a.index - b.index,
    );

  let left = payment;
  const allocations: Allocation[] = [];
  for (const { inv } of ordered) {
    if (left.lte(0)) break;
    const balance = round2(inv.balance);
    const part = left.lt(balance) ? left : balance;
    allocations.push({ invoiceId: inv.id, amount: part });
    left = left.minus(part);
  }
  return { allocations, unallocated: left };
}

/** Due date = issue date + credit terms in days (setting `sales.creditTermsDays`, default 30). */
export function invoiceDueDate(issueDate: BusinessDate, termsDays: number): BusinessDate {
  return addBusinessDays(issueDate, termsDays);
}

const DAY_MS = 86_400_000;

/** `today − dueDate` in whole days: negative before the due date, 0 on it, positive once overdue. */
export function daysPastDue(dueDate: BusinessDate, today: BusinessDate): number {
  return Math.round(
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / DAY_MS,
  );
}

export type AgingBucket = 'CURRENT' | 'D1_30' | 'D31_60' | 'D61_90' | 'D90_PLUS';
export const AGING_BUCKETS: readonly AgingBucket[] = [
  'CURRENT',
  'D1_30',
  'D31_60',
  'D61_90',
  'D90_PLUS',
];

/** Current means not yet due (due today still counts as current). */
export function agingBucket(dueDate: BusinessDate, today: BusinessDate): AgingBucket {
  const d = daysPastDue(dueDate, today);
  if (d <= 0) return 'CURRENT';
  if (d <= 30) return 'D1_30';
  if (d <= 60) return 'D31_60';
  if (d <= 90) return 'D61_90';
  return 'D90_PLUS';
}

export type DerivedInvoiceStatus = 'ISSUED' | 'PART_PAID' | 'PAID' | 'OVERDUE';

/** Status of an issued invoice from its payments and the date. Cancelled and written-off invoices are set elsewhere. */
export function deriveInvoiceStatus(input: {
  amount: DecimalInput;
  amountPaid: DecimalInput;
  dueDate: BusinessDate;
  today: BusinessDate;
}): DerivedInvoiceStatus {
  const amount = dec(input.amount);
  const paid = dec(input.amountPaid);
  if (paid.gte(amount)) return 'PAID';
  if (daysPastDue(input.dueDate, input.today) > 0) return 'OVERDUE';
  return paid.gt(0) ? 'PART_PAID' : 'ISSUED';
}

/** Auto-pause when any invoice with a balance is overdue by MORE than `pauseDays`. `null` disables it. */
export function shouldAutoPause(
  invoices: readonly { dueDate: BusinessDate; balance: DecimalInput }[],
  today: BusinessDate,
  pauseDays: number | null,
): boolean {
  if (pauseDays === null) return false;
  return invoices.some((i) => round2(i.balance).gt(0) && daysPastDue(i.dueDate, today) > pauseDays);
}

export type ReminderKind = 'DUE' | 'OVERDUE';

/**
 * What kind of reminder an invoice needs today (docs/modules/sales-pos §8): "due soon" when it falls due within
 * `daysBeforeDue` days (setting `sales.reminderDaysBeforeDue`, default 3; today counts), "overdue" once it is past due,
 * and none when it is further off than that.
 */
export function reminderKind(input: {
  dueDate: BusinessDate;
  today: BusinessDate;
  daysBeforeDue: number;
}): ReminderKind | null {
  const d = daysPastDue(input.dueDate, input.today);
  if (d > 0) return 'OVERDUE';
  return d >= -input.daysBeforeDue ? 'DUE' : null;
}

/** An invoice is reminded at most once every `repeatDays` days (setting `sales.reminderRepeatDays`, default 7). */
export function shouldRemind(
  lastRemindedOn: BusinessDate | null,
  today: BusinessDate,
  repeatDays: number,
): boolean {
  if (!lastRemindedOn) return true;
  return daysPastDue(lastRemindedOn, today) >= repeatDays;
}

/** The invoices to remind about today, with the kind of reminder each needs. Invoices with nothing owing are never reminded. */
export function selectReminders(input: {
  today: BusinessDate;
  daysBeforeDue: number;
  repeatDays: number;
  invoices: readonly {
    id: string;
    dueDate: BusinessDate;
    balance: DecimalInput;
    lastRemindedOn: BusinessDate | null;
  }[];
}): { id: string; kind: ReminderKind }[] {
  const out: { id: string; kind: ReminderKind }[] = [];
  for (const i of input.invoices) {
    if (!round2(i.balance).gt(0)) continue;
    if (!shouldRemind(i.lastRemindedOn, input.today, input.repeatDays)) continue;
    const kind = reminderKind({
      dueDate: i.dueDate,
      today: input.today,
      daysBeforeDue: input.daysBeforeDue,
    });
    if (kind) out.push({ id: i.id, kind });
  }
  return out;
}
