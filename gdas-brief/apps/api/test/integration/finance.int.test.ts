import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { RecurringExpensesService } from '../../src/finance/recurring-expenses.service';
import { mkProduct } from '../helpers/fixtures';
import { startTestApp, type TestApp } from '../helpers/harness';

/**
 * Phase 6, slice 3: the finance views. The figures are written straight to the tables with known amounts, then read back through
 * the API as each role, so the sums, the reconciliation and who may see what are all proved together.
 */
describe('finance: revenue, P&L, cash, recurring expenses and month close', () => {
  let t: TestApp;
  const tag = randomBytes(3).toString('hex');
  const day = (d: string) => new Date(`${d}T00:00:00Z`);
  const n = (p: string) => `${p}-${tag}`;
  let admin: Awaited<ReturnType<TestApp['createUser']>>;
  let ops: Awaited<ReturnType<TestApp['createUser']>>;
  let unitId: Record<string, string> = {};
  let categoryId: string;

  beforeAll(async () => {
    t = await startTestApp();
    admin = await t.createUser({ role: Role.ADMIN, totp: true });
    ops = await t.createUser({ role: Role.OPS_MANAGER });
    unitId = Object.fromEntries((await t.prisma.unit.findMany()).map((u) => [u.code, u.id]));
    categoryId = (await t.prisma.expenseCategory.findFirstOrThrow({ where: { name: 'Utilities' } }))
      .id;

    const loc = await t.prisma.location.findFirstOrThrow({ where: { code: 'LOC-CAT' } });
    const product = await mkProduct(t, { name: `Item ${tag}`, baseUom: 'EACH' });
    const shift = await t.prisma.shift.create({
      data: {
        locationId: loc.id,
        userId: ops.id,
        businessDate: day('2026-03-10'),
        openingFloat: '0',
      },
    });
    // A sale of ₦100,000 that cost ₦64,000, ₦60,000 paid now and ₦40,000 on credit.
    const sale = await t.prisma.sale.create({
      data: {
        locationId: loc.id,
        shiftId: shift.id,
        cashierId: ops.id,
        status: 'COMPLETED',
        subtotal: '100000',
        total: '100000',
        paidNow: '60000',
        creditAmount: '40000',
        completedAt: new Date('2026-03-10T10:00:00Z'),
        businessDate: day('2026-03-10'),
        number: n('R'),
      },
    });
    const line = await t.prisma.saleLine.create({
      data: {
        saleId: sale.id,
        lineNo: 1,
        productId: product.id,
        productName: 'Item',
        qty: '100',
        qtyBase: '100',
        unitPrice: '1000',
        lineTotal: '100000',
        unitCost: '640',
        lineCost: '64000',
      },
    });
    // 10 came back for ₦10,000 and went back on the shelf: revenue 90,000, cost 64,000 less 10 x 640.
    const ret = await t.prisma.saleReturn.create({
      data: {
        saleId: sale.id,
        locationId: loc.id,
        status: 'COMPLETED',
        reason: 'Wrong item',
        refundAmount: '10000',
        refundMoney: '10000',
        refundMethod: 'CASH',
        processedById: ops.id,
        completedAt: new Date('2026-03-11T10:00:00Z'),
        businessDate: day('2026-03-11'),
        number: n('RTN'),
      },
    });
    await t.prisma.saleReturnLine.create({
      data: {
        returnId: ret.id,
        saleLineId: line.id,
        qty: '10',
        qtyBase: '10',
        restock: true,
        amount: '10000',
      },
    });
    await t.prisma.expense.create({
      data: {
        number: n('EXP1'),
        unitId: unitId.CATHEDRAL!,
        date: day('2026-03-12'),
        categoryId,
        description: 'Power',
        amount: '5000',
        status: 'APPROVED',
        submittedById: ops.id,
        approvedById: admin.id,
        approvedAt: new Date(),
        receiptFileIds: [],
      },
    });
    // An expense that is not approved yet must not count.
    await t.prisma.expense.create({
      data: {
        number: n('EXP2'),
        unitId: unitId.CATHEDRAL!,
        date: day('2026-03-12'),
        categoryId,
        description: 'Waiting',
        amount: '99999',
        status: 'PENDING_APPROVAL',
        submittedById: ops.id,
        confirmedById: ops.id,
        confirmedAt: new Date(),
        receiptFileIds: [],
      },
    });
    await t.prisma.pigSale.create({
      data: {
        number: n('PGS'),
        date: day('2026-03-15'),
        pigsCount: 10,
        amount: '200000',
        recordedById: ops.id,
      },
    });
    const farm = await t.prisma.farm.findFirstOrThrow({ where: { name: 'Akure farm' } });
    await t.prisma.farmSale.create({
      data: {
        number: n('FS'),
        farmId: farm.id,
        date: day('2026-03-20'),
        qtySold: '500',
        status: 'PRICED',
        recordedById: ops.id,
        buyerName: 'Market buyer',
        unitPrice: '100',
        pricedById: admin.id,
        pricedAt: new Date(),
        total: '50000',
        agentFee: '2000',
        logisticsCost: '1000',
      },
    });
    // Payroll: an approved run paid in March, ₦100,000 gross plus ₦10,000 employer pension and ₦1,000 NSITF.
    const rules = await t.prisma.taxRuleSet.findFirstOrThrow();
    const emp = await t.prisma.employee.create({
      data: {
        staffCode: n('E'),
        fullName: 'Test Employee',
        designation: 'Cashier',
        unitId: unitId.CATHEDRAL!,
        startDate: day('2025-01-01'),
        payFrequency: 'MONTHLY',
      },
    });
    const run = await t.prisma.payrollRun.create({
      data: {
        number: 'PAY-M-2026-03',
        frequency: 'MONTHLY',
        periodStart: day('2026-03-01'),
        periodEnd: day('2026-03-31'),
        payDate: day('2026-03-31'),
        taxRuleSetId: rules.id,
        status: 'APPROVED',
        preparedById: ops.id,
        approvedById: admin.id,
        approvedAt: new Date(),
      },
    });
    await t.prisma.payrollLine.create({
      data: {
        runId: run.id,
        employeeId: emp.id,
        unitId: unitId.CATHEDRAL!,
        gross: '100000',
        pensionEmployer: '10000',
        nsitf: '1000',
        netPay: '90000',
      },
    });
    await t.prisma.payrollPayment.create({
      data: {
        runId: run.id,
        employeeId: emp.id,
        amount: '30000',
        paidAt: new Date('2026-03-31T10:00:00Z'),
        recordedById: admin.id,
      },
    });
    const customer = await t.prisma.customer.create({
      data: {
        name: 'Payer',
        phone: `+2348066${tag.replace(/\D/g, '1').padEnd(6, '1').slice(0, 6)}1`,
      },
    });
    await t.prisma.customerPayment.create({
      data: {
        number: n('RCP'),
        customerId: customer.id,
        businessDate: day('2026-03-12'),
        amount: '5000',
        method: 'CASH',
        locationId: loc.id,
        recordedById: ops.id,
        unallocated: '5000',
      },
    });
  });
  afterAll(async () => {
    await t?.close();
  });

  describe('who may see finance', () => {
    it.each([
      ['a store attendant', Role.STORE_ATTENDANT, ['LOC-CAT']],
      ['a farm manager', Role.FARM_MANAGER, ['LOC-AKR']],
      ['the supply officer', Role.SUPPLY_OFFICER, ['LOC-SUP-HOLD']],
    ])('closes every finance route to %s', async (_n, role, locs) => {
      const u = await t.createUser({ role, locationCodes: locs });
      const c = await t.as(u);
      for (const url of [
        '/finance/revenue?month=2026-03',
        '/finance/pnl/units?month=2026-03',
        '/finance/pnl/consolidated?month=2026-03',
        '/finance/cash-position?month=2026-03',
        '/finance/recurring-expenses',
        '/finance/closed-months',
      ])
        expect((await c.get(url)).status, url).toBe(403);
    });

    it('gives the Operations Manager revenue and unit P&L but not the consolidated P&L, the cash position or month close', async () => {
      const c = await t.as(ops);
      expect((await c.get('/finance/revenue?month=2026-03')).status).toBe(200);
      expect((await c.get('/finance/pnl/units?month=2026-03')).status).toBe(200);
      expect((await c.get('/finance/pnl/consolidated?month=2026-03')).status).toBe(403);
      expect((await c.get('/finance/cash-position?month=2026-03')).status).toBe(403);
      expect((await c.post('/finance/closed-months', { month: '2026-03' })).status).toBe(403);
      expect(
        (await c.post('/finance/closed-months/reopen', { month: '2026-03', reason: 'Because' }))
          .status,
      ).toBe(403);
    });

    it('refuses a period that names both a month and dates, or neither', async () => {
      const c = await t.as(admin);
      expect(
        (await c.get('/finance/revenue?month=2026-03&from=2026-03-01&to=2026-03-31')).status,
      ).toBe(400);
      expect((await c.get('/finance/revenue')).status).toBe(400);
    });
  });

  describe('revenue (the Revenue tracker sheet)', () => {
    it('puts each unit’s revenue in its week and adds the totals, with returns taken off', async () => {
      const c = await t.as(admin);
      const res = await c.get('/finance/revenue?month=2026-03');
      expect(res.status).toBe(200);
      const g = res.body.grid;
      // Cathedral: 100,000 on the 10th less 10,000 returned on the 11th; Piggery 200,000; Akure farm 50,000.
      expect(g.unitTotals[unitId.CATHEDRAL!]).toBe('90000.00');
      expect(g.unitTotals[unitId.PIGGERY!]).toBe('200000.00');
      expect(g.unitTotals[unitId.AKURE_FARM!]).toBe('50000.00');
      expect(g.grandTotal).toBe('340000.00');
      const week = g.weeks.find((w: { start: string }) => w.start === '2026-03-09');
      expect(week.byUnit[unitId.CATHEDRAL!]).toBe('90000.00');
    });

    it('credits a payment to the unit that earned each invoice it paid, not to where it was taken (docs/13 #10)', async () => {
      const loc = await t.prisma.location.findFirstOrThrow({ where: { code: 'LOC-CAT' } });
      const buyer = await t.prisma.customer.create({
        data: {
          name: 'Supply buyer',
          phone: `+2348077${tag.replace(/\D/g, '2').padEnd(6, '2').slice(0, 6)}2`,
        },
      });
      const invoice = await t.prisma.invoice.create({
        data: {
          number: n('INV-SUP'),
          source: 'SUPPLY',
          customerId: buyer.id,
          unitId: unitId.SUPPLY!,
          issueDate: day('2026-05-04'),
          dueDate: day('2026-05-20'),
          amount: '30000',
          amountPaid: '30000',
          status: 'PAID',
        },
      });
      // ₦50,000 taken at the Cathedral till: ₦30,000 pays the supply invoice, ₦20,000 waits on account.
      const pay = await t.prisma.customerPayment.create({
        data: {
          number: n('RCP-SUP'),
          customerId: buyer.id,
          businessDate: day('2026-05-10'),
          amount: '50000',
          method: 'TRANSFER',
          locationId: loc.id,
          recordedById: ops.id,
          unallocated: '20000',
        },
      });
      await t.prisma.paymentAllocation.create({
        data: { paymentId: pay.id, invoiceId: invoice.id, amount: '30000' },
      });
      // And ₦7,000 taken centrally, with no till and no invoice: unattributed.
      await t.prisma.customerPayment.create({
        data: {
          number: n('RCP-HQ'),
          customerId: buyer.id,
          businessDate: day('2026-05-11'),
          amount: '7000',
          method: 'TRANSFER',
          recordedById: ops.id,
          unallocated: '7000',
        },
      });
      const cash = (await (await t.as(admin)).get('/finance/revenue?month=2026-05')).body
        .cashCollected;
      expect(cash.byUnit[unitId.SUPPLY!]).toBe('30000.00');
      expect(cash.byUnit[unitId.CATHEDRAL!]).toBe('20000.00');
      expect(cash.unattributed).toBe('7000.00');
      expect(cash.total).toBe('57000.00');
    });

    it('shows cash collected next to revenue so the two are never confused', async () => {
      const c = await t.as(admin);
      const res = await c.get('/finance/revenue?month=2026-03');
      // Cathedral: 60,000 paid at the till plus 5,000 a customer paid on account, less 10,000 handed back on the return.
      expect(res.body.cashCollected.byUnit[unitId.CATHEDRAL!]).toBe('55000.00');
      expect(res.body.cashCollected.total).toBe('55000.00');
    });
  });

  describe('unit P&L', () => {
    it('works out revenue, cost, expenses and payroll for a unit, counting only approved expenses', async () => {
      const c = await t.as(ops);
      const res = await c.get(`/finance/pnl/units?month=2026-03&unitId=${unitId.CATHEDRAL}`);
      expect(res.status).toBe(200);
      const u = res.body.units[0];
      expect(u.revenue).toBe('90000.00');
      expect(u.costOfSales).toBe('57600.00'); // 64,000 less 10 x 640 back on the shelf
      expect(u.expensesTotal).toBe('5000.00');
      expect(u.payrollCost).toBe('111000.00');
      // 90,000 - 57,600 - 5,000 - 111,000
      expect(u.operatingResult).toBe('-83600.00');
    });

    it('takes the farm’s agent and transport costs off the farm sale', async () => {
      const c = await t.as(admin);
      const res = await c.get(`/finance/pnl/units?month=2026-03&unitId=${unitId.AKURE_FARM}`);
      expect(res.body.units[0]).toMatchObject({
        revenue: '50000.00',
        costOfSales: '3000.00',
        operatingResult: '47000.00',
      });
    });

    it('compares with the month before', async () => {
      const c = await t.as(admin);
      const res = await c.get(
        `/finance/pnl/units?month=2026-03&compare=previous&unitId=${unitId.PIGGERY}`,
      );
      expect(res.body.comparison).toEqual({ from: '2026-02-01', to: '2026-02-28' });
      expect(res.body.units[0].previous.revenue).toBe('0.00');
      expect(res.body.units[0].revenueChangePct).toBeNull(); // nothing to compare with
    });
  });

  describe('consolidated P&L (Admin only)', () => {
    it('adds the units up and reconciles to external revenue minus external costs', async () => {
      const c = await t.as(admin);
      const res = await c.get('/finance/pnl/consolidated?month=2026-03');
      expect(res.status).toBe(200);
      const p = res.body.consolidated;
      expect(p.revenue).toBe('340000.00');
      expect(p.costOfSales).toBe('60600.00'); // 57,600 + 3,000
      expect(p.expensesTotal).toBe('5000.00');
      expect(p.payrollCost).toBe('111000.00');
      // 340,000 - 60,600 - 5,000 - 111,000
      expect(p.operatingResult).toBe('163400.00');
      expect(p.reconciliation).toMatchObject({
        differenceFromResult: '0.00',
        transfersBalanced: true,
        ok: true,
      });
    });
  });

  describe('cash position (Admin only)', () => {
    it('sets recorded cash in against recorded payments out', async () => {
      const c = await t.as(admin);
      const res = await c.get('/finance/cash-position?month=2026-03');
      expect(res.status).toBe(200);
      expect(res.body.cashIn.collected).toBe('55000.00');
      expect(res.body.cashOut.payrollPayments).toBe('30000.00');
      expect(res.body.net).toBe('25000.00');
    });
  });

  describe('recurring expenses', () => {
    let ruleId: string;

    it('lets the Operations Manager keep rules, and rejects a weekly rule on a day that does not exist', async () => {
      const c = await t.as(ops);
      const bad = await c.post('/finance/recurring-expenses', {
        unitId: unitId.CATHEDRAL,
        categoryId,
        description: 'Bad',
        amount: '1000.00',
        frequency: 'WEEKLY',
        dayOfPeriod: 9,
        startDate: '2026-01-01',
      });
      expect(bad.status).toBe(400);
      const ok = await c.post('/finance/recurring-expenses', {
        unitId: unitId.CATHEDRAL,
        categoryId,
        description: 'Shop rent',
        amount: '25000.00',
        frequency: 'MONTHLY',
        dayOfPeriod: 5,
        startDate: '2026-01-01',
      });
      expect(ok.status).toBe(201);
      ruleId = ok.body.id;
    });

    it('writes an approved expense for each date that has come due, and never twice', async () => {
      const svc = t.app.get(RecurringExpensesService);
      expect(await svc.generateDue('2026-03-31')).toEqual({ created: 3, skippedClosed: 0 });
      expect(await svc.generateDue('2026-03-31')).toEqual({ created: 0, skippedClosed: 0 });
      const rows = await t.prisma.expense.findMany({
        where: { recurringRuleId: ruleId },
        orderBy: { date: 'asc' },
      });
      expect(rows.map((r) => r.date.toISOString().slice(0, 10))).toEqual([
        '2026-01-05',
        '2026-02-05',
        '2026-03-05',
      ]);
      expect(rows.every((r) => r.status === 'APPROVED' && r.source === 'RECURRING')).toBe(true);
      expect(await t.prisma.auditLog.count({ where: { action: 'EXPENSE_AUTO_CREATED' } })).toBe(3);
    });

    it('counts the generated expense in the unit P&L', async () => {
      const c = await t.as(admin);
      const res = await c.get(`/finance/pnl/units?month=2026-03&unitId=${unitId.CATHEDRAL}`);
      expect(res.body.units[0].expensesTotal).toBe('30000.00');
    });

    it('stops generating when the rule is switched off', async () => {
      const c = await t.as(admin);
      expect(
        (await c.patch(`/finance/recurring-expenses/${ruleId}`, { isActive: false })).status,
      ).toBe(200);
      expect(await t.app.get(RecurringExpensesService).generateDue('2026-06-30')).toEqual({
        created: 0,
        skippedClosed: 0,
      });
    });
  });

  describe('closing a month', () => {
    const submit = (c: Awaited<ReturnType<TestApp['as']>>, date: string) =>
      c.post('/expenses', {
        date,
        categoryId,
        description: 'Late bill',
        unitId: unitId.CATHEDRAL,
        amount: '1000.00',
        receiptFileIds: [],
      });

    it('is the Admin’s alone, and is recorded in the audit log', async () => {
      const res = await (await t.as(admin)).post('/finance/closed-months', { month: '2026-03' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ month: '2026-03', isClosed: true });
      expect(await t.prisma.auditLog.count({ where: { action: 'MONTH_CLOSED' } })).toBe(1);
      expect(
        (await (await t.as(admin)).post('/finance/closed-months', { month: '2026-03' })).status,
      ).toBe(409);
    });

    it('stops an expense being dated in the closed month, and lets one through in an open month', async () => {
      const c = await t.as(ops);
      const closed = await submit(c, '2026-03-20');
      expect(closed.status).toBe(409);
      expect(closed.body.error.message).toMatch(/closed/i);
      expect((await submit(c, '2026-04-02')).status).toBe(201);
    });

    it('lets the Admin reopen with a reason, after which the month takes expenses again', async () => {
      const a = await t.as(admin);
      expect(
        (await a.post('/finance/closed-months/reopen', { month: '2026-03', reason: 'x' })).status,
      ).toBe(400);
      expect(
        (
          await a.post('/finance/closed-months/reopen', {
            month: '2026-03',
            reason: 'Missed utility bill',
          })
        ).status,
      ).toBe(200);
      expect(await t.prisma.auditLog.count({ where: { action: 'MONTH_REOPENED' } })).toBe(1);
      expect((await submit(await t.as(ops), '2026-03-20')).status).toBe(201);
      const list = await a.get('/finance/closed-months');
      expect(list.body[0]).toMatchObject({
        month: '2026-03',
        isClosed: false,
        reason: 'Missed utility bill',
      });
    });
  });
});
