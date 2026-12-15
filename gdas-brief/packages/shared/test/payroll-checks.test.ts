import { describe, expect, it } from 'vitest';
import { lineChecks } from '../src/calc/payroll-checks';

const RULES = { payChangePct: '0.10', overtimeSpikeHours: '20' };
const OK = {
  netPay: '100000.00',
  previousNetPay: '100000.00',
  overtimeHours: null,
  previousOvertimeHours: null,
  flags: [] as string[],
  highlightForAdmin: false,
  hasBankDetails: true,
  bankDetailsChanged: false,
};

describe('the checks the Admin clears before approving a payroll run', () => {
  it('has nothing to say about an ordinary line', () => {
    expect(lineChecks(OK, RULES)).toEqual([]);
  });

  it('flags a missing bank account first, because the person cannot be paid without it', () => {
    const c = lineChecks({ ...OK, hasBankDetails: false, bankDetailsChanged: true }, RULES);
    expect(c[0]).toEqual({ code: 'MISSING_BANK', text: 'Missing bank details' });
    // a missing account is not also called "new": there is nothing to confirm
    expect(c.map((x) => x.code)).not.toContain('NEW_BANK');
  });

  it('flags new bank details so the Admin can confirm them', () => {
    expect(lineChecks({ ...OK, bankDetailsChanged: true }, RULES)).toEqual([
      { code: 'NEW_BANK', text: 'New bank details' },
    ]);
  });

  it('flags a line with no attendance and the Operations Manager’s own pay', () => {
    const c = lineChecks({ ...OK, flags: ['NO_ATTENDANCE'], highlightForAdmin: true }, RULES);
    expect(c.map((x) => x.code)).toEqual(['NO_ATTENDANCE', 'OWN_PAY']);
    expect(c[1]?.text).toBe("Operations Manager's own pay");
  });

  describe('overtime spike', () => {
    it('flags overtime that rose by the set number of hours or more since the last run', () => {
      const c = lineChecks(
        { ...OK, overtimeHours: '48', previousOvertimeHours: '10' },
        RULES, // +38 h, as in the design
      );
      expect(c).toEqual([{ code: 'OVERTIME_SPIKE', text: 'Overtime up 38 h' }]);
    });

    it('flags exactly the set number of hours, not one hour less', () => {
      expect(
        lineChecks({ ...OK, overtimeHours: '30', previousOvertimeHours: '10' }, RULES),
      ).toHaveLength(1);
      expect(
        lineChecks({ ...OK, overtimeHours: '29.5', previousOvertimeHours: '10' }, RULES),
      ).toEqual([]);
    });

    it('is not a spike when overtime fell, or when there was no earlier run to compare with', () => {
      expect(lineChecks({ ...OK, overtimeHours: '5', previousOvertimeHours: '40' }, RULES)).toEqual(
        [],
      );
      expect(
        lineChecks({ ...OK, overtimeHours: '60', previousOvertimeHours: null }, RULES),
      ).toEqual([]);
    });

    it('counts no overtime recorded last time as none', () => {
      expect(lineChecks({ ...OK, overtimeHours: '25', previousOvertimeHours: '0' }, RULES)).toEqual(
        [{ code: 'OVERTIME_SPIKE', text: 'Overtime up 25 h' }],
      );
    });
  });

  describe('pay change', () => {
    it('flags net pay up by the set share or more, to one decimal place', () => {
      const c = lineChecks({ ...OK, netPay: '112345.00' }, RULES); // +12.345% -> 12.3
      expect(c).toEqual([{ code: 'PAY_CHANGED', text: 'Pay up 12.3%' }]);
    });

    it('flags a fall as well', () => {
      expect(lineChecks({ ...OK, netPay: '85000.00' }, RULES)).toEqual([
        { code: 'PAY_CHANGED', text: 'Pay down 15%' },
      ]);
    });

    it('stays quiet below the share, and at exactly the share it speaks', () => {
      expect(lineChecks({ ...OK, netPay: '109999.00' }, RULES)).toEqual([]);
      expect(lineChecks({ ...OK, netPay: '110000.00' }, RULES)).toHaveLength(1);
    });

    it('has nothing to compare for a new starter, or after a last pay of nothing', () => {
      expect(lineChecks({ ...OK, previousNetPay: null }, RULES)).toEqual([]);
      expect(lineChecks({ ...OK, previousNetPay: '0.00' }, RULES)).toEqual([]);
    });
  });

  it('lists the checks in the order the Admin should act on them', () => {
    const c = lineChecks(
      {
        netPay: '150000.00',
        previousNetPay: '100000.00',
        overtimeHours: '40',
        previousOvertimeHours: '0',
        flags: ['NO_ATTENDANCE'],
        highlightForAdmin: true,
        hasBankDetails: false,
        bankDetailsChanged: false,
      },
      RULES,
    );
    expect(c.map((x) => x.code)).toEqual([
      'MISSING_BANK',
      'OVERTIME_SPIKE',
      'PAY_CHANGED',
      'NO_ATTENDANCE',
      'OWN_PAY',
    ]);
  });
});

describe('a line with nothing to pay', () => {
  it('says no pay is set up, first, when gross is zero', () => {
    const c = lineChecks(
      { ...OK, previousNetPay: null, grossPay: '0.00', netPay: '0.00', hasBankDetails: false },
      RULES,
    );
    expect(c.map((x) => x.code)).toEqual(['NO_PAY', 'MISSING_BANK']);
    expect(c[0]!.text).toBe('No pay set up');
  });

  it('leaves it to the attendance check when the zero is for want of attendance', () => {
    const c = lineChecks(
      { ...OK, previousNetPay: null, grossPay: '0', netPay: '0', flags: ['NO_ATTENDANCE'] },
      RULES,
    );
    expect(c.map((x) => x.code)).toEqual(['NO_ATTENDANCE']);
  });

  it('says nothing when there is pay', () => {
    expect(lineChecks({ ...OK, grossPay: '100000.00' }, RULES)).toEqual([]);
  });
});
