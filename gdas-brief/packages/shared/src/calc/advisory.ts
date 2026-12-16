import { type BusinessDate, formatBusinessDate } from '../dates';
import { type DecimalInput, MoneyDecimal, dec, round3 } from '../money';

/**
 * Pure advisory arithmetic and rules. No I/O. docs/05 §11. Everything here works from numbers and dates handed to it:
 * the knowledge base, stock and customer history are fetched by the caller. Nothing in this file knows any dose, product or
 * crop; those come only from protocols that people at GDAS entered (CLAUDE.md rule 8).
 */

const MS_PER_DAY = 86_400_000;

// ------------------------------------------------------------------------------------------------ dates

const asUtc = (d: BusinessDate): Date => new Date(`${d}T00:00:00Z`);
const fromUtc = (d: Date): BusinessDate => d.toISOString().slice(0, 10);
const plusDays = (d: BusinessDate, n: number): BusinessDate => {
  const x = asUtc(d);
  x.setUTCDate(x.getUTCDate() + n);
  return fromUtc(x);
};
const daysBetween = (from: BusinessDate, to: BusinessDate): number =>
  Math.round((asUtc(to).getTime() - asUtc(from).getTime()) / MS_PER_DAY);

/** A date a number of calendar months later; the day is held at the end of a shorter month (31 Jan + 1 month is 28 Feb). */
export function nextReviewDue(reviewedAt: BusinessDate, months: number): BusinessDate {
  const [y, m, d] = reviewedAt.split('-').map(Number) as [number, number, number];
  const target = m - 1 + months;
  const year = y + Math.floor(target / 12);
  const month = ((target % 12) + 12) % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return fromUtc(new Date(Date.UTC(year, month, Math.min(d, last))));
}

/** A protocol is overdue for review the day after its review date. */
export const reviewOverdue = (due: BusinessDate | null | undefined, today: BusinessDate): boolean =>
  Boolean(due) && due! < today;

/** The follow-up day: the protocol's own interval, otherwise the default (`advisory.defaultFollowUpDays`). */
export function suggestedFollowUp(
  today: BusinessDate,
  intervalDays: number | null | undefined,
  defaultDays: number,
): BusinessDate {
  return plusDays(today, intervalDays && intervalDays > 0 ? intervalDays : defaultDays);
}

/** The day of the last dose of a course: the first day plus the days, less one. A course with no length is one day. */
export function lastDoseDate(
  start: BusinessDate,
  durationDays: number | null | undefined,
): BusinessDate {
  return plusDays(start, Math.max(1, durationDays ?? 1) - 1);
}

// ------------------------------------------------------------------------------------------------ units

export type FarmSizeUom = 'HA' | 'ACRE' | 'M2' | 'PLOT';
const HA_PER_ACRE = dec('0.4046856');

/** A farm size in hectares. A plot needs the plot's size in square metres. */
export function areaInHectares(
  size: DecimalInput,
  uom: FarmSizeUom,
  plotSizeM2?: DecimalInput | null,
): MoneyDecimal {
  const n = dec(size);
  if (n.lte(0)) throw new RangeError('The farm size must be above zero.');
  switch (uom) {
    case 'HA':
      return n;
    case 'ACRE':
      return n.times(HA_PER_ACRE);
    case 'M2':
      return n.div(10_000);
    case 'PLOT': {
      if (plotSizeM2 === null || plotSizeM2 === undefined || dec(plotSizeM2).lte(0))
        throw new RangeError('Enter the size of one plot.');
      return n.times(dec(plotSizeM2)).div(10_000);
    }
  }
}

/** Volumes and masses can be converted into one another's units; anything else only into itself. */
const VOLUME_ML: Record<string, number> = { ML: 1, L: 1000 };
const MASS_G: Record<string, number> = { G: 1, KG: 1000 };

/** A dose written in one unit, expressed in another (30 ml in litres, 2 kg in grams). Refuses unrelated units. */
export function convertDose(qty: DecimalInput, from: string, to: string): MoneyDecimal {
  if (from === to) return dec(qty);
  for (const group of [VOLUME_ML, MASS_G]) {
    if (from in group && to in group) return dec(qty).times(group[from]!).div(group[to]!);
  }
  throw new RangeError(
    `A dose in ${from} cannot be turned into ${to}. Check the protocol's units.`,
  );
}

// ------------------------------------------------------------------------------------------------ matching (§11.1)

