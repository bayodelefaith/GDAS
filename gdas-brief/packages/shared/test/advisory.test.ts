import { describe, expect, it } from 'vitest';
import {
  confirmsRestrictedThemselves,
  animalDose,
  areaInHectares,
  buildWarnings,
  convertDose,
  cropDose,
  doNotMixConflicts,
  lastDoseDate,
  matchProblems,
  maxApplicationsReached,
  nextReviewDue,
  outcomeRates,
  phiConflict,
  rankOptions,
  requiresAcknowledgement,
  reviewOverdue,
  rotationConflict,
  stockStatus,
  suggestedFollowUp,
  type RankableOption,
} from '../src';

/** docs/05 §11. The worked examples there are the first tests; the rest pin the rules around them. */

describe('area conversion', () => {
  it('hectares stay as they are; acres, square metres and plots become hectares', () => {
    expect(areaInHectares('0.5', 'HA').toString()).toBe('0.5');
    expect(areaInHectares('2', 'ACRE').toString()).toBe('0.8093712'); // D-C2: 0.4046856 ha to the acre
    expect(areaInHectares('5000', 'M2').toString()).toBe('0.5');
    expect(areaInHectares('4', 'PLOT', '250').toString()).toBe('0.1'); // four plots of 250 m²
  });

  it('a plot needs a plot size', () => {
    expect(() => areaInHectares('4', 'PLOT')).toThrow(RangeError);
    expect(() => areaInHectares('4', 'PLOT', '0')).toThrow(RangeError);
  });

  it('refuses a size that is not above zero', () => {
    expect(() => areaInHectares('0', 'HA')).toThrow(RangeError);
    expect(() => areaInHectares('-1', 'ACRE')).toThrow(RangeError);
  });
});

describe('dose unit conversion', () => {
  it('converts volume and mass, and leaves the same unit alone', () => {
    expect(convertDose('30', 'ML', 'ML').toString()).toBe('30');
    expect(convertDose('1', 'L', 'ML').toString()).toBe('1000');
    expect(convertDose('250', 'ML', 'L').toString()).toBe('0.25');
    expect(convertDose('2', 'KG', 'G').toString()).toBe('2000');
    expect(convertDose('500', 'G', 'KG').toString()).toBe('0.5');
    expect(convertDose('3', 'BOTTLE', 'BOTTLE').toString()).toBe('3');
  });

  it('refuses to turn a volume into a mass, or a count into either', () => {
    expect(() => convertDose('1', 'ML', 'G')).toThrow(RangeError);
    expect(() => convertDose('1', 'KG', 'L')).toThrow(RangeError);
    expect(() => convertDose('1', 'BOTTLE', 'ML')).toThrow(RangeError);
  });
});

