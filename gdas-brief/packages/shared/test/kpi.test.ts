import { describe, expect, it } from 'vitest';
import {
  addWorkingDays,
  bandScore,
  colourFor,
  DEFAULT_KPI_RULES,
  DEFAULT_RATING_BANDS,
  inTrial,
  KPI_DEFINITIONS,
  kpiMonthRange,
  median,
  previousKpiMonth,
  quarterMonths,
  ratedScore,
  ratingFor,
  scoreCard,
  trendScore,
  workingHoursBetween,
  type KpiResult,
} from '../src/calc/kpi';

const lagos = (s: string) => new Date(`${s}+01:00`);
const HOURS = { days: [1, 2, 3, 4, 5, 6], start: '08:00', end: '17:00' };

describe('a KPI scores 0 to 100 against bands the Admin sets (KPI proposal, "How staff are scored")', () => {
  // The proposal's own example: cash accuracy scores 100 at 95% of shifts or better, 70 at 85% to 95%, and 30 below 85%.
  const cash = [
    { limit: 95, score: 100 },
    { limit: 85, score: 70 },
    { limit: null, score: 30 },
  ];

  it('higher is better: the first band whose limit is reached', () => {
    expect(bandScore(96, 'higher', cash)).toBe(100);
    expect(bandScore(95, 'higher', cash)).toBe(100);
    expect(bandScore(94.9, 'higher', cash)).toBe(70);
    expect(bandScore(85, 'higher', cash)).toBe(70);
    expect(bandScore(84.9, 'higher', cash)).toBe(30);
    expect(bandScore(0, 'higher', cash)).toBe(30);
  });

  it('lower is better: voids and reprints, 5 or fewer per 100 sales', () => {
    const voids = [
      { limit: 5, score: 100 },
      { limit: 8, score: 70 },
      { limit: null, score: 30 },
    ];
    expect(bandScore(0, 'lower', voids)).toBe(100);
    expect(bandScore(5, 'lower', voids)).toBe(100);
    expect(bandScore(5.1, 'lower', voids)).toBe(70);
    expect(bandScore(8, 'lower', voids)).toBe(70);
    expect(bandScore(12, 'lower', voids)).toBe(30);
  });

  it('bands are read in the order that makes sense, whatever order they were saved in', () => {
    const shuffled = [cash[2]!, cash[0]!, cash[1]!];
    expect(bandScore(90, 'higher', shuffled)).toBe(70);
  });

  it('with no catch-all band, a value below every limit scores 0', () => {
    expect(bandScore(50, 'higher', [{ limit: 90, score: 100 }])).toBe(0);
  });

  it('"falling month on month" (stock-outs): fewer than last month is best', () => {
    expect(trendScore(3, 5)).toBe(100);
    expect(trendScore(5, 5)).toBe(70);
    expect(trendScore(7, 5)).toBe(30);
    // none this month or last is as good as it gets
    expect(trendScore(0, 0)).toBe(100);
    // nothing to compare with in the first month: left out, unless there were none at all
    expect(trendScore(4, null)).toBeNull();
    expect(trendScore(0, null)).toBe(100);
  });

  it('a supervisor rating of 1 to 5 per point becomes a score out of 100; points not rated are left out', () => {
    expect(ratedScore({ punctuality: 5, conduct: 4, customerCare: 3, teamwork: 4 })).toBe(80);
    expect(ratedScore({ punctuality: 5, conduct: 5, customerCare: null, teamwork: 5 })).toBe(100);
    expect(ratedScore({ punctuality: null })).toBeNull();
    expect(ratedScore({})).toBeNull();
  });
});

