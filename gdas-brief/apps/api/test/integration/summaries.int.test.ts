import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, addBusinessDays, businessDate } from '@gdas/shared';
import { MemoryFileStorage } from '../../src/files/file-storage';
import { SummaryDeliveryService } from '../../src/reports/summary-delivery.service';
import { PdfService } from '../../src/pdf/pdf.service';
import { startTestApp, type TestApp } from '../helpers/harness';

type Client = Awaited<ReturnType<TestApp['as']>>;

/**
 * Phase 6, slice 7: the finance, payroll and piggery reports, the scheduled summaries (Saturday, month-end, end of day) and the
 * dashboard cards and preferences. Figures are written straight to the tables, then read back through the API as each role.
 */
describe('reports, summaries and dashboards for finance and payroll', () => {
  let t: TestApp;
  const storage = new MemoryFileStorage();
  const tag = randomBytes(3).toString('hex');
  const day = (d: string) => new Date(`${d}T00:00:00Z`);
  let admin: Awaited<ReturnType<TestApp['createUser']>>;
  let ops: Awaited<ReturnType<TestApp['createUser']>>;
  let a: Client;
  let o: Client;
  let unitId: Record<string, string> = {};
  let locCat: string;
  const today = businessDate();

  beforeAll(async () => {
    t = await startTestApp({ fileStorage: storage });
    admin = await t.createUser({ role: Role.ADMIN, totp: true });
    ops = await t.createUser({ role: Role.OPS_MANAGER });
    a = await t.as(admin);
    o = await t.as(ops);
    unitId = Object.fromEntries((await t.prisma.unit.findMany()).map((u) => [u.code, u.id]));
    locCat = (await t.prisma.location.findFirstOrThrow({ where: { code: 'LOC-CAT' } })).id;

    // March 2026: a pig sale, an approved expense and an approved payroll run.
    const category = await t.prisma.expenseCategory.findFirstOrThrow({
      where: { name: 'Utilities' },
    });
    await t.prisma.pigSale.create({
      data: {
        number: `PGS-${tag}`,
        date: day('2026-03-15'),
        buyerName: 'Buyer',
        pigsCount: 10,
        amount: '200000',
        amountPaid: '200000',
        status: 'PAID',
        recordedById: ops.id,
      },
    });
    await t.prisma.expense.create({
      data: {
        number: `EXP-${tag}`,
        unitId: unitId.CATHEDRAL!,
        date: day('2026-03-12'),
        categoryId: category.id,
        description: 'Power',
        amount: '5000',
        status: 'APPROVED',
        submittedById: ops.id,
        approvedById: admin.id,
        approvedAt: new Date(),
        receiptFileIds: [],
      },
    });
    const rules = await t.prisma.taxRuleSet.findFirstOrThrow();
    const emp = await t.prisma.employee.create({
      data: {
        staffCode: `E-${tag}`,
        fullName: 'Test Employee',
        designation: 'Cashier',
        unitId: unitId.CATHEDRAL!,
        startDate: day('2025-01-01'),
        payFrequency: 'MONTHLY',
      },
    });
    const run = await t.prisma.payrollRun.create({
      data: {
        number: `PAY-M-2026-03`,
        frequency: 'MONTHLY',
        periodStart: day('2026-03-01'),
        periodEnd: day('2026-03-31'),
        payDate: day('2026-03-31'),
        taxRuleSetId: rules.id,
        status: 'APPROVED',
        preparedById: ops.id,
        approvedById: admin.id,
        approvedAt: new Date(),
        totals: { netPay: '90000.00', employerCost: '111000.00' },
      },
    });
    await t.prisma.payrollLine.create({
      data: {
        runId: run.id,
        employeeId: emp.id,
        unitId: unitId.CATHEDRAL!,
        gross: '100000',
        pensionEmployee: '8000',
        pensionEmployer: '10000',
        nsitf: '1000',
        paye: '2000',
        overtime: '5000',
        netPay: '90000',
        salaryDue: '90000',
        balanceRetained: '90000',
      },
    });
    await t.prisma.advance.create({
      data: {
        number: `ADV-${tag}`,
        employeeId: emp.id,
        amount: '50000',
        balance: '40000',
        reason: 'Fees',
        requestedById: ops.id,
        status: 'ACTIVE',
        plan: 'LUMP_SUM',
      },
    });
  });
  afterAll(async () => {
    await t?.close();
  });

  const run = (c: Client, key: string, q = 'from=2026-03-01&to=2026-03-31') =>
    c.get(`/reports/${key}?${q}`);

  describe('finance, piggery and payroll reports', () => {
    it('lists them for the Admin and the Operations Manager, with the company-wide ones for the Admin only', async () => {
      const mine = (await o.get('/reports')).body.items.map((r: { key: string }) => r.key);
      const all = (await a.get('/reports')).body.items.map((r: { key: string }) => r.key);
      expect(mine).toEqual(
        expect.arrayContaining([
          'finance.unit-pnl',
          'finance.expenses',
          'payroll.summary',
          'payroll.remittance',
          'piggery.summary',
        ]),
      );
      expect(mine).not.toContain('finance.consolidated-pnl');
      expect(mine).not.toContain('finance.cash-position');
      expect(mine).not.toContain('payroll.revenue-ratio');
      expect(all).toEqual(
        expect.arrayContaining([
          'finance.consolidated-pnl',
          'finance.cash-position',
          'payroll.revenue-ratio',
        ]),
      );
      expect((await run(o, 'finance.consolidated-pnl')).status).toBe(404);
    });

    it('closes every one of them to the other roles', async () => {
      for (const [role, locs] of [
        [Role.STORE_ATTENDANT, ['LOC-CAT']],
        [Role.FARM_MANAGER, ['LOC-AKR']],
        [Role.SUPPLY_OFFICER, ['LOC-SUP-HOLD']],
      ] as const) {
        const c = await t.as(await t.createUser({ role, locationCodes: [...locs] }));
        for (const key of [
          'finance.revenue',
          'finance.expenses',
          'payroll.summary',
          'payroll.ytd',
          'piggery.summary',
        ])
          expect((await run(c, key)).status, `${role} ${key}`).toBe(404);
      }
    });

    it('works out the figures', async () => {
      const rev = (await run(a, 'finance.revenue')).body;
      expect(rev.rows.find((r: { unit: string }) => r.unit === 'Piggery')).toMatchObject({
        revenue: '200000.00',
      });
      const exp = (await run(o, 'finance.expenses')).body;
      expect(exp.rows).toEqual([
        expect.objectContaining({
          unit: 'Cathedral store',
          category: 'Utilities',
          amount: '5000.00',
        }),
      ]);
      const pay = (await run(o, 'payroll.summary')).body;
      expect(pay.rows[0]).toMatchObject({
        name: 'Test Employee',
        gross: '100000.00',
        paye: '2000.00',
        net: '90000.00',
      });
      expect((await run(o, 'payroll.cost-by-unit')).body.totals.cost).toBe('111000.00');
      expect((await run(o, 'payroll.remittance')).body.rows[0]).toMatchObject({
        what: 'PAYE (income tax)',
        amount: '2000.00',
      });
      expect((await run(o, 'payroll.overtime')).body.totals.overtime).toBe('5000.00');
      expect((await run(o, 'payroll.ytd')).body.totals.gross).toBe('100000.00');
      expect((await run(o, 'payroll.advances')).body.totals.balance).toBe('40000.00');
      expect(
        (await run(o, 'piggery.summary')).body.rows.find(
          (r: { line: string }) => r.line === 'Pigs sold',
        ).value,
      ).toBe('10');
      const ratio = (await run(a, 'payroll.revenue-ratio')).body.rows;
      // Piggery sold ₦200,000 and paid no wages; the Cathedral store paid wages but sold nothing in the period.
      expect(ratio.find((r: { unit: string }) => r.unit === 'Piggery').ratio).toBe('0.0');
      expect(ratio.find((r: { unit: string }) => r.unit === 'Cathedral store').ratio).toBeNull();
      const c = (await run(a, 'finance.consolidated-pnl')).body;
      expect(c.note).toMatch(/Checks out/);
    });

    it('audits an export of payroll data', async () => {
      const res = await a.get('/reports/payroll.summary/export.xlsx?from=2026-03-01&to=2026-03-31');
      expect(res.status).toBe(200);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'REPORT_EXPORTED', entityId: 'payroll.summary' },
        }),
      ).toBe(1);
    });
  });

  describe('the Saturday weekly summary', () => {
    it('is the Admin’s alone', async () => {
      expect((await o.get('/summaries/weekly')).status).toBe(403);
      expect((await o.post('/summaries/weekly/send-now')).status).toBe(403);
      expect((await a.get('/summaries/weekly')).status).toBe(200);
    });

    it('leaves out a date whose till is still open, then picks it up once closed, and never repeats a date', async () => {
      const open = addBusinessDays(today, -1);
      const shift = await t.prisma.shift.create({
        data: {
          locationId: locCat,
          userId: ops.id,
          businessDate: day(open),
          openingFloat: '0',
          status: 'OPEN',
        },
      });
      const first = await a.post('/summaries/weekly/send-now');
      expect(first.status, JSON.stringify(first.body)).toBe(200);
      expect(first.body.status).toBe('SENT');
      expect(first.body.deferred).toEqual([open]);
      const run1 = await t.prisma.weeklySummaryRun.findUniqueOrThrow({
        where: { id: first.body.runId },
      });
      expect(run1.includedBusinessDates.map((d) => d.toISOString().slice(0, 10))).not.toContain(
        open,
      );
      expect(run1.includedBusinessDates).toHaveLength(6);

      // The email goes to every Admin, with the summary attached as a document and no PDF made until the worker does it.
      const admins = await t.prisma.user.count({ where: { role: 'ADMIN', status: 'ACTIVE' } });
      const mails = await t.prisma.outboundMessage.findMany({
        where: { templateKey: 'report.weekly_summary' },
      });
      expect(mails).toHaveLength(admins);
      expect(mails[0]!.attachmentFileIds[0]).toMatch(/^doc:/);
      expect(mails[0]!.body).toContain('Business dates covered');

      // Nothing new yet: asking again sends the last one again rather than covering anything twice.
      const again = await a.post('/summaries/weekly/send-now');
      expect(again.body.status).toBe('RESENT');
      expect(await t.prisma.weeklySummaryRun.count()).toBe(1);

      await t.prisma.shift.update({ where: { id: shift.id }, data: { status: 'CLOSED' } });
      const second = await a.post('/summaries/weekly/send-now');
      expect(second.body.status).toBe('SENT');
      const run2 = await t.prisma.weeklySummaryRun.findUniqueOrThrow({
        where: { id: second.body.runId },
      });
      expect(run2.includedBusinessDates.map((d) => d.toISOString().slice(0, 10))).toEqual([open]);
    });

    it('renders as an Admin-only PDF with the sections in it', async () => {
      const runRow = await t.prisma.weeklySummaryRun.findFirstOrThrow({
        orderBy: { createdAt: 'asc' },
      });
      expect(
        (await o.post('/documents', { kind: 'WEEKLY_SUMMARY', entityId: runRow.id })).status,
      ).toBe(403);
      const res = await a.post('/documents', { kind: 'WEEKLY_SUMMARY', entityId: runRow.id });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      await t.app.get(PdfService).generate(res.body.id);
      const doc = await t.prisma.generatedDocument.findUniqueOrThrow({
        where: { id: res.body.id },
      });
      expect(doc.status).toBe('READY');
      const file = await t.prisma.fileObject.findUniqueOrThrow({ where: { id: doc.fileId! } });
      expect((await storage.get(file.key)).subarray(0, 5).toString()).toBe('%PDF-');
    });
  });

  describe('the month-end pack', () => {
    it('is the Admin’s alone', async () => {
      expect((await o.get('/summaries/month-end')).status).toBe(403);
      expect((await o.post('/summaries/month-end', { month: '2026-03' })).status).toBe(403);
      expect((await o.get('/summaries/month-end/2026-03/workbook')).status).toBe(403);
    });

    it('makes the pack with the profit and loss, payroll and tax figures, emails it with its workbook, and audits the download', async () => {
      const made = await a.post('/summaries/month-end', { month: '2026-03' });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      const admins = await t.prisma.user.count({ where: { role: 'ADMIN', status: 'ACTIVE' } });
      expect(made.body.emailed).toBe(admins);
      const pack = (await a.get('/summaries/month-end/2026-03')).body;
      const titles = pack.content.sections.map((s: { title: string }) => s.title);
      expect(titles).toEqual(
        expect.arrayContaining([
          'Profit and loss by unit',
          'Tax and pension owed for the month',
          'Receivables (what customers owe)',
          'Stock value by location (at cost)',
        ]),
      );
      const remit = pack.content.sections.find((s: { title: string }) =>
        s.title.startsWith('Tax and pension'),
      );
      expect(remit.rows[0]).toEqual({ what: 'PAYE (income tax)', amount: '2000.00' });
      const mail = await t.prisma.outboundMessage.findFirstOrThrow({
        where: { templateKey: 'report.month_end_pack' },
      });
      expect(mail.attachmentFileIds.some((x) => x.startsWith('doc:'))).toBe(true);
      expect(mail.attachmentFileIds.some((x) => x.startsWith('file:'))).toBe(true);

      const xlsx = await a.get('/summaries/month-end/2026-03/workbook');
      expect(xlsx.status).toBe(200);
      expect(xlsx.headers['content-type']).toMatch(/spreadsheetml/);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'REPORT_EXPORTED', entityType: 'MonthEndPack' },
        }),
      ).toBe(1);
      expect((await a.get('/summaries/month-end')).body[0]).toMatchObject({ month: '2026-03' });
    });

    it('renders as a PDF for the Admin', async () => {
      const pack = await t.prisma.monthEndPack.findFirstOrThrow();
      const res = await a.post('/documents', { kind: 'MONTH_END_PACK', entityId: pack.id });
      expect(res.status).toBe(201);
      await t.app.get(PdfService).generate(res.body.id);
      expect(
        (await t.prisma.generatedDocument.findUniqueOrThrow({ where: { id: res.body.id } })).status,
      ).toBe('READY');
    });

    it('is made by the evening job only on the last day of the month, and only once', async () => {
      const svc = t.app.get(SummaryDeliveryService);
      expect(await svc.runMonthEnd('2026-04-29')).toEqual({ due: false });
      const sent = await svc.runMonthEnd('2026-04-30');
      expect(sent).toMatchObject({ due: true, month: '2026-04' });
      expect(await svc.runMonthEnd('2026-04-30')).toMatchObject({ due: true, alreadySent: true });
    });
  });

  describe('the end-of-day summary', () => {
    it('is emailed to the Admin once when a store day is closed', async () => {
      const closed = await t.prisma.storeDay.create({
        data: {
          locationId: locCat,
          businessDate: day(today),
          summary: { salesCount: 12, salesTotal: '240000.00', cashVariance: '0.00' },
        },
      });
      const svc = t.app.get(SummaryDeliveryService);
      expect(await svc.endOfDay()).toEqual({ announced: 1 });
      expect(await svc.endOfDay()).toEqual({ announced: 0 });
      const mail = await t.prisma.outboundMessage.findFirstOrThrow({
        where: { templateKey: 'report.end_of_day', entityId: closed.id },
      });
      expect(mail.subject).toContain('Cathedral store');
      expect(mail.body).toContain('240000.00');
    });
  });

  describe('dashboards', () => {
    it('gives the Admin the company-wide result and payroll, and the Operations Manager the units but not the company result', async () => {
      const ad = (await a.get('/dashboards/me?period=month')).body;
      expect(ad.sections.finance.company).toMatchObject({ transfersBalanced: true });
      expect(ad.sections.payroll).toMatchObject({
        advancesOutstanding: '40000.00',
        advancesRunning: 1,
      });
      const op = (await o.get('/dashboards/me?period=month')).body;
      expect(op.sections.finance.company).toBeUndefined();
      expect(op.sections.finance.unitResults.length).toBeGreaterThan(0);
      // Each unit carries its code and type, so the web app can give it its colour.
      expect(op.sections.finance.revenueByUnit[0]).toMatchObject({
        code: expect.any(String),
        type: expect.any(String),
      });
      expect(op.sections.payroll).toBeDefined();
    });

    it('gives store staff no finance or payroll cards', async () => {
      const c = await t.as(
        await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
      );
      const d = (await c.get('/dashboards/me')).body;
      expect(d.sections.finance).toBeUndefined();
      expect(d.sections.payroll).toBeUndefined();
    });

    it('remembers which cards a person hid and the order they chose', async () => {
      expect((await o.get('/dashboards/preferences')).body).toEqual({ hidden: [], order: [] });
      const saved = await o.put('/dashboards/preferences', {
        hidden: ['farm'],
        order: ['payroll', 'finance'],
      });
      expect(saved.status).toBe(200);
      expect((await o.get('/dashboards/me')).body.preference).toEqual({
        hidden: ['farm'],
        order: ['payroll', 'finance'],
      });
      expect((await a.get('/dashboards/preferences')).body).toEqual({ hidden: [], order: [] });
      expect(
        (await o.put('/dashboards/preferences', { hidden: ['nonsense'], order: [] })).status,
      ).toBe(400);
    });
  });
});