describe('symptom matching (§11.1)', () => {
  const problems = [
    {
      id: 'p1',
      name: 'Leaf spot',
      symptoms: [
        { symptomId: 'a', weight: 3 },
        { symptomId: 'b', weight: 1 },
        { symptomId: 'c', weight: 1 },
      ],
    },
    {
      id: 'p2',
      name: 'Rust',
      symptoms: [
        { symptomId: 'a', weight: 2 },
        { symptomId: 'd', weight: 2 },
      ],
    },
    { id: 'p3', name: 'Blight', symptoms: [{ symptomId: 'x', weight: 5 }] },
  ];

  it('M1: symptoms a(3), b(1), c(1); selecting a and c scores 4 of 5, an 80% match', () => {
    const [top] = matchProblems(['a', 'c'], problems);
    expect(top).toMatchObject({ problemId: 'p1', name: 'Leaf spot', matched: 2, percent: 80 });
    expect(top!.score).toBe('0.8000');
  });

  it('keeps only problems that share at least one symptom with the selection', () => {
    const out = matchProblems(['a'], problems);
    expect(out.map((m) => m.problemId)).toEqual(['p1', 'p2']); // Blight shares nothing
  });

  it('sorts by score, then by how many symptoms matched, then by name', () => {
    const out = matchProblems(
      ['a', 'd'],
      [
        {
          id: 'one',
          name: 'Zeta',
          symptoms: [
            { symptomId: 'a', weight: 1 },
            { symptomId: 'd', weight: 1 },
          ],
        }, // 100%
        { id: 'two', name: 'Alpha', symptoms: [{ symptomId: 'a', weight: 1 }] }, // 100%, one matched
        { id: 'three', name: 'Beta', symptoms: [{ symptomId: 'a', weight: 1 }] }, // 100%, one matched
        {
          id: 'four',
          name: 'Gamma',
          symptoms: [
            { symptomId: 'a', weight: 1 },
            { symptomId: 'q', weight: 1 },
          ],
        }, // 50%
      ],
    );
    expect(out.map((m) => m.problemId)).toEqual(['one', 'two', 'three', 'four']);
  });

  it('returns the top five by default, or as many as asked', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({
      id: `p${i}`,
      name: `Problem ${i}`,
      symptoms: [
        { symptomId: 'a', weight: 1 },
        { symptomId: `z${i}`, weight: i + 1 },
      ],
    }));
    expect(matchProblems(['a'], many)).toHaveLength(5);
    expect(matchProblems(['a'], many, 3)).toHaveLength(3);
  });

  it('nothing selected, or nothing matching, gives nothing', () => {
    expect(matchProblems([], problems)).toEqual([]);
    expect(matchProblems(['nope'], problems)).toEqual([]);
  });

  it('ignores a repeated selection and a problem with no symptoms', () => {
    const out = matchProblems(
      ['a', 'a'],
      [...problems, { id: 'empty', name: 'Empty', symptoms: [] }],
    );
    expect(out[0]!.matched).toBe(1);
    expect(out.some((m) => m.problemId === 'empty')).toBe(false);
  });

  it('rounds the displayed percentage to a whole number', () => {
    const [m] = matchProblems(
      ['a'],
      [
        {
          id: 'x',
          name: 'X',
          symptoms: [
            { symptomId: 'a', weight: 1 },
            { symptomId: 'b', weight: 2 },
          ],
        },
      ],
    );
    expect(m!.score).toBe('0.3333');
    expect(m!.percent).toBe(33);
  });
});