describe('the weighted total: compliance 45%, performance 35%, supervisor rating 20%', () => {
  const weights = { COMPLIANCE: 45, PERFORMANCE: 35, SUPERVISOR: 20 };
  const r = (
    key: string,
    part: KpiResult['part'],
    score: number | null,
    weight = 1,
  ): KpiResult => ({
    key,
    part,
    score,
    weight,
  });

  it('each part is the weighted average of its KPIs, and the total is the weighted average of the parts', () => {
    const card = scoreCard(
      [
        r('a', 'COMPLIANCE', 100),
        r('b', 'COMPLIANCE', 70),
        r('c', 'PERFORMANCE', 30),
        r('d', 'PERFORMANCE', 100),
        r('sup', 'SUPERVISOR', 80),
      ],
      weights,
    );
    expect(card.parts.COMPLIANCE.score).toBe(85);
    expect(card.parts.PERFORMANCE.score).toBe(65);
    expect(card.parts.SUPERVISOR.score).toBe(80);
    // 0.45 x 85 + 0.35 x 65 + 0.20 x 80 = 38.25 + 22.75 + 16
    expect(card.total).toBe(77);
    expect(card.complete).toBe(true);
  });

  it('a KPI with no activity is left out, and the other KPIs in its part share its weight', () => {
    const card = scoreCard(
      [
        r('a', 'COMPLIANCE', 100),
        r('b', 'COMPLIANCE', null), // say, no deliveries this month
        r('c', 'PERFORMANCE', 70),
        r('sup', 'SUPERVISOR', 70),
      ],
      weights,
    );
    expect(card.parts.COMPLIANCE.score).toBe(100);
    expect(card.total).toBe(83.5); // 45 + 24.5 + 14
  });

  it('KPI weights inside a part are respected', () => {
    const card = scoreCard(
      [r('a', 'COMPLIANCE', 100, 3), r('b', 'COMPLIANCE', 0, 1), r('sup', 'SUPERVISOR', 100)],
      weights,
    );
    expect(card.parts.COMPLIANCE.score).toBe(75);
  });

  it('until the supervisor has rated, the total is worked out from what there is and marked not complete', () => {
    const card = scoreCard([r('a', 'COMPLIANCE', 100), r('c', 'PERFORMANCE', 30)], weights);
    expect(card.parts.SUPERVISOR.score).toBeNull();
    expect(card.complete).toBe(false);
    // (45 x 100 + 35 x 30) / 80
    expect(card.total).toBe(69.4);
  });

  it('complete means the supervisor has rated, even when a part had no activity', () => {
    const card = scoreCard([r('a', 'COMPLIANCE', 100), r('sup', 'SUPERVISOR', 80)], weights);
    expect(card.parts.PERFORMANCE.score).toBeNull();
    expect(card.complete).toBe(true);
    expect(card.total).toBe(93.8); // (45 x 100 + 20 x 80) / 65
  });

  it('with nothing to score there is no total', () => {
    expect(scoreCard([r('a', 'COMPLIANCE', null)], weights).total).toBeNull();
  });

  it('the total is rounded to one place', () => {
    const card = scoreCard(
      [r('a', 'COMPLIANCE', 100), r('b', 'COMPLIANCE', 70), r('c', 'COMPLIANCE', 70)],
      weights,
    );
    expect(card.parts.COMPLIANCE.score).toBe(80);
    expect(scoreCard([r('a', 'COMPLIANCE', 33.333)], weights).total).toBe(33.3);
  });
});

describe('ratings and colours', () => {
  it('the five ratings', () => {
    expect(ratingFor(100, DEFAULT_RATING_BANDS)).toBe('Outstanding');
    expect(ratingFor(90, DEFAULT_RATING_BANDS)).toBe('Outstanding');
    expect(ratingFor(89.9, DEFAULT_RATING_BANDS)).toBe('Good');
    expect(ratingFor(75, DEFAULT_RATING_BANDS)).toBe('Good');
    expect(ratingFor(74.9, DEFAULT_RATING_BANDS)).toBe('Meets expectations');
    expect(ratingFor(60, DEFAULT_RATING_BANDS)).toBe('Meets expectations');
    expect(ratingFor(59, DEFAULT_RATING_BANDS)).toBe('Needs improvement');
    expect(ratingFor(45, DEFAULT_RATING_BANDS)).toBe('Needs improvement');
    expect(ratingFor(44.9, DEFAULT_RATING_BANDS)).toBe('Unsatisfactory');
    expect(ratingFor(0, DEFAULT_RATING_BANDS)).toBe('Unsatisfactory');
  });

  it('green from 75, yellow from 60, red below 60: the colours follow the ratings', () => {
    const c = { green: 75, yellow: 60 };
    expect(colourFor(75, c)).toBe('GREEN');
    expect(colourFor(74.9, c)).toBe('YELLOW');
    expect(colourFor(60, c)).toBe('YELLOW');
    expect(colourFor(59.9, c)).toBe('RED');
  });
});

