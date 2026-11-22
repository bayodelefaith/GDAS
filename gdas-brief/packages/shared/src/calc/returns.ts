import { dec, round2, ZERO, type DecimalInput, type MoneyDecimal } from '../money';

/** Pure return and refund rules (docs/modules/sales-pos §6). No I/O, so each rule has a unit test. */

/**
 * What one returned line refunds: the returned share of what the customer paid for the line after discounts. When the
 * last of the quantity comes back the line takes the remainder, so every refund on a line adds up to exactly what was
 * paid for it (no lost or invented kobo).
 */
export function returnLineAmount(input: {
  lineTotal: DecimalInput;
  qtySold: DecimalInput;
  qtyAlreadyReturned: DecimalInput;
  qtyReturning: DecimalInput;
  amountAlreadyRefunded: DecimalInput;
}): MoneyDecimal {
  const sold = dec(input.qtySold);
  const done = dec(input.qtyAlreadyReturned);
  const back = dec(input.qtyReturning);
  if (back.lte(0)) throw new RangeError('The quantity to return must be more than zero');
  const left = sold.minus(done);
  if (left.lte(0)) throw new RangeError('Everything on this line has already been returned');
  if (back.gt(left)) throw new RangeError(`You can return at most ${left.toString()} of this line`);
  if (back.eq(left)) return round2(input.lineTotal).minus(round2(input.amountAlreadyRefunded));
  return round2(dec(input.lineTotal).times(back).div(sold));
}

export type RefundMethodValue = 'CASH' | 'TRANSFER' | 'CARD' | 'CREDIT_NOTE';

/**
 * Splits a refund into money handed back and credit given on account. Money can only go back for what was actually
 * paid at the till; the part of a credit sale that was never paid comes off what the customer owes instead. A credit
 * note refunds no money at all.
 */
export function splitRefund(input: {
  refundAmount: DecimalInput;
  method: RefundMethodValue;
  /** What the customer paid at the till for the sale (not the credit part). */
  paidNow: DecimalInput;
  /** Money already handed back on earlier returns of this sale. */
  alreadyRefundedMoney: DecimalInput;
}): { money: MoneyDecimal; creditNote: MoneyDecimal } {
  const refund = round2(input.refundAmount);
  if (input.method === 'CREDIT_NOTE') return { money: ZERO, creditNote: refund };
  const room = round2(input.paidNow).minus(round2(input.alreadyRefundedMoney));
  const available = room.gt(0) ? room : ZERO;
  const money = refund.lt(available) ? refund : available;
  return { money, creditNote: refund.minus(money) };
}

/** A refund above the threshold (setting `sales.refundApprovalThreshold`) needs an Ops Manager or Admin. */
export function refundNeedsApproval(input: {
  refundAmount: DecimalInput;
  threshold: DecimalInput;
  isManager: boolean;
}): boolean {
  if (input.isManager) return false;
  return round2(input.refundAmount).gt(round2(input.threshold));
}

export interface BatchLink {
  batchId: string;
  qtyBase: DecimalInput;
}

/**
 * Puts returned goods back into the batches they were sold from, in the order they were sold, skipping what earlier
 * returns of the same line already put back. A product that is not batch tracked has no links: one unassigned entry.
 */
export function allocateReturnToBatches(
  links: readonly BatchLink[],
  alreadyReturnedByBatch: ReadonlyMap<string, DecimalInput>,
  qtyBase: DecimalInput,
): { batchId: string | null; qtyBase: MoneyDecimal }[] {
  let left = dec(qtyBase);
  if (links.length === 0) return [{ batchId: null, qtyBase: left }];
  const out: { batchId: string | null; qtyBase: MoneyDecimal }[] = [];
  for (const link of links) {
    if (left.lte(0)) break;
    const room = dec(link.qtyBase).minus(dec(alreadyReturnedByBatch.get(link.batchId) ?? 0));
    if (room.lte(0)) continue;
    const take = left.lt(room) ? left : room;
    out.push({ batchId: link.batchId, qtyBase: take });
    left = left.minus(take);
  }
  if (left.gt(0)) throw new RangeError('That is more than was sold from these batches');
  return out;
}