describe('crop dose and quantity (§11.2)', () => {
  it('D-C1: 0.5 ha, 30 ml per 15 L knapsack, 300 L/ha, 3 rounds, bottle of 250 ml: 10 knapsacks, 300 ml, 900 ml, 4 bottles', () => {
    const r = cropDose({
      areaHa: '0.5',
      dosePerKnapsack: '30',
      knapsackLitres: '15',
      sprayVolumeLPerHa: '300',
      rounds: 3,
      unitsPerPack: '250',
    });
    expect(r).toMatchObject({
      waterLitresPerApplication: '150',
      knapsacksPerApplication: 10,
      qtyPerApplicationBase: '300.000',
      totalQtyBase: '900.000',
      packsToBuy: 4,
    });
  });

  it('D-C2: 2 acres, 1 L per ha, 2 rounds, 1 L pack: 0.809 L an application, 1.619 L in all, 2 packs', () => {
    const r = cropDose({
      areaHa: areaInHectares('2', 'ACRE'),
      dosePerHa: '1',
      knapsackLitres: '15',
      sprayVolumeLPerHa: '300',
      rounds: 2,
      unitsPerPack: '1',
    });
    expect(r.qtyPerApplicationBase).toBe('0.809');
    expect(r.totalQtyBase).toBe('1.619');
    expect(r.packsToBuy).toBe(2);
    expect(r.knapsacksPerApplication).toBeNull();
  });

  it('rounds the knapsacks up: a part knapsack is a whole one', () => {
    const r = cropDose({
      areaHa: '0.1',
      dosePerKnapsack: '20',
      knapsackLitres: '15',
      sprayVolumeLPerHa: '300',
      rounds: 1,
      unitsPerPack: '100',
    });
    expect(r.waterLitresPerApplication).toBe('30');
    expect(r.knapsacksPerApplication).toBe(2);
    expect(r.qtyPerApplicationBase).toBe('40.000');
  });

  it('a dose per knapsack wins over a dose per hectare when a protocol has both', () => {
    const r = cropDose({
      areaHa: '1',
      dosePerKnapsack: '10',
      dosePerHa: '9999',
      knapsackLitres: '15',
      sprayVolumeLPerHa: '300',
      rounds: 1,
      unitsPerPack: '1',
    });
    expect(r.knapsacksPerApplication).toBe(20);
    expect(r.qtyPerApplicationBase).toBe('200.000');
  });

  it('converts the dose into the product’s own unit before counting packs', () => {
    // 1 L per ha written as litres, but the product is stocked in millilitres in 500 ml packs.
    const r = cropDose({
      areaHa: '1',
      dosePerHa: '1',
      doseToBase: '1000',
      knapsackLitres: '15',
      sprayVolumeLPerHa: '300',
      rounds: 1,
      unitsPerPack: '500',
    });
    expect(r.qtyPerApplicationBase).toBe('1000.000');
    expect(r.packsToBuy).toBe(2);
  });

  it('buys enough: the pack count comes from the exact total, not the rounded one', () => {
    const r = cropDose({
      areaHa: '0.3333333',
      dosePerHa: '3',
      knapsackLitres: '15',
      sprayVolumeLPerHa: '300',
      rounds: 1,
      unitsPerPack: '1',
    });
    expect(r.totalQtyBase).toBe('1.000'); // 0.9999999 shown as 1.000
    expect(r.packsToBuy).toBe(1);
    const over = cropDose({
      areaHa: '0.3333334',
      dosePerHa: '3',
      knapsackLitres: '15',
      sprayVolumeLPerHa: '300',
      rounds: 1,
      unitsPerPack: '1',
    });
    expect(over.totalQtyBase).toBe('1.000'); // 1.0000002 shown as 1.000, but one pack is not enough
    expect(over.packsToBuy).toBe(2);
  });

  it('needs a dose, an area, rounds and a pack size', () => {
    const ok = {
      areaHa: '1',
      dosePerHa: '1',
      knapsackLitres: '15',
      sprayVolumeLPerHa: '300',
      rounds: 1,
      unitsPerPack: '1',
    };
    expect(() => cropDose({ ...ok, dosePerHa: null })).toThrow(RangeError);
    expect(() => cropDose({ ...ok, areaHa: '0' })).toThrow(RangeError);
    expect(() => cropDose({ ...ok, rounds: 0 })).toThrow(RangeError);
    expect(() => cropDose({ ...ok, unitsPerPack: '0' })).toThrow(RangeError);
    expect(() =>
      cropDose({ ...ok, dosePerHa: null, dosePerKnapsack: '5', knapsackLitres: '0' }),
    ).toThrow(RangeError);
  });
});