export interface MatchableProblem {
  id: string;
  name: string;
  symptoms: { symptomId: string; weight: number }[];
}
export interface ProblemMatch {
  problemId: string;
  name: string;
  /** Matched weight over the problem's total weight, to four decimals ("0.8000"). */
  score: string;
  /** The same, as the whole-number percentage that is shown. */
  percent: number;
  matched: number;
}

/**
 * Ranks the problems that share at least one symptom with the selection: highest score first, then more symptoms matched,
 * then name. The selection is a set (ticking twice counts once). The advisor decides; this only assists.
 */
export function matchProblems(
  selected: readonly string[],
  problems: readonly MatchableProblem[],
  limit = 5,
): ProblemMatch[] {
  const chosen = new Set(selected);
  const scored: (ProblemMatch & { exact: MoneyDecimal })[] = [];
  for (const p of problems) {
    const total = p.symptoms.reduce((s, x) => s + x.weight, 0);
    const hits = p.symptoms.filter((x) => chosen.has(x.symptomId));
    if (total <= 0 || hits.length === 0) continue;
    const exact = dec(hits.reduce((s, x) => s + x.weight, 0)).div(total);
    scored.push({
      problemId: p.id,
      name: p.name,
      score: exact.toFixed(4),
      percent: exact.times(100).toDecimalPlaces(0, MoneyDecimal.ROUND_HALF_UP).toNumber(),
      matched: hits.length,
      exact,
    });
  }
  scored.sort(
    (a, b) =>
      b.exact.comparedTo(a.exact) || b.matched - a.matched || a.name.localeCompare(b.name, 'en'),
  );
  return scored.slice(0, limit).map(({ exact: _exact, ...m }) => m);
}

// ------------------------------------------------------------------------------------------------ doses (§11.2, §11.3)

export interface DoseResult {
  /** Crop only, and only for a dose per knapsack. */
  knapsacksPerApplication: number | null;
  waterLitresPerApplication: string | null;
  /** In the product's base unit, to three decimals. */
  qtyPerApplicationBase: string;
  totalQtyBase: string;
  /** Counted from the exact total, so rounding for display never leaves the farmer one pack short. */
  packsToBuy: number;
}

export interface CropDoseInput {
  areaHa: DecimalInput;
  /** In the protocol's dose unit. Wins over `dosePerHa` when a protocol has both. */
  dosePerKnapsack?: DecimalInput | null;
  knapsackLitres: DecimalInput;
  sprayVolumeLPerHa: DecimalInput;
  dosePerHa?: DecimalInput | null;
  rounds: number;
  /** Base units in the pack that will be sold. */
  unitsPerPack: DecimalInput;
  /** Multiplier from the protocol's dose unit to the product's base unit (see `convertDose`). Default 1. */
  doseToBase?: DecimalInput;
}

function checkPack(unitsPerPack: DecimalInput): MoneyDecimal {
  const u = dec(unitsPerPack);
  if (u.lte(0)) throw new RangeError('The pack size must be above zero.');
  return u;
}

/** docs/05 §11.2. D-C1: 0.5 ha, 30 per 15 L knapsack, 300 L/ha, 3 rounds, 250 per pack: 10 knapsacks, 900, 4 packs. */
export function cropDose(i: CropDoseInput): DoseResult {
  const area = dec(i.areaHa);
  if (area.lte(0)) throw new RangeError('The farm size must be above zero.');
  if (!Number.isInteger(i.rounds) || i.rounds < 1)
    throw new RangeError('Rounds must be one or more.');
  const pack = checkPack(i.unitsPerPack);
  const toBase = dec(i.doseToBase ?? 1);
  const hasKnapsack = i.dosePerKnapsack !== null && i.dosePerKnapsack !== undefined;
  const hasHa = i.dosePerHa !== null && i.dosePerHa !== undefined;

  let perApplication: MoneyDecimal;
  let knapsacks: number | null = null;
  let water: string | null = null;
  if (hasKnapsack) {
    if (dec(i.knapsackLitres).lte(0) || dec(i.sprayVolumeLPerHa).lte(0))
      throw new RangeError('The knapsack size and the spray volume must be above zero.');
    const litres = area.times(dec(i.sprayVolumeLPerHa));
    knapsacks = litres.div(dec(i.knapsackLitres)).ceil().toNumber();
    water = litres.toString();
    perApplication = dec(knapsacks).times(dec(i.dosePerKnapsack!)).times(toBase);
  } else if (hasHa) {
    perApplication = area.times(dec(i.dosePerHa!)).times(toBase);
  } else {
    throw new RangeError('This protocol has no crop dose (per knapsack or per hectare).');
  }
  const total = perApplication.times(i.rounds);
  return {
    knapsacksPerApplication: knapsacks,
    waterLitresPerApplication: water,
    qtyPerApplicationBase: round3(perApplication).toFixed(3),
    totalQtyBase: round3(total).toFixed(3),
    packsToBuy: total.div(pack).ceil().toNumber(),
  };
}

