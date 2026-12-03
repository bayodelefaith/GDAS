import { describe, expect, it } from 'vitest';
import {
  type UnitPnlInput,
  changePct,
  consolidate,
  monthWeeks,
  recurringDueDates,
  revenueGrid,
  unitPnl,
} from '../src/calc/finance';

const empty = (unitId: string, over: Partial<UnitPnlInput> = {}): UnitPnlInput => ({
  unitId,
  revenue: '0',
  costOfSales: '0',
  expensesByCategory: {},
  payrollCost: '0',
  internalTransfersOutAtCost: '0',
  internalTransfersInAtCost: '0',
  ...over,
});

describe('unit P&L (docs/05 §17)', () => {
  it('is revenue minus cost of sales, expenses and payroll, plus the cost recovered on transfers out', () => {
    const p = unitPnl(
      empty('akure', {
        revenue: '500000',
        costOfSales: '0',
        expensesByCategory: { Seeds: '120000', Fertilizer: '80000.50' },
        payrollCost: '150000',
        internalTransfersOutAtCost: '90000',
      }),
    );
    expect(p.grossProfit).toBe('500000.00');
    expect(p.expensesTotal).toBe('200000.50');
    expect(p.operatingResult).toBe('239999.50');
  });

  it('works out gross profit and margin for a store', () => {
    const p = unitPnl(empty('cathedral', { revenue: '1000000', costOfSales: '640000' }));
    expect(p.grossProfit).toBe('360000.00');
    expect(p.grossMarginPct).toBe('36.0');
  });

  it('has no margin when there is no revenue', () => {
    expect(unitPnl(empty('oda')).grossMarginPct).toBeNull();
  });

  it('can be a loss', () => {
    const p = unitPnl(
      empty('piggery', { revenue: '100000', expensesByCategory: { Feed: '300000' } }),
    );
    expect(p.operatingResult).toBe('-200000.00');
  });

  it('lists the expense categories biggest first', () => {
    const p = unitPnl(empty('akure', { expensesByCategory: { A: '10', B: '30', C: '20' } }));
    expect(p.expenses.map((e) => e.category)).toEqual(['B', 'C', 'A']);
  });
});

describe('consolidated P&L (docs/05 §17)', () => {
  // A farm grows produce for ₦100,000 (an expense), moves it to a store at cost, and the store sells it for ₦150,000.
  const farm = empty('akure', {
    expensesByCategory: { Seeds: '100000' },
    internalTransfersOutAtCost: '100000',
  });
  const store = empty('cathedral', {
    revenue: '150000',
    costOfSales: '100000',
    internalTransfersInAtCost: '100000',
  });

  it('cancels the internal transfer so the farm shows nothing and the store shows its margin', () => {
    const c = consolidate([unitPnl(farm), unitPnl(store)]);
    expect(unitPnl(farm).operatingResult).toBe('0.00');
    expect(c.operatingResult).toBe('50000.00');
  });

  it('reconciles: consolidated equals external revenue minus external costs', () => {
    const c = consolidate([unitPnl(farm), unitPnl(store)]);
    expect(c.reconciliation.externalRevenue).toBe('150000.00');
    expect(c.reconciliation.externalCosts).toBe('100000.00');
    expect(c.reconciliation.differenceFromResult).toBe('0.00');
    expect(c.reconciliation.transfersBalanced).toBe(true);
    expect(c.reconciliation.ok).toBe(true);
  });

  it('shows the totals line by line', () => {
    const c = consolidate([unitPnl(farm), unitPnl(store)]);
    expect(c.revenue).toBe('150000.00');
    expect(c.costOfSales).toBe('100000.00');
    expect(c.expensesTotal).toBe('100000.00');
    expect(c.internalTransfersOutAtCost).toBe('100000.00');
  });

  it('flags transfers that do not balance, so a missing side is noticed', () => {
    const c = consolidate([
      unitPnl(farm),
      unitPnl({ ...store, internalTransfersInAtCost: '90000' }),
    ]);
    expect(c.reconciliation.transfersBalanced).toBe(false);
    expect(c.reconciliation.ok).toBe(false);
  });

  it('adds expenses by category across units', () => {
    const c = consolidate([
      unitPnl(empty('a', { expensesByCategory: { Seeds: '10', Fuel: '5' } })),
      unitPnl(empty('b', { expensesByCategory: { Seeds: '20' } })),
    ]);
    expect(c.expenses).toEqual([
      { category: 'Seeds', amount: '30.00' },
      { category: 'Fuel', amount: '5.00' },
    ]);
  });
});

