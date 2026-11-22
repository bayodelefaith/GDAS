import Decimal from 'decimal.js';

/**
 * Exact money and quantity arithmetic (CLAUDE.md rule 3).
 * Never use JavaScript floating point for money. Decimals travel as strings in JSON.
 * Precision: money Decimal(18,2), unit cost Decimal(18,4), quantity Decimal(18,3).
 */
export const MoneyDecimal = Decimal.clone({
  precision: 40,
  rounding: Decimal.ROUND_HALF_UP,
  toExpNeg: -40,
  toExpPos: 40,
});
export type MoneyDecimal = InstanceType<typeof MoneyDecimal>;

export type DecimalInput = string | number | bigint | Decimal | MoneyDecimal;

/**
 * Converts to a Decimal. Non-integer JS numbers are rejected on purpose: they have already lost
 * precision. Pass strings (as the API does) or Decimals.
 */
export function dec(value: DecimalInput): MoneyDecimal {
  if (typeof value === 'number' && !Number.isInteger(value)) {
    throw new TypeError(
      `Refusing non-integer number ${value} as a decimal; pass a string such as "${value}"`,
    );
  }
  const d = new MoneyDecimal(typeof value === 'bigint' ? value.toString() : (value as never));
  if (!d.isFinite()) throw new TypeError('Decimal value must be finite');
  return d;
}

export const ZERO = dec(0);

export const round2 = (v: DecimalInput): MoneyDecimal => dec(v).toDecimalPlaces(2);
export const round3 = (v: DecimalInput): MoneyDecimal => dec(v).toDecimalPlaces(3);
export const round4 = (v: DecimalInput): MoneyDecimal => dec(v).toDecimalPlaces(4);

/** Serialises to a plain, non-exponential string with a fixed number of decimal places. */
export const toMoneyString = (v: DecimalInput): string => round2(v).toFixed(2);
export const toUnitCostString = (v: DecimalInput): string => round4(v).toFixed(4);
export const toQtyString = (v: DecimalInput): string => round3(v).toFixed(3);

/** Sum of already-rounded line amounts (document total = sum of rounded lines, rules §1). */
export function sumMoney(values: readonly DecimalInput[]): MoneyDecimal {
  return values.reduce<MoneyDecimal>((acc, v) => acc.plus(round2(v)), ZERO);
}

/**
 * Splits `total` across `weights` so the shares sum exactly to `total` (rules §1):
 * every share but the last is rounded half-up to 2 dp, the last takes the remainder.
 */
export function allocate(total: DecimalInput, weights: readonly DecimalInput[]): MoneyDecimal[] {
  if (weights.length === 0) return [];
  const t = round2(total);
  const ws = weights.map(dec);
  const sum = ws.reduce<MoneyDecimal>((a, w) => a.plus(w), ZERO);
  if (sum.lte(0)) throw new RangeError('Allocation weights must sum to more than zero');
  const shares: MoneyDecimal[] = [];
  let allocated = ZERO;
  ws.forEach((w, i) => {
    if (i === ws.length - 1) {
      shares.push(t.minus(allocated));
    } else {
      const share = round2(t.times(w).div(sum));
      shares.push(share);
      allocated = allocated.plus(share);
    }
  });
  return shares;
}

/** Nigerian Naira display: ₦1,234,567.89. Negative amounts: -₦1,234.50. */
export function formatNaira(v: DecimalInput): string {
  const d = round2(v);
  const [whole = '0', frac = '00'] = d.abs().toFixed(2).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${d.isNegative() && !d.isZero() ? '-' : ''}₦${grouped}.${frac}`;
}