export interface AnimalDoseInput {
  animalCount: number;
  avgWeightKg?: DecimalInput | null;
  /** Wins over `dosePerHead` when a protocol has both. */
  dosePerKgBw?: DecimalInput | null;
  dosePerHead?: DecimalInput | null;
  /** Days of treatment; one when not given. */
  durationDays?: number | null;
  unitsPerPack: DecimalInput;
  doseToBase?: DecimalInput;
  lastDoseDate?: BusinessDate | null;
  withdrawalDays?: number | null;
}
export interface AnimalDoseResult {
  perDayBase: string;
  totalQtyBase: string;
  packsToBuy: number;
  /** The last dose date plus the withdrawal days; null when either is unknown. */
  earliestSaleDate: BusinessDate | null;
}

/** docs/05 §11.3. D-A1: 20 pigs, 40 kg, 0.1 per kg, 1 day, 50 per pack: 80, 2 packs; 28 days after 1 Dec is 29 Dec. */
export function animalDose(i: AnimalDoseInput): AnimalDoseResult {
  if (!Number.isInteger(i.animalCount) || i.animalCount < 1)
    throw new RangeError('Enter how many animals.');
  const pack = checkPack(i.unitsPerPack);
  const toBase = dec(i.doseToBase ?? 1);
  let perDay: MoneyDecimal;
  if (i.dosePerKgBw !== null && i.dosePerKgBw !== undefined) {
    if (i.avgWeightKg === null || i.avgWeightKg === undefined || dec(i.avgWeightKg).lte(0))
      throw new RangeError('Enter the average weight of the animals.');
    perDay = dec(i.animalCount).times(dec(i.avgWeightKg)).times(dec(i.dosePerKgBw)).times(toBase);
  } else if (i.dosePerHead !== null && i.dosePerHead !== undefined) {
    perDay = dec(i.animalCount).times(dec(i.dosePerHead)).times(toBase);
  } else {
    throw new RangeError('This protocol has no animal dose (per kilogram or per head).');
  }
  const total = perDay.times(Math.max(1, i.durationDays ?? 1));
  const earliest =
    i.lastDoseDate && i.withdrawalDays !== null && i.withdrawalDays !== undefined
      ? plusDays(i.lastDoseDate, i.withdrawalDays)
      : null;
  return {
    perDayBase: round3(perDay).toFixed(3),
    totalQtyBase: round3(total).toFixed(3),
    packsToBuy: total.div(pack).ceil().toNumber(),
    earliestSaleDate: earliest,
  };
}

// ------------------------------------------------------------------------------------------------ ranking (§11.4)

export type StockStatus = 'FULL' | 'PARTIAL' | 'NONE';

/** Enough on hand for the whole treatment, some of it, or none. */
export function stockStatus(onHand: DecimalInput, needed: DecimalInput): StockStatus {
  const have = dec(onHand);
  if (have.lte(0)) return 'NONE';
  return have.gte(dec(needed)) ? 'FULL' : 'PARTIAL';
}

export interface RankableOption {
  stockStatus: StockStatus;
  rotationConflict: boolean;
  isFirstLine: boolean;
  efficacyRating: number;
  /** The protocol names this stage (or animal class) rather than applying to any. */
  stageSpecific: boolean;
  /** Packs to buy times the pack's selling price; null when no price is known. */
  costPerTreatment: DecimalInput | null;
  productName: string;
}

const STOCK_ORDER: Record<StockStatus, number> = { FULL: 0, PARTIAL: 1, NONE: 2 };

/** The tuple of §11.4: the first difference wins. */
export function compareOptions(a: RankableOption, b: RankableOption): number {
  if (a.stockStatus !== b.stockStatus)
    return STOCK_ORDER[a.stockStatus] - STOCK_ORDER[b.stockStatus];
  if (a.rotationConflict !== b.rotationConflict) return a.rotationConflict ? 1 : -1;
  if (a.isFirstLine !== b.isFirstLine) return a.isFirstLine ? -1 : 1;
  if (a.efficacyRating !== b.efficacyRating) return b.efficacyRating - a.efficacyRating;
  if (a.stageSpecific !== b.stageSpecific) return a.stageSpecific ? -1 : 1;
  const ca = a.costPerTreatment === null ? null : dec(a.costPerTreatment);
  const cb = b.costPerTreatment === null ? null : dec(b.costPerTreatment);
  if (ca === null && cb !== null) return 1;
  if (ca !== null && cb === null) return -1;
  if (ca !== null && cb !== null && !ca.eq(cb)) return ca.comparedTo(cb);
  return a.productName.localeCompare(b.productName, 'en');
}

