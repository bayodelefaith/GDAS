import { allocate, dec, round2, ZERO, type DecimalInput, type MoneyDecimal } from '../money';

/** Pure sales rules (docs/05 §8 and §10, docs/modules/sales-pos §3–4). No I/O, so each rule has a unit test. */

export type DiscountKind = 'AMOUNT' | 'PCT';
export interface DiscountInput {
  kind: DiscountKind;
  /** An amount in naira, or a percentage such as "10" for 10%. */
  value: DecimalInput;
}

export interface CartLineInput {
  qty: DecimalInput;
  unitPrice: DecimalInput;
  discount?: DiscountInput | undefined;
}

export interface PricedLine {
  /** qty × unit price, rounded to 2 dp. */
  gross: MoneyDecimal;
  /** The line's own discount plus its share of the bill discount. */
  discountAmount: MoneyDecimal;
  /** What the customer pays for the line: gross − discountAmount. */
  net: MoneyDecimal;
}

export interface PricedCart {
  lines: PricedLine[];
  subtotal: MoneyDecimal;
  discountTotal: MoneyDecimal;
  /** The sum of the lines' net amounts (document total = sum of rounded lines, docs/05 §1). */
  total: MoneyDecimal;
}

const discountAmount = (d: DiscountInput, base: MoneyDecimal): MoneyDecimal => {
  const v = dec(d.value);
  if (v.lt(0)) throw new RangeError('A discount cannot be negative');
  if (d.kind === 'PCT') {
    if (v.gt(100)) throw new RangeError('A percentage discount cannot be more than 100%');
    return round2(base.times(v).div(100));
  }
  return round2(v);
};

/**
 * Prices a cart. Line discounts come off each line; a bill discount (amount or % of what is left) is shared over the
 * lines by their remaining value, with the remainder on the last line so the shares add up exactly.
 */
export function computeCart(
  lines: readonly CartLineInput[],
  billDiscount?: DiscountInput,
): PricedCart {
  if (lines.length === 0) throw new RangeError('A sale needs at least one line');

  const base = lines.map((l) => {
    const qty = dec(l.qty);
    const price = dec(l.unitPrice);
    if (qty.lte(0)) throw new RangeError('Quantity must be more than zero');
    if (price.lt(0)) throw new RangeError('A price cannot be negative');
    const gross = round2(qty.times(price));
    const own = l.discount ? discountAmount(l.discount, gross) : ZERO;
    if (own.gt(gross)) throw new RangeError('A discount cannot be more than the line it is on');
    return { gross, own, afterLine: gross.minus(own) };
  });

  const afterLineTotal = base.reduce((s, b) => s.plus(b.afterLine), ZERO);
  let shares: MoneyDecimal[] = base.map(() => ZERO);
  if (billDiscount) {
    const bill = discountAmount(billDiscount, afterLineTotal);
    if (bill.gt(afterLineTotal)) throw new RangeError('The bill discount is more than the bill');
    if (bill.gt(0))
      shares = allocate(
        bill,
        base.map((b) => b.afterLine),
      );
  }

  const priced = base.map((b, i) => {
    const share = shares[i] ?? ZERO;
    const total = b.own.plus(share);
    return { gross: b.gross, discountAmount: total, net: b.gross.minus(total) };
  });
  const subtotal = priced.reduce((s, l) => s.plus(l.gross), ZERO);
  const discountTotal = priced.reduce((s, l) => s.plus(l.discountAmount), ZERO);
  return { lines: priced, subtotal, discountTotal, total: subtotal.minus(discountTotal) };
}

/**
 * Does this discount need a manager? The attendant limit is a share of the subtotal (the user's own limit when set,
 * otherwise `sales.attendantDiscountLimitPct`). Exactly the limit is allowed; above it needs approval.
 */
export function discountNeedsApproval(input: {
  discountTotal: DecimalInput;
  subtotal: DecimalInput;
  /** A fraction: 0.05 means 5%. */
  limitPct: DecimalInput;
}): boolean {
  const limit = round2(dec(input.subtotal).times(dec(input.limitPct)));
  return round2(input.discountTotal).gt(limit);
}

