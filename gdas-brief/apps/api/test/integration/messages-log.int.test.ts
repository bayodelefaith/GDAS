import { randomBytes } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QueueName, Role } from '@gdas/shared';
import { startTestApp, type TestApp } from '../helpers/harness';

type Client = Awaited<ReturnType<TestApp['as']>>;
type Status = 'QUEUED' | 'SENT' | 'DELIVERED' | 'FAILED' | 'BOUNCED' | 'SUPPRESSED';

/** Phase 3, slice 6: the message log (Admin): what was sent, whether it arrived, and sending it again. */
describe('the message log', () => {
  let t: TestApp;
  let admin: Client;
  let adminId: string;
  let others: Record<string, Client>;
  let customerId: string;
  let vendorId: string;
  const tag = randomBytes(3).toString('hex');

  beforeAll(async () => {
    t = await startTestApp();
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    others = {
      ops: await t.as(await t.createUser({ role: Role.OPS_MANAGER })),
      attendant: await t.as(
        await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
      ),
      farm: await t.as(await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] })),
      supply: await t.as(
        await t.createUser({ role: Role.SUPPLY_OFFICER, locationCodes: ['LOC-SUP-HOLD'] }),
      ),
    };
    vendorId = (await t.prisma.vendor.create({ data: { name: `Log Vendor ${tag}` } })).id;
    customerId = (
      await t.prisma.customer.create({
        data: { name: `Log Customer ${tag}`, phone: '+2348030000001', createdById: adminId },
      })
    ).id;
  });
  afterAll(async () => {
    for (const q of [QueueName.EMAIL, QueueName.SMS])
      await t?.app
        .get<Queue>(getQueueToken(q))
        .obliterate({ force: true })
        .catch(() => undefined);
    await t?.close();
  });

  const message = (o: {
    channel?: 'EMAIL' | 'SMS';
    status?: Status;
    to?: string;
    toMore?: string[];
    cc?: string[];
    toName?: string;
    subject?: string;
    templateKey?: string;
    createdAt?: Date;
    vendor?: boolean;
    customer?: boolean;
    entityType?: string;
    entityId?: string;
    attachments?: string[];
    lastError?: string;
    providerMessageId?: string;
  }) =>
    t.prisma.outboundMessage.create({
      data: {
        channel: o.channel ?? 'EMAIL',
        templateKey: o.templateKey ?? 'po.send',
        templateVersion: 3,
        toAddress: o.to ?? `someone-${randomBytes(3).toString('hex')}@example.com`,
        toMore: o.toMore ?? [],
        ccAddresses: o.cc ?? [],
        toName: o.toName ?? null,
        subject: o.subject ?? `Subject ${randomBytes(3).toString('hex')}`,
        body: 'Hello, the full text of the message.',
        attachmentFileIds: o.attachments ?? [],
        status: o.status ?? 'SENT',
        vendorId: o.vendor ? vendorId : null,
        customerId: o.customer ? customerId : null,
        entityType: o.entityType ?? null,
        entityId: o.entityId ?? null,
        lastError: o.lastError ?? null,
        providerMessageId: o.providerMessageId ?? null,
        // The database insists that a sent message says when.
        ...(['SENT', 'DELIVERED'].includes(o.status ?? 'SENT')
          ? { sentAt: o.createdAt ?? new Date() }
          : {}),
        ...(o.createdAt ? { createdAt: o.createdAt } : {}),
      },
    });
  const ids = (body: { items: { id: string }[] }) => body.items.map((i) => i.id);

  // ============================================================================== who may see it
  describe('who can open it', () => {
    it('only Admin: every other role is refused on every route', async () => {
      const m = await message({});
      for (const [role, c] of Object.entries(others)) {
        expect((await c.get('/messages')).status, role).toBe(403);
        expect((await c.get('/messages/sms-balance')).status, role).toBe(403);
        expect((await c.get(`/messages/${m.id}`)).status, role).toBe(403);
        expect(
          (await c.post(`/messages/${m.id}/resend`).send({ reason: 'Because' })).status,
          role,
        ).toBe(403);
      }
      expect((await admin.get('/messages')).status).toBe(200);
    });
  });

  // ============================================================================== listing
  describe('listing and filtering', () => {
    it('lists newest first, with who it went to, its status and the names of the vendor and customer', async () => {
      const older = await message({
        createdAt: new Date('2026-03-01T10:00:00Z'),
        subject: `Older ${tag}`,
        vendor: true,
      });
      const newer = await message({
        createdAt: new Date('2026-03-02T10:00:00Z'),
        subject: `Newer ${tag}`,
        customer: true,
        toMore: ['b@example.com'],
        cc: ['c@example.com'],
      });
      const r = await admin.get('/messages').query({ q: tag });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(ids(r.body).slice(0, 2)).toEqual([newer.id, older.id]);
      const row = r.body.items[0];
      expect(row.to).toEqual([newer.toAddress, 'b@example.com']);
      expect(row.cc).toEqual(['c@example.com']);
      expect(row.customer).toEqual({ id: customerId, name: `Log Customer ${tag}` });
      expect(r.body.items[1].vendor).toEqual({ id: vendorId, name: `Log Vendor ${tag}` });
      expect(row).not.toHaveProperty('body'); // the full text is on the detail view
    });

    it('filters by channel, status, template, vendor, customer and what it was about', async () => {
      const sms = await message({
        channel: 'SMS',
        to: '+2348031111111',
        subject: `S ${tag}`,
        templateKey: 'po.send_notice',
        status: 'FAILED',
        entityType: 'PurchaseOrder',
        entityId: `po-${tag}`,
      });
      const mail = await message({
        subject: `M ${tag}`,
        status: 'BOUNCED',
        templateKey: 'invoice.send',
        customer: true,
      });
      const base = { q: tag };
      expect(ids((await admin.get('/messages').query({ ...base, channel: 'SMS' })).body)).toEqual([
        sms.id,
      ]);
      expect(
        ids((await admin.get('/messages').query({ ...base, status: 'BOUNCED' })).body),
      ).toEqual([mail.id]);
      expect(
        ids((await admin.get('/messages').query({ ...base, templateKey: 'invoice.send' })).body),
      ).toEqual([mail.id]);
      expect(ids((await admin.get('/messages').query({ customerId })).body)).toContain(mail.id);
      expect(
        ids(
          (
            await admin
              .get('/messages')
              .query({ entityType: 'PurchaseOrder', entityId: `po-${tag}` })
          ).body,
        ),
      ).toEqual([sms.id]);
      expect(
        (await admin.get('/messages').query({ vendorId })).body.items.every(
          (i: { vendor: { id: string } }) => i.vendor.id === vendorId,
        ),
      ).toBe(true);
    });

    it('searches the address, the name and the subject, ignoring capitals', async () => {
      const m = await message({
        to: `Findme.${tag}@Example.com`,
        toName: `Zed Person ${tag}`,
        subject: `Quarterly ${tag}`,
      });
      for (const q of [`findme.${tag}`, `ZED PERSON ${tag}`, `quarterly ${tag}`])
        expect(ids((await admin.get('/messages').query({ q })).body), q).toContain(m.id);
      expect(
        ids((await admin.get('/messages').query({ q: `nothing-${tag}-matches` })).body),
      ).toEqual([]);
    });

    it('filters by business day, so a message late in the evening Lagos time belongs to that day', async () => {
      // 23:30 in Lagos on 12 April is 22:30 UTC; 00:30 on 13 April is 23:30 UTC the day before's end.
      const eve = await message({
        createdAt: new Date('2026-04-12T22:30:00Z'),
        subject: `Eve ${tag}`,
      });
      const after = await message({
        createdAt: new Date('2026-04-12T23:30:00Z'),
        subject: `After ${tag}`,
      });
      const day12 = ids(
        (await admin.get('/messages').query({ q: tag, from: '2026-04-12', to: '2026-04-12' })).body,
      );
      const day13 = ids(
        (await admin.get('/messages').query({ q: tag, from: '2026-04-13', to: '2026-04-13' })).body,
      );
      expect(day12).toContain(eve.id);
      expect(day12).not.toContain(after.id);
      expect(day13).toContain(after.id);
      expect(day13).not.toContain(eve.id);
    });

    it('pages the results and reports the total', async () => {
      const ptag = `pg${randomBytes(3).toString('hex')}`;
      for (let i = 0; i < 5; i++)
        await message({
          subject: `${ptag} ${i}`,
          createdAt: new Date(`2026-05-0${i + 1}T10:00:00Z`),
        });
      const p1 = await admin.get('/messages').query({ q: ptag, pageSize: 2, page: 1 });
      const p3 = await admin.get('/messages').query({ q: ptag, pageSize: 2, page: 3 });
      expect([p1.body.total, p1.body.items.length, p3.body.items.length]).toEqual([5, 2, 1]);
    });

    it('rejects a filter it does not know', async () => {
      expect((await admin.get('/messages').query({ colour: 'red' })).status).toBe(400);
      expect((await admin.get('/messages').query({ status: 'LOST' })).status).toBe(400);
    });
  });

  // ============================================================================== one message
  describe('one message', () => {
    it('shows the full text, the template version, the provider id, the error and the attachments', async () => {
      const file = await t.prisma.fileObject.create({
        data: {
          key: `k-${tag}`,
          bucket: 'b',
          mimeType: 'application/pdf',
          sizeBytes: 1234,
          originalName: 'PO-1.pdf',
          purpose: 'document',
        },
      });
      const m = await message({
        status: 'FAILED',
        lastError: 'Mailbox full',
        providerMessageId: `prov-${tag}`,
        attachments: [`file:${file.id}`, 'doc:not-made-yet'],
      });
      const r = await admin.get(`/messages/${m.id}`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({
        id: m.id,
        body: 'Hello, the full text of the message.',
        templateVersion: 3,
        providerMessageId: `prov-${tag}`,
        lastError: 'Mailbox full',
        status: 'FAILED',
      });
      expect(r.body.attachments).toEqual([{ id: file.id, name: 'PO-1.pdf', sizeBytes: 1234 }]);
      expect(r.body.resends).toEqual([]);
    });

    it('an unknown message is a 404', async () => {
      expect((await admin.get('/messages/nope')).status).toBe(404);
    });
  });

  // ============================================================================== resend
  describe('sending again', () => {
    it('makes a new message with the same wording, recipients and attachments, queues it, and leaves the original alone', async () => {
      const m = await message({
        status: 'BOUNCED',
        to: `vendor-${tag}@example.com`,
        toMore: ['second@example.com'],
        cc: ['boss@example.com'],
        toName: 'The Vendor',
        subject: `PO ${tag}`,
        vendor: true,
        entityType: 'PurchaseOrder',
        entityId: `po-r-${tag}`,
        attachments: ['file:abc'],
        lastError: 'Bounced',
      });
      const r = await admin
        .post(`/messages/${m.id}/resend`)
        .send({ reason: 'The vendor fixed their mailbox' });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      const copy = await t.prisma.outboundMessage.findUniqueOrThrow({ where: { id: r.body.id } });
      expect(copy).toMatchObject({
        channel: 'EMAIL',
        status: 'QUEUED',
        toAddress: `vendor-${tag}@example.com`,
        toMore: ['second@example.com'],
        ccAddresses: ['boss@example.com'],
        toName: 'The Vendor',
        subject: `PO ${tag}`,
        body: m.body,
        attachmentFileIds: ['file:abc'],
        vendorId,
        entityType: 'PurchaseOrder',
        entityId: `po-r-${tag}`,
        triggeredById: adminId,
        templateKey: 'po.send',
        templateVersion: 3,
        attempts: 0,
        lastError: null,
      });
      const original = await t.prisma.outboundMessage.findUniqueOrThrow({ where: { id: m.id } });
      expect([original.status, original.lastError]).toEqual(['BOUNCED', 'Bounced']);
      const job = await t.app.get<Queue>(getQueueToken(QueueName.EMAIL)).getJob(copy.id);
      expect(job?.data).toEqual({ messageId: copy.id });
    });

    it('an SMS goes back on the SMS queue', async () => {
      const m = await message({
        channel: 'SMS',
        to: '+2348032222222',
        status: 'FAILED',
        templateKey: 'po.send_notice',
      });
      const r = await admin.post(`/messages/${m.id}/resend`).send({ reason: 'Network was down' });
      expect(r.status).toBe(201);
      expect(
        (await t.app.get<Queue>(getQueueToken(QueueName.SMS)).getJob(r.body.id))?.data,
      ).toEqual({ messageId: r.body.id });
    });

    it('is recorded in the audit log with the reason, and shown on the original message', async () => {
      const m = await message({ status: 'FAILED' });
      const r = await admin
        .post(`/messages/${m.id}/resend`)
        .send({ reason: 'Customer asked again' });
      const rows = await t.prisma.auditLog.findMany({
        where: { action: 'MESSAGE_RESENT', entityId: m.id },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ actorId: adminId, reason: 'Customer asked again' });
      expect((rows[0]!.after as { messageId: string }).messageId).toBe(r.body.id);
      const detail = (await admin.get(`/messages/${m.id}`)).body;
      expect(detail.resends).toHaveLength(1);
      expect(detail.resends[0]).toMatchObject({
        reason: 'Customer asked again',
        by: adminId,
        messageId: r.body.id,
      });
    });

    it('needs a reason', async () => {
      const m = await message({ status: 'FAILED' });
      expect((await admin.post(`/messages/${m.id}/resend`).send({})).status).toBe(400);
      expect((await admin.post(`/messages/${m.id}/resend`).send({ reason: 'x' })).status).toBe(400);
      expect(
        await t.prisma.outboundMessage.count({ where: { subject: m.subject, id: { not: m.id } } }),
      ).toBe(0);
    });

    it('a message still waiting to go out cannot be sent again', async () => {
      const m = await message({ status: 'QUEUED' });
      const r = await admin.post(`/messages/${m.id}/resend`).send({ reason: 'Impatient' });
      expect(r.status).toBe(409);
    });

    it('payslips are never resent from here', async () => {
      const m = await message({ templateKey: 'payslip.monthly', status: 'SENT' });
      const r = await admin.post(`/messages/${m.id}/resend`).send({ reason: 'Employee lost it' });
      expect(r.status).toBe(409);
      expect(r.body.error.message).toMatch(/payroll/i);
    });

    it('an unknown message is a 404', async () => {
      expect((await admin.post('/messages/nope/resend').send({ reason: 'Because' })).status).toBe(
        404,
      );
    });
  });

  // ============================================================================== SMS balance
  describe('the SMS balance', () => {
    it('shows what is left against the warning level', async () => {
      const r = await admin.get('/messages/sms-balance');
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toEqual({
        balance: 9999,
        currency: 'LOG',
        threshold: 1000,
        low: false,
        error: null,
      });
    });
  });
});