/** A new array in ranked order; the input is left as it was. */
export const rankOptions = <T extends RankableOption>(options: readonly T[]): T[] =>
  [...options].sort(compareOptions);

// ------------------------------------------------------------------------------------------------ safety (§11.5)

export type WarningCode =
  | 'PHI_CONFLICT'
  | 'MAX_APPLICATIONS'
  | 'ROTATION_SAME_MOA'
  | 'DO_NOT_MIX'
  | 'WITHDRAWAL_PERIOD'
  | 'RESTRICTED_PRODUCT'
  | 'NEAR_EXPIRY'
  | 'OUT_OF_STOCK'
  | 'PROTOCOL_REVIEW_OVERDUE';
export type WarningSeverity = 'INFO' | 'WARNING' | 'CRITICAL';
export interface Warning {
  code: WarningCode;
  severity: WarningSeverity;
  message: string;
}

/** Spraying today and waiting the pre-harvest interval would end after the planned harvest. */
export function phiConflict(
  today: BusinessDate,
  phiDays: number | null | undefined,
  plannedHarvest: BusinessDate | null | undefined,
): boolean {
  if (!plannedHarvest || phiDays === null || phiDays === undefined) return false;
  return plusDays(today, phiDays) > plannedHarvest;
}

export const maxApplicationsReached = (count: number, max: number | null | undefined): boolean =>
  max !== null && max !== undefined && count >= max;

export interface Moa {
  scheme: string;
  group: string | null;
}
/**
 * The same mechanism of action (scheme and group) was used within the window. An unknown group, or a scheme of OTHER, tells
 * us nothing, so it never counts as a conflict.
 */
export function rotationConflict(
  mine: Moa | null,
  used: readonly (Moa & { on: BusinessDate })[],
  today: BusinessDate,
  windowDays: number,
): boolean {
  if (!mine || mine.scheme === 'OTHER' || mine.group === null) return false;
  return used.some(
    (u) =>
      u.scheme === mine.scheme &&
      u.group === mine.group &&
      u.on <= today &&
      daysBetween(u.on, today) <= windowDays,
  );
}

export interface MixConflict {
  lineA: string;
  lineB: string;
  ingredientA: string;
  ingredientB: string;
}
/** Pairs of different lines whose ingredients are listed as not to be mixed, in either order. */
export function doNotMixConflicts(
  lines: readonly { lineId: string; ingredientIds: readonly string[] }[],
  pairs: readonly (readonly [string, string])[],
): MixConflict[] {
  const listed = new Set(pairs.flatMap(([a, b]) => [`${a}|${b}`, `${b}|${a}`]));
  const out: MixConflict[] = [];
  for (let i = 0; i < lines.length; i++)
    for (let j = i + 1; j < lines.length; j++)
      for (const a of lines[i]!.ingredientIds)
        for (const b of lines[j]!.ingredientIds)
          if (listed.has(`${a}|${b}`))
            out.push({
              lineA: lines[i]!.lineId,
              lineB: lines[j]!.lineId,
              ingredientA: a,
              ingredientB: b,
            });
  return out;
}

export interface WarningFacts {
  today: BusinessDate;
  stock: StockStatus;
  phiDays?: number | null;
  plannedHarvestDate?: BusinessDate | null;
  applicationsSoFar?: number;
  maxApplicationsPerSeason?: number | null;
  rotationConflict?: boolean;
  /** Names of the other products on the prescription that must not be mixed with this one. */
  doNotMixWith?: readonly string[];
  earliestSaleDate?: BusinessDate | null;
  isRestricted?: boolean;
  /** Expiry of the batch that would be sold first. */
  fefoExpiry?: BusinessDate | null;
  nextReviewDue?: BusinessDate | null;
}

