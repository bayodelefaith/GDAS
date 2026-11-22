import { NestFactory } from '@nestjs/core';
import type { INestApplicationContext } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addBusinessDays, businessDate, Role } from '@gdas/shared';
import { JobsProcessor } from '../../src/jobs/jobs.processor';
import { CreditJobsService } from '../../src/receivables/credit-jobs.service';
import { ReceivablesService } from '../../src/receivables/receivables.service';
import { RemindersService } from '../../src/receivables/reminders.service';
import { SettingsService } from '../../src/settings/settings.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;

/** The daily credit routine and payment reminders (docs/05 §9, docs/modules/sales-pos §8). */
describe('credit jobs and payment reminders', () => {
  let t: TestApp;
  let jobs: CreditJobsService;
  let reminders: RemindersService;
  let rec: ReceivablesService;
  let settings: SettingsService;
  let admin: Client;
  let adminId: string;
  let ops: Client;
  let att: Client;
  let unitId: string;
  let phoneSeq = 0;
  let worker: INestApplicationContext | undefined;

  beforeAll(async () => {
    t = await startTestApp();
    jobs = t.app.get(CreditJobsService);
    reminders = t.app.get(RemindersService);
    rec = t.app.get(ReceivablesService);
    settings = t.app.get(SettingsService);
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    att = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    const cat = await locationId(t, 'LOC-CAT');
    unitId = (await t.prisma.location.findUniqueOrThrow({ where: { id: cat } })).unitId;
  });
  afterAll(async () => {
    await worker?.close();
    await t?.close();
  });

  const today = () => businessDate();
  const day = (offset: number) => addBusinessDays(today(), offset);
  const setSetting = (k: string, v: unknown) => settings.set(k, v, new Date(), adminId);

  const customer = async (over: Record<string, unknown> = {}, credit?: string) => {
    const r = await att.post('/customers', {
      name: `Ade Debtor ${++phoneSeq}`,
      phone: `0804${String(10_000_000 + phoneSeq).slice(1)}`,
      ...over,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    if (credit)
      expect(
        (await admin.post(`/customers/${r.body.id}/credit/approve`, { creditLimit: credit }))
          .status,
      ).toBe(201);
    return r.body as { id: string; name: string };
  };
  /** An open invoice that fell due `dueOffset` days from today (negative: that many days ago). */
  const invoice = (customerId: string, amount: string, dueOffset: number) =>
    t.prisma.$transaction((tx) =>
      rec.issueInvoice(tx, {
        source: 'STORE_CREDIT_SALE',
        customerId,
        unitId,
        amount,
        issueDate: day(Math.min(dueOffset, 0) - 30),
        dueDate: day(dueOffset),
      }),
    );
  const status = async (id: string) =>
    (await t.prisma.invoice.findUniqueOrThrow({ where: { id } })).status;
  const creditStatus = async (id: string) =>
    (await t.prisma.customer.findUniqueOrThrow({ where: { id } })).creditStatus;
  const msgsFor = (invoiceId: string) =>
    t.prisma.outboundMessage.findMany({
      where: { entityType: 'Invoice', entityId: invoiceId },
      orderBy: { createdAt: 'asc' },
    });
  const draftItems = async () =>
    (await ops.get('/reminders/drafts')).body.items as {
      id: string;
      items: { invoiceId: string; kind: string; channels: string[]; balance: string }[];
    }[];
  const itemFor = async (invoiceId: string) =>
    (await draftItems()).flatMap((b) => b.items).find((i) => i.invoiceId === invoiceId);

  // ------------------------------------------------------------------------------------------------------------
  describe('the daily overdue scan', () => {
    it('marks invoices past their due date as overdue, and leaves the rest alone', async () => {
      const c = await customer();
      const late = await invoice(c.id, '1000', -1);
      const dueToday = await invoice(c.id, '1000', 0);
      const later = await invoice(c.id, '1000', 5);
      const res = await jobs.overdueScan();
      expect(res.markedOverdue).toBeGreaterThanOrEqual(1);
      expect(await status(late.id)).toBe('OVERDUE');
      expect(await status(dueToday.id)).toBe('ISSUED'); // due today is not yet overdue
      expect(await status(later.id)).toBe('ISSUED');
      expect((await jobs.overdueScan()).markedOverdue).toBe(0); // a second run changes nothing
    });

    it('pauses the credit of an approved customer overdue by more than 30 days, and tells the Admin once', async () => {
      const c = await customer({}, '200000');
      const inv = await invoice(c.id, '5000', -31);
      const res = await jobs.overdueScan();
      expect(res.paused.map((p) => p.customerId)).toContain(c.id);
      const row = await t.prisma.customer.findUniqueOrThrow({ where: { id: c.id } });
      expect(row).toMatchObject({ creditStatus: 'PAUSED' });
      expect(row.pausedReason).toContain(inv.number);
      expect(row.pausedReason).toContain('30 days');

      const audit = await t.prisma.auditLog.findFirst({
        where: { action: 'CREDIT_AUTO_PAUSED', entityId: c.id },
      });
      expect(audit?.actorId).toBeNull(); // done by the system, not a person
      expect(
        await t.prisma.inAppNotification.count({
          where: { userId: adminId, type: 'alert.credit_paused', entityId: c.id },
        }),
      ).toBe(1);
      const mail = await t.prisma.outboundMessage.findFirst({
        where: { userId: adminId, templateKey: 'alert.credit_paused' },
      });
      expect(mail?.body).toContain(inv.number);
      expect(mail?.body).toContain('₦5,000.00');

      await jobs.overdueScan(); // already paused: nothing more happens and nobody is told again
      expect(
        await t.prisma.inAppNotification.count({
          where: { userId: adminId, type: 'alert.credit_paused', entityId: c.id },
        }),
      ).toBe(1);
    });

    it('exactly 30 days overdue is not yet more than 30', async () => {
      const c = await customer({}, '200000');
      await invoice(c.id, '5000', -30);
      await jobs.overdueScan();
      expect(await creditStatus(c.id)).toBe('APPROVED');
    });

    it('does not pause someone who has paid, a cash-only customer, or one with only a recent debt', async () => {
      const paid = await customer({}, '200000');
      const old = await invoice(paid.id, '5000', -60);
      await admin.post('/customer-payments', {
        customerId: paid.id,
        amount: '5000',
        method: 'TRANSFER',
      });
      expect(await status(old.id)).toBe('PAID');
      const cashOnly = await customer();
      await invoice(cashOnly.id, '5000', -60);
      const recent = await customer({}, '200000');
      await invoice(recent.id, '5000', -5);
      await jobs.overdueScan();
      expect(await creditStatus(paid.id)).toBe('APPROVED');
      expect(await creditStatus(cashOnly.id)).toBe('CASH_ONLY');
      expect(await creditStatus(recent.id)).toBe('APPROVED');
    });

    it('does nothing when the Admin has switched auto-pause off, and follows a changed number of days', async () => {
      const c = await customer({}, '200000');
      await invoice(c.id, '5000', -15);
      await setSetting('sales.creditAutoPauseEnabled', false);
      try {
        await jobs.overdueScan();
        expect(await creditStatus(c.id)).toBe('APPROVED');
      } finally {
        await setSetting('sales.creditAutoPauseEnabled', true);
      }
      await jobs.overdueScan();
      expect(await creditStatus(c.id)).toBe('APPROVED'); // 15 days is within the default 30

      await setSetting('sales.creditPauseDaysOverdue', 10);
      try {
        await jobs.overdueScan();
        expect(await creditStatus(c.id)).toBe('PAUSED');
      } finally {
        await setSetting('sales.creditPauseDaysOverdue', 30);
      }
    });

    it('a reinstated customer who is still overdue is paused again by the next scan', async () => {
      const c = await customer({}, '200000');
      await invoice(c.id, '5000', -45);
      await jobs.overdueScan();
      expect(await creditStatus(c.id)).toBe('PAUSED');
      expect((await admin.post(`/customers/${c.id}/credit/reinstate`, {})).status).toBe(201);
      expect(await creditStatus(c.id)).toBe('APPROVED');
      await jobs.overdueScan();
      expect(await creditStatus(c.id)).toBe('PAUSED'); // reinstating does not forgive the debt
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('payment reminders', () => {
    it('drafts due-soon and overdue invoices only, with the right channels for what each customer agreed to', async () => {
      const both = await customer({
        email: 'both@example.com',
        consentEmail: true,
        consentSms: true,
      });
      const emailOnly = await customer({
        email: 'e@example.com',
        consentEmail: true,
        consentSms: false,
      });
      const nobody = await customer({ consentSms: false });
      const iBoth = await invoice(both.id, '1000', 3); // due in 3 days
      const iEmail = await invoice(emailOnly.id, '2000', -10);
      const iNobody = await invoice(nobody.id, '3000', 0);
      const iFar = await invoice(both.id, '4000', 4); // due in 4 days: too early
      const iPaid = await invoice(both.id, '500', -5);
      await admin.post('/customer-payments', {
        customerId: both.id,
        amount: '500',
        method: 'TRANSFER',
        allocations: [{ invoiceId: iPaid.id, amount: '500' }],
      });

      await jobs.overdueScan();
      expect(await itemFor(iBoth.id)).toMatchObject({
        kind: 'DUE',
        channels: ['EMAIL', 'SMS'],
        balance: '1000.00',
      });
      expect(await itemFor(iEmail.id)).toMatchObject({ kind: 'OVERDUE', channels: ['EMAIL'] });
      expect(await itemFor(iNobody.id)).toMatchObject({ kind: 'DUE', channels: [] }); // listed, but nobody we may contact
      expect(await itemFor(iFar.id)).toBeUndefined();
      expect(await itemFor(iPaid.id)).toBeUndefined();
    });

    it('sends nothing until the Admin approves', async () => {
      const c = await customer({
        email: 'quiet@example.com',
        consentEmail: true,
        consentSms: true,
      });
      const inv = await invoice(c.id, '1000', -3);
      await jobs.overdueScan();
      expect(await itemFor(inv.id)).toBeDefined();
      expect(await msgsFor(inv.id)).toHaveLength(0);
      expect(await t.prisma.outboundMessage.count({ where: { customerId: c.id } })).toBe(0);
    });

    it("only one draft exists at a time: a new one replaces yesterday's unapproved draft", async () => {
      await customer({ email: 'x@example.com', consentEmail: true });
      const c = await customer({ email: 'y@example.com', consentEmail: true });
      await invoice(c.id, '1000', -3);
      const first = await reminders.generateDraft();
      const second = await reminders.generateDraft();
      expect(second.batchId).not.toBe(first.batchId);
      const drafts = (await admin.get('/reminders/drafts')).body.items as { id: string }[];
      expect(drafts.map((d) => d.id)).toEqual([second.batchId]);
      expect(
        (await t.prisma.reminderBatch.findUniqueOrThrow({ where: { id: first.batchId! } })).status,
      ).toBe('CANCELLED');
    });

    it('approving queues the messages with only the invoice number, the amount and the due date', async () => {
      const c = await customer({
        name: 'Ngozi Okoro',
        email: 'ngozi@example.com',
        consentEmail: true,
        consentSms: true,
      });
      const inv = await invoice(c.id, '7500', -3);
      await jobs.overdueScan();
      const batch = (await draftItems()).find((b) => b.items.some((i) => i.invoiceId === inv.id))!;

      // who may approve: only the Admin
      expect((await ops.post(`/reminders/batches/${batch.id}/approve`)).status).toBe(403);
      expect((await att.post(`/reminders/batches/${batch.id}/approve`)).status).toBe(403);
      const res = await admin.post(`/reminders/batches/${batch.id}/approve`);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.status).toBe('SENT');

      const msgs = await msgsFor(inv.id);
      expect(msgs.map((m) => [m.channel, m.templateKey, m.status]).sort()).toEqual([
        ['EMAIL', 'customer.reminder_overdue', 'QUEUED'],
        ['SMS', 'customer.reminder_overdue', 'QUEUED'],
      ]);
      const email = msgs.find((m) => m.channel === 'EMAIL')!;
      expect(email.toAddress).toBe('ngozi@example.com');
      expect(email.body).toContain('Hello Ngozi');
      expect(email.body).toContain(inv.number);
      expect(email.body).toContain('₦7,500.00');
      expect(email.body).toContain(`was due on`);
      expect(msgs.find((m) => m.channel === 'SMS')!.body).toMatch(
        /^GDAS: invoice .* for ₦7,500\.00 was due on .* and is unpaid\.$/,
      );
      // nothing about limits, other invoices or the rest of the account
      expect(email.body.toLowerCase()).not.toMatch(/credit limit|available|outstanding/);

      expect(
        await t.prisma.reminderBatch.findUniqueOrThrow({ where: { id: batch.id } }),
      ).toMatchObject({ status: 'SENT', approvedById: adminId });
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'REMINDER_BATCH_APPROVED', entityId: batch.id },
        }),
      ).toBe(1);
      expect((await admin.post(`/reminders/batches/${batch.id}/approve`)).status).toBe(409); // not twice
    });

    it('a customer is reminded about an invoice at most once every 7 days', async () => {
      const c = await customer({ email: 'weekly@example.com', consentEmail: true });
      const inv = await invoice(c.id, '1000', -10);
      await jobs.overdueScan();
      const batch = (await draftItems()).find((b) => b.items.some((i) => i.invoiceId === inv.id))!;
      await admin.post(`/reminders/batches/${batch.id}/approve`);

      await reminders.generateDraft(); // straight away: too soon
      expect(await itemFor(inv.id)).toBeUndefined();
      await reminders.generateDraft(day(6)); // six days later: still too soon
      expect(await itemFor(inv.id)).toBeUndefined();
      await reminders.generateDraft(day(7)); // a week later: again
      expect(await itemFor(inv.id)).toMatchObject({ kind: 'OVERDUE' });
    });

    it('an invoice paid between the draft and the approval is skipped, and the amount is what is owed now', async () => {
      const c = await customer({ email: 'late@example.com', consentEmail: true });
      const paidLater = await invoice(c.id, '1000', -3);
      const partLater = await invoice(c.id, '2000', -3);
      await jobs.overdueScan();
      const batch = (await draftItems()).find((b) =>
        b.items.some((i) => i.invoiceId === paidLater.id),
      )!;
      await admin.post('/customer-payments', {
        customerId: c.id,
        amount: '1000',
        method: 'TRANSFER',
        allocations: [{ invoiceId: paidLater.id, amount: '1000' }],
      });
      await admin.post('/customer-payments', {
        customerId: c.id,
        amount: '500',
        method: 'TRANSFER',
        allocations: [{ invoiceId: partLater.id, amount: '500' }],
      });

      const res = await admin.post(`/reminders/batches/${batch.id}/approve`);
      const items = res.body.items as { invoiceId: string; skipped?: string }[];
      expect(items.find((i) => i.invoiceId === paidLater.id)!.skipped).toMatch(/paid/i);
      expect(await msgsFor(paidLater.id)).toHaveLength(0);
      expect((await msgsFor(partLater.id))[0]!.body).toContain('₦1,500.00'); // 2,000 less the 500 paid since
    });

    it('rejecting a draft sends nothing, and the invoices come back in the next draft', async () => {
      const c = await customer({ email: 'no@example.com', consentEmail: true });
      const inv = await invoice(c.id, '1000', -2);
      await jobs.overdueScan();
      const batch = (await draftItems()).find((b) => b.items.some((i) => i.invoiceId === inv.id))!;
      expect((await ops.post(`/reminders/batches/${batch.id}/reject`, { note: 'x' })).status).toBe(
        403,
      );
      expect(
        (await admin.post(`/reminders/batches/${batch.id}/reject`, { note: 'Not this week' })).body
          .status,
      ).toBe('CANCELLED');
      expect(await msgsFor(inv.id)).toHaveLength(0);
      await jobs.overdueScan();
      expect(await itemFor(inv.id)).toBeDefined();
    });

    it('a deactivated customer is not reminded', async () => {
      const c = await customer({ email: 'gone@example.com', consentEmail: true });
      const inv = await invoice(c.id, '1000', -2);
      await t.prisma.customer.update({ where: { id: c.id }, data: { isActive: false } });
      await jobs.overdueScan();
      expect(await itemFor(inv.id)).toBeUndefined();
    });

    it('drafting is for the Admin and Operations Manager; attendants have no access', async () => {
      expect((await ops.get('/reminders/drafts')).status).toBe(200);
      expect((await admin.get('/reminders/drafts')).status).toBe(200);
      expect((await att.get('/reminders/drafts')).status).toBe(403);
      expect((await ops.post('/reminders/drafts/generate')).status).toBeLessThan(300);
      expect((await att.post('/reminders/drafts/generate')).status).toBe(403);
      expect((await ops.get('/reminders/batches/nope')).status).toBe(404);
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('the worker runs it', () => {
    it("the scheduled job resolves in the worker's own dependency graph and does the whole routine", async () => {
      const { WorkerModule } = await import('../../src/worker.module');
      worker = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
      const c = await customer({}, '100000');
      await invoice(c.id, '5000', -40);
      const out = (await worker
        .get(JobsProcessor)
        .process({ name: 'receivables-overdue-scan' } as never)) as {
        markedOverdue: number;
        paused: number;
        reminders: number;
      };
      expect(out.paused).toBeGreaterThanOrEqual(1);
      expect(await creditStatus(c.id)).toBe('PAUSED');
    }, 120_000);
  });
});