describe('animal dose and quantity (§11.3)', () => {
  it('D-A1: 20 pigs of 40 kg at 0.1 ml/kg for one day is 80 ml: 2 bottles of 50 ml; 28 days withdrawal from 1 Dec is 29 Dec', () => {
    const r = animalDose({
      animalCount: 20,
      avgWeightKg: '40',
      dosePerKgBw: '0.1',
      durationDays: 1,
      unitsPerPack: '50',
      lastDoseDate: '2026-12-01',
      withdrawalDays: 28,
    });
    expect(r).toMatchObject({
      perDayBase: '80.000',
      totalQtyBase: '80.000',
      packsToBuy: 2,
      earliestSaleDate: '2026-12-29',
    });
  });

  it('a dose per head, over several days', () => {
    const r = animalDose({
      animalCount: 10,
      dosePerHead: '5',
      durationDays: 3,
      unitsPerPack: '100',
    });
    expect(r).toMatchObject({
      perDayBase: '50.000',
      totalQtyBase: '150.000',
      packsToBuy: 2,
      earliestSaleDate: null,
    });
  });

  it('a dose per kilogram wins over a dose per head when a protocol has both', () => {
    const r = animalDose({
      animalCount: 2,
      avgWeightKg: '10',
      dosePerKgBw: '1',
      dosePerHead: '999',
      unitsPerPack: '1',
    });
    expect(r.perDayBase).toBe('20.000');
  });

  it('one day when no duration is given', () => {
    expect(animalDose({ animalCount: 4, dosePerHead: '2', unitsPerPack: '1' }).totalQtyBase).toBe(
      '8.000',
    );
  });

  it('works without a withdrawal period or a last dose date', () => {
    expect(
      animalDose({ animalCount: 1, dosePerHead: '1', unitsPerPack: '1', withdrawalDays: 10 })
        .earliestSaleDate,
    ).toBeNull();
    expect(
      animalDose({
        animalCount: 1,
        dosePerHead: '1',
        unitsPerPack: '1',
        lastDoseDate: '2026-12-01',
      }).earliestSaleDate,
    ).toBeNull();
    expect(
      animalDose({
        animalCount: 1,
        dosePerHead: '1',
        unitsPerPack: '1',
        lastDoseDate: '2026-12-01',
        withdrawalDays: 0,
      }).earliestSaleDate,
    ).toBe('2026-12-01');
  });

  it('needs a weight for a dose per kilogram, and some animals', () => {
    expect(() => animalDose({ animalCount: 5, dosePerKgBw: '1', unitsPerPack: '1' })).toThrow(
      RangeError,
    );
    expect(() => animalDose({ animalCount: 0, dosePerHead: '1', unitsPerPack: '1' })).toThrow(
      RangeError,
    );
    expect(() => animalDose({ animalCount: 5, unitsPerPack: '1' })).toThrow(RangeError);
  });

  it('the last dose is the start plus the days less one', () => {
    expect(lastDoseDate('2026-12-01', 1)).toBe('2026-12-01');
    expect(lastDoseDate('2026-12-01', 5)).toBe('2026-12-05');
    expect(lastDoseDate('2026-12-30', 3)).toBe('2027-01-01');
    expect(lastDoseDate('2026-12-01', null)).toBe('2026-12-01');
  });
});

describe('stock status', () => {
  it('full when there is enough, partial when there is some, none when there is none', () => {
    expect(stockStatus('10', '10')).toBe('FULL');
    expect(stockStatus('12.5', '10')).toBe('FULL');
    expect(stockStatus('9.999', '10')).toBe('PARTIAL');
    expect(stockStatus('0', '10')).toBe('NONE');
    expect(stockStatus('-2', '10')).toBe('NONE');
  });
});

