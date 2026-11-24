import { describe, expect, it } from 'vitest';
import {
  type PayrollEmployeeInput,
  type TaxRules,
  calculateLine,
  payrollRunTotals,
  progressiveTax,
  recoverAdvances,
  settleLine,
} from '../src/calc/payroll';

/** The seed tax rule set (docs/05 §18). The accountant has to confirm it before a live run. */
const RULES: TaxRules = {
  bands: [
    { upTo: '800000', rate: '0' },
    { upTo: '3000000', rate: '0.15' },
    { upTo: '10000000', rate: '0.18' },
    { upTo: '25000000', rate: '0.21' },
    { upTo: '50000000', rate: '0.23' },
    { upTo: null, rate: '0.25' },
  ],
  rentReliefPct: '0.20',
  rentReliefCap: '500000',
  pensionEmployeePct: '0.08',
  pensionEmployerPct: '0.10',
  pensionBase: 'GROSS',
  nhfPct: '0.025',
  nhfBase: 'GROSS',
  nsitfEmployerPct: '0.01',
  minimumWageAnnual: '840000',
  exemptAtOrBelowMinimumWage: true,
  weeklyMethod: 'ANNUALISE_52',
  workingDaysPerMonth: 22,
};

const base: PayrollEmployeeInput = {
  payFrequency: 'MONTHLY',
  rateBasis: 'FIXED',
  components: { basic: '0', housing: '0', transport: '0', otherAllowance: '0' },
  pensionApplies: true,
  nhfOptIn: false,
  rentEvidence: false,
  adjustments: {},
  advances: [],
};

describe('progressive tax (docs/05 §18)', () => {
  it('is zero up to the first band and charges each band only on the slice inside it', () => {
    expect(progressiveTax('800000', RULES.bands).toFixed(2)).toBe('0.00');
    expect(progressiveTax('3000000', RULES.bands).toFixed(2)).toBe('330000.00');
    expect(progressiveTax('3102000', RULES.bands).toFixed(2)).toBe('348360.00');
    // 330,000 + 7,000,000 x 18% + 2,000,000 x 21%
    expect(progressiveTax('12000000', RULES.bands).toFixed(2)).toBe('2010000.00');
  });

  it('charges the open top band', () => {
    // 330,000 + 1,260,000 + 15m x 21% + 25m x 23% + 10m x 25%
    expect(progressiveTax('60000000', RULES.bands).toFixed(2)).toBe('12990000.00');
  });

  it('never goes below zero', () => {
    expect(progressiveTax('-5', RULES.bands).toFixed(2)).toBe('0.00');
  });
});

describe('PR1: monthly salary with rent relief and NHF', () => {
  const line = calculateLine(
    {
      ...base,
      components: { basic: '150000', housing: '90000', transport: '60000', otherAllowance: '0' },
      nhfOptIn: true,
      annualRentPaid: '600000',
      rentEvidence: true,
    },
    RULES,
  );

  it('matches the worked example line by line', () => {
    expect(line.gross).toBe('300000.00');
    expect(line.pensionEmployee).toBe('24000.00');
    expect(line.nhf).toBe('7500.00');
    expect(line.rentRelief).toBe('120000.00');
    expect(line.chargeableAnnual).toBe('3102000.00');
    expect(line.annualTax).toBe('348360.00');
    expect(line.paye).toBe('29030.00');
    expect(line.netPay).toBe('239470.00');
    expect(line.pensionEmployer).toBe('30000.00');
    expect(line.nsitf).toBe('3000.00');
  });

  it('costs the employer gross plus employer pension plus NSITF', () => {
    expect(line.employerCost).toBe('333000.00');
  });

  it('gives no rent relief without evidence on file', () => {
    const l = calculateLine(
      {
        ...base,
        components: { basic: '150000', housing: '90000', transport: '60000', otherAllowance: '0' },
        nhfOptIn: true,
        annualRentPaid: '600000',
        rentEvidence: false,
      },
      RULES,
    );
    expect(l.rentRelief).toBe('0.00');
    expect(l.chargeableAnnual).toBe('3222000.00');
  });

  it('caps rent relief at the cap', () => {
    const l = calculateLine(
      {
        ...base,
        components: { basic: '150000', housing: '90000', transport: '60000', otherAllowance: '0' },
        annualRentPaid: '5000000',
        rentEvidence: true,
      },
      RULES,
    );
    expect(l.rentRelief).toBe('500000.00');
  });
});

describe('PR2: weekly staff on a daily rate', () => {
  const line = calculateLine(
    {
      ...base,
      payFrequency: 'WEEKLY',
      rateBasis: 'DAILY',
      dailyRate: '4000',
      attendance: { daysWorked: '5' },
    },
    RULES,
  );

  it('matches the worked example, annualising over 52 weeks', () => {
    expect(line.gross).toBe('20000.00');
    expect(line.pensionEmployee).toBe('1600.00');
    expect(line.chargeableAnnual).toBe('956800.00');
    expect(line.annualTax).toBe('23520.00');
    expect(line.paye).toBe('452.31');
    expect(line.netPay).toBe('17947.69');
  });

  it('pays nothing and flags the line when there is no attendance', () => {
    const l = calculateLine(
      { ...base, payFrequency: 'WEEKLY', rateBasis: 'DAILY', dailyRate: '4000' },
      RULES,
    );
    expect(l.gross).toBe('0.00');
    expect(l.netPay).toBe('0.00');
    expect(l.flags).toContain('NO_ATTENDANCE');
  });
});

