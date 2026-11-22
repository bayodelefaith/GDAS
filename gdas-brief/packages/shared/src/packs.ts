import { dec, type DecimalInput } from './money';

export interface PackInfo {
  name: string;
  unitsPerPack: DecimalInput;
}

/**
 * Friendly stock text from a base-unit quantity, e.g. 6004 ml with a 6000 ml carton and a 250 ml bottle
 * -> "1 carton + 4 ml". Largest packs first; the remainder is shown in base units.
 * Only whole packs are used, so the result always adds back up to the quantity exactly.
 */
export function packBreakdown(
  qtyBase: DecimalInput,
  packs: readonly PackInfo[],
  baseUomLabel: string,
): string {
  let remaining = dec(qtyBase);
  if (remaining.lte(0)) return `0 ${baseUomLabel}`;
  const sorted = [...packs]
    .filter((p) => dec(p.unitsPerPack).gt(1))
    .sort((a, b) => dec(b.unitsPerPack).comparedTo(dec(a.unitsPerPack)));
  const parts: string[] = [];
  for (const p of sorted) {
    const size = dec(p.unitsPerPack);
    const whole = remaining.div(size).floor();
    if (whole.gt(0)) {
      parts.push(`${whole.toFixed(0)} ${plural(p.name, whole.toNumber())}`);
      remaining = remaining.minus(whole.times(size));
    }
  }
  if (remaining.gt(0) || parts.length === 0)
    parts.push(`${remaining.toDecimalPlaces(3).toString()} ${baseUomLabel}`);
  return parts.join(' + ');
}

const plural = (name: string, n: number) => (n === 1 || /s$/i.test(name) ? name : `${name}s`);
