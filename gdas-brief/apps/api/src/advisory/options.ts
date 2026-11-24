import {
  type BusinessDate,
  type Moa,
  type StockStatus,
  type Warning,
  buildWarnings,
  dec,
  rankOptions,
  rotationConflict,
  stockStatus,
} from '@gdas/shared';
import {
  type DoseDefaults,
  type DosePreview,
  type DoseProtocol,
  type DoseRequest,
  computeDose,
} from './dose';

/**
 * Turns the protocols for a confirmed problem into ranked options (docs/05 §11.4). No I/O: the service fetches the protocols,
 * stock, prices and history and hands them in, so every rule here is tested with plain objects.
 */

export interface OptionProtocol extends DoseProtocol {
  id: string;
  efficacyRating: number;
  isFirstLine: boolean;
  /** Names the consultation's stage (or animal class), rather than applying to any. */
  stageSpecific: boolean;
  phiDays: number | null;
  reiHours: number | null;
  intervalDays: number | null;
  maxApplicationsPerSeason: number | null;
  route: string | null;
  method: string | null;
  ppe: string | null;
  warnings: string | null;
  notes: string | null;
  sourceRef: string | null;
  nextReviewDue: BusinessDate | null;
  version: number;
  isDemo: boolean;
}

export interface OptionInput {
  protocol: OptionProtocol;
  product: { id: string; name: string; sku: string; baseUom: string; isRestricted: boolean };
  pack: { id: string; name: string; unitsPerPack: string } | null;
  /** Selling price of one pack, or null when none is set. */
  packPrice: string | null;
  /** On hand at the consultation's place, in the product's base unit. */
  onHand: string;
  otherLocations: { locationId: string; name: string; qtyOnHand: string }[];
  /** Expiry of the batch that would be sold first at this place. */
  fefoExpiry: BusinessDate | null;
  moa: Moa[];
  /** What this customer (or crop cycle) has already had: for the rotation and maximum-applications rules. */
  prior: { used: (Moa & { on: BusinessDate })[]; applicationsSoFar: number };
  substitutes: { productId: string; name: string; qtyOnHand: string; baseUom: string }[];
}

export interface OptionContext {
  today: BusinessDate;
  request: DoseRequest;
  defaults: DoseDefaults;
  rotationWindowDays: number;
  plannedHarvestDate: BusinessDate | null;
}

export interface Option {
  protocolId: string;
  protocolVersion: number;
  isDemo: boolean;
  productId: string;
  productName: string;
  productSku: string;
  packId: string | null;
  packName: string | null;
  efficacyRating: number;
  isFirstLine: boolean;
  stageSpecific: boolean;
  dose: DosePreview;
  stock: {
    status: StockStatus;
    onHand: string;
    baseUom: string;
    otherLocations: OptionInput['otherLocations'];
  };
  substitutes: OptionInput['substitutes'];
  /** Packs to buy times the pack's selling price; null when no price is set. */
  packPrice: string | null;
  treatmentPrice: string | null;
  warnings: Warning[];
  safety: {
    phiDays: number | null;
    reiHours: number | null;
    intervalDays: number | null;
    maxApplicationsPerSeason: number | null;
    route: string | null;
    method: string | null;
    ppe: string | null;
    warnings: string | null;
    notes: string | null;
    sourceRef: string | null;
  };
  rank: number;
}

const latest = (dates: (BusinessDate | null)[]): BusinessDate | null => {
  const real = dates.filter((d): d is BusinessDate => d !== null);
  return real.length ? real.reduce((a, b) => (a > b ? a : b)) : null;
};

/** One option from one protocol's facts. Throws what `computeDose` throws when the dose cannot be worked out. */
export function buildOption(i: OptionInput, c: OptionContext): Omit<Option, 'rank'> {
  const pack = i.pack ?? { id: null, name: null, unitsPerPack: '1' };
  const dose = computeDose(
    i.protocol,
    { baseUom: i.product.baseUom, unitsPerPack: pack.unitsPerPack },
    c.request,
    c.defaults,
    c.today,
  );
  const status = stockStatus(i.onHand, dose.totalQtyBase);
  const rotation = i.moa.some((m) =>
    rotationConflict(m, i.prior.used, c.today, c.rotationWindowDays),
  );
  const earliestSale = dose.earliestSaleDates
    ? latest([
        dose.earliestSaleDates.meat,
        dose.earliestSaleDates.milk,
        dose.earliestSaleDates.eggs,
      ])
    : null;
  const warnings = buildWarnings({
    today: c.today,
    stock: status,
    phiDays: i.protocol.phiDays,
    plannedHarvestDate: c.plannedHarvestDate,
    applicationsSoFar: i.prior.applicationsSoFar,
    maxApplicationsPerSeason: i.protocol.maxApplicationsPerSeason,
    rotationConflict: rotation,
    earliestSaleDate: earliestSale,
    isRestricted: i.product.isRestricted,
    fefoExpiry: i.fefoExpiry,
    nextReviewDue: i.protocol.nextReviewDue,
  });
  const p = i.protocol;
  return {
    protocolId: p.id,
    protocolVersion: p.version,
    isDemo: p.isDemo,
    productId: i.product.id,
    productName: i.product.name,
    productSku: i.product.sku,
    packId: pack.id,
    packName: pack.name,
    efficacyRating: p.efficacyRating,
    isFirstLine: p.isFirstLine,
    stageSpecific: p.stageSpecific,
    dose,
    stock: {
      status,
      onHand: i.onHand,
      baseUom: i.product.baseUom,
      otherLocations: i.otherLocations,
    },
    substitutes: i.substitutes,
    packPrice: i.packPrice,
    treatmentPrice:
      i.packPrice === null ? null : dec(i.packPrice).times(dose.packsToBuy).toFixed(2),
    warnings,
    safety: {
      phiDays: p.phiDays,
      reiHours: p.reiHours,
      intervalDays: p.intervalDays,
      maxApplicationsPerSeason: p.maxApplicationsPerSeason,
      route: p.route,
      method: p.method,
      ppe: p.ppe,
      warnings: p.warnings,
      notes: p.notes,
      sourceRef: p.sourceRef,
    },
  };
}

/** Builds every option, skips the ones whose dose cannot be worked out (saying why), and ranks the rest. */
export function buildOptions(
  inputs: readonly OptionInput[],
  c: OptionContext,
  onError: (i: OptionInput, e: unknown) => string,
): { options: Option[]; skipped: { protocolId: string; productName: string; reason: string }[] } {
  const built: (Omit<Option, 'rank'> & { rotation: boolean })[] = [];
  const skipped: { protocolId: string; productName: string; reason: string }[] = [];
  for (const i of inputs) {
    try {
      const o = buildOption(i, c);
      built.push({ ...o, rotation: o.warnings.some((w) => w.code === 'ROTATION_SAME_MOA') });
    } catch (e) {
      skipped.push({
        protocolId: i.protocol.id,
        productName: i.product.name,
        reason: onError(i, e),
      });
    }
  }
  const ranked = rankOptions(
    built.map((o) => ({
      ...o,
      stockStatus: o.stock.status,
      rotationConflict: o.rotation,
      costPerTreatment: o.treatmentPrice,
      productName: o.productName,
    })),
  );
  return {
    options: ranked.map(
      (
        { rotation: _r, stockStatus: _s, rotationConflict: _c, costPerTreatment: _p, ...o },
        idx,
      ) => ({ ...o, rank: idx + 1 }),
    ),
    skipped,
  };
}