describe('option ranking (§11.4)', () => {
  const base: RankableOption = {
    stockStatus: 'FULL',
    rotationConflict: false,
    isFirstLine: true,
    efficacyRating: 3,
    stageSpecific: false,
    costPerTreatment: '1000',
    productName: 'Mid',
  };
  const names = (os: RankableOption[]) => rankOptions(os).map((o) => o.productName);

  it('stock here comes first: full, then partial, then none', () => {
    expect(
      names([
        { ...base, productName: 'None', stockStatus: 'NONE' },
        { ...base, productName: 'Part', stockStatus: 'PARTIAL' },
        { ...base, productName: 'Full' },
      ]),
    ).toEqual(['Full', 'Part', 'None']);
  });

  it('then no rotation conflict, then first line, then the better efficacy', () => {
    expect(
      names([
        { ...base, productName: 'Conflict', rotationConflict: true },
        { ...base, productName: 'Clear' },
      ]),
    ).toEqual(['Clear', 'Conflict']);
    expect(
      names([
        { ...base, productName: 'Second', isFirstLine: false },
        { ...base, productName: 'First' },
      ]),
    ).toEqual(['First', 'Second']);
    expect(
      names([
        { ...base, productName: 'Three', efficacyRating: 3 },
        { ...base, productName: 'Five', efficacyRating: 5 },
      ]),
    ).toEqual(['Five', 'Three']);
  });

  it('then a protocol for this stage before a general one, then the cheaper treatment, then the name', () => {
    expect(
      names([
        { ...base, productName: 'General' },
        { ...base, productName: 'Stage', stageSpecific: true },
      ]),
    ).toEqual(['Stage', 'General']);
    expect(
      names([
        { ...base, productName: 'Dear', costPerTreatment: '5000' },
        { ...base, productName: 'Cheap', costPerTreatment: '900.50' },
      ]),
    ).toEqual(['Cheap', 'Dear']);
    expect(
      names([
        { ...base, productName: 'Zinc' },
        { ...base, productName: 'Alpha' },
        { ...base, productName: 'Mango' },
      ]),
    ).toEqual(['Alpha', 'Mango', 'Zinc']);
  });

  it('an earlier rule beats every later one', () => {
    // Out of stock but first line, 5 stars, cheap, stage-specific: still behind a stocked option that is none of those.
    const stocked = {
      ...base,
      productName: 'Stocked',
      isFirstLine: false,
      efficacyRating: 1,
      costPerTreatment: '99999',
    };
    const out = {
      ...base,
      productName: 'Out',
      stockStatus: 'NONE' as const,
      efficacyRating: 5,
      stageSpecific: true,
      costPerTreatment: '1',
    };
    expect(names([out, stocked])).toEqual(['Stocked', 'Out']);
  });

  it('a treatment with no price known comes after those with one, and does not change the input', () => {
    const input = [
      { ...base, productName: 'Unpriced', costPerTreatment: null },
      { ...base, productName: 'Priced' },
    ];
    expect(names(input)).toEqual(['Priced', 'Unpriced']);
    expect(input[0]!.productName).toBe('Unpriced');
  });

  it('compares costs as numbers, not text', () => {
    expect(
      names([
        { ...base, productName: 'Nine', costPerTreatment: '9' },
        { ...base, productName: 'Hundred', costPerTreatment: '100' },
      ]),
    ).toEqual(['Nine', 'Hundred']);
  });
});

