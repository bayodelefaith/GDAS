import { describe, expect, it } from 'vitest';
import { type LineSnapshot, describeLine, plainNumber } from './prescription-text';

const crop = (over: Partial<LineSnapshot['protocol']> = {}): LineSnapshot => ({
  protocol: {
    dosePerKnapsack: '30.000',
    dosePerKnapsackUom: 'ML',
    knapsackLitres: null,
    dosePerHa: null,
    dosePerHaUom: null,
    dosePerKgBw: null,
    dosePerKgBwUom: null,
    dosePerHead: null,
    dosePerHeadUom: null,
    route: null,
    intervalDays: 7,
    phiDays: 14,
    reiHours: 12,
    method: 'Spray in the evening',
    ppe: 'gloves and mask',
    warnings: null,
    ...over,
  },
  product: { name: 'Spray A', baseUom: 'ML' },
  pack: { name: '250 ml', unitsPerPack: '250' },
  dose: {
    kind: 'CROP',
    assumed: { knapsackLitres: '15' },
    knapsacksPerApplication: 10,
    qtyPerApplicationBase: '300.000',
    totalQtyBase: '900.000',
  },
});

describe('prescription wording', () => {
  it('writes the crop dose, schedule, packs and safety lines in plain English (D-C1)', () => {
    expect(describeLine(crop(), 3, 4)).toEqual([
      'Mix 30 ml in each 15 litre knapsack.',
      '10 knapsacks for each application: 300 ml.',
      'Apply 3 times, 7 days apart.',
      'Total 900 ml: buy 4 × 250 ml.',
      'Spray in the evening',
      'Do not harvest within 14 days of the last spray.',
      'Keep people out of the field for 12 hours after spraying.',
      'Wear: gloves and mask.',
    ]);
  });

  it('says "once", uses singular units, and leaves out what the protocol does not say', () => {
    const lines = describeLine(
      crop({ intervalDays: null, phiDays: 1, reiHours: 1, method: null, ppe: null }),
      1,
      1,
    );
    expect(lines).toContain('Apply once.');
    expect(lines).toContain('Do not harvest within 1 day of the last spray.');
    expect(lines).toContain('Keep people out of the field for 1 hour after spraying.');
    expect(lines.some((l) => l.startsWith('Wear'))).toBe(false);
  });

  it('a dose per hectare', () => {
    const s = crop({
      dosePerKnapsack: null,
      dosePerKnapsackUom: null,
      dosePerHa: '500',
      dosePerHaUom: 'G',
    });
    s.dose = { kind: 'CROP', qtyPerApplicationBase: '250.000', totalQtyBase: '750.000' };
    s.product.baseUom = 'G';
    expect(describeLine(s, 3, 8).slice(0, 2)).toEqual([
      '500 g per hectare: 250 g for each application.',
      'Apply 3 times, 7 days apart.',
    ]);
  });

  it('animals: dose by body weight, route, course and the earliest sale dates (D-A1)', () => {
    const s: LineSnapshot = {
      protocol: {
        ...crop().protocol,
        dosePerKnapsack: null,
        dosePerKnapsackUom: null,
        dosePerKgBw: '0.100',
        dosePerKgBwUom: 'ML',
        route: 'by mouth',
        intervalDays: 21,
        phiDays: null,
        reiHours: null,
        method: null,
        ppe: null,
      },
      product: { name: 'Drench', baseUom: 'ML' },
      pack: { name: '50 ml', unitsPerPack: '50' },
      dose: {
        kind: 'ANIMAL',
        assumed: { durationDays: 1 },
        perDayBase: '80.000',
        totalQtyBase: '80.000',
        earliestSaleDates: { meat: '2026-12-29', milk: '2026-12-05', eggs: null },
      },
    };
    expect(describeLine(s, 1, 2)).toEqual([
      '0.1 ml for every kilogram of body weight.',
      'Give it by mouth.',
      '80 ml a day, for 1 day.',
      'Repeat after 21 days if needed.',
      'Total 80 ml: buy 2 × 50 ml.',
      'Do not sell or slaughter for meat before 29 Dec 2026.',
      'Do not sell the milk before 5 Dec 2026.',
      'Egg withdrawal period: Not set in the knowledge base.',
    ]);
  });

  it('names a missing days-before-harvest or withdrawal period instead of leaving it out (14-C2)', () => {
    const cropLines = describeLine(crop({ phiDays: null }), 1, 1);
    expect(cropLines).toContain('Days to wait before harvest: Not set in the knowledge base.');
    expect(cropLines.some((l) => l.startsWith('Do not harvest'))).toBe(false);

    const animal: LineSnapshot = {
      protocol: {
        ...crop().protocol,
        dosePerKnapsack: null,
        dosePerHead: '2',
        phiDays: null,
        reiHours: null,
        dosePerHeadUom: 'ML',
      },
      product: { name: 'Drench', baseUom: 'ML' },
      pack: null,
      dose: {
        kind: 'ANIMAL',
        perDayBase: '2',
        totalQtyBase: '2',
        earliestSaleDates: { meat: null, milk: null, eggs: null },
      },
    };
    const lines = describeLine(animal, 1, 1);
    expect(lines).toContain('Meat withdrawal period: Not set in the knowledge base.');
    expect(lines).toContain('Milk withdrawal period: Not set in the knowledge base.');
    expect(lines).toContain('Egg withdrawal period: Not set in the knowledge base.');
    // Crop wording never appears on an animal prescription.
    expect(lines.some((l) => l.includes('harvest'))).toBe(false);
  });

  it('plainNumber drops trailing zeros only after a decimal point', () => {
    expect([
      plainNumber('30.000'),
      plainNumber('0.100'),
      plainNumber('100'),
      plainNumber(7),
    ]).toEqual(['30', '0.1', '100', '7']);
  });
});
