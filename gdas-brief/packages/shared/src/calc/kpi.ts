import { addBusinessDays, businessWeekday, type BusinessDate } from '../dates';
import { dec } from '../money';

/**
 * Staff KPI scorecards (the KPI proposal, decision D43). Pure functions only: the API gathers the figures from the records
 * and these turn them into scores.
 */

export const KPI_PARTS = ['COMPLIANCE', 'PERFORMANCE', 'SUPERVISOR'] as const;
export type KpiPart = (typeof KPI_PARTS)[number];

/** Who a scorecard is for. NO_APP is staff on the payroll who do not use the app (farm hands, drivers, cleaners). */
export const KPI_ROLES = [
  'STORE_ATTENDANT',
  'SALES_MANAGER',
  'OPS_MANAGER',
  'FARM_MANAGER',
  'SUPPLY_OFFICER',
  'NO_APP',
] as const;
export type KpiRole = (typeof KPI_ROLES)[number];

/**
 * How a KPI is measured, which decides how its value reads and how it is scored:
 * PCT / PCT_LOW a percentage (higher or lower is better); RATE_LOW a count per 100; HOURS_LOW working hours;
 * DAY_LOW a day of the month; VS_TARGET a result as a percentage of the target the Admin sets; TREND_LOW a count compared
 * with last month; SCORE another scorecard total; RATED a supervisor's 1-to-5 rating.
 */
export type KpiMeasure =
  | 'PCT'
  | 'PCT_LOW'
  | 'RATE_LOW'
  | 'HOURS_LOW'
  | 'DAY_LOW'
  | 'VS_TARGET'
  | 'TREND_LOW'
  | 'SCORE'
  | 'RATED';

/** Targets the Admin sets per month (or from a month on): sales per store and per attendant, margin, expected yields. */
export const KPI_TARGET_KINDS = [
  'STORE_SALES',
  'ATTENDANT_SALES',
  'GROUP_SALES',
  'GROSS_MARGIN',
  'EXPECTED_YIELD',
] as const;
export type KpiTargetKind = (typeof KPI_TARGET_KINDS)[number];

export interface KpiBand {
  /** Reached at or above (higher is better) or at or below (lower is better). Null is the catch-all band. */
  limit: number | null;
  score: number;
}

export interface KpiRule {
  enabled: boolean;
  /** Weight inside its part. KPIs with no activity are left out and the rest share the part. */
  weight: number;
  bands: KpiBand[];
}

export interface KpiDefinition {
  key: string;
  role: KpiRole;
  part: KpiPart;
  label: string;
  howMeasured: string;
  measure: KpiMeasure;
  /** For VS_TARGET: the target that the result is compared with. */
  targetKind?: KpiTargetKind;
  /** Uses naira, so a viewer who may not see that kind of money gets the score only. */
  money?: 'SALES' | 'MARGIN';
}

export function directionOf(measure: KpiMeasure): 'higher' | 'lower' {
  return measure.endsWith('_LOW') ? 'lower' : 'higher';
}

const b = (top: number, mid: number): KpiBand[] => [
  { limit: top, score: 100 },
  { limit: mid, score: 70 },
  { limit: null, score: 30 },
];

const def = (
  key: string,
  role: KpiRole,
  part: KpiPart,
  measure: KpiMeasure,
  label: string,
  howMeasured: string,
  extra: Partial<KpiDefinition> = {},
): KpiDefinition => ({ key, role, part, measure, label, howMeasured, ...extra });