describe('safety rules (§11.5)', () => {
  it('PHI: the last spray date is today plus the pre-harvest days; it conflicts when that is after the planned harvest', () => {
    expect(phiConflict('2026-12-01', 14, '2026-12-14')).toBe(true);
    expect(phiConflict('2026-12-01', 14, '2026-12-15')).toBe(false); // exactly on the day is allowed
    expect(phiConflict('2026-12-01', 14, '2027-01-30')).toBe(false);
    expect(phiConflict('2026-12-01', 14, null)).toBe(false); // no harvest date, nothing to check
    expect(phiConflict('2026-12-01', null, '2026-12-02')).toBe(false);
    expect(phiConflict('2026-12-01', 0, '2026-12-01')).toBe(false);
  });

  it('maximum applications: reached when the count so far is at the limit', () => {
    expect(maxApplicationsReached(3, 3)).toBe(true);
    expect(maxApplicationsReached(4, 3)).toBe(true);
    expect(maxApplicationsReached(2, 3)).toBe(false);
    expect(maxApplicationsReached(10, null)).toBe(false);
  });

  it('rotation: the same mechanism scheme and group within the window conflicts', () => {
    const mine = { scheme: 'FRAC', group: '3' };
    const used = (on: string, scheme = 'FRAC', group: string | null = '3') => ({
      scheme,
      group,
      on,
    });
    expect(rotationConflict(mine, [used('2026-11-20')], '2026-12-01', 21)).toBe(true); // 11 days ago
    expect(rotationConflict(mine, [used('2026-11-10')], '2026-12-01', 21)).toBe(true); // exactly 21 days ago
    expect(rotationConflict(mine, [used('2026-11-09')], '2026-12-01', 21)).toBe(false); // 22 days ago
    expect(rotationConflict(mine, [used('2026-11-20', 'FRAC', '11')], '2026-12-01', 21)).toBe(
      false,
    ); // other group
    expect(rotationConflict(mine, [used('2026-11-20', 'IRAC', '3')], '2026-12-01', 21)).toBe(false); // other scheme
    expect(rotationConflict(mine, [used('2026-12-05')], '2026-12-01', 21)).toBe(false); // not yet used
    expect(rotationConflict(mine, [], '2026-12-01', 21)).toBe(false);
  });

  it('rotation: an unknown group, or a scheme of OTHER, is never treated as a conflict', () => {
    expect(
      rotationConflict(
        { scheme: 'FRAC', group: null },
        [{ scheme: 'FRAC', group: null, on: '2026-11-25' }],
        '2026-12-01',
        21,
      ),
    ).toBe(false);
    expect(
      rotationConflict(
        { scheme: 'OTHER', group: 'x' },
        [{ scheme: 'OTHER', group: 'x', on: '2026-11-25' }],
        '2026-12-01',
        21,
      ),
    ).toBe(false);
    expect(
      rotationConflict(null, [{ scheme: 'FRAC', group: '3', on: '2026-11-25' }], '2026-12-01', 21),
    ).toBe(false);
  });

  it('do not mix: finds pairs of lines whose ingredients are listed together, in either order', () => {
    const lines = [
      { lineId: 'L1', ingredientIds: ['copper', 'zinc'] },
      { lineId: 'L2', ingredientIds: ['glyphosate'] },
      { lineId: 'L3', ingredientIds: ['lime'] },
    ];
    expect(doNotMixConflicts(lines, [['glyphosate', 'copper']])).toEqual([
      { lineA: 'L1', lineB: 'L2', ingredientA: 'copper', ingredientB: 'glyphosate' },
    ]);
    expect(doNotMixConflicts(lines, [['copper', 'glyphosate']])).toHaveLength(1);
    expect(
      doNotMixConflicts(lines, [
        ['lime', 'copper'],
        ['lime', 'glyphosate'],
      ]),
    ).toHaveLength(2);
    expect(doNotMixConflicts(lines, [['mercury', 'copper']])).toEqual([]);
    // Two ingredients inside one product are that product's own business, not a mixing problem.
    expect(
      doNotMixConflicts(
        [{ lineId: 'L1', ingredientIds: ['copper', 'zinc'] }],
        [['copper', 'zinc']],
      ),
    ).toEqual([]);
  });

  it('review: due a number of months after it was reviewed, and overdue only after that day', () => {
    expect(nextReviewDue('2026-01-15', 12)).toBe('2027-01-15');
    expect(nextReviewDue('2026-01-31', 1)).toBe('2026-02-28'); // the month is shorter
    expect(nextReviewDue('2024-01-31', 1)).toBe('2024-02-29'); // leap year
    expect(reviewOverdue('2026-12-01', '2026-12-02')).toBe(true);
    expect(reviewOverdue('2026-12-01', '2026-12-01')).toBe(false);
    expect(reviewOverdue(null, '2026-12-02')).toBe(false);
  });

  it('follow-up: the protocol’s interval, otherwise the default number of days', () => {
    expect(suggestedFollowUp('2026-12-01', 10, 7)).toBe('2026-12-11');
    expect(suggestedFollowUp('2026-12-01', null, 7)).toBe('2026-12-08');
    expect(suggestedFollowUp('2026-12-01', 0, 7)).toBe('2026-12-08');
  });
});

