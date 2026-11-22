import { randomBytes } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { NestFactory } from '@nestjs/core';
import type { INestApplicationContext } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QueueName, Role } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { SettingsService } from '../../src/settings/settings.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkProduct } from '../helpers/fixtures';

const MAILPIT = process.env.TEST_MAILPIT_URL ?? 'http://localhost:8025';

interface MailpitSummary {
  ID: string;
  Subject: string;
  To: { Address: string }[];
}

/**
 * The whole path with nothing faked on the worker side: the API queues a message, a real worker module takes it off
 * Redis, renders the PDF in Chromium and sends through real SMTP into Mailpit; the thank-you SMS goes through the log
 * provider. The Mailpit checks are skipped, loudly, if Mailpit is not running.
 */
describe('messages through the real worker', () => {
  let t: TestApp;
  let worker: INestApplicationContext | undefined;
  let mailpitUp = false;

  beforeAll(async () => {
    t = await startTestApp();
    for (const q of [QueueName.EMAIL, QueueName.SMS, QueueName.PDF]) {
      await t.app.get<Queue>(getQueueToken(q)).obliterate({ force: true });
    }
    mailpitUp = await fetch(`${MAILPIT}/api/v1/info`).then(
      (r) => r.ok,
      () => false,
    );
    const { WorkerModule } = await import('../../src/worker.module');
    worker = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
  });
  afterAll(async () => {
    await worker?.close();
    for (const q of [QueueName.EMAIL, QueueName.SMS, QueueName.PDF]) {
      await t?.app
        .get<Queue>(getQueueToken(q))
        .obliterate({ force: true })
        .catch(() => undefined);
    }
    await t?.close();
  });

  const until = async <T>(
    what: string,
    fn: () => Promise<T | null | undefined | false>,
    ms = 150_000,
  ): Promise<T> => {
    const deadline = Date.now() + ms;
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  };

  it('a receipt asked for at the till is emailed with its PDF, and the thank-you SMS is sent', async () => {
    const cat = await locationId(t, 'LOC-CAT');
    const admin = await t.createUser({ role: Role.ADMIN });
    const att = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    expect((await att.post('/shifts/open', { locationId: cat, openingFloat: '0' })).status).toBe(
      201,
    );
    // quiet hours that never apply, so the SMS goes at once whatever time this runs
    const settings = t.app.get(SettingsService);
    await settings.set('notifications.quietHoursStart', '00:00', new Date(), admin.id);
    await settings.set('notifications.quietHoursEnd', '23:59', new Date(), admin.id);

    const unique = randomBytes(3).toString('hex');
    const email = `till-${unique}@example.com`;
    const c = await att.post('/customers', {
      name: 'Ngozi Test',
      phone: '08033330001',
      email,
      consentSms: true,
    });
    expect(c.status, JSON.stringify(c.body)).toBe(201);

    const p = await mkProduct(t, { name: 'Worker mail seed' });
    await t.prisma.productPrice.create({
      data: {
        productId: p.id,
        sellingPrice: '2500',
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        setById: admin.id,
      },
    });
    await t.prisma.$transaction((tx) =>
      t.app
        .get(InventoryService)
        .post(tx, {
          type: 'OPENING',
          productId: p.id,
          locationId: cat,
          qty: '5',
          unitCost: '1',
          refType: 'T',
          refId: 'seed',
          createdById: admin.id,
        }),
    );
    const s = await att.post('/sales', { locationId: cat, customerId: c.body.id });
    await att.put(`/sales/${s.body.id}/lines`, { lines: [{ productId: p.id, qty: '2' }] });
    const done = await att
      .post(`/sales/${s.body.id}/complete`, {
        payments: [{ method: 'CASH', amount: '5000' }],
        emailReceipt: true,
      })
      .set('Idempotency-Key', `idem-${randomBytes(8).toString('hex')}`);
    expect(done.status, JSON.stringify(done.body)).toBe(201);

    // the worker delivers both
    const mail = await until('the receipt email to be sent', async () => {
      const m = await t.prisma.outboundMessage.findFirst({
        where: { customerId: c.body.id, channel: 'EMAIL' },
      });
      expect(m?.status).not.toBe('FAILED');
      return m?.status === 'SENT' ? m : null;
    });
    expect(mail.providerMessageId).toBeTruthy();
    const sms = await until('the thank-you SMS to be sent', async () => {
      const m = await t.prisma.outboundMessage.findFirst({
        where: { customerId: c.body.id, channel: 'SMS' },
      });
      expect(m?.status).not.toBe('FAILED');
      return m?.status === 'SENT' ? m : null;
    });
    expect(sms.providerMessageId).toMatch(/^log-/); // the development provider
    expect(sms.body).toBe(
      'Thank you for shopping at GDAS Cathedral store, Ngozi. We appreciate your patronage.',
    );
    expect(
      (await t.prisma.sale.findUniqueOrThrow({ where: { id: s.body.id } })).receiptEmailedAt,
    ).not.toBeNull();

    if (!mailpitUp) {
      console.warn('Mailpit is not running: the mailbox checks were skipped.');
      return;
    }
    const list = (await (await fetch(`${MAILPIT}/api/v1/messages?limit=100`)).json()) as {
      messages: MailpitSummary[];
    };
    const found = list.messages.find((m) => m.To.some((x) => x.Address === email));
    expect(found, 'the email arrived in Mailpit').toBeTruthy();
    expect(found!.Subject).toBe(`Your receipt ${done.body.number} from GDAS`);
    const full = (await (await fetch(`${MAILPIT}/api/v1/message/${found!.ID}`)).json()) as {
      Text: string;
      Attachments: { FileName: string; ContentType: string }[];
    };
    expect(full.Text).toContain('Hello Ngozi');
    expect(full.Text).toContain('₦5,000.00');
    expect(full.Attachments).toHaveLength(1);
    expect(full.Attachments[0]).toMatchObject({
      FileName: `Receipt ${done.body.number}.pdf`,
      ContentType: 'application/pdf',
    });
  }, 300_000);
});