/** The KPIs by role, as in the proposal. The order is the order they are shown in. */
export const KPI_DEFINITIONS: readonly KpiDefinition[] = [
  // Store attendant (Cathedral, Oda)
  def(
    'att.cashAccuracy',
    'STORE_ATTENDANT',
    'COMPLIANCE',
    'PCT',
    'Cash accuracy',
    'Shifts where counted cash was within the allowed difference of expected cash',
  ),
  def(
    'att.shiftDiscipline',
    'STORE_ATTENDANT',
    'COMPLIANCE',
    'PCT',
    'Shift discipline',
    'Shifts they closed themselves on the same day, not closed by a manager',
  ),
  def(
    'att.voids',
    'STORE_ATTENDANT',
    'COMPLIANCE',
    'RATE_LOW',
    'Voids and reprints',
    'Voided sales and receipt reprints per 100 sales',
  ),
  def(
    'att.followUps',
    'STORE_ATTENDANT',
    'COMPLIANCE',
    'PCT',
    'Advisory follow-ups',
    'Farmer follow-ups recorded by their due date',
  ),
  def(
    'att.sales',
    'STORE_ATTENDANT',
    'PERFORMANCE',
    'VS_TARGET',
    'Sales against target',
    'Sales they made, less returns, against their monthly target',
    { targetKind: 'ATTENDANT_SALES', money: 'SALES' },
  ),
  def(
    'att.advisoryQuality',
    'STORE_ATTENDANT',
    'PERFORMANCE',
    'PCT',
    'Advisory quality',
    'Consultations finished with a confirmed problem',
  ),
  def(
    'att.farmerFeedback',
    'STORE_ATTENDANT',
    'PERFORMANCE',
    'PCT',
    'Farmer feedback',
    'Follow-ups where the farmer said the problem was solved or better',
  ),

  // Sales Manager
  def(
    'sm.countAccuracy',
    'SALES_MANAGER',
    'COMPLIANCE',
    'PCT',
    'Stock count accuracy',
    'Count lines with no difference, by value, at their stores',
  ),
  def(
    'sm.approvalSpeed',
    'SALES_MANAGER',
    'COMPLIANCE',
    'HOURS_LOW',
    'Approval speed',
    'Typical time from a request to their decision, in working hours',
  ),
  def(
    'sm.shrinkage',
    'SALES_MANAGER',
    'COMPLIANCE',
    'PCT_LOW',
    'Shrinkage',
    'Write-offs and stock losses at cost, as a share of sales',
  ),
  def(
    'sm.storeSales',
    'SALES_MANAGER',
    'PERFORMANCE',
    'VS_TARGET',
    'Store sales against target',
    'Both stores, less returns, against the monthly targets',
    { targetKind: 'STORE_SALES', money: 'SALES' },
  ),
  def(
    'sm.grossMargin',
    'SALES_MANAGER',
    'PERFORMANCE',
    'VS_TARGET',
    'Gross margin',
    'Margin on store sales against the target margin',
    { targetKind: 'GROSS_MARGIN', money: 'MARGIN' },
  ),
  def(
    'sm.stockOuts',
    'SALES_MANAGER',
    'PERFORMANCE',
    'TREND_LOW',
    'Stock-outs',
    'Days the 30 best-selling products sat below their reorder level, against last month',
  ),
  def(
    'sm.overdue',
    'SALES_MANAGER',
    'PERFORMANCE',
    'PCT_LOW',
    'Overdue customers',
    'Share of store customer balances more than 30 days overdue at the month end',
  ),

  // Operations Manager
  def(
    'ops.approvalSpeed',
    'OPS_MANAGER',
    'COMPLIANCE',
    'HOURS_LOW',
    'Approval speed',
    'Typical time from a request to their decision, in working hours',
  ),
  def(
    'ops.payrollOnTime',
    'OPS_MANAGER',
    'COMPLIANCE',
    'DAY_LOW',
    'Payroll on time',
    "Day of the month the monthly payroll was sent for the Admin's approval",
  ),
  def(
    'ops.expenses',
    'OPS_MANAGER',
    'COMPLIANCE',
    'PCT',
    'Expenses recorded',
    'Expenses with their amount entered within 7 days of the expense date',
  ),
  def(
    'ops.groupSales',
    'OPS_MANAGER',
    'PERFORMANCE',
    'VS_TARGET',
    'Group sales against target',
    'All units against the plan',
    { targetKind: 'GROUP_SALES', money: 'SALES' },
  ),
  def(
    'ops.poOnTime',
    'OPS_MANAGER',
    'PERFORMANCE',
    'PCT',
    'Purchase orders on time',
    'Orders fully received by their expected date',
  ),
  def(
    'ops.teamResults',
    'OPS_MANAGER',
    'PERFORMANCE',
    'SCORE',
    'Team results',
    'Average score of the managers and officers who report to them',
  ),

  // Farm manager (Akure, Ibadan)
  def(
    'fm.recordsOnTime',
    'FARM_MANAGER',
    'COMPLIANCE',
    'PCT',
    'Records on time',
    'Records made within 48 hours of the activity (also when recorded without signal)',
  ),
  def(
    'fm.receipts',
    'FARM_MANAGER',
    'COMPLIANCE',
    'PCT',
    'Receipts attached',
    'Expense reports with a receipt photo',
  ),
  def(
    'fm.attendance',
    'FARM_MANAGER',
    'COMPLIANCE',
    'PCT',
    'Attendance sent in',
    "Farm workers' attendance in before the payroll run for the period",
  ),
  def(
    'fm.tasksOnTime',
    'FARM_MANAGER',
    'PERFORMANCE',
    'PCT',
    'Tasks on time',
    'Farm tasks completed by their due date',
  ),
  def(
    'fm.harvestOnTime',
    'FARM_MANAGER',
    'PERFORMANCE',
    'PCT',
    'Harvest on time',
    'Crop cycles first harvested within 7 days of the expected harvest date',
  ),
  def(
    'fm.yield',
    'FARM_MANAGER',
    'PERFORMANCE',
    'VS_TARGET',
    'Yield against expected',
    'Harvest of each closed crop cycle against the expected yield for its crop',
    { targetKind: 'EXPECTED_YIELD' },
  ),

  // Supply officer
  def(
    'so.proofOfDelivery',
    'SUPPLY_OFFICER',
    'COMPLIANCE',
    'PCT',
    'Proof of delivery',
    "Deliveries recorded with the receiver's signature",
  ),
  def(
    'so.refused',
    'SUPPLY_OFFICER',
    'COMPLIANCE',
    'PCT_LOW',
    'Records refused',
    'Entries made without signal that GDAS refused',
  ),
  def(
    'so.deliveryOnTime',
    'SUPPLY_OFFICER',
    'PERFORMANCE',
    'PCT',
    'Delivery on time',
    "Deliveries made by the order's required date",
  ),
  def(
    'so.invoicing',
    'SUPPLY_OFFICER',
    'PERFORMANCE',
    'PCT',
    'Invoice writing and submission',
    "Buyers' deliveries invoiced within 5 working days",
  ),

  // Staff who don't use the app
  def(
    'na.attendance',
    'NO_APP',
    'COMPLIANCE',
    'PCT',
    'Attendance',
    'Days worked against days worked plus absences, from payroll attendance',
  ),
  def(
    'na.quality',
    'NO_APP',
    'PERFORMANCE',
    'RATED',
    'Quality of work',
    'Rated by their supervisor, with a written comment',
  ),
];

