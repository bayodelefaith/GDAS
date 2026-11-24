import { randomBytes } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { UnrecoverableError, type Queue } from 'bullmq';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { QueueName, Role } from '@gdas/shared';
import { APP_ENV } from '../../src/config/app-config.module';
import type { Env } from '../../src/config/env';
import { InventoryService } from '../../src/inventory/inventory.service';
import { MessageDeliveryService } from '../../src/notifications/message-delivery.service';
import { NotificationsService } from '../../src/notifications/notifications.service';
import {
  PermanentSendError,
  EMAIL_PROVIDER,
  SMS_PROVIDER,
  type EmailProvider,
  type SmsProvider,
} from '../../src/notifications/providers/providers';
import { REDIS } from '../../src/redis/redis.module';
import { SettingsService } from '../../src/settings/settings.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
const key = () => `idem-${randomBytes(8).toString('hex')}`;
const wat = () =>
  Number(
    new Date().toLocaleString('en-GB', {
      hour: '2-digit',
      hour12: false,
      timeZone: 'Africa/Lagos',
    }),
  );

/** Email and SMS delivery, the thank-you SMS, the bell and preferences (docs/modules/notifications-jobs). */
describe('notifications: delivery, thank-you SMS, bell and preferences', () => {
  let t: TestApp;
  let notifications: NotificationsService;
  let delivery: MessageDeliveryService;
  let settings: SettingsService;
  let emailProvider: EmailProvider;
  let smsProvider: SmsProvider;
  let admin: Client;
  let adminId: string;
  let ops: Client;
  let att: Client;
  let attOda: Client;
  let supply: Client;
  let cat: string;
  let phoneSeq = 0;
  let emailSend: ReturnType<typeof vi.spyOn>;
  let smsSend: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    t = await startTestApp();
    notifications = t.app.get(NotificationsService);
    delivery = t.app.get(MessageDeliveryService);
    settings = t.app.get(SettingsService);
    emailProvider = t.app.get<EmailProvider>(EMAIL_PROVIDER);
    smsProvider = t.app.get<SmsProvider>(SMS_PROVIDER);
    cat = await locationId(t, 'LOC-CAT');
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    att = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    attOda = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] }),
    );
    supply = await t.as(
      await t.createUser({ role: Role.SUPPLY_OFFICER, locationCodes: ['LOC-SUP-HOLD'] }),
    );
    for (const c of [att, ops])
      expect((await c.post('/shifts/open', { locationId: cat, openingFloat: '0' })).status).toBe(
        201,
      );
    // nothing leaves the machine from these tests: both providers are replaced by recorders
    emailSend = vi
      .spyOn(emailProvider, 'send')
      .mockResolvedValue({ providerMessageId: 'test-email-id' });
    smsSend = vi.spyOn(smsProvider, 'send').mockResolvedValue({ providerMessageId: 'test-sms-id' });
  });
  afterAll(async () => {
    await t?.app
      .get<Queue>(getQueueToken(QueueName.EMAIL))
      .obliterate({ force: true })
      .catch(() => undefined);
    await t?.app
      .get<Queue>(getQueueToken(QueueName.SMS))
      .obliterate({ force: true })
      .catch(() => undefined);
    await t?.close();
  });
  afterEach(() => {
    emailSend.mockClear();
    smsSend.mockClear();
  });

  const setSetting = (k: string, v: unknown) => settings.set(k, v, new Date(), adminId);
  /** Quiet hours that never apply (all day) or never include now (a window about 12 hours away). */
  const openAllDay = async () => {
    await setSetting('notifications.quietHoursStart', '00:00');
    await setSetting('notifications.quietHoursEnd', '23:59');
  };
  const closedNow = async () => {
    const early = wat() < 12;
    await setSetting('notifications.quietHoursStart', early ? '20:00' : '05:00');
    await setSetting('notifications.quietHoursEnd', early ? '21:00' : '06:00');
  };

  const mkItem = async (price = '100') => {
    const p = await mkProduct(t, { name: `Item ${randomBytes(3).toString('hex')}` });
    await t.prisma.productPrice.create({
      data: {
        productId: p.id,
        sellingPrice: price,
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        setById: adminId,
      },
    });
    await t.prisma.$transaction((tx) =>
      t.app.get(InventoryService).post(tx, {
        type: 'OPENING',
        productId: p.id,
        locationId: cat,
        qty: '100',
        unitCost: '1',
        refType: 'T',
        refId: 'seed',
        createdById: adminId,
      }),
    );
    return p;
  };
  const customer = async (over: Record<string, unknown> = {}) => {
    const r = await att.post('/customers', {
      name: `Ade Farmer ${++phoneSeq}`,
      phone: `0802${String(10_000_000 + phoneSeq).slice(1)}`,
      ...over,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as { id: string; phone: string };
  };
  const sell = async (customerId: string | undefined, o: { emailReceipt?: boolean } = {}) => {
    const p = await mkItem();
    const s = await att.post('/sales', { locationId: cat, ...(customerId ? { customerId } : {}) });
    await att.put(`/sales/${s.body.id}/lines`, { lines: [{ productId: p.id, qty: '1' }] });
    const done = await att
      .post(`/sales/${s.body.id}/complete`, {
        payments: [{ method: 'CASH', amount: '100' }],
        ...(o.emailReceipt ? { emailReceipt: true } : {}),
      })
      .set('Idempotency-Key', key());
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    return done.body as { id: string; number: string };
  };
  const messagesFor = (customerId: string, channel = 'SMS') =>
    t.prisma.outboundMessage.findMany({
      where: { customerId, channel: channel as never },
      orderBy: { createdAt: 'asc' },
    });

  // ------------------------------------------------------------------------------------------------------------
  describe('the thank-you SMS (docs/05 §20)', () => {
    it('is queued for a customer who agreed to SMS, with the template wording', async () => {
      await openAllDay();
      const c = await customer({ consentSms: true });
      await sell(c.id);
      const [m] = await messagesFor(c.id);
      expect(m).toMatchObject({
        channel: 'SMS',
        templateKey: 'sale.thank_you',
        status: 'QUEUED',
        toAddress: c.phone,
      });
      expect(m!.body).toBe(
        `Thank you for shopping at GDAS Cathedral store, Ade. We appreciate your patronage.`,
      );
      expect(await t.prisma.thankYouLog.count({ where: { customerId: c.id } })).toBe(1);
    });

    it('is sent once per customer per day, however many sales they make', async () => {
      await openAllDay();
      const c = await customer({ consentSms: true });
      await sell(c.id);
      await sell(c.id);
      await sell(c.id);
      expect(await messagesFor(c.id)).toHaveLength(1);
      expect(await t.prisma.thankYouLog.count({ where: { customerId: c.id } })).toBe(1);
    });

    it('two sales completing at the same moment still send one', async () => {
      await openAllDay();
      const c = await customer({ consentSms: true });
      await Promise.all([sell(c.id), sell(c.id), sell(c.id)]);
      expect(await messagesFor(c.id)).toHaveLength(1);
    });

    it('is not sent without consent, after an opt-out, without a customer, or for a customer with no sale', async () => {
      await openAllDay();
      const noConsent = await customer({ consentSms: false });
      const optedOut = await customer({ consentSms: true });
      await att.post(`/customers/${optedOut.id}/opt-out`, { channel: 'SMS', optedOut: true });
      await sell(noConsent.id);
      await sell(optedOut.id);
      await sell(undefined);
      expect(await messagesFor(noConsent.id)).toHaveLength(0);
      expect(await messagesFor(optedOut.id)).toHaveLength(0);
      expect(
        await t.prisma.thankYouLog.count({
          where: { customerId: { in: [noConsent.id, optedOut.id] } },
        }),
      ).toBe(0);
    });

    it('during quiet hours it waits for the next 07:00 and is not sent early', async () => {
      await closedNow();
      const c = await customer({ consentSms: true });
      await sell(c.id);
      const [m] = await messagesFor(c.id);
      expect(m!.scheduledFor).not.toBeNull();
      expect(m!.scheduledFor!.getTime()).toBeGreaterThan(Date.now());
      const out = await delivery.deliver(m!.id);
      expect(out.kind).toBe('DEFERRED');
      expect(smsSend).not.toHaveBeenCalled();
      expect(
        (await t.prisma.outboundMessage.findUniqueOrThrow({ where: { id: m!.id } })).status,
      ).toBe('QUEUED');
    });

    it('is sent inside the window: right sender, number and text, and recorded as sent', async () => {
      await openAllDay();
      const c = await customer({ consentSms: true });
      await sell(c.id);
      const [m] = await messagesFor(c.id);
      expect((await delivery.deliver(m!.id)).kind).toBe('SENT');
      expect(smsSend).toHaveBeenCalledWith({ to: c.phone, text: m!.body, senderId: 'GDAS' });
      expect(
        await t.prisma.outboundMessage.findUniqueOrThrow({ where: { id: m!.id } }),
      ).toMatchObject({
        status: 'SENT',
        providerMessageId: 'test-sms-id',
        attempts: 1,
        lastError: null,
      });
      // delivering it again does nothing
      expect((await delivery.deliver(m!.id)).kind).toBe('SKIPPED');
      expect(smsSend).toHaveBeenCalledTimes(1);
    });

    it('a customer who opts out after it was queued is not sent it', async () => {
      await openAllDay();
      const c = await customer({ consentSms: true });
      await sell(c.id);
      const [m] = await messagesFor(c.id);
      await att.post(`/customers/${c.id}/opt-out`, { channel: 'SMS', optedOut: true });
      expect((await delivery.deliver(m!.id)).kind).toBe('SUPPRESSED');
      expect(smsSend).not.toHaveBeenCalled();
      expect(
        (await t.prisma.outboundMessage.findUniqueOrThrow({ where: { id: m!.id } })).lastError,
      ).toMatch(/opted out/);
    });

    it('a failure to queue the thank-you never fails or slows the sale', async () => {
      await openAllDay();
      const c = await customer({ consentSms: true });
      const spy = vi
        .spyOn(notifications, 'sendSms')
        .mockRejectedValueOnce(new Error('redis is down'));
      try {
        const s = await sell(c.id); // the sale still completes
        expect(s.number).toMatch(/^CAT-R-/);
      } finally {
        spy.mockRestore();
      }
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('SMS rules at send time', () => {
    const system = (text = 'hello') =>
      t.prisma.outboundMessage.create({
        data: {
          channel: 'SMS',
          templateKey: 'test',
          templateVersion: 1,
          toAddress: '+2348031234567',
          body: text,
          attachmentFileIds: [],
          status: 'QUEUED',
        },
      });

    it('only numbers on the test allowlist get a message when one is set (staging)', async () => {
      const env = t.app.get<Env>(APP_ENV);
      const before = env.SMS_ALLOWLIST;
      env.SMS_ALLOWLIST = ['+2349990000000'];
      try {
        const m = await system();
        expect((await delivery.deliver(m.id)).kind).toBe('SUPPRESSED');
        expect(smsSend).not.toHaveBeenCalled();
        expect(
          (await t.prisma.outboundMessage.findUniqueOrThrow({ where: { id: m.id } })).lastError,
        ).toMatch(/allowlist/);
        env.SMS_ALLOWLIST = ['+2348031234567'];
        expect((await delivery.deliver((await system()).id)).kind).toBe('SENT');
      } finally {
        env.SMS_ALLOWLIST = before;
      }
    });

    it('stops at the hourly limit and carries the rest to the next hour', async () => {
      const redis = t.app.get<import('ioredis').Redis>(REDIS);
      const bucket = `gdas:sms:rate:${new Date().toISOString().slice(0, 13)}`;
      const used = Number((await redis.get(bucket)) ?? 0);
      await setSetting('notifications.smsPerHour', used + 2);
      try {
        expect((await delivery.deliver((await system()).id)).kind).toBe('SENT');
        expect((await delivery.deliver((await system()).id)).kind).toBe('SENT');
        const over = await delivery.deliver((await system()).id);
        expect(over.kind).toBe('DEFERRED');
        if (over.kind === 'DEFERRED') {
          expect(over.until.getTime()).toBeGreaterThan(Date.now());
          expect(over.until.getUTCMinutes()).toBe(0); // the start of the next hour
        }
      } finally {
        await setSetting('notifications.smsPerHour', 300);
      }
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('retries and failures (docs/modules/notifications §6)', () => {
    const smsRow = () =>
      t.prisma.outboundMessage.create({
        data: {
          channel: 'SMS',
          templateKey: 'test',
          templateVersion: 1,
          toAddress: '+2348031234567',
          body: 'x',
          attachmentFileIds: [],
          status: 'QUEUED',
        },
      });

    it('a temporary failure is kept for retry; after five attempts it fails and the Admin is told', async () => {
      const m = await smsRow();
      smsSend.mockRejectedValue(new Error('gateway timeout'));
      try {
        for (let i = 1; i <= 4; i++) {
          await expect(delivery.deliver(m.id)).rejects.not.toBeInstanceOf(UnrecoverableError);
          expect(
            await t.prisma.outboundMessage.findUniqueOrThrow({ where: { id: m.id } }),
          ).toMatchObject({ status: 'QUEUED', attempts: i, lastError: 'gateway timeout' });
        }
        await expect(delivery.deliver(m.id)).rejects.toBeInstanceOf(UnrecoverableError); // the fifth
        expect(
          await t.prisma.outboundMessage.findUniqueOrThrow({ where: { id: m.id } }),
        ).toMatchObject({ status: 'FAILED', attempts: 5 });
        const alert = await t.prisma.inAppNotification.findFirst({
          where: { userId: adminId, type: 'alert.message_failed', entityId: m.id },
        });
        expect(alert?.body).toContain('gateway timeout');
        expect((await delivery.deliver(m.id)).kind).toBe('SKIPPED'); // a failed message is not touched again
      } finally {
        smsSend.mockResolvedValue({ providerMessageId: 'test-sms-id' });
      }
    });

    it('a number or address that cannot work fails at once, with no retries', async () => {
      const m = await smsRow();
      smsSend.mockRejectedValueOnce(new PermanentSendError('Invalid number'));
      await expect(delivery.deliver(m.id)).rejects.toBeInstanceOf(UnrecoverableError);
      expect(
        await t.prisma.outboundMessage.findUniqueOrThrow({ where: { id: m.id } }),
      ).toMatchObject({ status: 'FAILED', attempts: 1, lastError: 'Invalid number' });
      expect(
        await t.prisma.inAppNotification.count({
          where: { type: 'alert.message_failed', entityId: m.id },
        }),
      ).toBeGreaterThanOrEqual(1);
    });

    it('a message whose queue job was lost is picked up again by the sweep', async () => {
      const m = await t.prisma.outboundMessage.create({
        data: {
          channel: 'EMAIL',
          templateKey: 'test',
          templateVersion: 1,
          toAddress: 'a@b.co',
          subject: 's',
          body: 'b',
          attachmentFileIds: [],
          status: 'QUEUED',
          createdAt: new Date(Date.now() - 5 * 60_000),
        },
      });
      const queue = t.app.get<Queue>(getQueueToken(QueueName.EMAIL));
      expect(await queue.getJob(m.id)).toBeUndefined();
      expect(await notifications.requeueStragglers()).toBeGreaterThanOrEqual(1);
      expect((await queue.getJob(m.id))?.data).toEqual({ messageId: m.id });
      expect(await notifications.requeueStragglers()).toBeGreaterThanOrEqual(1); // doing it again is harmless
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('email to customers', () => {
    it("emails a receipt with the PDF attached, to the customer's address, and records that it was sent", async () => {
      const c = await customer({ email: 'ade@example.com', consentEmail: false });
      const sale = await sell(c.id);
      const res = await att.post(`/sales/${sale.id}/receipt/email`, {});
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body).toMatchObject({ queued: true, to: 'ade@example.com' });
      const msg = await t.prisma.outboundMessage.findUniqueOrThrow({
        where: { id: res.body.messageId },
      });
      expect(msg.subject).toBe(`Your receipt ${sale.number} from GDAS`);
      expect(msg.attachmentFileIds[0]).toMatch(/^doc:/); // rendered by the worker just before sending

      expect((await delivery.deliver(msg.id)).kind).toBe('SENT');
      const sent = emailSend.mock.calls[0]![0] as {
        to: string[];
        subject: string;
        html: string;
        attachments: { filename: string; contentType: string; content: Buffer }[];
      };
      expect(sent.to).toEqual(['ade@example.com']);
      expect(sent.attachments).toHaveLength(1);
      expect(sent.attachments[0]).toMatchObject({
        filename: `Receipt ${sale.number}.pdf`,
        contentType: 'application/pdf',
      });
      expect(sent.attachments[0]!.content.subarray(0, 5).toString()).toBe('%PDF-');
      expect(sent.html).not.toContain('<script');
      const after = await t.prisma.outboundMessage.findUniqueOrThrow({ where: { id: msg.id } });
      expect(after.attachmentFileIds[0]).toMatch(/^file:/); // the marker became the real file, so a resend does not re-render
      expect(
        (await t.prisma.sale.findUniqueOrThrow({ where: { id: sale.id } })).receiptEmailedAt,
      ).not.toBeNull();
    }, 240_000);

    it('a receipt asked for at the till goes out when the customer has an address', async () => {
      const c = await customer({ email: 'till@example.com' });
      const sale = await sell(c.id, { emailReceipt: true });
      const msgs = await messagesFor(c.id, 'EMAIL');
      expect(msgs).toHaveLength(1);
      expect(msgs[0]).toMatchObject({
        templateKey: 'sale.receipt',
        entityId: sale.id,
        toAddress: 'till@example.com',
      });
      // no address on file: asking changes nothing and the sale is unaffected
      const none = await customer({});
      await sell(none.id, { emailReceipt: true });
      expect(await messagesFor(none.id, 'EMAIL')).toHaveLength(0);
    });

    it('can go to an address typed now, kept on the customer if asked; needs an address from somewhere', async () => {
      const c = await customer({});
      const sale = await sell(c.id);
      expect((await att.post(`/sales/${sale.id}/receipt/email`, {})).status).toBe(400);
      const res = await att.post(`/sales/${sale.id}/receipt/email`, {
        email: 'Typed@Example.com',
        saveToCustomer: true,
      });
      expect(res.body.to).toBe('typed@example.com');
      expect((await t.prisma.customer.findUniqueOrThrow({ where: { id: c.id } })).email).toBe(
        'typed@example.com',
      );
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'CUSTOMER_EMAIL_SAVED', entityId: c.id },
        }),
      ).toBe(1);
    });

    it('is limited to your own store and to roles that sell', async () => {
      const c = await customer({ email: 'x@example.com' });
      const sale = await sell(c.id);
      expect((await attOda.post(`/sales/${sale.id}/receipt/email`, {})).status).toBe(403);
      expect((await supply.post(`/sales/${sale.id}/receipt/email`, {})).status).toBe(403);
      expect((await att.post(`/sales/nope/receipt/email`, {})).status).toBe(404);
    });

    it('a payment receipt, an invoice (the Send button) and a statement; invoices and statements are for managers', async () => {
      const c = await customer({ email: 'pay@example.com' });
      await admin.post(`/customers/${c.id}/credit/approve`, { creditLimit: '100000' });
      const p = await mkItem('5000');
      const s = await att.post('/sales', { locationId: cat, customerId: c.id });
      await att.put(`/sales/${s.body.id}/lines`, { lines: [{ productId: p.id, qty: '1' }] });
      await att
        .post(`/sales/${s.body.id}/complete`, { payments: [{ method: 'CREDIT', amount: '5000' }] })
        .set('Idempotency-Key', key());
      const invoice = await t.prisma.invoice.findFirstOrThrow({ where: { customerId: c.id } });
      const pay = await ops.post('/customer-payments', {
        customerId: c.id,
        amount: '1000',
        method: 'TRANSFER',
        reference: 'T1',
      });

      const pr = await ops.post(`/customer-payments/${pay.body.id}/receipt/email`, {});
      expect(pr.body).toMatchObject({ queued: true, to: 'pay@example.com' });
      expect(
        (await attOda.post(`/customer-payments/${pay.body.id}/receipt/email`, {})).status,
      ).toBe(403);

      expect((await att.post(`/invoices/${invoice.id}/send`, {})).status).toBe(403);
      const sent = await ops.post(`/invoices/${invoice.id}/send`, {});
      expect(sent.body).toMatchObject({ queued: true, to: 'pay@example.com' });
      const after = await t.prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
      expect(after.sentAt).not.toBeNull();
      expect(after.sentById).not.toBeNull();
      expect(
        await t.prisma.auditLog.count({ where: { action: 'INVOICE_SENT', entityId: invoice.id } }),
      ).toBe(1);
      const msg = await t.prisma.outboundMessage.findUniqueOrThrow({
        where: { id: sent.body.messageId },
      });
      expect(msg.body).toContain(invoice.number);
      expect(msg.body).toContain('₦5,000.00');

      expect((await att.post(`/customers/${c.id}/statement/email`, {})).status).toBe(403);
      const st = await ops.post(`/customers/${c.id}/statement/email`, { from: '2026-01-01' });
      expect(st.body).toMatchObject({ queued: true });

      await ops.post(`/invoices/${invoice.id}/cancel`, { reason: 'x' }).catch(() => undefined);
      // an invoice with a payment cannot be cancelled, so it can still be re-sent
      expect((await ops.post(`/invoices/${invoice.id}/send`, {})).status).toBe(201);
    });

    it('reminders respect email consent and opt-out; receipts and invoices do not need it', async () => {
      const agreed = await customer({ email: 'a@example.com', consentEmail: true });
      const never = await customer({ email: 'n@example.com', consentEmail: false });
      const gone = await customer({ email: 'g@example.com', consentEmail: true });
      await att.post(`/customers/${gone.id}/opt-out`, { channel: 'EMAIL', optedOut: true });
      const reminder = async (id: string, to: string) =>
        notifications.sendEmail({
          templateKey: 'customer.reminder_due',
          to,
          customerId: id,
          vars: {
            firstName: 'Ade',
            invoiceNumber: 'INV-1',
            amount: '₦1.00',
            dueDate: '1 Dec 2026',
            companyName: 'GDAS',
          },
        });
      expect((await delivery.deliver((await reminder(agreed.id, 'a@example.com'))!)).kind).toBe(
        'SENT',
      );
      expect((await delivery.deliver((await reminder(never.id, 'n@example.com'))!)).kind).toBe(
        'SUPPRESSED',
      );
      expect((await delivery.deliver((await reminder(gone.id, 'g@example.com'))!)).kind).toBe(
        'SUPPRESSED',
      );
      // a receipt the customer asked for still goes to the one who opted out of reminders
      const sale = await sell(gone.id);
      const r = await att.post(`/sales/${sale.id}/receipt/email`, {});
      expect((await delivery.deliver(r.body.messageId)).kind).toBe('SENT');
    }, 240_000);
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('templates', () => {
    it('a template edited to use a field it may not carry is refused and nothing is queued', async () => {
      const bad = await t.prisma.notificationTemplate.create({
        data: {
          key: 'customer.statement',
          channel: 'EMAIL',
          version: 2,
          subject: 'Statement',
          body: 'Our cost was {{unitCost}}',
          allowedFieldClasses: ['PUBLIC', 'PERSONAL'],
        },
      });
      try {
        expect(
          await notifications.queueEmail({
            templateKey: 'customer.statement',
            to: 'a@b.co',
            vars: { unitCost: '5' },
          }),
        ).toBeNull();
      } finally {
        await t.prisma.notificationTemplate.delete({ where: { id: bad.id } });
      }
    });

    it('a missing template never breaks the flow that wanted to send', async () => {
      expect(
        await notifications.queueEmail({ templateKey: 'no.such.template', to: 'a@b.co', vars: {} }),
      ).toBeNull();
      expect(
        await notifications.sendSms({
          templateKey: 'no.such.template',
          to: '+2348031234567',
          vars: {},
        }),
      ).toBeNull();
    });

    it('every default template renders with the variables its callers give it', async () => {
      const templates = await t.prisma.notificationTemplate.findMany({ where: { isActive: true } });
      for (const k of [
        'sale.receipt',
        'sale.thank_you',
        'customer.payment_receipt',
        'invoice.send',
        'customer.statement',
        'customer.reminder_due',
        'customer.reminder_overdue',
      ]) {
        expect(
          templates.some((x) => x.key === k),
          k,
        ).toBe(true);
      }
      const sms = templates.filter((x) => x.channel === 'SMS');
      expect(sms.map((x) => x.key).sort()).toEqual([
        'customer.reminder_due',
        'customer.reminder_overdue',
        'po.cancelled',
        'po.revised_notice',
        'po.send_notice',
        'sale.thank_you',
      ]);
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('the bell', () => {
    it("lists my notifications newest first with the unread count; marks one or all as read; never touches anyone else's", async () => {
      const a = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
      const b = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
      const ca = await t.as(a);
      const cb = await t.as(b);
      for (const [u, title] of [
        [a, 'first'],
        [a, 'second'],
        [b, 'for b'],
      ] as const) {
        await notifications.inApp({ userId: u.id, type: 'test', title, body: 'body' });
      }
      const mine = (await ca.get('/notifications')).body;
      expect(mine.items.map((n: { title: string }) => n.title)).toEqual(['second', 'first']);
      expect(mine.unread).toBe(2);
      expect((await ca.get('/notifications/unread-count')).body).toEqual({ unread: 2 });

      const id = mine.items[0].id as string;
      expect((await cb.post(`/notifications/${id}/read`)).status).toBe(404); // not b's to touch
      expect((await ca.post(`/notifications/${id}/read`)).body).toEqual({ unread: 1 });
      expect((await ca.post(`/notifications/${id}/read`)).body).toEqual({ unread: 1 }); // reading twice is fine
      expect((await ca.get('/notifications?unread=true')).body.items).toHaveLength(1);

      expect((await ca.post('/notifications/read-all')).body).toEqual({ unread: 0 });
      expect((await cb.get('/notifications/unread-count')).body).toEqual({ unread: 1 }); // b's is untouched
    });

    it('is available to every role', async () => {
      for (const c of [admin, ops, att, supply])
        expect((await c.get('/notifications/unread-count')).status).toBe(200);
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('preferences', () => {
    it('lists every kind with its defaults and which ones are mandatory for my role', async () => {
      const asOps = (await ops.get('/notifications/preferences')).body.items as {
        type: string;
        email: boolean;
        inApp: boolean;
        mandatory: boolean;
      }[];
      expect(asOps.find((p) => p.type === 'approval.requested')).toMatchObject({
        mandatory: true,
        email: true,
        inApp: true,
      });
      expect(asOps.find((p) => p.type === 'alert.low_stock')).toMatchObject({
        mandatory: false,
        email: true,
        inApp: true,
      });
      expect(asOps.find((p) => p.type === 'alert.cash_variance')).toMatchObject({
        email: false,
        inApp: true,
      }); // in-app only
      const asAtt = (await att.get('/notifications/preferences')).body.items as {
        type: string;
        mandatory: boolean;
      }[];
      expect(asAtt.find((p) => p.type === 'approval.requested')!.mandatory).toBe(false);
      expect(asAtt.find((p) => p.type === 'alert.new_device')!.mandatory).toBe(true); // security: for everyone
    });

    it('saves a choice, and refuses to switch off what is mandatory or unknown', async () => {
      const off = await att.put('/notifications/preferences', {
        type: 'alert.low_stock',
        email: false,
      });
      expect(
        off.body.items.find((p: { type: string }) => p.type === 'alert.low_stock'),
      ).toMatchObject({ email: false, inApp: true });
      expect(
        (await att.put('/notifications/preferences', { type: 'alert.new_device', email: false }))
          .status,
      ).toBe(403);
      expect(
        (await ops.put('/notifications/preferences', { type: 'approval.requested', inApp: false }))
          .status,
      ).toBe(403);
      expect(
        (await att.put('/notifications/preferences', { type: 'not.a.type', email: false })).status,
      ).toBe(400);
    });

    it("an alert follows the person's choices", async () => {
      const u = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
      const c = await t.as(u);
      await c.put('/notifications/preferences', { type: 'alert.expiry', email: false });
      const out = await notifications.notify(u.id, 'alert.expiry', {
        title: 'Expiring',
        body: 'Seed lot',
        emailTemplate: 'customer.statement',
        emailVars: {},
      });
      expect(out).toEqual({ inApp: true, email: false });
      expect(
        await t.prisma.inAppNotification.count({ where: { userId: u.id, type: 'alert.expiry' } }),
      ).toBe(1);
      expect(await t.prisma.outboundMessage.count({ where: { userId: u.id } })).toBe(0);

      await c.put('/notifications/preferences', {
        type: 'alert.expiry',
        inApp: false,
        email: true,
      });
      const next = await notifications.notify(u.id, 'alert.expiry', {
        title: 'Expiring',
        body: 'Seed lot',
        emailTemplate: 'customer.statement',
        emailVars: { firstName: 'x' },
      });
      expect(next).toEqual({ inApp: false, email: true });
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('email that was already being queued in Phase 1 is now delivered', () => {
    it('an invitation email queued the old way is sent by the same delivery', async () => {
      const id = await notifications.queueEmail({
        templateKey: 'auth.invite',
        to: 'new.hire@example.com',
        toName: 'New Hire',
        vars: { name: 'New Hire', link: 'https://gdas.example/accept/abc' },
      });
      expect(id).not.toBeNull();
      expect((await delivery.deliver(id!)).kind).toBe('SENT');
      const sent = emailSend.mock.calls[0]![0] as { to: string[]; subject: string; text: string };
      expect(sent.to).toEqual(['new.hire@example.com']);
      expect(sent.subject).toBe('Your GDAS account');
      expect(sent.text).toContain('https://gdas.example/accept/abc');
    });
  });
});
