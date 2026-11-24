import { type BusinessDate } from '../dates';
import { type DecimalInput, dec, round2, round3 } from '../money';
import { daysPastDue } from './credit';
import { priceVariance } from './purchasing';

/** Pure payables arithmetic. No I/O. docs/05 §13 (three-way match) and docs/modules/purchasing §5. */

export type MatchStatus = 'MATCHED' | 'PRICE_VARIANCE' | 'QTY_VARIANCE' | 'UNMATCHED';

/** What arrived, at the price agreed with the vendor (the order's price, or the cost entered on a note with no order). */
export interface ReceivedLine {
  productId: string;
  packId: string;
  qtyPacks: DecimalInput;
  agreedPricePerPack: DecimalInput;
}
/** What the vendor billed for. */
export interface InvoicedLine {
  productId: string;
  packId: string;
  qtyPacks: DecimalInput;
  unitPrice: DecimalInput;
}
export type MatchIssue =
  | { productId: string; packId: string; kind: 'QTY'; invoicedQty: string; receivedQty: string }
  | { productId: string; packId: string; kind: 'NOT_RECEIVED'; invoicedQty: string }
  | {
      productId: string;
      packId: string;
      kind: 'PRICE';
      invoicedPrice: string;
      agreedPrice: string;
      pct: string;
    };
export interface MatchResult {
  status: MatchStatus;
  /** What the goods should have cost at the agreed prices, or null when there was nothing to compare with. */
  expected: string | null;
  /** With no invoice lines: how far the invoice total is from `expected`, in percent. */
  differencePct: string | null;
  issues: MatchIssue[];
}

const key = (l: { productId: string; packId: string }) => `${l.productId}|${l.packId}`;
const trim = (d: ReturnType<typeof dec>) => d.toString();

/**
 * Compares a vendor invoice with what was received and what was agreed (docs/05 §13).
 *
 * With invoice lines: for each billed item the quantity must equal what arrived (a different quantity either way, or an
 * item that never arrived, is a QTY_VARIANCE) and the price must be within `tolerance` of the agreed price (otherwise
 * PRICE_VARIANCE). Items that arrived but are not on this invoice are ignored: they may be on another one. When both kinds
 * of problem occur the quantity problem is the status and every issue is listed.
 *
 * Without invoice lines only the goods total can be compared with what arrived at the agreed prices.
 * With nothing received there is nothing to compare: UNMATCHED.
 */
export function threeWayMatch(input: {
  /** The invoice total without VAT. */
  goodsAmount: DecimalInput;
  invoiced?: readonly InvoicedLine[];
  received: readonly ReceivedLine[];
  tolerance: DecimalInput;
}): MatchResult {
  if (input.received.length === 0)
    return { status: 'UNMATCHED', expected: null, differencePct: null, issues: [] };

  // Several notes for one item add up; if their prices differ the average is weighted by quantity.
  const got = new Map<string, { qty: ReturnType<typeof dec>; value: ReturnType<typeof dec> }>();
  for (const r of input.received) {
    const k = key(r);
    const cur = got.get(k) ?? { qty: dec(0), value: dec(0) };
    const q = dec(r.qtyPacks);
    got.set(k, { qty: cur.qty.plus(q), value: cur.value.plus(q.times(dec(r.agreedPricePerPack))) });
  }

  if (!input.invoiced || input.invoiced.length === 0) {
    const expected = [...got.values()].reduce((s, g) => s.plus(g.value), dec(0));
    const v = priceVariance({
      agreed: expected,
      actual: input.goodsAmount,
      tolerance: input.tolerance,
    });
    return {
      status: v?.beyond ? 'PRICE_VARIANCE' : 'MATCHED',
      expected: round2(expected).toFixed(2),
      differencePct: v?.pct ?? null,
      issues: [],
    };
  }

  const issues: MatchIssue[] = [];
  let expected = dec(0);
  for (const l of input.invoiced) {
    const have = got.get(key(l));
    const qty = round3(l.qtyPacks);
    if (!have) {
      issues.push({
        productId: l.productId,
        packId: l.packId,
        kind: 'NOT_RECEIVED',
        invoicedQty: trim(qty),
      });
      continue;
    }
    const received = round3(have.qty);
    expected = expected.plus(have.value);
    if (!qty.equals(received))
      issues.push({
        productId: l.productId,
        packId: l.packId,
        kind: 'QTY',
        invoicedQty: trim(qty),
        receivedQty: trim(received),
      });
    const agreed = have.qty.gt(0) ? have.value.div(have.qty) : dec(0);
    const v = priceVariance({ agreed, actual: l.unitPrice, tolerance: input.tolerance });
    if (v?.beyond)
      issues.push({
        productId: l.productId,
        packId: l.packId,
        kind: 'PRICE',
        invoicedPrice: trim(dec(l.unitPrice)),
        agreedPrice: trim(agreed.toDecimalPlaces(2)),
        pct: v.pct,
      });
  }
  const status: MatchStatus = issues.some((i) => i.kind !== 'PRICE')
    ? 'QTY_VARIANCE'
    : issues.length > 0
      ? 'PRICE_VARIANCE'
      : 'MATCHED';
  return { status, expected: round2(expected).toFixed(2), differencePct: null, issues };
}

/** What is still owed on an invoice after payments, credit notes applied and write-offs. Never below zero. */
export function vendorInvoiceBalance(i: {
  amount: DecimalInput;
  amountPaid: DecimalInput;
  writtenOff: DecimalInput;
}): string {
  const left = dec(i.amount).minus(dec(i.amountPaid)).minus(dec(i.writtenOff));
  return round2(left.lt(0) ? dec(0) : left).toFixed(2);
}

export type VendorInvoiceState = 'UNPAID' | 'PART_PAID' | 'PAID' | 'OVERDUE';

/** The state of an open vendor invoice from what has been settled and the date. Cancelled and written-off are set elsewhere. */
export function vendorInvoiceStatus(i: {
  amount: DecimalInput;
  amountPaid: DecimalInput;
  writtenOff: DecimalInput;
  dueDate: BusinessDate;
  today: BusinessDate;
}): VendorInvoiceState {
  const settled = dec(i.amountPaid).plus(dec(i.writtenOff));
  if (settled.gte(dec(i.amount))) return 'PAID';
  if (daysPastDue(i.dueDate, i.today) > 0) return 'OVERDUE';
  return dec(i.amountPaid).gt(0) ? 'PART_PAID' : 'UNPAID';
}