export const KPI_BY_KEY: ReadonlyMap<string, KpiDefinition> = new Map(
  KPI_DEFINITIONS.map((d) => [d.key, d]),
);

/** The supervisor rating: points rated 1 to 5. Customer care only for staff who serve customers. */
export const SUPERVISOR_POINTS = ['punctuality', 'conduct', 'customerCare', 'teamwork'] as const;
export type SupervisorPoint = (typeof SUPERVISOR_POINTS)[number];
export const SUPERVISOR_POINT_LABELS: Record<SupervisorPoint | 'quality', string> = {
  punctuality: 'Punctuality',
  conduct: 'Conduct',
  customerCare: 'Customer care',
  teamwork: 'Teamwork',
  quality: 'Quality of work',
};
export function supervisorPointsFor(role: KpiRole): SupervisorPoint[] {
  return role === 'STORE_ATTENDANT' || role === 'SALES_MANAGER'
    ? [...SUPERVISOR_POINTS]
    : SUPERVISOR_POINTS.filter((p) => p !== 'customerCare');
}

/** The proposal's suggested targets, as starting bands. The Admin confirms or changes each one. */
export const DEFAULT_KPI_RULES: Readonly<Record<string, KpiRule>> = (() => {
  const bands: Record<string, KpiBand[]> = {
    'att.cashAccuracy': b(95, 85),
    'att.shiftDiscipline': b(100, 90),
    'att.voids': b(5, 8),
    'att.followUps': b(90, 80),
    'att.sales': b(100, 90),
    'att.advisoryQuality': b(80, 70),
    'att.farmerFeedback': b(60, 40),
    'sm.countAccuracy': b(98, 95),
    'sm.approvalSpeed': b(8, 16),
    'sm.shrinkage': b(1, 2),
    'sm.storeSales': b(100, 90),
    'sm.grossMargin': b(100, 90),
    'sm.stockOuts': [],
    'sm.overdue': b(10, 15),
    'ops.approvalSpeed': b(9, 18),
    'ops.payrollOnTime': b(20, 23),
    'ops.expenses': b(95, 85),
    'ops.groupSales': b(100, 90),
    'ops.poOnTime': b(90, 80),
    'ops.teamResults': b(75, 60),
    'fm.recordsOnTime': b(90, 80),
    'fm.receipts': b(100, 90),
    'fm.attendance': b(100, 90),
    'fm.tasksOnTime': b(85, 75),
    'fm.harvestOnTime': b(80, 70),
    'fm.yield': b(100, 90),
    'so.proofOfDelivery': b(100, 90),
    'so.refused': b(2, 5),
    'so.deliveryOnTime': b(90, 80),
    'so.invoicing': b(100, 90),
    'na.attendance': b(95, 85),
    'na.quality': [],
  };
  return Object.fromEntries(
    Object.entries(bands).map(([k, v]) => [k, { enabled: true, weight: 1, bands: v }]),
  );
})();

