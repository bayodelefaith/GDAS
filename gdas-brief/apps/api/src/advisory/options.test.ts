import { describe, expect, it } from 'vitest';
import { type OptionContext, type OptionInput, type OptionProtocol, buildOptions } from './options';

const protocol = (over: Partial<OptionProtocol> = {}): OptionProtocol => ({
  id: 'p1',
  efficacyRating: 4,
  isFirstLine: false,
  stageSpecific: false,
  dosePerKnapsack: '30',
  dosePerKnapsackUom: 'ML',
  knapsackLitres: '15',
  sprayVolumeLitresPerHa: '300',
  dosePerHa: null,
  dosePerHaUom: null,
  dosePerKgBw: null,
  dosePerKgBwUom: null,
  dosePerHead: null,
  dosePerHeadUom: null,
  durationDays: null,
  roundsRecommended: 3,
  withdrawalDaysMeat: null,
  withdrawalDaysMilk: null,
  withdrawalDaysEggs: null,
  phiDays: null,
  reiHours: null,
  intervalDays: 7,
  maxApplicationsPerSeason: null,
  route: null,
  method: null,
  ppe: null,
  warnings: null,
  notes: null,
  sourceRef: 'label',
  nextReviewDue: '2027-06-01',
  version: 1,
  isDemo: false,
  ...over,
});
const input = (over: Partial<OptionInput> & { id?: string; name?: string } = {}): OptionInput => {
  const { id = 'p1', name = 'Spray A', ...rest } = over;
  return {
    protocol: protocol({ id }),
    product: { id: `prod-${id}`, name, sku: `SKU-${id}`, baseUom: 'ML', isRestricted: false },
    pack: { id: `pack-${id}`, name: 'bottle', unitsPerPack: '250' },
    packPrice: '3600.00',
    onHand: '5000',
    otherLocations: [],
    fefoExpiry: null,
    moa: [],
    prior: { used: [], applicationsSoFar: 0 },
    substitutes: [],
    ...rest,
  };
};
const ctx: OptionContext = {
  today: '2026-12-01',
  request: { crop: { size: '0.5', uom: 'HA' } },
  defaults: { knapsackLitres: 15, sprayVolumeLPerHa: 300 },
  rotationWindowDays: 21,
  plannedHarvestDate: null,
};
const names = (r: ReturnType<typeof buildOptions>) => r.options.map((o) => o.productName);
const noop = () => 'x';

