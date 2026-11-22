import { type DecimalInput, type MoneyDecimal, dec, round2, round3, round4 } from '../money';

/** Pure stock arithmetic. No I/O. docs/05 §4 (WAC) and §5 (FEFO). */

export class InsufficientStockError extends Error {
  readonly code = 'INSUFFICIENT_STOCK';
  constructor(message = 'Not enough stock') {
    super(message);
    this.name = 'InsufficientStockError';
  }
}

export interface Balance {
  qtyOnHand: DecimalInput;
  avgCost: DecimalInput;
}

export interface BalanceResult {
  qtyOnHand: MoneyDecimal;
  avgCost: MoneyDecimal;
}

export interface OutboundResult extends BalanceResult {
  unitCost: MoneyDecimal;
  totalCost: MoneyDecimal;
}

function positive(q: DecimalInput, name: string): MoneyDecimal {
  const d = round3(q);
  if (d.lte(0)) throw new RangeError(`${name} must be greater than zero`);
  return d;
}

/** Inbound with a known unit cost. Average resets to the inbound cost when stock was zero or negative. */
export function applyInbound(
  before: Balance,
  qtyIn: DecimalInput,
  inboundUnitCost: DecimalInput,
): BalanceResult {
  const qty = positive(qtyIn, 'Inbound quantity');
  const onHand = dec(before.qtyOnHand);
  const cost = round4(inboundUnitCost);
  const avg = onHand.lte(0)
    ? cost
    : round4(onHand.times(round4(before.avgCost)).plus(qty.times(cost)).div(onHand.plus(qty)));
  return { qtyOnHand: onHand.plus(qty), avgCost: avg };
}

/** Outbound at the current average. Average is unchanged; total cost is rounded to 2 dp. */
export function applyOutbound(
  before: Balance,
  qtyOut: DecimalInput,
  opts: { allowNegative?: boolean } = {},
): OutboundResult {
  const qty = positive(qtyOut, 'Outbound quantity');
  const onHand = dec(before.qtyOnHand);
  if (!opts.allowNegative && onHand.lt(qty)) throw new InsufficientStockError();
  const avg = round4(before.avgCost);
  return {
    qtyOnHand: onHand.minus(qty),
    avgCost: avg,
    unitCost: avg,
    totalCost: round2(qty.times(avg)),
  };
}

export interface BatchCandidate {
  batchId: string;
  batchNo: string;
  qty: DecimalInput;
  expiryDate: Date | null;
  receivedAt: Date;
  isBlocked: boolean;
}

export interface BatchAllocation {
  batchId: string;
  qty: MoneyDecimal;
}

const dayKey = (d: Date) => d.toISOString().slice(0, 10);

/**
 * First-expiry-first-out. Blocked and expired batches are excluded (expiring today is still usable).
 * `businessDate` is the WAT business date as a UTC-midnight Date, matching @db.Date values.
 */
export function allocateFefo(
  batches: readonly BatchCandidate[],
  qtyNeeded: DecimalInput,
  businessDate: Date,
): BatchAllocation[] {
  let remaining = positive(qtyNeeded, 'Quantity needed');
  const today = dayKey(businessDate);
  const usable = batches
    .filter(
      (b) => !b.isBlocked && dec(b.qty).gt(0) && (!b.expiryDate || dayKey(b.expiryDate) >= today),
    )
    .sort((a, b) => {
      if (a.expiryDate && b.expiryDate) {
        const c = dayKey(a.expiryDate).localeCompare(dayKey(b.expiryDate));
        if (c !== 0) return c;
      } else if (a.expiryDate || b.expiryDate) {
        return a.expiryDate ? -1 : 1; // nulls last
      }
      const r = a.receivedAt.getTime() - b.receivedAt.getTime();
      return r !== 0 ? r : a.batchNo.localeCompare(b.batchNo);
    });

  const out: BatchAllocation[] = [];
  for (const b of usable) {
    if (remaining.lte(0)) break;
    const take = MoneyDecimalMin(dec(b.qty), remaining);
    out.push({ batchId: b.batchId, qty: take });
    remaining = remaining.minus(take);
  }
  if (remaining.gt(0)) throw new InsufficientStockError();
  return out;
}

function MoneyDecimalMin(a: MoneyDecimal, b: MoneyDecimal): MoneyDecimal {
  return a.lte(b) ? a : b;
}