export interface KpiPartWeights {
  COMPLIANCE: number;
  PERFORMANCE: number;
  SUPERVISOR: number;
}
export const DEFAULT_PART_WEIGHTS: KpiPartWeights = {
  COMPLIANCE: 45,
  PERFORMANCE: 35,
  SUPERVISOR: 20,
};

export interface RatingBand {
  min: number;
  label: string;
}
export const DEFAULT_RATING_BANDS: readonly RatingBand[] = [
  { min: 90, label: 'Outstanding' },
  { min: 75, label: 'Good' },
  { min: 60, label: 'Meets expectations' },
  { min: 45, label: 'Needs improvement' },
  { min: 0, label: 'Unsatisfactory' },
];

export interface KpiColours {
  green: number;
  yellow: number;
}
export const DEFAULT_KPI_COLOURS: KpiColours = { green: 75, yellow: 60 };
export type KpiColour = 'GREEN' | 'YELLOW' | 'RED';

export interface WorkingHours {
  /** ISO weekdays, 1 = Monday ... 7 = Sunday. */
  days: number[];
  start: string; // HH:mm, Lagos time
  end: string;
}

export interface KpiTrial {
  /** First trial month, YYYY-MM. */
  from: string;
  months: number;
}

// ------------------------------------------------------------------ scoring

/** Scores are plain numbers; they go through Decimal (from their string form) so sums and rounding are exact. */
const num = (n: number) => dec(String(n));
const round1 = (n: number) => num(n).toDecimalPlaces(1).toNumber();

/** The score for a value: the first band, from the best down, whose limit the value reaches. */
export function bandScore(
  value: number,
  direction: 'higher' | 'lower',
  bands: readonly KpiBand[],
): number {
  const limited = bands
    .filter((x) => x.limit !== null)
    .sort((a, c) => (direction === 'higher' ? c.limit! - a.limit! : a.limit! - c.limit!));
  for (const band of limited) {
    if (direction === 'higher' ? value >= band.limit! : value <= band.limit!) return band.score;
  }
  return bands.find((x) => x.limit === null)?.score ?? 0;
}

/** Lower is better, against last month: fewer scores 100, the same 70, more 30. No last month: left out unless none. */
export function trendScore(current: number, previous: number | null): number | null {
  if (current === 0) return 100;
  if (previous === null) return null;
  if (current < previous) return 100;
  if (current === previous) return 70;
  return 30;
}

/** A 1-to-5 rating per point becomes a score out of 100. Points not rated (null) are left out. */
export function ratedScore(
  points: Readonly<Record<string, number | null | undefined>>,
): number | null {
  const given = Object.values(points).filter((v): v is number => typeof v === 'number');
  if (!given.length) return null;
  return round1(
    num(given.reduce((s, v) => s + v, 0))
      .div(given.length)
      .times(20)
      .toNumber(),
  );
}

export interface KpiResult {
  key: string;
  part: KpiPart;
  /** Null when there was nothing to score this month: the KPI is left out. */
  score: number | null;
  weight: number;
}

export interface ScoreCardTotals {
  parts: Record<KpiPart, { score: number | null; weight: number }>;
  /** Weighted over the parts that have a score. Null when none has. */
  total: number | null;
  /** The supervisor has rated (the one part that waits on a person). Parts with no activity do not hold it back. */
  complete: boolean;
}

