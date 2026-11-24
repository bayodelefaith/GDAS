import { type BusinessDate } from '../dates';
import {
  type DecimalInput,
  MoneyDecimal,
  ZERO,
  dec,
  round2,
  round3,
  round4,
  toQtyString,
} from '../money';

/**
 * Pure farm arithmetic (docs/modules/farms.md, docs/05 §16). No I/O: the services fetch the records and hand the numbers in.
 * Quantities are held to three decimals and unit costs to four, as everywhere else (CLAUDE.md rule 3).
 */

const SQUARE_METRES_PER_HECTARE = 10_000;
const MS_PER_DAY = 86_400_000;

// ------------------------------------------------------------------------------------------------ yield

/** A plot's area in hectares. */
export const plotHectares = (areaM2: DecimalInput): MoneyDecimal => {
  const a = dec(areaM2);
  if (a.lte(0)) throw new RangeError('The plot area must be above zero.');
  return a.div(SQUARE_METRES_PER_HECTARE);
};

export interface YieldInput {
  /** Total marketable quantity harvested in the cycle. */
  marketableQty: DecimalInput;
  wasteQty: DecimalInput;
  /** Areas of the plots the cycle was grown on, in square metres. */
  plotAreasM2: readonly DecimalInput[];
}
export interface YieldResult {
  totalMarketable: string;
  totalWaste: string;
  /** Marketable per hectare, to three decimals; null when there is no area to divide by. */
  perHectare: string | null;
  /** Waste as a percentage of everything harvested (marketable plus waste), one decimal; null when nothing was harvested. */
  wastePct: string | null;
}

/** docs/modules/farms.md §3: yield per hectare is marketable over (area in m² / 10,000); waste % is waste over marketable plus waste. */
export function cycleYield(i: YieldInput): YieldResult {
  const marketable = dec(i.marketableQty);
  const waste = dec(i.wasteQty);
  const area = i.plotAreasM2.reduce<MoneyDecimal>((a, x) => a.plus(dec(x)), ZERO);
  const all = marketable.plus(waste);
  return {
    totalMarketable: toQtyString(marketable),
    totalWaste: toQtyString(waste),
    perHectare: area.gt(0)
      ? toQtyString(marketable.div(area.div(SQUARE_METRES_PER_HECTARE)))
      : null,
    wastePct: all.gt(0) ? waste.div(all).times(100).toDecimalPlaces(1).toFixed(1) : null,
  };
}

// ------------------------------------------------------------------------------------------------ nursery and transplanting

/** Germination as a percentage of what was sown, to four decimals, worked out and never typed. */
export function germinationPct(germinated: number, sown: number): string {
  if (!Number.isInteger(sown) || sown < 1) throw new RangeError('Enter how many were sown.');
  if (!Number.isInteger(germinated) || germinated < 0 || germinated > sown)
    throw new RangeError('Germinated cannot be more than what was sown.');
  return dec(germinated)
    .div(sown)
    .times(100)
    .toDecimalPlaces(4, MoneyDecimal.ROUND_HALF_UP)
    .toFixed(4);
}

/** Plants in all: beds times the population of each bed. */
export function totalPopulation(beds: number, perBed: number): number {
  if (!Number.isInteger(beds) || beds < 1 || !Number.isInteger(perBed) || perBed < 1)
    throw new RangeError('Beds and plants per bed must be whole numbers above zero.');
  return beds * perBed;
}

// ------------------------------------------------------------------------------------------------ treatments

/**
 * How much product a treatment uses, in the product's base unit: knapsacks times the dose in each, times the factor that
 * turns the dose's unit into the product's own (1 when they are the same). Null when it cannot be worked out.
 */
export function treatmentQtyBase(
  knapsacks: DecimalInput | null | undefined,
  dosePerKnapsack: DecimalInput | null | undefined,
  doseToBase: DecimalInput = 1,
): string | null {
  if (
    knapsacks === null ||
    knapsacks === undefined ||
    dosePerKnapsack === null ||
    dosePerKnapsack === undefined
  )
    return null;
  const k = dec(knapsacks);
  const d = dec(dosePerKnapsack);
  if (k.lte(0) || d.lte(0)) throw new RangeError('Knapsacks and the dose must be above zero.');
  return toQtyString(k.times(d).times(dec(doseToBase)));
}

// ------------------------------------------------------------------------------------------------ production cost (docs/05 §16)

export interface ProductionCost {
  /** What the produce cost to grow, per kilogram, to four decimals. */
  unitCost: string;
  /** Nothing has been spent on the cycle yet, so the cost is not known; an Admin may set it before it is received. */
  costPending: boolean;
}

/**
 * The farm's running production cost per kilogram when produce is allocated:
 * `cycleCostToDate / marketable harvested to date (including this harvest)`. With no cost recorded yet it is zero and flagged.
 * There is no retroactive revaluation: each allocation keeps the figure it was given.
 */
