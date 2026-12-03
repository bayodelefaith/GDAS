import { formatBusinessDate } from '@gdas/shared';

/** The parts of a stored line that the printed words are made from (the `doseSnapshot` of a prescription line). */
export interface LineSnapshot {
  protocol: {
    dosePerKnapsack: string | null;
    dosePerKnapsackUom: string | null;
    knapsackLitres: string | null;
    dosePerHa: string | null;
    dosePerHaUom: string | null;
    dosePerKgBw: string | null;
    dosePerKgBwUom: string | null;
    dosePerHead: string | null;
    dosePerHeadUom: string | null;
    route: string | null;
    intervalDays: number | null;
    phiDays: number | null;
    reiHours: number | null;
    method: string | null;
    ppe: string | null;
    warnings: string | null;
  };
  product: { name: string; baseUom: string };
  pack: { name: string; unitsPerPack: string } | null;
  dose: {
    kind: 'CROP' | 'ANIMAL';
    assumed?: { knapsackLitres?: string; durationDays?: number };
    knapsacksPerApplication?: number | null;
    qtyPerApplicationBase?: string;
    perDayBase?: string;
    totalQtyBase: string;
    earliestSaleDates?: { meat: string | null; milk: string | null; eggs: string | null };
  };
}

/** "30.000" reads as "30", "0.100" as "0.1". */
export const plainNumber = (v: string | number): string =>
  String(v).includes('.') ? String(v).replace(/\.?0+$/, '') : String(v);

/** Said wherever the knowledge base has no value, as on the option cards (docs/07 §3.2). */
export const NOT_SET = 'Not set in the knowledge base';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const unit = (u: string | null) => (u ?? '').toLowerCase();

/**
 * The plain-English dose, schedule and safety lines for one prescribed product, in the order a farmer needs them. Built only from
 * the snapshot, so a prescription prints the same words years later whatever happens to the knowledge base.
 */
export function describeLine(s: LineSnapshot, rounds: number, packsToBuy: number): string[] {
  const p = s.protocol;
  const out: string[] = [];
  const base = s.product.baseUom.toLowerCase();
  if (s.dose.kind === 'CROP') {
    if (p.dosePerKnapsack !== null) {
      const litres = s.dose.assumed?.knapsackLitres ?? p.knapsackLitres;
      out.push(
        `Mix ${plainNumber(p.dosePerKnapsack)} ${unit(p.dosePerKnapsackUom)} in each ${litres ? `${plainNumber(litres)} litre ` : ''}knapsack.`,
      );
      if (s.dose.knapsacksPerApplication)
        out.push(
          `${plural(s.dose.knapsacksPerApplication, 'knapsack')} for each application: ${plainNumber(s.dose.qtyPerApplicationBase ?? '0')} ${base}.`,
        );
    } else if (p.dosePerHa !== null) {
      out.push(
        `${plainNumber(p.dosePerHa)} ${unit(p.dosePerHaUom)} per hectare: ${plainNumber(s.dose.qtyPerApplicationBase ?? '0')} ${base} for each application.`,
      );
    }
    out.push(
      rounds === 1
        ? 'Apply once.'
        : `Apply ${rounds} times${p.intervalDays ? `, ${plural(p.intervalDays, 'day')} apart` : ''}.`,
    );
  } else {
    if (p.dosePerKgBw !== null)
      out.push(
        `${plainNumber(p.dosePerKgBw)} ${unit(p.dosePerKgBwUom)} for every kilogram of body weight.`,
      );
    else if (p.dosePerHead !== null)
      out.push(`${plainNumber(p.dosePerHead)} ${unit(p.dosePerHeadUom)} for each animal.`);
    if (p.route) out.push(`Give it ${p.route}.`);
    const days = s.dose.assumed?.durationDays ?? 1;
    out.push(`${plainNumber(s.dose.perDayBase ?? '0')} ${base} a day, for ${plural(days, 'day')}.`);
    if (p.intervalDays) out.push(`Repeat after ${plural(p.intervalDays, 'day')} if needed.`);
  }
  const packName = s.pack?.name ?? s.product.baseUom;
  out.push(`Total ${plainNumber(s.dose.totalQtyBase)} ${base}: buy ${packsToBuy} × ${packName}.`);
  if (p.method) out.push(p.method);
  // A missing waiting period is said out loud, never left out: the farmer must not read silence as "no wait".
  if (p.phiDays !== null)
    out.push(`Do not harvest within ${plural(p.phiDays, 'day')} of the last spray.`);
  else if (s.dose.kind === 'CROP') out.push(`Days to wait before harvest: ${NOT_SET}.`);
  if (p.reiHours !== null)
    out.push(`Keep people out of the field for ${plural(p.reiHours, 'hour')} after spraying.`);
  const sale = s.dose.earliestSaleDates;
  if (sale?.meat)
    out.push(`Do not sell or slaughter for meat before ${formatBusinessDate(sale.meat)}.`);
  else if (sale) out.push(`Meat withdrawal period: ${NOT_SET}.`);
  if (sale?.milk) out.push(`Do not sell the milk before ${formatBusinessDate(sale.milk)}.`);
  else if (sale) out.push(`Milk withdrawal period: ${NOT_SET}.`);
  if (sale?.eggs) out.push(`Do not sell the eggs before ${formatBusinessDate(sale.eggs)}.`);
  else if (sale) out.push(`Egg withdrawal period: ${NOT_SET}.`);
  if (p.ppe) out.push(`Wear: ${p.ppe}.`.replace(/\.\.$/, '.'));
  if (p.warnings) out.push(p.warnings);
  return out;
}
