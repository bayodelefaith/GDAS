import { type DecimalInput, dec, round2, round3, round4 } from '../money';

/** Pure purchasing arithmetic. No I/O. docs/05 §4 (cost), §6 (suggested quantity) and §13 (purchasing rules). */

const ZERO = dec(0);

export interface SuggestInput {
  /** Outbound SALE + FARM_USE + ISSUE_TO_PIGGERY, in base units, over the lookback window. */
  soldInLookback: DecimalInput;
  lookbackDays: number;
  leadTimeDays: number;
  coverDays: number;
  qtyOnHand: DecimalInput;
  /** Ordered on open purchase orders and not yet received, in base units. */
  qtyOnOpenPos: DecimalInput;
  /** The setting's fixed reorder quantity, base units. It is the floor when larger than the need. */
  reorderQtyBase?: DecimalInput | null;
  /** Base units in the purchase pack. */
  unitsPerPack: DecimalInput;
  /** The vendor's minimum order, in packs. */
  minOrderPacks?: DecimalInput | null;
}
export interface Suggestion {
  /** Shown to six decimals at most; the target is worked out from the exact value, not this one. */
  avgDailySales: string;
  target: string;
  need: string;
  packs: string;
  qtyBase: string;
}

const clean = (d: ReturnType<typeof dec>, dp: number): string => d.toDecimalPlaces(dp).toString();

/**
 * How much to order, in whole purchase packs (docs/05 §6).
 *
 * `target = avgDailySales × (leadTime + cover)`; `need = target − onHand − onOrder`; `suggested = max(need, reorderQty)`,
 * rounded UP to whole packs and raised to the vendor's minimum. Returns null when there is nothing to order.
 * The daily average is kept exact until the end, so a slow seller is not rounded to nothing.
 */
export function suggestOrder(i: SuggestInput): Suggestion | null {
  if (i.lookbackDays <= 0) throw new RangeError('The lookback must be at least one day');
  const pack = dec(i.unitsPerPack);
  if (pack.lte(0)) throw new RangeError('A pack must hold at least one unit');

  const avg = dec(i.soldInLookback).div(i.lookbackDays);
  const target = avg.times(i.leadTimeDays + i.coverDays);
  const need = target.minus(dec(i.qtyOnHand)).minus(dec(i.qtyOnOpenPos));
  const floor = i.reorderQtyBase ? dec(i.reorderQtyBase) : ZERO;
  const wanted = need.gt(floor) ? need : floor;
  if (wanted.lte(0)) return null;

  let packs = wanted.div(pack).ceil();
  const min = i.minOrderPacks ? dec(i.minOrderPacks).ceil() : ZERO;
  if (packs.lt(min)) packs = min;
  return {
    avgDailySales: clean(avg, 6),
    target: clean(target, 3),
    need: clean(need, 3),
    packs: packs.toString(),
    qtyBase: clean(packs.times(pack), 3),
  };
}

export interface PriceableLine {
  qtyPacks: DecimalInput;
  unitPrice?: DecimalInput | null;
}

/** `qtyPacks × unitPrice`, to the kobo. */
export const lineTotal = (qtyPacks: DecimalInput, unitPrice: DecimalInput): string =>
  round2(dec(qtyPacks).times(dec(unitPrice))).toFixed(2);

/** The PO total (no tax by default). Lines that have no price yet count for nothing and mark the PO as not fully priced. */
export function poTotals(lines: readonly PriceableLine[]): {
  subtotal: string;
  total: string;
  priced: boolean;
} {
  let sum = ZERO;
  let priced = lines.length > 0;
  for (const l of lines) {
    if (l.unitPrice === null || l.unitPrice === undefined) {
      priced = false;
      continue;
    }
    sum = sum.plus(round2(dec(l.qtyPacks).times(dec(l.unitPrice))));
  }
  const total = round2(sum).toFixed(2);
  return { subtotal: total, total, priced };
}

/**
 * Split purchase orders (docs/05 §13): this PO is within the threshold on its own, but together with the other
 * non-cancelled POs to the same vendor on the same order date it goes above it. Not blocking; the Admin is told.
 */
export function splitFlagged(i: {
  thisTotal: DecimalInput;
  otherTotals: readonly DecimalInput[];
  threshold: DecimalInput;
}): boolean {
  const own = dec(i.thisTotal);
  const limit = dec(i.threshold);
  if (own.gt(limit)) return false; // an Admin already decides it
  const combined = i.otherTotals.reduce<ReturnType<typeof dec>>((s, t) => s.plus(dec(t)), own);
  return combined.gt(limit);
}

/** Cost per base unit of goods received: the price per pack over the units in the pack, to four decimals (W4). */
export function unitCostPerBase(packPrice: DecimalInput, unitsPerPack: DecimalInput): string {
  const units = dec(unitsPerPack);
  if (units.lte(0)) throw new RangeError('A pack must hold at least one unit');
  return round4(dec(packPrice).div(units)).toFixed(4);
}

/**
 * Cost confirmation (docs/modules/purchasing §3): a value change spread over what is still on hand.
 * `avgAfter = (qtyOnHand × avgCost + amount) / qtyOnHand`. With nothing on hand there is no stock value to change, so the
 * caller books the difference as a purchase price variance instead (null here).
 */
export function costAdjustedAverage(i: {
  qtyOnHand: DecimalInput;
  avgCost: DecimalInput;
  amount: DecimalInput;
}): { avgAfter: string } | null {
  const qty = round3(i.qtyOnHand);
  if (qty.lte(0)) return null;
  const after = qty.times(dec(i.avgCost)).plus(dec(i.amount)).div(qty);
  return { avgAfter: round4(after.lt(0) ? ZERO : after).toFixed(4) };
}

/** Packs still to come on a PO line, never below zero. */
export function remainingPacks(i: {
  qtyPacks: DecimalInput;
  unitsPerPack: DecimalInput;
  receivedBase: DecimalInput;
}): string {
  const units = dec(i.unitsPerPack);
  if (units.lte(0)) throw new RangeError('A pack must hold at least one unit');
  const left = dec(i.qtyPacks).minus(dec(i.receivedBase).div(units));
  return round3(left.lt(0) ? ZERO : left).toString();
}

export const isOverReceipt = (i: {
  receivingPacks: DecimalInput;
  remainingPacks: DecimalInput;
}): boolean => dec(i.receivingPacks).gt(dec(i.remainingPacks));

/**
 * How far the price actually charged is from the agreed one. `tolerance` is the setting as a fraction (0.0200 = 2%).
 * A cut beyond tolerance counts too: it still needs a look. Null when there is no agreed price to compare with.
 */
export function priceVariance(i: {
  agreed: DecimalInput;
  actual: DecimalInput;
  tolerance: DecimalInput;
}): { pct: string; beyond: boolean } | null {
  const agreed = dec(i.agreed);
  if (agreed.lte(0)) return null;
  const frac = dec(i.actual).minus(agreed).div(agreed);
  return {
    pct: frac.times(100).toDecimalPlaces(2).toFixed(2),
    beyond: frac.abs().gt(dec(i.tolerance)),
  };
}
