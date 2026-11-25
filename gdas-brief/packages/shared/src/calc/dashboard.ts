import { type BusinessDate, addBusinessDays } from '../dates';
import { type DecimalInput, dec, round2, toMoneyString } from '../money';

/**
 * Pure arithmetic behind the dashboard tiles (docs/modules/dashboards-reports §2). No I/O: the services fetch the numbers and
 * hand them in. Money and quantities are exact decimals; only the chart geometry is a plain number.
 */

export type StockAlertLevel = 'OUT' | 'OUT_SOON' | 'LOW';

/**
 * How worried to be about one stock line.
 *  - no reorder level set: no alert (nothing to compare with)
 *  - nothing left: OUT
 *  - at or below `outSoonFraction` of the reorder level: OUT_SOON
 *  - at or below the reorder level: LOW
 */
export function stockAlertLevel(i: {
  qty: DecimalInput;
  minLevel: DecimalInput | null;
  /** Setting `inventory.outSoonFraction`: 0.5 means "out soon" at half the reorder level. */
  outSoonFraction: DecimalInput;
}): StockAlertLevel | null {
  if (i.minLevel === null) return null;
  const qty = dec(i.qty);
  const min = dec(i.minLevel);
  if (qty.lte(0)) return qty.lte(min) ? 'OUT' : null;
  if (qty.gt(min)) return null;
  return qty.lte(min.times(dec(i.outSoonFraction))) ? 'OUT_SOON' : 'LOW';
}

/** Average value of a sale, to the kobo (rounded half up). Nothing when there were no sales. */
export function averageSale(revenue: DecimalInput, sales: number): string | null {
  if (sales <= 0) return null;
  return toMoneyString(round2(dec(revenue).div(sales)));
}

/** The last `n` business days ending today, oldest first: the x axis of the sales trend. */
export function trendDays(today: BusinessDate, n: number): BusinessDate[] {
  return Array.from({ length: n }, (_, i) => addBusinessDays(today, i - (n - 1)));
}

/**
 * The scale of a bullet chart: 0 to one and a half times the target (so 20% sits two thirds along), stretched when the value
 * is bigger so the bar never leaves its box. Percentages are positions along the track, for drawing only.
 */
export function bulletScale(i: { value: number; target: number }): {
  max: number;
  valuePct: number;
  targetPct: number;
} {
  const base = i.target > 0 ? i.target * 1.5 : Math.max(i.value, 1) * 1.5;
  const max = i.value > base ? Math.ceil((i.value * 1.1) / 5) * 5 : base;
  const clamp = (v: number) => Math.min(100, Math.max(0, v));
  return {
    max,
    valuePct: clamp((i.value / max) * 100),
    targetPct: i.target > 0 ? clamp((i.target / max) * 100) : 0,
  };
}

/** Part over whole as a whole percentage between 0 and 100; nothing when there is no whole. */
export function progressPct(part: DecimalInput, whole: DecimalInput): number | null {
  const w = dec(whole);
  if (w.lte(0)) return null;
  const v = dec(part).div(w).times(100).toDecimalPlaces(0).toNumber();
  return Math.min(100, Math.max(0, v));
}
