import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { startTestApp, type TestApp } from '../helpers/harness';

type Client = Awaited<ReturnType<TestApp['as']>>;

/**
 * Phase 6, slice 4: payroll, end to end through the API. The two worked examples in docs/05 §18 (PR1 monthly, PR2 weekly) are
 * the figures; the rest proves who may do what, that nothing about money or bank accounts leaks, and that the audit trail is written.
 */
describe('payroll: employees, runs, approval, payment and carry-forward', () => {
  let t: TestApp;
  const tag = randomBytes(3).toString('hex');
  let admin: Awaited<ReturnType<TestApp['createUser']>>;
  let ops: Awaited<ReturnType<TestApp['createUser']>>;
  let a: Client;
  let o: Client;
  let unitId: Record<string, string> = {};
  let monthlyId: string;
  let weeklyId: string;
  let taxId: string;
  let novRun: string;
  let weeklyRun: string;

  beforeAll(async () => {
    t = await startTestApp();
    admin = await t.createUser({ role: Role.ADMIN, totp: true });
    ops = await t.createUser({ role: Role.OPS_MANAGER });
    a = await t.as(admin);
    o = await t.as(ops);
    unitId = Object.fromEntries((await t.prisma.unit.findMany()).map((u) => [u.code, u.id]));
    taxId = (await t.prisma.taxRuleSet.findFirstOrThrow()).id;
  });
  afterAll(async () => {
    await t?.close();
  });

  const staffCode = (p: string) => `${p}-${tag}`;

  describe('who may see payroll', () => {
    it.each([
      ['a store attendant', Role.STORE_ATTENDANT, ['LOC-CAT']],
      ['a farm manager', Role.FARM_MANAGER, ['LOC-AKR']],
      ['the supply officer', Role.SUPPLY_OFFICER, ['LOC-SUP-HOLD']],
    ])('closes every payroll route to %s', async (_n, role, locs) => {
      const c = await t.as(await t.createUser({ role, locationCodes: locs }));
      for (const url of [
        '/payroll/employees',
        '/payroll/attendance?periodStart=2026-11-16',
        '/payroll/tax-rules',
        '/payroll/runs',
        '/payroll/remittances?month=2026-11',
        '/payroll/advances',
      ])
        expect((await c.get(url)).status, url).toBe(403);
      expect((await c.post('/payroll/runs', {})).status).toBe(403);
    });

    it('keeps final approval, the tax rules and locking with the Admin', async () => {
      const valid = {
        name: 'Another set',
        effectiveFrom: '2027-01-01',
        bands: [
          { upTo: '800000', rate: '0' },
          { upTo: null, rate: '0.2' },
        ],
        rentReliefPct: '0.2',
        rentReliefCap: '500000',
        pensionEmployeePct: '0.08',
        pensionEmployerPct: '0.1',
        nhfPct: '0.025',
        nsitfEmployerPct: '0.01',
        minimumWageAnnual: '840000',
      };
      expect((await o.post('/payroll/tax-rules', valid)).status).toBe(403);
      expect((await o.post(`/payroll/tax-rules/${taxId}/sign-off`, { note: 'ok ok' })).status).toBe(
        403,
      );
      expect((await o.post(`/payroll/tax-rules/${taxId}/active`, { isActive: false })).status).toBe(
        403,
      );
    });
  });

  describe('employees', () => {
    it('creates an employee, shows the payslip password once, and never returns the stored secrets', async () => {
      const res = await o.post('/payroll/employees', {
        staffCode: staffCode('M1'),
        fullName: 'Monthly Manager',
        designation: 'Shop manager',
        unitId: unitId.CATHEDRAL,
        startDate: '2025-01-01',
        payFrequency: 'MONTHLY',
        rateBasis: 'FIXED',
        nhfOptIn: true,
        annualRentPaid: '600000.00',
        rentEvidenceFileIds: ['evidence-file'],
        bankName: 'GTBank',
        accountNumber: '0123456789',
        bankAccountName: 'Monthly Manager',
        userId: ops.id,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.payslipPasswordOnce).toMatch(/^\d{6}$/);
      expect(JSON.stringify(res.body)).not.toContain('bankAccountNoEnc');
      expect(JSON.stringify(res.body)).not.toContain('payslipPasswordEnc');
      monthlyId = res.body.id;

      // The account number and the password are encrypted in the table.
      const row = await t.prisma.employee.findUniqueOrThrow({ where: { id: monthlyId } });
      expect(row.bankAccountNoEnc).toMatch(/^v1\./);
      expect(row.bankAccountNoEnc).not.toContain('0123456789');
      expect(row.payslipPasswordEnc).toMatch(/^v1\./);
    });

    it('masks the account number in the list and gives it only on the employee record', async () => {
      const list = await o.get('/payroll/employees');
      expect(list.body[0].accountNumber).toBe('******6789');
      const one = await o.get(`/payroll/employees/${monthlyId}`);
      expect(one.body.accountNumber).toBe('0123456789');
    });

    it('saves the pay entered with a new employee as their pay from the start date', async () => {
      // Starts after every run in this file, so it adds no line to them.
      const make = async (code: string, payFrequency: string, rateBasis: string, pay: string) => {
        const res = await o.post('/payroll/employees', {
          staffCode: staffCode(code),
          fullName: `Pay ${code}`,
          designation: 'Farm hand',
          unitId: unitId.CATHEDRAL,
          startDate: '2027-06-01',
          payFrequency,
          rateBasis,
          pay,
        });
        expect(res.status, JSON.stringify(res.body)).toBe(201);
        return t.prisma.salaryComponent.findMany({ where: { employeeId: res.body.id } });
      };
      const [salary] = await make('P1', 'MONTHLY', 'FIXED', '85000.00');
      expect(salary).toMatchObject({ type: 'BASIC', isPensionable: true });
      expect(salary!.amount.toFixed(2)).toBe('85000.00');
      expect(salary!.effectiveFrom.toISOString().slice(0, 10)).toBe('2027-06-01');
      const [daily] = await make('P2', 'WEEKLY', 'DAILY', '4500');
      expect(daily).toMatchObject({ type: 'DAILY_RATE', isPensionable: false });
    });

    it('refuses a repeated staff code, and a user already linked to another employee', async () => {
      const base = {
        designation: 'x',
        unitId: unitId.CATHEDRAL,
        startDate: '2025-01-01',
        payFrequency: 'MONTHLY',
        fullName: 'Dup',
      };
      expect(
        (await o.post('/payroll/employees', { ...base, staffCode: staffCode('M1') })).status,
      ).toBe(409);
      expect(
        (
          await o.post('/payroll/employees', {
            ...base,
            staffCode: staffCode('M9'),
            userId: ops.id,
          })
        ).status,
      ).toBe(409);
    });

    it('validates what it is given', async () => {
      const res = await o.post('/payroll/employees', {
        staffCode: staffCode('BAD'),
        fullName: 'Bad Account',
        designation: 'x',
        unitId: unitId.CATHEDRAL,
        startDate: '2025-01-01',
        payFrequency: 'MONTHLY',
        accountNumber: '123',
      });
      expect(res.status).toBe(400);
    });

    it('adds the monthly salary components', async () => {
      for (const [type, amount] of [
        ['BASIC', '150000.00'],
        ['HOUSING', '90000.00'],
        ['TRANSPORT', '60000.00'],
      ] as const) {
        const r = await o.post(`/payroll/employees/${monthlyId}/components`, {
          type,
          name: type,
          amount,
          isPensionable: true,
          effectiveFrom: '2025-01-01',
        });
        expect(r.status).toBe(201);
      }
    });

    it('creates a weekly employee on a daily rate', async () => {
      const res = await o.post('/payroll/employees', {
        staffCode: staffCode('W1'),
        fullName: 'Weekly Labourer',
        designation: 'Farm hand',
        unitId: unitId.AKURE_FARM,
        startDate: '2025-06-01',
        payFrequency: 'WEEKLY',
        rateBasis: 'DAILY',
      });
      expect(res.status).toBe(201);
      weeklyId = res.body.id;
      await o.post(`/payroll/employees/${weeklyId}/components`, {
        type: 'DAILY_RATE',
        name: 'Daily rate',
        amount: '4000.00',
        effectiveFrom: '2025-06-01',
      });
    });

    it('flags a bank detail change to the Admin and clears it on approval later', async () => {
      const before = await o.get(`/payroll/employees/${monthlyId}`);
      const res = await o.patch(`/payroll/employees/${monthlyId}`, {
        version: before.body.version,
        accountNumber: '0123456780',
      });
      expect(res.status).toBe(200);
      const note = await t.prisma.inAppNotification.findFirst({
        where: { userId: admin.id, type: 'payroll.bank-changed' },
      });
      expect(note).not.toBeNull();
      const audit = await t.prisma.auditLog.findFirst({
        where: { action: 'EMPLOYEE_UPDATED', entityId: monthlyId },
        orderBy: { at: 'desc' },
      });
      expect(JSON.stringify(audit)).not.toContain('0123456780'); // the audit trail masks the number
      // And an out-of-date edit is refused.
      expect(
        (
          await o.patch(`/payroll/employees/${monthlyId}`, {
            version: before.body.version,
            designation: 'x',
          })
        ).status,
      ).toBe(409);
    });
  });

  describe('tax rules', () => {
    it('refuses bands that do not rise or do not end open', async () => {
      const body = {
        name: 'Bad set',
        effectiveFrom: '2027-01-01',
        rentReliefPct: '0.2',
        rentReliefCap: '500000',
        pensionEmployeePct: '0.08',
        pensionEmployerPct: '0.1',
        nhfPct: '0.025',
        nsitfEmployerPct: '0.01',
        minimumWageAnnual: '840000',
      };
      const bad = await a.post('/payroll/tax-rules', {
        ...body,
        bands: [
          { upTo: '3000000', rate: '0.1' },
          { upTo: '800000', rate: '0.2' },
          { upTo: null, rate: '0.3' },
        ],
      });
      expect(bad.status).toBe(400);
      const closed = await a.post('/payroll/tax-rules', {
        ...body,
        bands: [{ upTo: '800000', rate: '0' }],
      });
      expect(closed.status).toBe(400);
    });

    it('shows the seeded set as not yet confirmed', async () => {
      const list = await o.get('/payroll/tax-rules');
      expect(list.body[0]).toMatchObject({ signedOff: false });
    });
  });

  describe('a monthly run (PR1)', () => {
    it('refuses dates that are not a whole month', async () => {
      const res = await o.post('/payroll/runs', {
        frequency: 'MONTHLY',
        periodStart: '2026-11-02',
        periodEnd: '2026-11-30',
        payDate: '2026-11-30',
      });
      expect(res.status).toBe(400);
    });

    it('calculates the line to the kobo and highlights the Operations Manager’s own line for the Admin', async () => {
      const res = await o.post('/payroll/runs', {
        frequency: 'MONTHLY',
        periodStart: '2026-11-01',
        periodEnd: '2026-11-30',
        payDate: '2026-11-30',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body).toMatchObject({
        number: 'PAY-M-2026-11',
        lines: 1,
        taxRulesSignedOff: false,
      });
      novRun = res.body.id;
      const run = (await o.get(`/payroll/runs/${novRun}`)).body;
      const l = run.lines[0];
      expect(l).toMatchObject({
        gross: '300000',
        pensionEmployee: '24000',
        nhf: '7500',
        paye: '29030',
        netPay: '239470',
        pensionEmployer: '30000',
        nsitf: '3000',
        salaryDue: '239470',
        highlightForAdmin: true,
      });
      expect(run.status).toBe('DRAFT');
    });

    it('shows a draft its totals, what to look at, and that there is nothing earlier to compare with', async () => {
      const run = (await o.get(`/payroll/runs/${novRun}`)).body;
      // a draft has no stored totals yet; the page still needs them
      expect(run.totals).toMatchObject({ gross: '300000.00', netPay: '239470.00' });
      expect(run.totals.remittances).toMatchObject({
        paye: '29030.00',
        pensionEmployee: '24000.00',
      });
      expect(run.taxRuleEffectiveFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(run.comparison).toEqual({
        previousNumber: null,
        grossChangePct: null,
        joined: 0,
        left: 0,
      });
      expect(run.preparedByName).toEqual(expect.any(String));
      const l = run.lines[0];
      expect(l.hasBankDetails).toBe(true);
      // no advance yet, so nothing owed
      expect(l.advanceBalance).toBe('0.00');
      // new bank details and the Operations Manager's own pay: both for the Admin to look at
      expect(l.checks).toEqual([
        { code: 'NEW_BANK', text: 'New bank details' },
        { code: 'OWN_PAY', text: "Operations Manager's own pay" },
      ]);
      // the bank account itself never rides along
      expect(JSON.stringify(run)).not.toContain('bankAccountNoEnc');
      expect(JSON.stringify(run)).not.toContain('0123456789');
    });

    it('does not let another run cover the same dates', async () => {
      const res = await o.post('/payroll/runs', {
        frequency: 'MONTHLY',
        periodStart: '2026-11-01',
        periodEnd: '2026-11-30',
        payDate: '2026-11-30',
      });
      expect(res.status).toBe(409);
    });

    it('recalculates when an adjustment is added or removed, and says why in the audit trail', async () => {
      const add = await o.post(`/payroll/runs/${novRun}/adjustments`, {
        employeeId: monthlyId,
        kind: 'BONUS',
        amount: '10000.00',
        reason: 'Target met',
      });
      expect(add.status).toBe(201);
      const withBonus = (await o.get(`/payroll/runs/${novRun}`)).body.lines[0];
      expect(withBonus.bonus).toBe('10000');
      expect(withBonus.manuallyAdjusted).toBe(true);
      expect(Number(withBonus.netPay)).toBeGreaterThan(239470);
      expect((await o.delete(`/payroll/runs/${novRun}/adjustments/${add.body.id}`)).status).toBe(
        200,
      );
      expect((await o.get(`/payroll/runs/${novRun}`)).body.lines[0].netPay).toBe('239470');
      const audit = await t.prisma.auditLog.findFirst({
        where: { action: 'PAYROLL_ADJUSTMENT_ADDED' },
      });
      expect(audit?.reason).toBe('Target met');
    });

    it('lets the approver comment only the Admin', async () => {
      const line = (await o.get(`/payroll/runs/${novRun}`)).body.lines[0];
      expect(
        (
          await o.patch(`/payroll/runs/${novRun}/lines/${line.id}`, {
            version: line.version,
            comment: 'Checked',
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await o.patch(`/payroll/runs/${novRun}/lines/${line.id}`, {
            version: line.version + 1,
            adminComment: 'x',
          })
        ).status,
      ).toBe(403);
    });

    it('is submitted for the Admin, who is told, and then it cannot be changed', async () => {
      const res = await o.post(`/payroll/runs/${novRun}/submit`);
      expect(res.status).toBe(200);
      expect(res.body.totals).toMatchObject({ gross: '300000.00', netPay: '239470.00' });
      expect(
        await t.prisma.inAppNotification.count({
          where: { userId: admin.id, type: 'payroll.submitted' },
        }),
      ).toBe(1);
      const adj = await o.post(`/payroll/runs/${novRun}/adjustments`, {
        employeeId: monthlyId,
        kind: 'BONUS',
        amount: '1.00',
        reason: 'late',
      });
      expect(adj.status).toBe(409);
    });

    it('shows the Admin the review: bank changes and the highlighted line', async () => {
      const r = (await a.get(`/payroll/runs/${novRun}/review`)).body;
      expect(r.bankChanges).toEqual(['Monthly Manager']);
      expect(r.highlighted).toEqual(['Monthly Manager']);
    });

    it('is approved by the Admin alone, and only once the unsigned tax rules are acknowledged or signed off', async () => {
      expect((await o.post(`/payroll/runs/${novRun}/approve`, {})).status).toBe(403);
      const blocked = await a.post(`/payroll/runs/${novRun}/approve`, {});
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.message).toMatch(/not been confirmed/i);
      expect(
        (
          await a.post(`/payroll/tax-rules/${taxId}/sign-off`, {
            note: 'Confirmed by the accountant, 24 Nov 2026',
          })
        ).status,
      ).toBe(200);
      const ok = await a.post(`/payroll/runs/${novRun}/approve`, { note: 'Looks right' });
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      expect(ok.body.status).toBe('APPROVED');
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'PAYROLL_RUN_APPROVED', entityId: novRun },
        }),
      ).toBe(1);
      // The bank-change flag has been seen and is cleared.
      expect(
        (await t.prisma.employee.findUniqueOrThrow({ where: { id: monthlyId } }))
          .bankDetailsChangedAt,
      ).toBeNull();
    });

    it('reaches the unit P&L as payroll cost: gross plus employer pension plus NSITF', async () => {
      const res = await a.get(`/finance/pnl/units?month=2026-11&unitId=${unitId.CATHEDRAL}`);
      expect(res.body.units[0].payrollCost).toBe('333000.00');
    });
  });

  describe('the bank schedule', () => {
    it('lists who to pay with the account number masked, and the CSV carries the real one and is audited', async () => {
      const preview = (await o.get(`/payroll/runs/${novRun}/bank-schedule`)).body;
      expect(preview.rows).toEqual([
        expect.objectContaining({
          accountNumber: '******6780',
          amount: '239470.00',
          narration: 'Salary PAY-M-2026-11',
        }),
      ]);
      const csv = await o.get(`/payroll/runs/${novRun}/bank-schedule.csv`);
      expect(csv.status).toBe(200);
      expect(csv.headers['content-type']).toMatch(/text\/csv/);
      expect(csv.text).toContain('beneficiary_name,account_number,bank_name,amount,narration');
      expect(csv.text).toContain(
        'Monthly Manager,0123456780,GTBank,239470.00,Salary PAY-M-2026-11',
      );
      const audit = await t.prisma.auditLog.findFirst({
        where: { action: 'PAYROLL_BANK_SCHEDULE_EXPORTED' },
      });
      expect(audit).not.toBeNull();
      expect(JSON.stringify(audit)).not.toContain('0123456780');
    });
  });

  describe('a weekly run (PR2)', () => {
    let attendanceId: string;

    it('flags a line with no confirmed attendance and pays it nothing', async () => {
      const res = await o.post('/payroll/runs', {
        frequency: 'WEEKLY',
        periodStart: '2026-11-16',
        periodEnd: '2026-11-22',
        payDate: '2026-11-20',
      });
      expect(res.status).toBe(201);
      expect(res.body.number).toBe('PAY-W-2026-W47');
      weeklyRun = res.body.id;
      const l = (await o.get(`/payroll/runs/${weeklyRun}`)).body.lines[0];
      expect(l.flags).toContain('NO_ATTENDANCE');
      expect(l.netPay).toBe('0');
      // no attendance and no bank account on file: both are things to clear, the missing account first
      expect(l.hasBankDetails).toBe(false);
      expect(l.checks.map((c: { code: string }) => c.code)).toEqual([
        'MISSING_BANK',
        'NO_ATTENDANCE',
      ]);
    });

    it('takes attendance, only counts it once confirmed, and then matches the worked example', async () => {
      const entered = await o.put('/payroll/attendance', {
        employeeId: weeklyId,
        periodStart: '2026-11-16',
        periodEnd: '2026-11-22',
        daysWorked: '5',
      });
      expect(entered.status).toBe(200);
      attendanceId = entered.body.id;
      await o.post(`/payroll/runs/${weeklyRun}/recalculate`);
      expect((await o.get(`/payroll/runs/${weeklyRun}`)).body.lines[0].netPay).toBe('0'); // not confirmed yet
      expect(
        (await o.post('/payroll/attendance/confirm', { ids: [attendanceId] })).body.confirmed,
      ).toBe(1);
      await o.post(`/payroll/runs/${weeklyRun}/recalculate`);
      const l = (await o.get(`/payroll/runs/${weeklyRun}`)).body.lines[0];
      expect(l).toMatchObject({
        gross: '20000',
        pensionEmployee: '1600',
        paye: '452.31',
        netPay: '17947.69',
        flags: [],
      });
    });

    it('refuses more days than the period has', async () => {
      const res = await o.put('/payroll/attendance', {
        employeeId: weeklyId,
        periodStart: '2026-11-16',
        periodEnd: '2026-11-22',
        daysWorked: '8',
      });
      expect(res.status).toBe(400);
    });

    it('goes through submit and approval, and its employee has no bank details so it is listed as missing', async () => {
      expect((await o.post(`/payroll/runs/${weeklyRun}/submit`)).status).toBe(200);
      expect((await a.post(`/payroll/runs/${weeklyRun}/approve`, {})).status).toBe(200);
      const s = (await o.get(`/payroll/runs/${weeklyRun}/bank-schedule`)).body;
      expect(s.rows).toEqual([]);
      expect(s.missing).toEqual(['Weekly Labourer']);
    });
  });

  describe('remittances', () => {
    it('adds PAYE, pension, NHF and NSITF across the monthly and weekly runs paid in the month', async () => {
      const r = (await o.get('/payroll/remittances?month=2026-11')).body;
      expect(r).toMatchObject({
        runs: 2,
        remittances: {
          paye: '29482.31',
          pensionEmployee: '25600.00',
          pensionEmployer: '32000.00',
          nhf: '7500.00',
          nsitf: '3200.00',
        },
      });
    });
  });

  describe('a rejected run goes back to the preparer', () => {
    it('is sent back with a note and the preparer is told', async () => {
      const c = await o.post('/payroll/runs', {
        frequency: 'WEEKLY',
        periodStart: '2026-11-23',
        periodEnd: '2026-11-29',
        payDate: '2026-11-27',
      });
      expect(c.status).toBe(201);
      await o.post(`/payroll/runs/${c.body.id}/submit`);
      expect((await o.post(`/payroll/runs/${c.body.id}/reject`, { note: 'x' })).status).toBe(403);
      const rej = await a.post(`/payroll/runs/${c.body.id}/reject`, {
        note: 'Attendance is missing',
      });
      expect(rej.status).toBe(200);
      expect((await o.get(`/payroll/runs/${c.body.id}`)).body).toMatchObject({
        status: 'DRAFT',
        rejectedNote: 'Attendance is missing',
      });
      expect(
        await t.prisma.inAppNotification.count({
          where: { userId: ops.id, type: 'payroll.rejected' },
        }),
      ).toBe(1);
      // Cancelled, the same period can be run again under a new number.
      expect((await o.post(`/payroll/runs/${c.body.id}/cancel`)).status).toBe(200);
      const again = await o.post('/payroll/runs', {
        frequency: 'WEEKLY',
        periodStart: '2026-11-23',
        periodEnd: '2026-11-29',
        payDate: '2026-11-27',
      });
      expect(again.status).toBe(201);
      expect(again.body.number).toBe('PAY-W-2026-W48-R2');
    });
  });

  describe('advances, part payments and the balance carried forward', () => {
    let advanceId: string;
    let decRun: string;

    it('raises an advance that the Operations Manager approves, and a second one needs the Admin', async () => {
      const c = await o.post('/payroll/advances', {
        employeeId: monthlyId,
        amount: '50000.00',
        reason: 'School fees',
        plan: 'INSTALMENTS',
        instalmentAmount: '10000.00',
      });
      expect(c.status).toBe(201);
      advanceId = c.body.id;
      expect(c.body.status).toBe('PENDING');
      expect((await o.post(`/payroll/advances/${advanceId}/approve`)).status).toBe(200);
      const second = await o.post('/payroll/advances', {
        employeeId: monthlyId,
        amount: '5000.00',
        reason: 'Medical',
        plan: 'LUMP_SUM',
      });
      expect((await o.post(`/payroll/advances/${second.body.id}/approve`)).status).toBe(403);
      expect((await a.post(`/payroll/advances/${second.body.id}/cancel`)).status).toBe(200);
    });

    it('pays part of November, keeps the rest as a balance, and shows that on the line', async () => {
      const res = await o.post(`/payroll/runs/${novRun}/payments`, {
        paidAt: '2026-11-30',
        payments: [{ employeeId: monthlyId, amount: '200000.00', reference: 'TRF-1' }],
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.status).toBe('PARTIALLY_PAID');
      const l = (await o.get(`/payroll/runs/${novRun}`)).body.lines[0];
      expect(l).toMatchObject({ amountPaid: '200000', balanceRetained: '39470' });
    });

    it('refuses to pay more than is due', async () => {
      const res = await o.post(`/payroll/runs/${novRun}/payments`, {
        paidAt: '2026-11-30',
        payments: [{ employeeId: monthlyId, amount: '40000.00' }],
      });
      expect(res.status).toBe(400);
    });

    it('brings the unpaid balance forward and takes the advance instalment in December', async () => {
      await a.post(`/payroll/runs/${novRun}/lock`);
      const res = await o.post('/payroll/runs', {
        frequency: 'MONTHLY',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-31',
        payDate: '2026-12-30',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      decRun = res.body.id;
      const l = (await o.get(`/payroll/runs/${decRun}`)).body.lines[0];
      // 239,470 net less the 10,000 instalment, plus 39,470 brought forward.
      expect(l).toMatchObject({
        advanceRecovery: '10000',
        netPay: '229470',
        broughtForward: '39470',
        salaryDue: '268940',
      });
    });

    it('compares December with the November run it follows, and only speaks up past the set share', async () => {
      const run = (await o.get(`/payroll/runs/${decRun}`)).body;
      // same gross as November, so no change; the one person is in both runs
      expect(run.comparison).toEqual({
        previousNumber: 'PAY-M-2026-11',
        grossChangePct: '0.0',
        joined: 0,
        left: 0,
      });
      // net pay fell from 239,470 to 229,470 (4.2%): under the default 10%, so no "pay changed" chip
      expect(run.lines[0].checks.map((c: { code: string }) => c.code)).not.toContain('PAY_CHANGED');

      // the share is a setting: with 4% as the limit the same line is flagged, in words
      await t.prisma.setting.create({
        data: {
          key: 'payroll.reviewPayChangePct',
          value: '0.0400',
          effectiveFrom: new Date('2026-12-02T00:00:00Z'),
        },
      });
      const again = (await o.get(`/payroll/runs/${decRun}`)).body;
      expect(again.lines[0].checks).toContainEqual({ code: 'PAY_CHANGED', text: 'Pay down 4.2%' });
    });

    it('applies the advance repayment when the Admin approves, and leaves the balance at 40,000', async () => {
      await o.post(`/payroll/runs/${decRun}/submit`);
      expect((await a.post(`/payroll/runs/${decRun}/approve`, {})).status).toBe(200);
      const adv = await o.get(`/payroll/advances/${advanceId}`);
      expect(adv.body.balance).toBe('40000');
      expect(adv.body.repayments).toHaveLength(1);
      // the run screen shows what is still owed on the advance
      expect((await o.get(`/payroll/runs/${decRun}`)).body.lines[0].advanceBalance).toBe(
        '40000.00',
      );
    });

    it('locks a run with the Admin only, and a locked run takes no more payments', async () => {
      const lockedRun = await t.prisma.payrollRun.findUniqueOrThrow({ where: { id: novRun } });
      expect(lockedRun.status).toBe('LOCKED');
      const res = await o.post(`/payroll/runs/${novRun}/payments`, {
        paidAt: '2026-12-01',
        payments: [{ employeeId: monthlyId, amount: '1.00' }],
      });
      expect(res.status).toBe(409);
      expect((await o.post(`/payroll/runs/${decRun}/lock`)).status).toBe(403);
    });
  });

  describe('nothing about money is open to others', () => {
    it('writes an audit row for each sensitive step', async () => {
      for (const action of [
        'EMPLOYEE_CREATED',
        'SALARY_COMPONENT_ADDED',
        'PAYROLL_RUN_CREATED',
        'PAYROLL_RUN_SUBMITTED',
        'PAYROLL_RUN_APPROVED',
        'PAYROLL_RUN_REJECTED',
        'PAYROLL_RUN_CANCELLED',
        'PAYROLL_PAYMENTS_RECORDED',
        'PAYROLL_RUN_LOCKED',
        'ATTENDANCE_CONFIRMED',
        'ADVANCE_REQUESTED',
        'ADVANCE_APPROVED',
        'TAX_RULE_SET_SIGNED_OFF',
      ])
        expect(await t.prisma.auditLog.count({ where: { action } }), action).toBeGreaterThan(0);
    });
  });
});
