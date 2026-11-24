import {
  type BusinessDate,
  type FarmSizeUom,
  ErrorCode,
  animalDose,
  areaInHectares,
  convertDose,
  cropDose,
  lastDoseDate,
} from '@gdas/shared';
import { AppError } from '../common/app-error';

/** What a protocol says about dose, as plain strings and numbers (Decimals already turned into strings). */
export interface DoseProtocol {
  dosePerKnapsack: string | null;
  dosePerKnapsackUom: string | null;
  knapsackLitres: string | null;
  sprayVolumeLitresPerHa: string | null;
  dosePerHa: string | null;
  dosePerHaUom: string | null;
  dosePerKgBw: string | null;
  dosePerKgBwUom: string | null;
  dosePerHead: string | null;
  dosePerHeadUom: string | null;
  durationDays: number | null;
  roundsRecommended: number | null;
  withdrawalDaysMeat: number | null;
  withdrawalDaysMilk: number | null;
  withdrawalDaysEggs: number | null;
}

export interface DoseDefaults {
  knapsackLitres: number;
  sprayVolumeLPerHa: number;
}

export type DoseRequest =
  | {
      crop: {
        size: string;
        uom: FarmSizeUom;
        plotSizeM2?: string | undefined;
        rounds?: number | undefined;
      };
    }
  | {
      animal: {
        count: number;
        avgWeightKg?: string | undefined;
        durationDays?: number | undefined;
        lastDoseDate?: BusinessDate | undefined;
      };
    };

/** A unit mismatch is a mistake in the protocol, so it is reported as a clear 400 rather than a crash. */
export function toBase(uom: string, baseUom: string): string {
  try {
    return convertDose(1, uom, baseUom).toString();
  } catch {
    throw new AppError(
      ErrorCode.VALIDATION_FAILED,
      `A dose in ${uom} cannot be worked out for a product sold in ${baseUom}. Check the protocol's units.`,
    );
  }
}

/** Every dose unit a protocol uses must be convertible to the product's own unit. Throws the clear 400 when not. */
export function assertUnitsFit(p: Partial<DoseProtocol>, baseUom: string): void {
  for (const u of [p.dosePerKnapsackUom, p.dosePerHaUom, p.dosePerKgBwUom, p.dosePerHeadUom])
    if (u) toBase(u, baseUom);
}

export interface DosePreview {
  kind: 'CROP' | 'ANIMAL';
  /** The assumptions made, so the screen can say "15 L knapsack assumed". */
  assumed: {
    knapsackLitres?: string;
    sprayVolumeLPerHa?: string;
    rounds?: number;
    durationDays?: number;
  };
  areaHa?: string;
  knapsacksPerApplication?: number | null;
  waterLitresPerApplication?: string | null;
  qtyPerApplicationBase?: string;
  perDayBase?: string;
  totalQtyBase: string;
  packsToBuy: number;
  baseUom: string;
  unitsPerPack: string;
  /** Animal only: the first day products from treated animals may be sold, per product. */
  earliestSaleDates?: {
    meat: BusinessDate | null;
    milk: BusinessDate | null;
    eggs: BusinessDate | null;
  };
}

/**
 * Turns a protocol and a farm or a group of animals into quantities and packs, using the exact calculations in
 * `packages/shared/src/calc/advisory.ts`. Pure: the caller fetches the protocol, the product's unit and pack, and the defaults.
 */
export function computeDose(
  p: DoseProtocol,
  product: { baseUom: string; unitsPerPack: string },
  req: DoseRequest,
  defaults: DoseDefaults,
  today: BusinessDate,
): DosePreview {
  try {
    if ('crop' in req) {
      const c = req.crop;
      const knapsackLitres = p.knapsackLitres ?? String(defaults.knapsackLitres);
      const spray = p.sprayVolumeLitresPerHa ?? String(defaults.sprayVolumeLPerHa);
      const rounds = c.rounds ?? p.roundsRecommended ?? 1;
      const useKnapsack = p.dosePerKnapsack !== null;
      const areaHa = areaInHectares(c.size, c.uom, c.plotSizeM2 ?? null);
      const doseUom = useKnapsack ? p.dosePerKnapsackUom : p.dosePerHaUom;
      const r = cropDose({
        areaHa,
        dosePerKnapsack: p.dosePerKnapsack,
        knapsackLitres,
        sprayVolumeLPerHa: spray,
        dosePerHa: p.dosePerHa,
        rounds,
        unitsPerPack: product.unitsPerPack,
        doseToBase: doseUom ? toBase(doseUom, product.baseUom) : 1,
      });
      return {
        kind: 'CROP',
        assumed: {
          ...(p.knapsackLitres === null ? { knapsackLitres } : {}),
          ...(p.sprayVolumeLitresPerHa === null ? { sprayVolumeLPerHa: spray } : {}),
          rounds,
        },
        areaHa: areaHa.toString(),
        knapsacksPerApplication: r.knapsacksPerApplication,
        waterLitresPerApplication: r.waterLitresPerApplication,
        qtyPerApplicationBase: r.qtyPerApplicationBase,
        totalQtyBase: r.totalQtyBase,
        packsToBuy: r.packsToBuy,
        baseUom: product.baseUom,
        unitsPerPack: product.unitsPerPack,
      };
    }
    const a = req.animal;
    const duration = a.durationDays ?? p.durationDays ?? 1;
    const useKg = p.dosePerKgBw !== null;
    const doseUom = useKg ? p.dosePerKgBwUom : p.dosePerHeadUom;
    const last = a.lastDoseDate ?? lastDoseDate(today, duration);
    const base = {
      animalCount: a.count,
      avgWeightKg: a.avgWeightKg ?? null,
      dosePerKgBw: p.dosePerKgBw,
      dosePerHead: p.dosePerHead,
      durationDays: duration,
      unitsPerPack: product.unitsPerPack,
      doseToBase: doseUom ? toBase(doseUom, product.baseUom) : 1,
      lastDoseDate: last,
    };
    const r = animalDose({ ...base, withdrawalDays: p.withdrawalDaysMeat });
    const sale = (days: number | null) =>
      days === null ? null : animalDose({ ...base, withdrawalDays: days }).earliestSaleDate;
    return {
      kind: 'ANIMAL',
      assumed: { durationDays: duration },
      perDayBase: r.perDayBase,
      totalQtyBase: r.totalQtyBase,
      packsToBuy: r.packsToBuy,
      baseUom: product.baseUom,
      unitsPerPack: product.unitsPerPack,
      earliestSaleDates: {
        meat: r.earliestSaleDate,
        milk: sale(p.withdrawalDaysMilk),
        eggs: sale(p.withdrawalDaysEggs),
      },
    };
  } catch (e) {
    if (e instanceof RangeError) throw new AppError(ErrorCode.VALIDATION_FAILED, e.message);
    throw e;
  }
}