/** A line sold for less than its quantity costs (WAC). Unknown cost (zero) is never flagged. */
export function isBelowCost(input: {
  lineNet: DecimalInput;
  qtyBase: DecimalInput;
  avgCost: DecimalInput;
}): boolean {
  const cost = round2(dec(input.qtyBase).times(dec(input.avgCost)));
  if (cost.lte(0)) return false;
  return round2(input.lineNet).lt(cost);
}

export type SalePaymentMethod = 'CASH' | 'TRANSFER' | 'CARD' | 'CREDIT';
export interface PaymentInput {
  method: SalePaymentMethod;
  amount: DecimalInput;
  reference?: string | undefined;
}
export interface SplitResult {
  /** The rows to store. A cash row holds the amount applied to the bill, never the amount handed over. */
  rows: { method: SalePaymentMethod; amount: string; reference: string | undefined }[];
  /** Cash handed back to the customer. */
  change: MoneyDecimal;
  /** Everything except credit: money received now. */
  paidNow: MoneyDecimal;
  creditAmount: MoneyDecimal;
}

/**
 * Checks tendered payments against the total. Only cash may be overpaid (the overpayment is change and is not stored).
 * A transfer needs a reference. Split payments are allowed; a zero-value sale is not.
 */
export function splitPayments(total: DecimalInput, payments: readonly PaymentInput[]): SplitResult {
  const due = round2(total);
  if (due.lte(0)) throw new RangeError('A sale for zero cannot be completed');
  if (payments.length === 0) throw new RangeError('Add a payment');

  let nonCash = ZERO;
  let tendered = ZERO;
  let credit = ZERO;
  for (const p of payments) {
    const amount = round2(p.amount);
    if (amount.lte(0)) throw new RangeError('Each payment must be more than zero');
    if (p.method === 'TRANSFER' && !p.reference?.trim()) {
      throw new RangeError('Enter the reference for the transfer');
    }
    if (p.method === 'CASH') tendered = tendered.plus(amount);
    else nonCash = nonCash.plus(amount);
    if (p.method === 'CREDIT') credit = credit.plus(amount);
  }
  if (nonCash.gt(due))
    throw new RangeError('Card, transfer and credit together are more than the total');
  const remaining = due.minus(nonCash);
  if (remaining.isZero() && tendered.gt(0)) {
    throw new RangeError('Cash is not needed: the other payments are more than the total');
  }
  if (tendered.lt(remaining)) {
    throw new RangeError(`The payments are short by ₦${remaining.minus(tendered).toFixed(2)}`);
  }

  const change = tendered.minus(remaining);
  let cashLeft = remaining;
  const rows = payments.map((p) => {
    if (p.method !== 'CASH') {
      return {
        method: p.method,
        amount: round2(p.amount).toFixed(2),
        reference: p.reference?.trim() || undefined,
      };
    }
    // Cash rows are scaled down to what the bill needed, first cash row first.
    const given = round2(p.amount);
    const applied = given.lt(cashLeft) ? given : cashLeft;
    cashLeft = cashLeft.minus(applied);
    return {
      method: p.method,
      amount: applied.toFixed(2),
      reference: p.reference?.trim() || undefined,
    };
  });
  return {
    rows: rows.filter((r) => dec(r.amount).gt(0)),
    change,
    paidNow: due.minus(credit),
    creditAmount: credit,
  };
}

/** `expectedCash = openingFloat + cash sales (paid now) + cash customer payments − cash refunds` (docs/05 §10). */
export function expectedCash(input: {
  openingFloat: DecimalInput;
  cashSales: DecimalInput;
  cashCustomerPayments: DecimalInput;
  cashRefunds: DecimalInput;
}): MoneyDecimal {
  return round2(input.openingFloat)
    .plus(round2(input.cashSales))
    .plus(round2(input.cashCustomerPayments))
    .minus(round2(input.cashRefunds));
}

/** `variance = counted − expected`: negative is cash short. */
export function cashVariance(counted: DecimalInput, expected: DecimalInput): MoneyDecimal {
  return round2(counted).minus(round2(expected));
}

/** |variance| ≤ tolerance closes the shift on the spot; anything more needs a CASH_VARIANCE approval. */
export function withinCashTolerance(variance: DecimalInput, tolerance: DecimalInput): boolean {
  return round2(variance).abs().lte(round2(tolerance));
}