/** The warnings for one option, in the order of the table in §11.5. */
export function buildWarnings(f: WarningFacts): Warning[] {
  const out: Warning[] = [];
  const fmt = formatBusinessDate;
  if (phiConflict(f.today, f.phiDays, f.plannedHarvestDate)) {
    out.push({
      code: 'PHI_CONFLICT',
      severity: 'WARNING',
      message: `Spraying today means waiting until ${fmt(plusDays(f.today, f.phiDays!))} before harvest, but the planned harvest is ${fmt(f.plannedHarvestDate!)}.`,
    });
  }
  if (maxApplicationsReached(f.applicationsSoFar ?? 0, f.maxApplicationsPerSeason)) {
    out.push({
      code: 'MAX_APPLICATIONS',
      severity: 'WARNING',
      message: `It has already been applied ${f.applicationsSoFar} time(s) this season, and the most allowed is ${f.maxApplicationsPerSeason}.`,
    });
  }
  if (f.rotationConflict) {
    out.push({
      code: 'ROTATION_SAME_MOA',
      severity: 'WARNING',
      message:
        'A product that works the same way was used recently. Rotate to a different group to slow resistance.',
    });
  }
  if (f.doNotMixWith && f.doNotMixWith.length > 0) {
    out.push({
      code: 'DO_NOT_MIX',
      severity: 'WARNING',
      message: `Do not mix with ${f.doNotMixWith.join(', ')}.`,
    });
  }
  if (f.earliestSaleDate) {
    out.push({
      code: 'WITHDRAWAL_PERIOD',
      severity: 'INFO',
      message: `Do not sell or slaughter treated animals, or sell their milk or eggs, before ${fmt(f.earliestSaleDate)}.`,
    });
  }
  if (f.isRestricted) {
    out.push({
      code: 'RESTRICTED_PRODUCT',
      severity: 'CRITICAL',
      message:
        'This is a restricted product. Check the dose and the safety advice carefully with the customer.',
    });
  }
  if (f.fefoExpiry && f.fefoExpiry >= f.today && f.fefoExpiry <= plusDays(f.today, 30)) {
    out.push({
      code: 'NEAR_EXPIRY',
      severity: 'INFO',
      message: `The stock that would be sold expires on ${fmt(f.fefoExpiry)}.`,
    });
  }
  if (f.stock === 'NONE') {
    out.push({ code: 'OUT_OF_STOCK', severity: 'INFO', message: 'Not in stock at this place.' });
  }
  if (reviewOverdue(f.nextReviewDue, f.today)) {
    out.push({
      code: 'PROTOCOL_REVIEW_OVERDUE',
      severity: 'INFO',
      message: `This protocol was due for review on ${fmt(f.nextReviewDue!)}.`,
    });
  }
  return out;
}

/** A WARNING has to be ticked by the advisor; INFO needs nothing; CRITICAL needs an Admin, not a tick. */
export const requiresAcknowledgement = (w: Warning): boolean => w.severity === 'WARNING';
export const needsAdminConfirmation = (w: Warning): boolean => w.severity === 'CRITICAL';

/**
 * D44: the people who advise and sell at the stores prescribe and sell restricted products without the Admin's
 * confirmation. A farm manager recording a treatment still needs the Admin (unchanged).
 */
export const RESTRICTED_SELF_CONFIRM_ROLES = [
  'ADMIN',
  'OPS_MANAGER',
  'SALES_MANAGER',
  'STORE_ATTENDANT',
] as const;
export const confirmsRestrictedThemselves = (role: string | null | undefined): boolean =>
  !!role && (RESTRICTED_SELF_CONFIRM_ROLES as readonly string[]).includes(role);

// ------------------------------------------------------------------------------------------------ outcomes (docs/modules/advisory.md §5)

export interface OutcomeCounts {
  resolved: number;
  improved: number;
  noChange: number;
  worse: number;
}
export interface OutcomeRates {
  /** Follow-ups where an outcome was recorded. A follow-up nobody reached, or that was skipped, is not an outcome. */
  recorded: number;
  /** Whole-number percentages of the recorded outcomes, rounded half up; null when none were recorded. */
  percentResolved: number | null;
  percentImproved: number | null;
  /** Resolved or improved: the figure the protocol editor shows. */
  percentGood: number | null;
}

/** "Of the follow-ups where we heard back, how many got better": the rates shown per protocol. */
export function outcomeRates(c: OutcomeCounts): OutcomeRates {
  const recorded = c.resolved + c.improved + c.noChange + c.worse;
  if (recorded === 0)
    return { recorded: 0, percentResolved: null, percentImproved: null, percentGood: null };
  const pct = (n: number): number =>
    dec(n).div(recorded).times(100).toDecimalPlaces(0, MoneyDecimal.ROUND_HALF_UP).toNumber();
  return {
    recorded,
    percentResolved: pct(c.resolved),
    percentImproved: pct(c.improved),
    percentGood: pct(c.resolved + c.improved),
  };
}