describe('hourly staff', () => {
  it('pays hours worked at the hourly rate', () => {
    const l = calculateLine(
      {
        ...base,
        payFrequency: 'WEEKLY',
        rateBasis: 'HOURLY',
        hourlyRate: '500',
        attendance: { hoursWorked: '40' },
        pensionApplies: false,
      },
      RULES,
    );
    expect(l.gross).toBe('20000.00');
  });
});

describe('PR3: minimum wage exemption', () => {
  it('charges no PAYE when the annualised gross is at or below the minimum wage', () => {
    const l = calculateLine(
      {
        ...base,
        components: { basic: '70000', housing: '0', transport: '0', otherAllowance: '0' },
        pensionApplies: false,
      },
      RULES,
    );
    expect(l.paye).toBe('0.00');
    expect(l.netPay).toBe('70000.00');
  });

  it('does not exempt when the switch is off', () => {
    const l = calculateLine(
      {
        ...base,
        components: { basic: '70000', housing: '0', transport: '0', otherAllowance: '0' },
        pensionApplies: false,
      },
      { ...RULES, exemptAtOrBelowMinimumWage: false },
    );
    // chargeable 840,000 - 800,000 = 40,000 x 15% = 6,000 a year, 500 a month
    expect(l.paye).toBe('500.00');
  });
});

describe('PR4: advance recovery never makes pay negative', () => {
  it('takes only what the net pay can cover and leaves the rest on the balance', () => {
    const r = recoverAdvances(
      [{ id: 'a1', balance: '50000', plan: 'INSTALMENTS', instalmentAmount: '10000' }],
      '8000',
    );
    expect(r.total).toBe('8000.00');
    expect(r.items).toEqual([{ id: 'a1', amount: '8000.00', balanceAfter: '42000.00' }]);
  });

  it('takes the whole instalment when the pay covers it', () => {
    const r = recoverAdvances(
      [{ id: 'a1', balance: '50000', plan: 'INSTALMENTS', instalmentAmount: '10000' }],
      '200000',
    );
    expect(r.total).toBe('10000.00');
    expect(r.items[0]?.balanceAfter).toBe('40000.00');
  });

  it('recovers the final instalment only up to the balance', () => {
    const r = recoverAdvances(
      [{ id: 'a1', balance: '4000', plan: 'INSTALMENTS', instalmentAmount: '10000' }],
      '200000',
    );
    expect(r.total).toBe('4000.00');
    expect(r.items[0]?.balanceAfter).toBe('0.00');
  });

  it('recovers a lump sum in full when it can', () => {
    const r = recoverAdvances([{ id: 'a1', balance: '30000', plan: 'LUMP_SUM' }], '100000');
    expect(r.total).toBe('30000.00');
  });

  it('works through advances oldest first and stops when the pay is used up', () => {
    const r = recoverAdvances(
      [
        { id: 'old', balance: '6000', plan: 'LUMP_SUM' },
        { id: 'new', balance: '9000', plan: 'LUMP_SUM' },
      ],
      '10000',
    );
    expect(r.items).toEqual([
      { id: 'old', amount: '6000.00', balanceAfter: '0.00' },
      { id: 'new', amount: '4000.00', balanceAfter: '5000.00' },
    ]);
  });

  it('flows through the line: net before advance 8,000 gives recovery 8,000 and net 0', () => {
    const l = calculateLine(
      {
        ...base,
        components: { basic: '8000', housing: '0', transport: '0', otherAllowance: '0' },
        pensionApplies: false,
        advances: [{ id: 'a1', balance: '50000', plan: 'INSTALMENTS', instalmentAmount: '10000' }],
      },
      RULES,
    );
    expect(l.advanceRecovery).toBe('8000.00');
    expect(l.netPay).toBe('0.00');
    expect(l.advanceRepayments).toEqual([
      { id: 'a1', amount: '8000.00', balanceAfter: '42000.00' },
    ]);
  });
});