function weightedAverage(items: ReadonlyArray<{ score: number; weight: number }>): number | null {
  const weight = items.reduce((s, i) => s.plus(i.weight), num(0));
  if (weight.isZero()) return null;
  const sum = items.reduce((s, i) => s.plus(num(i.score).times(i.weight)), num(0));
  return sum.div(weight).toNumber();
}

export function scoreCard(results: readonly KpiResult[], weights: KpiPartWeights): ScoreCardTotals {
  const parts = {} as ScoreCardTotals['parts'];
  for (const part of KPI_PARTS) {
    const scored = results
      .filter((r) => r.part === part && r.score !== null && r.weight > 0)
      .map((r) => ({ score: r.score!, weight: r.weight }));
    const avg = weightedAverage(scored);
    parts[part] = { score: avg === null ? null : round1(avg), weight: weights[part] };
  }
  const present = KPI_PARTS.filter((p) => parts[p].score !== null).map((p) => ({
    score: parts[p].score!,
    weight: weights[p],
  }));
  // The total is worked out from the part scores as shown, so what the person sees adds up.
  const total = weightedAverage(present);
  return {
    parts,
    total: total === null ? null : round1(total),
    complete: parts.SUPERVISOR.score !== null || weights.SUPERVISOR === 0,
  };
}

export function ratingFor(total: number, bands: readonly RatingBand[]): string {
  const sorted = [...bands].sort((a, c) => c.min - a.min);
  return (sorted.find((x) => total >= x.min) ?? sorted[sorted.length - 1])?.label ?? '';
}

export function colourFor(total: number, colours: KpiColours): KpiColour {
  if (total >= colours.green) return 'GREEN';
  if (total >= colours.yellow) return 'YELLOW';
  return 'RED';
}

// ------------------------------------------------------------------ time

const LAGOS_OFFSET_MS = 60 * 60 * 1000; // WAT is UTC+1 all year, no daylight saving

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return h * 60 + m;
}

/** Working hours between two instants, counting only the working part of each working day (Lagos time). */
export function workingHoursBetween(from: Date, to: Date, hours: WorkingHours): number {
  if (to <= from) return 0;
  const startMin = minutesOf(hours.start);
  const endMin = minutesOf(hours.end);
  let total = 0;
  // Walk the Lagos calendar days from the day of `from` to the day of `to`.
  const dayOf = (d: Date) => new Date(d.getTime() + LAGOS_OFFSET_MS).toISOString().slice(0, 10);
  let day = dayOf(from);
  const last = dayOf(to);
  for (;;) {
    if (hours.days.includes(businessWeekday(day))) {
      const midnight = Date.parse(`${day}T00:00:00Z`) - LAGOS_OFFSET_MS;
      const open = midnight + startMin * 60_000;
      const close = midnight + endMin * 60_000;
      const a = Math.max(open, from.getTime());
      const z = Math.min(close, to.getTime());
      if (z > a) total += z - a;
    }
    if (day === last) break;
    day = addBusinessDays(day, 1);
  }
  return num(total).div(3_600_000).toDecimalPlaces(2).toNumber();
}

/** A date plus `n` working days (days off are skipped). */
export function addWorkingDays(
  date: BusinessDate,
  n: number,
  days: readonly number[],
): BusinessDate {
  let d = date;
  let left = n;
  while (left > 0) {
    d = addBusinessDays(d, 1);
    if (days.includes(businessWeekday(d))) left -= 1;
  }
  return d;
}

export function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, c) => a - c);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

// ------------------------------------------------------------------ months

const KPI_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export function isKpiMonth(value: string): boolean {
  return KPI_MONTH_RE.test(value);
}

export function kpiMonthRange(month: string): { from: BusinessDate; to: BusinessDate } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

export function previousKpiMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

export function nextKpiMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

export function kpiMonthOf(date: BusinessDate): string {
  return date.slice(0, 7);
}

export function quarterMonths(month: string): [string, string, string] {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const first = Math.floor((m - 1) / 3) * 3 + 1;
  const f = (k: number) => `${y}-${String(first + k).padStart(2, '0')}`;
  return [f(0), f(1), f(2)];
}

export function inTrial(month: string, trial: KpiTrial): boolean {
  if (trial.months <= 0) return false;
  let m = trial.from;
  for (let i = 0; i < trial.months; i += 1) {
    if (m === month) return true;
    m = nextKpiMonth(m);
  }
  return false;
}

export function formatKpiMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const names = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];
  return `${names[m - 1]} ${y}`;
}