export function productionCostPerKg(
  cycleCostToDate: DecimalInput,
  marketableToDate: DecimalInput,
): ProductionCost {
  const cost = dec(cycleCostToDate);
  const qty = dec(marketableToDate);
  if (cost.lt(0)) throw new RangeError('A cost cannot be negative.');
  if (qty.lte(0)) throw new RangeError('Nothing has been harvested yet to share the cost over.');
  if (cost.isZero()) return { unitCost: '0.0000', costPending: true };
  return { unitCost: round4(cost.div(qty)).toFixed(4), costPending: false };
}

/** What an allocation of produce is worth at its unit cost, to the kobo. */
export const allocationValue = (qtyKg: DecimalInput, unitCost: DecimalInput): string =>
  round2(round3(qtyKg).times(dec(unitCost))).toFixed(2);

export interface AllocationCheck {
  allocated: string;
  remaining: string;
  /** More has been allocated than was harvested. */
  over: boolean;
}

/** How much of a harvest is spoken for. Marketable quantity can be split across store, supply, direct sale and waste. */
export function allocationCheck(
  marketableQty: DecimalInput,
  allocations: readonly DecimalInput[],
): AllocationCheck {
  const used = allocations.reduce<MoneyDecimal>((a, x) => a.plus(round3(x)), ZERO);
  const left = round3(marketableQty).minus(used);
  return { allocated: toQtyString(used), remaining: toQtyString(left), over: left.lt(0) };
}

export interface FarmSaleTotals {
  total: string;
  net: string;
}

/**
 * What a farm sale brought in: quantity times the unit price, to the kobo, and what is left after the agent's fee and the cost
 * of getting it to the buyer. Worked out, never typed.
 */
export function farmSaleTotals(
  qtySold: DecimalInput,
  unitPrice: DecimalInput,
  agentFee: DecimalInput = 0,
  logisticsCost: DecimalInput = 0,
): FarmSaleTotals {
  const price = dec(unitPrice);
  const fee = dec(agentFee);
  const logistics = dec(logisticsCost);
  if (round3(qtySold).lte(0)) throw new RangeError('The quantity sold must be above zero.');
  if (price.lt(0) || fee.lt(0) || logistics.lt(0))
    throw new RangeError('A price or cost cannot be negative.');
  const total = round2(round3(qtySold).times(price));
  return {
    total: total.toFixed(2),
    net: total.minus(round2(fee)).minus(round2(logistics)).toFixed(2),
  };
}

// ------------------------------------------------------------------------------------------------ crop cycle money (Admin and Operations Manager)

export interface CycleResult {
  cost: string;
  income: string;
  profit: string;
  /** Cost and profit per hectare of the plots; null when there is no area. */
  costPerHectare: string | null;
  profitPerHectare: string | null;
}

/** docs/modules/farms.md §7: profit is income less cost, and per hectare over the plots the cycle used. */
export function cycleResult(
  cost: DecimalInput,
  income: DecimalInput,
  plotAreasM2: readonly DecimalInput[],
): CycleResult {
  const c = round2(cost);
  const i = round2(income);
  const p = i.minus(c);
  const ha = plotAreasM2
    .reduce<MoneyDecimal>((a, x) => a.plus(dec(x)), ZERO)
    .div(SQUARE_METRES_PER_HECTARE);
  return {
    cost: c.toFixed(2),
    income: i.toFixed(2),
    profit: p.toFixed(2),
    costPerHectare: ha.gt(0) ? round2(c.div(ha)).toFixed(2) : null,
    profitPerHectare: ha.gt(0) ? round2(p.div(ha)).toFixed(2) : null,
  };
}

// ------------------------------------------------------------------------------------------------ equipment and calendar

const asUtc = (d: BusinessDate): Date => new Date(`${d}T00:00:00Z`);

/** The day a piece of equipment is next due for service: the last service plus the interval; null when either is unknown. */
export function nextServiceDue(
  lastServicedAt: BusinessDate | null | undefined,
  intervalDays: number | null | undefined,
): BusinessDate | null {
  if (!lastServicedAt || !intervalDays || intervalDays < 1) return null;
  return new Date(asUtc(lastServicedAt).getTime() + intervalDays * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
}

/** Whole days from `from` to `to`; negative when `to` is earlier. */
export const daysBetween = (from: BusinessDate, to: BusinessDate): number =>
  Math.round((asUtc(to).getTime() - asUtc(from).getTime()) / MS_PER_DAY);

/** The next date of a repeating task: every N days, until a last date if there is one. Null when the series is over. */
export function nextOccurrence(
  due: BusinessDate,
  recurrence: { everyDays: number; until?: BusinessDate | null | undefined } | null | undefined,
): BusinessDate | null {
  if (!recurrence || !Number.isInteger(recurrence.everyDays) || recurrence.everyDays < 1)
    return null;
  const next = new Date(asUtc(due).getTime() + recurrence.everyDays * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
  return recurrence.until && next > recurrence.until ? null : next;
}