describe('inputs used on a farm (docs/13 #1)', () => {
  it('charges the inputs a farm used to its result, and shows how much was not tied to a crop cycle', () => {
    // A farm: no revenue yet, ₦50,000 of expenses, ₦30,000 of inputs used (₦12,000 of it with no crop cycle on record).
    const p = unitPnl(
      empty('akure', {
        expensesByCategory: { Transportation: '50000' },
        inputsUsed: '30000',
        inputsNotLinkedToCycle: '12000',
      }),
    );
    expect(p.inputsUsed).toBe('30000.00');
    expect(p.inputsNotLinkedToCycle).toBe('12000.00');
    expect(p.operatingResult).toBe('-80000.00');
  });

  it('is zero when nothing was used, and other units are unchanged', () => {
    const p = unitPnl(empty('cathedral', { revenue: '1000', costOfSales: '600' }));
    expect(p.inputsUsed).toBe('0.00');
    expect(p.inputsNotLinkedToCycle).toBe('0.00');
    expect(p.operatingResult).toBe('400.00');
  });

  it('counts in the consolidated P&L, which still reconciles', () => {
    // The store moved ₦30,000 of inputs to the farm at cost (stock, not a cost); the farm used them all.
    const store = unitPnl(empty('cathedral', { revenue: '100000', costOfSales: '60000' }));
    const farm = unitPnl(empty('akure', { inputsUsed: '30000' }));
    const c = consolidate([store, farm]);
    expect(c.inputsUsed).toBe('30000.00');
    expect(c.operatingResult).toBe('10000.00');
    expect(c.reconciliation.externalCosts).toBe('90000.00');
    expect(c.reconciliation.ok).toBe(true);
  });
});

describe('true-up at cycle close in the P&L (D32)', () => {
  it('the farm recovers the extra cost, the receiver bears it, and the company result does not move', () => {
    // Supply received 300 kg at ₦150 earlier; the true-up adds ₦15,000.
    const farm = unitPnl(
      empty('akure', {
        expensesByCategory: { Chemicals: '160000' },
        internalTransfersOutAtCost: '45000',
        trueUpOut: '15000',
      }),
    );
    const supply = unitPnl(
      empty('supply', {
        revenue: '90000',
        costOfSales: '45000',
        internalTransfersInAtCost: '45000',
        trueUpIn: '15000',
      }),
    );
    expect(farm.operatingResult).toBe('-100000.00'); // -160,000 + 45,000 + 15,000
    expect(supply.trueUpCost).toBe('15000.00');
    expect(supply.operatingResult).toBe('30000.00'); // 90,000 - 45,000 - 15,000
    const before = consolidate([
      unitPnl(
        empty('akure', {
          expensesByCategory: { Chemicals: '160000' },
          internalTransfersOutAtCost: '45000',
        }),
      ),
      unitPnl(
        empty('supply', {
          revenue: '90000',
          costOfSales: '45000',
          internalTransfersInAtCost: '45000',
        }),
      ),
    ]);
    const after = consolidate([farm, supply]);
    expect(after.operatingResult).toBe(before.operatingResult);
    expect(after.reconciliation.ok).toBe(true);
  });
});

describe('period comparison', () => {
  it('gives the change as a percentage of the earlier period', () => {
    expect(changePct('120', '100')).toBe('20.0');
    expect(changePct('80', '100')).toBe('-20.0');
  });

  it('has nothing to compare when the earlier period was zero', () => {
    expect(changePct('50', '0')).toBeNull();
  });
});

