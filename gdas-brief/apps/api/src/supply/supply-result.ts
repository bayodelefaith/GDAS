import {
  type MoneyDecimal,
  type SupplyOrderResult,
  allocateTripCost,
  dec,
  round2,
  supplyOrderResult,
} from '@gdas/shared';

type Num = { toString(): string };

/** What the result calculations need to know about an order. No I/O: the services hand it what they have loaded. */
export interface ResultOrder {
  destinationType: 'EXTERNAL_BUYER' | 'OWN_STORE';
  lines: {
    id: string;
    qtyDispatchedKg: Num;
    qtyDeliveredKg: Num | null;
    qtyRejectedKg: Num | null;
    lineTotal: Num | null;
    sourcings: {
      qtyCollectedKg: Num;
      wasteAtPickupKg: Num;
      purchasePricePerKg: Num | null;
    }[];
  }[];
  trips: { allocatedCost: Num | null }[];
  waste: { stage: string; qtyKg: Num }[];
}

const sum = (xs: Num[]): MoneyDecimal =>
  xs.reduce<MoneyDecimal>((a, x) => a.plus(x.toString()), dec(0));

const sourcingsOf = (lines: ResultOrder['lines']) =>
  lines.flatMap((l) =>
    l.sourcings.map((s) => ({
      collectedKg: s.qtyCollectedKg.toString(),
      wasteAtPickupKg: s.wasteAtPickupKg.toString(),
      pricePerKg: s.purchasePricePerKg?.toString() ?? '0',
    })),
  );

/**
 * The order's cost, waste and, for an external buyer, revenue and profit (docs/05 §14). A price not yet entered counts as nothing
 * until someone enters it, so the result is a running figure until the prices and trip costs are in.
 */
export function orderResult(o: ResultOrder): SupplyOrderResult {
  const r = supplyOrderResult({
    sourcings: sourcingsOf(o.lines),
    deliveryCost: sum(o.trips.map((t) => t.allocatedCost ?? 0)).toFixed(2),
    transitWasteKg: sum(o.waste.filter((w) => w.stage === 'TRANSIT').map((w) => w.qtyKg)).toFixed(
      3,
    ),
    holdingWasteKg: sum(o.waste.filter((w) => w.stage === 'HOLDING').map((w) => w.qtyKg)).toFixed(
      3,
    ),
    deliveredKg: sum(o.lines.map((l) => l.qtyDeliveredKg ?? 0)).toFixed(3),
    rejectedKg: sum(o.lines.map((l) => l.qtyRejectedKg ?? 0)).toFixed(3),
    pricePerKg: null,
  });
  if (o.destinationType !== 'EXTERNAL_BUYER') return r;
  const priced = o.lines.filter((l) => l.lineTotal !== null);
  if (priced.length === 0) return r;
  const revenue = round2(sum(priced.map((l) => l.lineTotal!)));
  return {
    ...r,
    revenue: revenue.toFixed(2),
    profit: revenue.minus(r.totalCost).toFixed(2),
  };
}

/**
 * What each line cost per kilogram accepted, to four decimals, for the stock an own store receives. A line's cost is what was
 * paid for what was collected for it, plus its share of the delivery cost by the kilograms dispatched.
 */
export function lineUnitCosts(o: ResultOrder): Map<string, string | null> {
  const delivery = sum(o.trips.map((t) => t.allocatedCost ?? 0)).toFixed(2);
  const dispatched = o.lines.map((l) => ({ id: l.id, dispatchedKg: l.qtyDispatchedKg.toString() }));
  let shares = new Map<string, string>();
  if (dec(delivery).gt(0) && dispatched.some((d) => dec(d.dispatchedKg).gt(0)))
    shares = new Map(
      allocateTripCost(delivery, dispatched, 'WEIGHT').map((a) => [a.id, a.allocated]),
    );
  const out = new Map<string, string | null>();
  for (const l of o.lines) {
    const r = supplyOrderResult({
      sourcings: sourcingsOf([l]),
      deliveryCost: shares.get(l.id) ?? '0',
      transitWasteKg: 0,
      deliveredKg: (l.qtyDeliveredKg ?? 0).toString(),
      rejectedKg: (l.qtyRejectedKg ?? 0).toString(),
      pricePerKg: null,
    });
    out.set(l.id, r.unitCostAccepted);
  }
  return out;
}