describe('building the warnings for one option', () => {
  const none = { today: '2026-12-01', stock: 'FULL' as const };
  const codes = (f: Parameters<typeof buildWarnings>[0]) => buildWarnings(f).map((w) => w.code);

  it('says nothing when nothing is wrong', () => {
    expect(buildWarnings(none)).toEqual([]);
  });

  it('PHI_CONFLICT is a warning that names the dates', () => {
    const [w] = buildWarnings({ ...none, phiDays: 14, plannedHarvestDate: '2026-12-10' });
    expect(w).toMatchObject({ code: 'PHI_CONFLICT', severity: 'WARNING' });
    expect(w!.message).toContain('15 Dec 2026');
    expect(w!.message).toContain('10 Dec 2026');
  });

  it('MAX_APPLICATIONS, ROTATION_SAME_MOA and DO_NOT_MIX are warnings', () => {
    const ws = buildWarnings({
      ...none,
      applicationsSoFar: 3,
      maxApplicationsPerSeason: 3,
      rotationConflict: true,
      doNotMixWith: ['Copper oxychloride'],
    });
    expect(ws.map((w) => [w.code, w.severity])).toEqual([
      ['MAX_APPLICATIONS', 'WARNING'],
      ['ROTATION_SAME_MOA', 'WARNING'],
      ['DO_NOT_MIX', 'WARNING'],
    ]);
    expect(ws[2]!.message).toContain('Copper oxychloride');
  });

  it('WITHDRAWAL_PERIOD is information and shows the earliest sale date', () => {
    const [w] = buildWarnings({ ...none, earliestSaleDate: '2026-12-29' });
    expect(w).toMatchObject({ code: 'WITHDRAWAL_PERIOD', severity: 'INFO' });
    expect(w!.message).toContain('29 Dec 2026');
  });

  it('RESTRICTED_PRODUCT is critical', () => {
    const [w] = buildWarnings({ ...none, isRestricted: true });
    expect(w).toMatchObject({ code: 'RESTRICTED_PRODUCT', severity: 'CRITICAL' });
    expect(w!.message).not.toMatch(/Admin/);
  });

  it('D44: store advisors and managers confirm restricted products themselves; a farm manager does not', () => {
    for (const r of ['ADMIN', 'OPS_MANAGER', 'SALES_MANAGER', 'STORE_ATTENDANT'])
      expect(confirmsRestrictedThemselves(r)).toBe(true);
    for (const r of ['FARM_MANAGER', 'SUPPLY_OFFICER', null, undefined])
      expect(confirmsRestrictedThemselves(r)).toBe(false);
  });

  it('NEAR_EXPIRY applies when the batch that would be sold expires within 30 days (and not when already past or later)', () => {
    expect(codes({ ...none, fefoExpiry: '2026-12-31' })).toEqual(['NEAR_EXPIRY']); // exactly 30 days
    expect(codes({ ...none, fefoExpiry: '2027-01-01' })).toEqual([]);
    expect(codes({ ...none, fefoExpiry: '2026-12-15' })).toEqual(['NEAR_EXPIRY']);
  });

  it('OUT_OF_STOCK and PROTOCOL_REVIEW_OVERDUE are information', () => {
    const ws = buildWarnings({ today: '2026-12-01', stock: 'NONE', nextReviewDue: '2026-11-30' });
    expect(ws.map((w) => [w.code, w.severity])).toEqual([
      ['OUT_OF_STOCK', 'INFO'],
      ['PROTOCOL_REVIEW_OVERDUE', 'INFO'],
    ]);
  });

  it('only a WARNING has to be ticked by the advisor', () => {
    expect(
      requiresAcknowledgement({ code: 'PHI_CONFLICT', severity: 'WARNING', message: '' }),
    ).toBe(true);
    expect(requiresAcknowledgement({ code: 'OUT_OF_STOCK', severity: 'INFO', message: '' })).toBe(
      false,
    );
    expect(
      requiresAcknowledgement({ code: 'RESTRICTED_PRODUCT', severity: 'CRITICAL', message: '' }),
    ).toBe(false);
  });
});

describe('outcome rates', () => {
  it('counts only recorded outcomes and rounds half up', () => {
    expect(outcomeRates({ resolved: 5, improved: 3, noChange: 1, worse: 1 })).toEqual({
      recorded: 10,
      percentResolved: 50,
      percentImproved: 30,
      percentGood: 80,
    });
    // 1 of 8 is 12.5 and rounds up; 3 of 8 is 37.5 and rounds up
    expect(outcomeRates({ resolved: 1, improved: 2, noChange: 5, worse: 0 })).toMatchObject({
      percentResolved: 13,
      percentImproved: 25,
      percentGood: 38,
    });
  });

  it('has no percentages when nothing was recorded, rather than 0%', () => {
    expect(outcomeRates({ resolved: 0, improved: 0, noChange: 0, worse: 0 })).toEqual({
      recorded: 0,
      percentResolved: null,
      percentImproved: null,
      percentGood: null,
    });
  });
});