describe('working hours (approval speed) and working days (invoices within 5 working days)', () => {
  it('counts only the working part of each working day', () => {
    // same day, 10:00 to 12:30
    expect(
      workingHoursBetween(lagos('2026-12-16T10:00:00'), lagos('2026-12-16T12:30:00'), HOURS),
    ).toBe(2.5);
    // Friday 16:00 to Saturday 09:00: one hour on Friday, one on Saturday
    expect(
      workingHoursBetween(lagos('2026-12-18T16:00:00'), lagos('2026-12-19T09:00:00'), HOURS),
    ).toBe(2);
    // Saturday 16:00 to Monday 09:00: Sunday is not a working day
    expect(
      workingHoursBetween(lagos('2026-12-19T16:00:00'), lagos('2026-12-21T09:00:00'), HOURS),
    ).toBe(2);
    // asked on Sunday evening, decided on Monday at 08:30
    expect(
      workingHoursBetween(lagos('2026-12-20T20:00:00'), lagos('2026-12-21T08:30:00'), HOURS),
    ).toBe(0.5);
    // a whole working day is 9 hours
    expect(
      workingHoursBetween(lagos('2026-12-16T08:00:00'), lagos('2026-12-17T08:00:00'), HOURS),
    ).toBe(9);
    // decided before it was asked (clock trouble) counts as no time
    expect(
      workingHoursBetween(lagos('2026-12-16T12:00:00'), lagos('2026-12-16T10:00:00'), HOURS),
    ).toBe(0);
  });

  it('adds working days, skipping the days off', () => {
    // Friday 18 Dec + 5 working days (Mon to Sat): Sat 19, Mon 21, Tue 22, Wed 23, Thu 24
    expect(addWorkingDays('2026-12-18', 5, HOURS.days)).toBe('2026-12-24');
    expect(addWorkingDays('2026-12-18', 0, HOURS.days)).toBe('2026-12-18');
    // Monday to Friday only
    expect(addWorkingDays('2026-12-18', 1, [1, 2, 3, 4, 5])).toBe('2026-12-21');
  });

  it('the typical time is the median', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe('months, quarters and the trial', () => {
  it('a scorecard month runs from the 1st to the last day, on Lagos time', () => {
    expect(kpiMonthRange('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(kpiMonthRange('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(previousKpiMonth('2027-01')).toBe('2026-12');
    expect(previousKpiMonth('2027-03')).toBe('2027-02');
  });

  it('a quarterly review averages the three months', () => {
    expect(quarterMonths('2027-02')).toEqual(['2027-01', '2027-02', '2027-03']);
    expect(quarterMonths('2027-12')).toEqual(['2027-10', '2027-11', '2027-12']);
  });

  it('the trial covers the months from its start, for as many months as set', () => {
    const trial = { from: '2027-01', months: 3 };
    expect(inTrial('2026-12', trial)).toBe(false);
    expect(inTrial('2027-01', trial)).toBe(true);
    expect(inTrial('2027-03', trial)).toBe(true);
    expect(inTrial('2027-04', trial)).toBe(false);
    expect(inTrial('2027-04', { from: '2027-01', months: 0 })).toBe(false);
  });
});

describe('the KPI list follows the proposal', () => {
  it('every role has compliance and performance KPIs, and every KPI has a default rule', () => {
    const roles = [
      'STORE_ATTENDANT',
      'SALES_MANAGER',
      'OPS_MANAGER',
      'FARM_MANAGER',
      'SUPPLY_OFFICER',
      'NO_APP',
    ];
    for (const role of roles) {
      const mine = KPI_DEFINITIONS.filter((d) => d.role === role);
      expect(
        mine.some((d) => d.part === 'COMPLIANCE'),
        role,
      ).toBe(true);
      expect(
        mine.some((d) => d.part === 'PERFORMANCE'),
        role,
      ).toBe(true);
    }
    for (const d of KPI_DEFINITIONS) expect(DEFAULT_KPI_RULES[d.key], d.key).toBeDefined();
    expect(new Set(KPI_DEFINITIONS.map((d) => d.key)).size).toBe(KPI_DEFINITIONS.length);
  });

  it("the suggested targets are the proposal's, including the five fixes (voids 5 or fewer, farmer feedback 3 in 5)", () => {
    const first = (key: string) => DEFAULT_KPI_RULES[key]!.bands[0]!.limit;
    expect(first('att.cashAccuracy')).toBe(95);
    expect(first('att.voids')).toBe(5);
    expect(first('att.farmerFeedback')).toBe(60);
    expect(KPI_DEFINITIONS.find((d) => d.key === 'att.farmerFeedback')!.part).toBe('PERFORMANCE');
    expect(first('sm.countAccuracy')).toBe(98);
    expect(first('sm.approvalSpeed')).toBe(8);
    expect(first('ops.payrollOnTime')).toBe(20);
    expect(first('so.refused')).toBe(2);
    expect(first('na.attendance')).toBe(95);
  });
});