describe('building options', () => {
  it('works out the dose, packs and price (D-C1: 10 knapsacks, 900 ml, 4 bottles)', () => {
    const [o] = buildOptions([input()], ctx, noop).options;
    expect(o).toMatchObject({
      rank: 1,
      dose: { knapsacksPerApplication: 10, totalQtyBase: '900.000', packsToBuy: 4 },
      packPrice: '3600.00',
      treatmentPrice: '14400.00',
      stock: { status: 'FULL' },
    });
    expect(o!.warnings).toEqual([]);
  });

  it('ranks by stock first, then first line, efficacy, stage, price, name (§11.4)', () => {
    const r = buildOptions(
      [
        input({ id: 'a', name: 'Out of stock', onHand: '0' }),
        input({ id: 'b', name: 'Partial', onHand: '400' }),
        input({ id: 'c', name: 'Cheap', packPrice: '1000.00' }),
        input({ id: 'd', name: 'Dear', packPrice: '5000.00' }),
        {
          ...input({ id: 'e', name: 'First line' }),
          protocol: protocol({ id: 'e', isFirstLine: true }),
        },
        {
          ...input({ id: 'f', name: 'Strong' }),
          protocol: protocol({ id: 'f', efficacyRating: 5 }),
        },
      ],
      ctx,
      noop,
    );
    expect(names(r)).toEqual(['First line', 'Strong', 'Cheap', 'Dear', 'Partial', 'Out of stock']);
    expect(r.options.map((o) => o.rank)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('puts a rotation conflict after one without, and says so as a warning', () => {
    const r = buildOptions(
      [
        {
          ...input({ id: 'a', name: 'Same group' }),
          protocol: protocol({ id: 'a', isFirstLine: true }),
          moa: [{ scheme: 'IRAC', group: '3A' }],
          prior: {
            used: [{ scheme: 'IRAC', group: '3A', on: '2026-11-20' }],
            applicationsSoFar: 0,
          },
        },
        input({ id: 'b', name: 'Different' }),
      ],
      ctx,
      noop,
    );
    expect(names(r)).toEqual(['Different', 'Same group']);
    expect(r.options[1]!.warnings.map((w) => w.code)).toContain('ROTATION_SAME_MOA');
  });

  it('does not treat an unknown group, or a use outside the window, as a conflict', () => {
    const used = [{ scheme: 'IRAC', group: '3A', on: '2026-10-01' }];
    const r = buildOptions(
      [
        {
          ...input({ id: 'a' }),
          moa: [{ scheme: 'IRAC', group: '3A' }],
          prior: { used, applicationsSoFar: 0 },
        },
        {
          ...input({ id: 'b' }),
          moa: [{ scheme: 'IRAC', group: null }],
          prior: {
            used: [{ scheme: 'IRAC', group: null, on: '2026-11-30' }],
            applicationsSoFar: 0,
          },
        },
      ],
      ctx,
      noop,
    );
    for (const o of r.options)
      expect(o.warnings.map((w) => w.code)).not.toContain('ROTATION_SAME_MOA');
  });

  it('warns: pre-harvest, maximum applications, restricted (critical), near expiry, out of stock, review overdue', () => {
    const r = buildOptions(
      [
        {
          ...input({ id: 'a', onHand: '0', fefoExpiry: '2026-12-20' }),
          product: { id: 'x', name: 'Restricted', sku: 'S', baseUom: 'ML', isRestricted: true },
          protocol: protocol({
            id: 'a',
            phiDays: 14,
            maxApplicationsPerSeason: 2,
            nextReviewDue: '2026-01-01',
          }),
          prior: { used: [], applicationsSoFar: 2 },
        },
      ],
      { ...ctx, plannedHarvestDate: '2026-12-10' },
      noop,
    );
    const codes = r.options[0]!.warnings.map((w) => `${w.code}:${w.severity}`);
    expect(codes).toEqual([
      'PHI_CONFLICT:WARNING',
      'MAX_APPLICATIONS:WARNING',
      'RESTRICTED_PRODUCT:CRITICAL',
      'NEAR_EXPIRY:INFO',
      'OUT_OF_STOCK:INFO',
      'PROTOCOL_REVIEW_OVERDUE:INFO',
    ]);
  });

  it('animals: the earliest sale date is the latest of meat, milk and eggs (D-A1: 80 ml, 2 bottles, 29 Dec)', () => {
    const animal = protocol({
      id: 'a',
      dosePerKnapsack: null,
      dosePerKnapsackUom: null,
      knapsackLitres: null,
      sprayVolumeLitresPerHa: null,
      dosePerKgBw: '0.1',
      dosePerKgBwUom: 'ML',
      durationDays: 1,
      withdrawalDaysMeat: 28,
      withdrawalDaysMilk: 3,
    });
    const r = buildOptions(
      [
        {
          ...input({ id: 'a', pack: { id: 'k', name: 'bottle', unitsPerPack: '50' } }),
          protocol: animal,
        },
      ],
      { ...ctx, request: { animal: { count: 20, avgWeightKg: '40', lastDoseDate: '2026-12-01' } } },
      noop,
    );
    const o = r.options[0]!;
    expect(o.dose).toMatchObject({ perDayBase: '80.000', packsToBuy: 2 });
    expect(o.warnings.find((w) => w.code === 'WITHDRAWAL_PERIOD')?.message).toContain(
      '29 Dec 2026',
    );
  });

  it('skips a protocol whose dose cannot be worked out, and says why, without losing the others', () => {
    const perKg = protocol({
      id: 'a',
      dosePerKnapsack: null,
      dosePerKnapsackUom: null,
      dosePerKgBw: '0.1',
      dosePerKgBwUom: 'ML',
    });
    const r = buildOptions(
      [
        { ...input({ id: 'a', name: 'Per kilo' }), protocol: perKg },
        {
          ...input({ id: 'b', name: 'Per head' }),
          protocol: protocol({
            id: 'b',
            dosePerKnapsack: null,
            dosePerKnapsackUom: null,
            dosePerHead: '2',
            dosePerHeadUom: 'ML',
          }),
        },
      ],
      { ...ctx, request: { animal: { count: 5 } } },
      (_i, e) => (e as Error).message,
    );
    expect(names(r)).toEqual(['Per head']);
    expect(r.skipped).toEqual([
      {
        protocolId: 'a',
        productName: 'Per kilo',
        reason: expect.stringMatching(/average weight/i),
      },
    ]);
  });

  it('a product with no price still ranks, after the priced ones, with no price shown', () => {
    const r = buildOptions(
      [input({ id: 'a', name: 'No price', packPrice: null }), input({ id: 'b', name: 'Priced' })],
      ctx,
      noop,
    );
    expect(names(r)).toEqual(['Priced', 'No price']);
    expect(r.options[1]).toMatchObject({ packPrice: null, treatmentPrice: null });
  });
});
