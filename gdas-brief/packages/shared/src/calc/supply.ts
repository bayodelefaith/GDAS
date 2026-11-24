import {
  type DecimalInput,
  type MoneyDecimal,
  ZERO,
  allocate,
  dec,
  round2,
  round3,
  round4,
} from '../money';

/**
 * Pure supply arithmetic (docs/05 §14). No I/O. The worked example S1 is the first test.
 * Money is exact (CLAUDE.md rule 3); quantities are kilograms to three decimals.
 */

// ------------------------------------------------------------------------------------------------ trip cost

export type AllocationBasis = 'WEIGHT' | 'EQUAL' | 'MANUAL';

/**
 * Shares one trip's cost over the orders it carried: by dispatched weight (the default), equally, or by amounts someone typed
 * (which must add up to the cost). The shares always add up to the cost exactly: the last one takes the remainder.
 */
export function allocateTripCost(
  cost: DecimalInput,
  orders: readonly { id: string; dispatchedKg: DecimalInput; manual?: DecimalInput | undefined }[],
  basis: AllocationBasis,
): { id: string; allocated: string }[] {
  if (orders.length === 0) return [];
  const total = round2(cost);
  if (total.lt(0)) throw new RangeError('A trip cost cannot be negative.');
  let shares: MoneyDecimal[];
  if (basis === 'MANUAL') {
    shares = orders.map((o) => round2(o.manual ?? 0));
    const sum = shares.reduce<MoneyDecimal>((a, x) => a.plus(x), ZERO);
    if (!sum.eq(total))
      throw new RangeError('The amounts shared out must add up to the trip cost.');
  } else if (basis === 'EQUAL') {
    shares = allocate(
      total,
      orders.map(() => 1),
    );
  } else {
    const weights = orders.map((o) => dec(o.dispatchedKg));
    if (weights.some((w) => w.lt(0)))
      throw new RangeError('A dispatched weight cannot be negative.');
    if (weights.every((w) => w.isZero()))
      throw new RangeError('Record what each order carried before sharing the trip cost.');
    shares = allocate(total, weights);
  }
  return orders.map((o, i) => ({ id: o.id, allocated: shares[i]!.toFixed(2) }));
}

// ------------------------------------------------------------------------------------------------ one order

export interface SourcingInput {
  collectedKg: DecimalInput;
  wasteAtPickupKg: DecimalInput;
  /** Naira per kilogram: the price paid for an external source, the farm's production cost for an own-farm one. */
  pricePerKg: DecimalInput;
}
export interface SupplyOrderInput {
  sourcings: readonly SourcingInput[];
  /** The part of trip costs allocated to this order. */
  deliveryCost: DecimalInput;
  /** Lost in transit and while held, in kilograms. */
  transitWasteKg: DecimalInput;
  holdingWasteKg?: DecimalInput;
  deliveredKg: DecimalInput;
  rejectedKg: DecimalInput;
  /** External buyers only: what the buyer pays per kilogram accepted. Omit for an order to our own store. */
  pricePerKg?: DecimalInput | null;
}
export interface SupplyOrderResult {
  collectedKg: string;
  purchaseCost: string;
  deliveryCost: string;
  totalCost: string;
  acceptedKg: string;
  /** Total cost over kilograms accepted ("CSP"), to two decimals for display; null when nothing was accepted. */
  costPerKgAccepted: string | null;
  /** The same to four decimals, the unit cost an own store receives the stock at. */
  unitCostAccepted: string | null;
  wasteKg: string;
  /** Waste over what was collected, as a percentage to two decimals. */
  wastePct: string | null;
  revenue: string | null;
  profit: string | null;
}

/**
 * docs/05 §14. Purchase cost is collected kilograms times the price per kilogram (waste picked out at the source was already
 * paid for). Waste is pickup, transit, holding and what the buyer rejected. Revenue and profit exist only for an external buyer;
 * an order to our own store has none, and its stock arrives at the cost per kilogram accepted.
 */
export function supplyOrderResult(o: SupplyOrderInput): SupplyOrderResult {
  const collected = o.sourcings.reduce<MoneyDecimal>((a, s) => a.plus(round3(s.collectedKg)), ZERO);
  const pickupWaste = o.sourcings.reduce<MoneyDecimal>(
    (a, s) => a.plus(round3(s.wasteAtPickupKg)),
    ZERO,
  );
  const purchase = o.sourcings.reduce<MoneyDecimal>(
    (a, s) => a.plus(round2(round3(s.collectedKg).times(dec(s.pricePerKg)))),
    ZERO,
  );
  const delivery = round2(o.deliveryCost);
  const total = purchase.plus(delivery);
  const rejected = round3(o.rejectedKg);
  const accepted = round3(o.deliveredKg).minus(rejected);
  if (accepted.lt(0)) throw new RangeError('More was rejected than was delivered.');
  const waste = pickupWaste
    .plus(round3(o.transitWasteKg))
    .plus(round3(o.holdingWasteKg ?? 0))
    .plus(rejected);
  const priced = o.pricePerKg !== undefined && o.pricePerKg !== null;
  const revenue = priced ? round2(accepted.times(dec(o.pricePerKg!))) : null;
  return {
    collectedKg: collected.toFixed(3),
    purchaseCost: purchase.toFixed(2),
    deliveryCost: delivery.toFixed(2),
    totalCost: total.toFixed(2),
    acceptedKg: accepted.toFixed(3),
    costPerKgAccepted: accepted.gt(0) ? round2(total.div(accepted)).toFixed(2) : null,
    unitCostAccepted: accepted.gt(0) ? round4(total.div(accepted)).toFixed(4) : null,
    wasteKg: waste.toFixed(3),
    wastePct: collected.gt(0)
      ? waste.div(collected).times(100).toDecimalPlaces(2).toFixed(2)
      : null,
    revenue: revenue ? revenue.toFixed(2) : null,
    profit: revenue ? revenue.minus(total).toFixed(2) : null,
  };
}

/** Waste above the alert level (`supply.wasteAlertPct`, a fraction such as 0.10) is worth telling an Admin about. */
export const wasteAboveAlert = (wastePct: string | null, alertFraction: DecimalInput): boolean =>
  wastePct !== null && dec(wastePct).gt(dec(alertFraction).times(100));

// ------------------------------------------------------------------------------------------------ sourcing

/** What was good out of a sourcing: collected less what was sorted out at pickup. */
export const goodKg = (collectedKg: DecimalInput, wasteAtPickupKg: DecimalInput): string =>
  round3(collectedKg).minus(round3(wasteAtPickupKg)).toFixed(3);

/** An order is sourced when the good kilograms collected reach what was asked for. */
export const isFullySourced = (requestedKg: DecimalInput, goodKgTotal: DecimalInput): boolean =>
  round3(goodKgTotal).gte(round3(requestedKg));

/** The line total for a priced line: kilograms accepted times the price per kilogram. */
export const supplyLineTotal = (acceptedKg: DecimalInput, pricePerKg: DecimalInput): string =>
  round2(round3(acceptedKg).times(dec(pricePerKg))).toFixed(2);
