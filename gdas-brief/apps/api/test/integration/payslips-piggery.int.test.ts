import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, businessDate } from '@gdas/shared';
import { MemoryFileStorage } from '../../src/files/file-storage';
import { PayrollJobsService } from '../../src/payroll/payroll-jobs.service';
import { PdfService } from '../../src/pdf/pdf.service';
import { mkProduct } from '../helpers/fixtures';
import { startTestApp, type TestApp } from '../helpers/harness';

type Client = Awaited<ReturnType<TestApp['as']>>;
const QPDF = process.env.QPDF_PATH ?? 'qpdf';

/**
 * Phase 6, slice 5: payslip PDFs (made by the real renderer and protected by the real qpdf), the Send rule, the payroll reminder
 * jobs, and the basic piggery record.
 */
describe('payslips, payroll reminders and the piggery', () => {
  let t: TestApp;
  const storage = new MemoryFileStorage();
  const tag = randomBytes(3).toString('hex');
  let admin: Awaited<ReturnType<TestApp['createUser']>>;
  let ops: Awaited<ReturnType<TestApp['createUser']>>;
  let a: Client;
  let o: Client;
  let unitId: Record<string, string> = {};
  let withEmail: string;
  let password: string;
  let runId: string;
  let lineWithEmail: string;

  beforeAll(async () => {
    t = await startTestApp({ fileStorage: storage, env: { QPDF_PATH: QPDF } });
    admin = await t.createUser({ role: Role.ADMIN, totp: true });
    ops = await t.createUser({ role: Role.OPS_MANAGER });
    a = await t.as(admin);
    o = await t.as(ops);
    unitId = Object.fromEntries((await t.prisma.unit.findMany()).map((u) => [u.code, u.id]));
  });
  afterAll(async () => {
    await t?.close();
  });

  const makeEmployee = async (code: string, email?: string) => {
    const r = await o.post('/payroll/employees', {
      staffCode: `${code}-${tag}`,
      fullName: `Employee ${code}`,
      designation: 'Cashier',
      unitId: unitId.CATHEDRAL,
      startDate: '2025-01-01',
      payFrequency: 'MONTHLY',
      ...(email ? { email } : {}),
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    await o.post(`/payroll/employees/${r.body.id}/components`, {
      type: 'BASIC',
      name: 'Basic',
      amount: '200000.00',
      isPensionable: true,
      effectiveFrom: '2025-01-01',
    });
    return r.body as { id: string; payslipPasswordOnce: string };
  };

  describe('payslip PDFs', () => {
    it('can only be asked for once the run is approved, and only by the Admin or Operations Manager', async () => {
      const e1 = await makeEmployee('P1', `p1-${tag}@staff.example`);
      withEmail = e1.id;
      password = e1.payslipPasswordOnce;
      await makeEmployee('P2'); // no email address
      const run = await o.post('/payroll/runs', {
        frequency: 'MONTHLY',
        periodStart: '2026-10-01',
        periodEnd: '2026-10-31',
        payDate: '2026-10-31',
      });
      expect(run.status, JSON.stringify(run.body)).toBe(201);
      runId = run.body.id;
      lineWithEmail = (await o.get(`/payroll/runs/${runId}`)).body.lines.find(
        (l: { employee: { id: string } }) => l.employee.id === withEmail,
      ).id;

      const early = await o.post('/documents', { kind: 'PAYSLIP', entityId: lineWithEmail });
      expect(early.status).toBe(409);
      const attendant = await t.as(
        await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
      );
      expect(
        (await attendant.post('/documents', { kind: 'PAYSLIP', entityId: lineWithEmail })).status,
      ).toBe(403);
      expect((await attendant.get(`/payroll/runs/${runId}/payslips`)).status).toBe(403);

      await o.post(`/payroll/runs/${runId}/submit`);
      await a.post(`/payroll/runs/${runId}/approve`, { acknowledgeUnsignedTax: true });
    });

    it('makes nothing until asked, then makes each payslip as an encrypted PDF the employee’s password opens', async () => {
      expect(
        (await o.get(`/payroll/runs/${runId}/payslips`)).body.payslips.every(
          (p: { hasPayslip: boolean }) => !p.hasPayslip,
        ),
      ).toBe(true);
      const gen = await o.post(`/payroll/runs/${runId}/payslips/generate`);
      expect(gen.body).toEqual({ queued: 2, skipped: 0 });

      // The worker would do this; here the API process renders them with the same code.
      const docs = await t.prisma.generatedDocument.findMany({
        where: { kind: 'PAYSLIP', status: 'QUEUED' },
      });
      expect(docs).toHaveLength(2);
      for (const d of docs) await t.app.get(PdfService).generate(d.id);

      const slip = await t.prisma.payslip.findUniqueOrThrow({
        where: { payrollLineId: lineWithEmail },
      });
      const file = await t.prisma.fileObject.findUniqueOrThrow({ where: { id: slip.pdfFileId } });
      const bytes = await storage.get(file.key);
      expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
      expect(bytes.toString('latin1')).toContain('/Encrypt');

      const dir = mkdtempSync(join(tmpdir(), 'gdas-slip-'));
      try {
        const f = join(dir, 'slip.pdf');
        writeFileSync(f, bytes);
        expect(() =>
          execFileSync(QPDF, [`--password=${password}`, '--check', f], { stdio: 'pipe' }),
        ).not.toThrow();
        expect(() => execFileSync(QPDF, ['--check', f], { stdio: 'pipe' })).toThrow();
        expect(() =>
          execFileSync(QPDF, ['--password=999999', '--check', f], { stdio: 'pipe' }),
        ).toThrow();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it('does not email anything until a person presses Send', async () => {
      expect(
        await t.prisma.outboundMessage.count({ where: { templateKey: 'payroll.payslip' } }),
      ).toBe(0);
    });

    it('sends only to employees with an email, marks the rest for printing, and never repeats a payslip already sent', async () => {
      const res = await o.post(`/payroll/runs/${runId}/payslips/send`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toEqual({ queued: 1, noEmail: 1, noPayslip: 0, alreadySent: 0 });
      const msgs = await t.prisma.outboundMessage.findMany({
        where: { templateKey: 'payroll.payslip' },
      });
      expect(msgs).toHaveLength(1);
      expect(msgs[0]!.toAddress).toBe(`p1-${tag}@staff.example`);
      // The email says a payslip is attached. It has no amount and never the password.
      expect(msgs[0]!.body).not.toContain(password);
      expect(msgs[0]!.body).not.toMatch(/₦|\d{3},\d{3}/);
      expect(msgs[0]!.attachmentFileIds[0]).toMatch(/^(doc|file):/);
      expect((await o.post(`/payroll/runs/${runId}/payslips/send`)).body).toMatchObject({
        queued: 0,
        alreadySent: 1,
      });
      const list = (await o.get(`/payroll/runs/${runId}/payslips`)).body.payslips;
      expect(list.map((p: { emailStatus: string }) => p.emailStatus).sort()).toEqual([
        'NO_EMAIL',
        'QUEUED',
      ]);
      expect(await t.prisma.auditLog.count({ where: { action: 'PAYSLIPS_SENT' } })).toBe(2);
    });

    it('resends one payslip, audited, and gives a short-lived link for printing', async () => {
      expect((await o.post(`/payroll/payslips/${lineWithEmail}/resend`)).body.result).toBe(
        'QUEUED',
      );
      expect(
        await t.prisma.outboundMessage.count({ where: { templateKey: 'payroll.payslip' } }),
      ).toBe(2);
      expect(await t.prisma.auditLog.count({ where: { action: 'PAYSLIP_RESENT' } })).toBe(1);
      const dl = await o.get(`/payroll/payslips/${lineWithEmail}/download`);
      expect(dl.status).toBe(200);
      expect(dl.body.expiresInSeconds).toBe(300);
      expect(await t.prisma.auditLog.count({ where: { action: 'PAYSLIP_DOWNLOADED' } })).toBe(1);
    });
  });

  describe('payroll reminders', () => {
    it('tells the Operations Manager and Admin about weekly staff with no confirmed attendance, once a week', async () => {
      const w = await o.post('/payroll/employees', {
        staffCode: `W-${tag}`,
        fullName: 'Weekly Hand',
        designation: 'Farm hand',
        unitId: unitId.AKURE_FARM,
        startDate: '2025-06-01',
        payFrequency: 'WEEKLY',
        rateBasis: 'DAILY',
      });
      expect(w.status).toBe(201);
      const svc = t.app.get(PayrollJobsService);
      // Everyone who is an Operations Manager or Admin, including the Admin the base seed creates.
      const people = await t.prisma.user.count({
        where: { role: { in: ['OPS_MANAGER', 'ADMIN'] }, status: 'ACTIVE' },
      });
      const first = await svc.attendanceReminder('2026-11-19');
      expect(first).toEqual({ missing: 1, notified: people });
      expect(await svc.attendanceReminder('2026-11-19')).toEqual({ missing: 1, notified: 0 });
      expect(
        await t.prisma.inAppNotification.count({
          where: { type: 'payroll.attendance-missing', userId: ops.id },
        }),
      ).toBe(1);
    });

    it('tells the Admin once a day about an approved run that has not been paid', async () => {
      const svc = t.app.get(PayrollJobsService);
      const today = businessDate();
      const admins = await t.prisma.user.count({ where: { role: 'ADMIN', status: 'ACTIVE' } });
      expect(await svc.unpaidApprovedScan(today)).toEqual({ runs: 1, notified: admins });
      expect(await svc.unpaidApprovedScan(today)).toEqual({ runs: 1, notified: 0 });
    });

    it('lists the new jobs on the schedule', async () => {
      const jobs = await a.get('/jobs');
      const names = jobs.body.items.map((j: { name: string }) => j.name);
      expect(names).toEqual(
        expect.arrayContaining([
          'finance-recurring-expenses',
          'payroll-unpaid-scan',
          'payroll-attendance-reminder',
        ]),
      );
    });
  });

  describe('the piggery', () => {
    let customerId: string;

    it('is closed to everyone but the Admin and Operations Manager', async () => {
      for (const [role, locs] of [
        [Role.STORE_ATTENDANT, ['LOC-CAT']],
        [Role.FARM_MANAGER, ['LOC-AKR']],
        [Role.SUPPLY_OFFICER, ['LOC-SUP-HOLD']],
      ] as const) {
        const c = await t.as(await t.createUser({ role, locationCodes: [...locs] }));
        expect((await c.get('/piggery/sales')).status).toBe(403);
        expect((await c.get('/piggery/summary?month=2026-11')).status).toBe(403);
        expect((await c.put('/piggery/headcount', { month: '2026-11', count: 5 })).status).toBe(
          403,
        );
      }
    });

    it('records a sale paid in full, with no invoice, and the revenue and cash show in finance', async () => {
      const res = await o.post('/piggery/sales', {
        date: '2026-11-10',
        buyerName: 'Market buyer',
        pigsCount: 10,
        totalWeightKg: '850.5',
        amount: '500000.00',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body).toMatchObject({ status: 'PAID', balance: '0.00', invoice: null });
      expect(res.body.number).toMatch(/^PGS-\d{4}-\d{6}$/);
      const rev = await a.get('/finance/revenue?month=2026-11');
      expect(rev.body.grid.unitTotals[unitId.PIGGERY!]).toBe('500000.00');
      expect(rev.body.cashCollected.byUnit[unitId.PIGGERY!]).toBe('500000.00');
    });

    it('refuses credit to a customer who is not approved, and a credit sale with no registered customer', async () => {
      customerId = (
        await t.prisma.customer.create({
          data: {
            name: 'Pig buyer',
            phone: `+2348077${tag.replace(/\D/g, '2').padEnd(6, '2').slice(0, 6)}1`,
          },
        })
      ).id;
      const notApproved = await o.post('/piggery/sales', {
        date: '2026-11-11',
        customerId,
        pigsCount: 4,
        amount: '150000.00',
        amountPaidNow: '60000.00',
      });
      expect(notApproved.status).toBe(403);
      const anonymous = await o.post('/piggery/sales', {
        date: '2026-11-11',
        buyerName: 'Walk-in',
        pigsCount: 4,
        amount: '150000.00',
        amountPaidNow: '60000.00',
      });
      expect(anonymous.status).toBe(400);
    });

    it('sells on credit to an approved customer, raising an invoice for what is left, within their limit', async () => {
      await t.prisma.customer.update({
        where: { id: customerId },
        data: { creditStatus: 'APPROVED', creditLimit: '100000' },
      });
      const ok = await o.post('/piggery/sales', {
        date: '2026-11-11',
        customerId,
        pigsCount: 4,
        amount: '150000.00',
        amountPaidNow: '60000.00',
      });
      expect(ok.status, JSON.stringify(ok.body)).toBe(201);
      expect(ok.body).toMatchObject({
        status: 'PART_PAID',
        amountPaidTotal: '60000.00',
        balance: '90000.00',
      });
      expect(ok.body.invoice.number).toMatch(/^INV-/);
      const inv = await t.prisma.invoice.findFirstOrThrow({ where: { pigSaleId: ok.body.id } });
      expect(inv.source).toBe('PIGGERY_SALE');
      expect(inv.amount.toString()).toBe('90000');
      // Another sale on credit that goes over the limit is refused.
      const over = await o.post('/piggery/sales', {
        date: '2026-11-12',
        customerId,
        pigsCount: 2,
        amount: '50000.00',
        amountPaidNow: '0.00',
      });
      expect(over.status).toBe(409);
    });

    it('refuses a sale dated in the future or in a closed month', async () => {
      expect(
        (
          await o.post('/piggery/sales', {
            date: '2030-01-01',
            buyerName: 'x',
            pigsCount: 1,
            amount: '1000.00',
          })
        ).status,
      ).toBe(400);
      await a.post('/finance/closed-months', { month: '2026-09' });
      expect(
        (
          await o.post('/piggery/sales', {
            date: '2026-09-10',
            buyerName: 'x',
            pigsCount: 1,
            amount: '1000.00',
          })
        ).status,
      ).toBe(409);
    });

    it('keeps a month-end headcount, one per month', async () => {
      expect(
        (await o.put('/piggery/headcount', { month: '2026-10', count: 120, note: 'Counted' }))
          .status,
      ).toBe(200);
      expect((await o.put('/piggery/headcount', { month: '2026-10', count: 118 })).status).toBe(
        200,
      );
      const list = (await o.get('/piggery/headcount')).body;
      expect(list).toEqual([expect.objectContaining({ month: '2026-10', count: 118 })]);
    });

    it('summarises the month: pigs sold, revenue, result and what feed and drugs cost', async () => {
      const loc = await t.prisma.location.findFirstOrThrow({ where: { code: 'LOC-CAT' } });
      const feed = await mkProduct(t, { name: `Pig feed ${tag}`, kind: 'FEED' });
      const issue = await t.prisma.piggeryIssue.create({
        data: {
          number: `PIG-T-${tag}`,
          sourceLocationId: loc.id,
          status: 'ISSUED',
          recordedById: ops.id,
          approvedById: admin.id,
          issuedAt: new Date('2026-11-12T10:00:00Z'),
          totalCost: '30000',
        },
      });
      await t.prisma.piggeryIssueLine.create({
        data: {
          issueId: issue.id,
          productId: feed.id,
          qty: '20',
          unitCost: '1500',
          lineCost: '30000',
        },
      });
      const s = (await o.get('/piggery/summary?month=2026-11')).body;
      expect(s.sales).toMatchObject({ count: 2, pigs: 14, amount: '650000.00' });
      expect(s.pnl.revenue).toBe('650000.00');
      expect(s.headcount).toMatchObject({ month: '2026-10', count: 118 });
      expect(s.feedAndDrugs).toEqual([
        { month: '2026-11', item: `Pig feed ${tag}`, qty: '20.000', cost: '30000.00' },
      ]);
    });
  });
});