describe('weeks of a month for the revenue grid (Monday to Sunday)', () => {
  it('clips the first and last week to the month', () => {
    // November 2026 starts on a Sunday and ends on a Monday.
    expect(monthWeeks('2026-11')).toEqual([
      { start: '2026-11-01', end: '2026-11-01' },
      { start: '2026-11-02', end: '2026-11-08' },
      { start: '2026-11-09', end: '2026-11-15' },
      { start: '2026-11-16', end: '2026-11-22' },
      { start: '2026-11-23', end: '2026-11-29' },
      { start: '2026-11-30', end: '2026-11-30' },
    ]);
  });

  it('copes with February', () => {
    const w = monthWeeks('2027-02');
    expect(w[0]).toEqual({ start: '2027-02-01', end: '2027-02-07' });
    expect(w[w.length - 1]).toEqual({ start: '2027-02-22', end: '2027-02-28' });
    expect(w).toHaveLength(4);
  });
});

describe('revenue grid (the old Revenue tracker sheet, computed)', () => {
  const rows = [
    { unitId: 'cathedral', date: '2026-11-02', amount: '100000' },
    { unitId: 'cathedral', date: '2026-11-08', amount: '50000.50' },
    { unitId: 'oda', date: '2026-11-03', amount: '70000' },
    { unitId: 'supply', date: '2026-11-10', amount: '300000' },
    { unitId: 'cathedral', date: '2026-11-30', amount: '1000' },
  ];

  it('puts each amount in its week and unit and adds the row, column and grand totals', () => {
    const g = revenueGrid(rows, '2026-11', ['cathedral', 'oda', 'supply']);
    expect(g.weeks).toHaveLength(6);
    expect(g.weeks[1]).toMatchObject({
      start: '2026-11-02',
      byUnit: { cathedral: '150000.50', oda: '70000.00', supply: '0.00' },
      total: '220000.50',
    });
    expect(g.weeks[2]?.byUnit.supply).toBe('300000.00');
    expect(g.unitTotals).toEqual({ cathedral: '151000.50', oda: '70000.00', supply: '300000.00' });
    expect(g.grandTotal).toBe('521000.50');
  });

  it('ignores amounts outside the month or for units not listed', () => {
    const g = revenueGrid(
      [
        { unitId: 'cathedral', date: '2026-10-31', amount: '999' },
        { unitId: 'other', date: '2026-11-05', amount: '999' },
      ],
      '2026-11',
      ['cathedral'],
    );
    expect(g.grandTotal).toBe('0.00');
  });
});

describe('recurring expense due dates', () => {
  const monthly = {
    frequency: 'MONTHLY' as const,
    dayOfPeriod: 5,
    startDate: '2026-09-01',
    endDate: null,
  };
  const weekly = {
    frequency: 'WEEKLY' as const,
    dayOfPeriod: 5,
    startDate: '2026-11-02',
    endDate: null,
  };

  it('gives every monthly date after the last run up to today', () => {
    expect(recurringDueDates({ ...monthly, lastRunDate: '2026-09-05' }, '2026-11-24')).toEqual([
      '2026-10-05',
      '2026-11-05',
    ]);
  });

  it('starts from the start date when it has never run, and skips a date before the start', () => {
    expect(
      recurringDueDates({ ...monthly, startDate: '2026-09-10', lastRunDate: null }, '2026-11-24'),
    ).toEqual(['2026-10-05', '2026-11-05']);
  });

  it('does not run before the day of the month has come', () => {
    expect(recurringDueDates({ ...monthly, lastRunDate: '2026-10-05' }, '2026-11-04')).toEqual([]);
  });

  it('never generates the same date twice', () => {
    expect(recurringDueDates({ ...monthly, lastRunDate: '2026-11-05' }, '2026-11-30')).toEqual([]);
  });

  it('stops at the end date', () => {
    expect(
      recurringDueDates({ ...monthly, endDate: '2026-10-31', lastRunDate: null }, '2026-12-31'),
    ).toEqual(['2026-09-05', '2026-10-05']);
  });

  it('gives each Friday for a weekly rule on day 5', () => {
    expect(recurringDueDates({ ...weekly, lastRunDate: null }, '2026-11-24')).toEqual([
      '2026-11-06',
      '2026-11-13',
      '2026-11-20',
    ]);
  });

  it('refuses to catch up more than a year in one go', () => {
    expect(() =>
      recurringDueDates({ ...monthly, startDate: '2020-01-01', lastRunDate: null }, '2026-11-24'),
    ).toThrow(/too many/i);
  });
});