describe('earnings and deductions on a line', () => {
  const fixed = {
    ...base,
    components: { basic: '100000', housing: '0', transport: '0', otherAllowance: '0' },
    pensionApplies: false,
  };

  it('adds overtime from hours at the overtime rate', () => {
    const l = calculateLine(
      { ...fixed, overtimeRate: '1500', attendance: { overtimeHours: '4' } },
      RULES,
    );
    expect(l.overtime).toBe('6000.00');
    expect(l.gross).toBe('106000.00');
  });

  it('takes an overtime amount adjustment instead of hours when one is given', () => {
    const l = calculateLine(
      {
        ...fixed,
        overtimeRate: '1500',
        attendance: { overtimeHours: '4' },
        adjustments: { overtimeAmount: '2500' },
      },
      RULES,
    );
    expect(l.overtime).toBe('2500.00');
  });

  it('adds bonus and other earnings', () => {
    const l = calculateLine(
      { ...fixed, adjustments: { bonus: '10000', otherEarnings: '2000' } },
      RULES,
    );
    expect(l.bonus).toBe('10000.00');
    expect(l.otherEarnings).toBe('2000.00');
    expect(l.gross).toBe('112000.00');
  });

  it('deducts absence days at the monthly rate over 22 working days', () => {
    const l = calculateLine({ ...fixed, attendance: { absenceDays: '2' } }, RULES);
    // 100,000 / 22 x 2 = 9,090.909... -> 9,090.91
    expect(l.absenceDeduction).toBe('9090.91');
    expect(l.gross).toBe('90909.09');
  });

  it('takes other deductions off the net and never goes below zero', () => {
    const l = calculateLine({ ...fixed, adjustments: { otherDeductions: '150000' } }, RULES);
    expect(l.otherDeductions).toBe('150000.00');
    expect(l.netPay).toBe('0.00');
  });

  it('takes NHIS off the pay and out of taxable income', () => {
    const l = calculateLine({ ...fixed, nhisAmount: '5000' }, RULES);
    expect(l.nhis).toBe('5000.00');
    // chargeable 1,200,000 - 60,000 = 1,140,000; tax 340,000 x 15% = 51,000 a year = 4,250 a month
    expect(l.paye).toBe('4250.00');
    expect(l.netPay).toBe('90750.00');
  });

  it('can base pension on basic, housing and transport only', () => {
    const l = calculateLine(
      {
        ...base,
        components: {
          basic: '100000',
          housing: '50000',
          transport: '30000',
          otherAllowance: '20000',
        },
      },
      { ...RULES, pensionBase: 'BASIC_HOUSING_TRANSPORT' },
    );
    expect(l.pensionEmployee).toBe('14400.00');
    expect(l.pensionEmployer).toBe('18000.00');
  });

  it('can base NHF on basic only', () => {
    const l = calculateLine(
      {
        ...base,
        components: {
          basic: '100000',
          housing: '50000',
          transport: '30000',
          otherAllowance: '20000',
        },
        nhfOptIn: true,
        pensionApplies: false,
      },
      { ...RULES, nhfBase: 'BASIC' },
    );
    expect(l.nhf).toBe('2500.00');
  });

  it('refuses a weekly method it does not implement', () => {
    expect(() =>
      calculateLine(
        { ...fixed, payFrequency: 'WEEKLY' },
        { ...RULES, weeklyMethod: 'CUMULATIVE_MONTH' },
      ),
    ).toThrow(/weekly method/i);
  });
});

describe('balance carried forward (docs/05 §18)', () => {
  it('adds what was brought forward and keeps what was not paid', () => {
    expect(settleLine({ netPay: '239470', broughtForward: '1000', amountPaid: '200000' })).toEqual({
      salaryDue: '240470.00',
      balanceRetained: '40470.00',
    });
  });

  it('has nothing retained when everything is paid', () => {
    expect(settleLine({ netPay: '1000', broughtForward: '0', amountPaid: '1000' })).toEqual({
      salaryDue: '1000.00',
      balanceRetained: '0.00',
    });
  });

  it('refuses to pay more than is due', () => {
    expect(() => settleLine({ netPay: '1000', broughtForward: '0', amountPaid: '1200' })).toThrow(
      /more than/i,
    );
  });
});

describe('run totals and remittances', () => {
  const a = calculateLine(
    {
      ...base,
      components: { basic: '150000', housing: '90000', transport: '60000', otherAllowance: '0' },
      nhfOptIn: true,
      annualRentPaid: '600000',
      rentEvidence: true,
    },
    RULES,
  );
  const b = calculateLine(
    {
      ...base,
      payFrequency: 'WEEKLY',
      rateBasis: 'DAILY',
      dailyRate: '4000',
      attendance: { daysWorked: '5' },
    },
    RULES,
  );

  it('adds the lines and the statutory remittances exactly', () => {
    const t = payrollRunTotals([
      { unitId: 'cathedral', line: a },
      { unitId: 'akure', line: b },
    ]);
    expect(t.gross).toBe('320000.00');
    expect(t.netPay).toBe('257417.69');
    expect(t.remittances).toEqual({
      paye: '29482.31',
      pensionEmployee: '25600.00',
      pensionEmployer: '32000.00',
      nhf: '7500.00',
      nsitf: '3200.00',
    });
  });

  it('allocates payroll cost to the employee’s unit: gross plus employer pension plus NSITF', () => {
    const t = payrollRunTotals([
      { unitId: 'cathedral', line: a },
      { unitId: 'akure', line: b },
      { unitId: 'cathedral', line: b },
    ]);
    expect(t.costByUnit).toEqual({ cathedral: '355200.00', akure: '22200.00' });
  });
});
