import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { QueueName, Role } from '@gdas/shared';
import { MessageDeliveryService } from '../../src/notifications/message-delivery.service';
import {
  EMAIL_PROVIDER,
  SMS_PROVIDER,
  type EmailProvider,
  type SmsProvider,
} from '../../src/notifications/providers/providers';
import { PDF_RENDERER, type PdfRenderer } from '../../src/pdf/pdf-renderer';
import { startTestApp, type TestApp } from '../helpers/harness';
import { mkProduct, locationId } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
const key = () => `idem-${randomBytes(8).toString('hex')}`;

/** Phase 3, slice 3: the purchase order PDF and the Send step. */
describe('sending a purchase order', () => {
  let t: TestApp;
  let delivery: MessageDeliveryService;
  let admin: Client;
  let ops: Client;
  let att: Client;
  let supply: Client;
  let farm: Client;
  let adminEmail: string;
  let opsEmail: string;
  let cat: string;
  let emailSend: ReturnType<typeof vi.spyOn>;
  let smsSend: ReturnType<typeof vi.spyOn>;
  let n = 0;

  beforeAll(async () => {
    t = await startTestApp();
    delivery = t.app.get(MessageDeliveryService);
    cat = await locationId(t, 'LOC-CAT');
    const a = await t.createUser({ role: Role.ADMIN });
    adminEmail = a.email;
    admin = await t.as(a);
    const o = await t.createUser({ role: Role.OPS_MANAGER });
    opsEmail = o.email;
    ops = await t.as(o);
    att = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    supply = await t.as(
      await t.createUser({ role: Role.SUPPLY_OFFICER, locationCodes: ['LOC-SUP-HOLD'] }),
    );
    farm = await t.as(await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] }));
    // nothing leaves the machine and no browser is started: providers and the PDF renderer are recorders
    emailSend = vi
      .spyOn(t.app.get<EmailProvider>(EMAIL_PROVIDER), 'send')
      .mockResolvedValue({ providerMessageId: 'test-email' });
    smsSend = vi
      .spyOn(t.app.get<SmsProvider>(SMS_PROVIDER), 'send')
      .mockResolvedValue({ providerMessageId: 'test-sms' });
    vi.spyOn(t.app.get<PdfRenderer>(PDF_RENDERER), 'render').mockResolvedValue(
      Buffer.from('%PDF-1.4 test'),
    );
  });
  afterAll(async () => {
    for (const q of [QueueName.EMAIL, QueueName.SMS, QueueName.PDF])
      await t?.app
        .get<Queue>(getQueueToken(q))
        .obliterate({ force: true })
        .catch(() => undefined);
    await t?.close();
  });
  afterEach(() => {
    emailSend.mockClear();
    smsSend.mockClear();
  });

  // ---- fixtures ------------------------------------------------------------------------------------------------
  /** An approved order of `packs` cartons at `price`, to a vendor with two emails and two phones. */
  const approved = async (
    o: { packs?: string; price?: string; by?: Client; vendor?: object } = {},
  ) => {
    const v = await admin.post('/vendors', {
      name: `Send Vendor ${++n}`,
      emails: ['Orders@Vendor.example', 'accounts@vendor.example'],
      phones: ['08031234567', '08051234567'],
      ...o.vendor,
    });
    expect(v.status, JSON.stringify(v.body)).toBe(201);
    const p = await mkProduct(t, { name: `Send item ${n}` });
    const pack = await t.prisma.productPack.create({
      data: {
        productId: p.id,
        name: 'carton',
        uom: 'EACH',
        unitsPerPack: '12',
        isPurchasable: true,
      },
    });
    const price = o.price ?? '10000';
    await admin.post(`/vendors/${v.body.id}/products`, { productId: p.id, packId: pack.id, price });
    const order = await ops.post('/purchase-orders', {
      vendorId: v.body.id,
      deliveryLocationId: cat,
      lines: [{ productId: p.id, packId: pack.id, qtyPacks: o.packs ?? '2' }],
    });
    expect(order.status, JSON.stringify(order.body)).toBe(201);
    const ok = await (o.by ?? ops).post(`/purchase-orders/${order.body.id}/approve`);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    return {
      id: order.body.id as string,
      number: order.body.number as string,
      vendorId: v.body.id as string,
      p,
      pack,
    };
  };
  const send = (c: Client, id: string, body: object = {}, k: string | null = key()) => {
    const req = c.post(`/purchase-orders/${id}/send`, {
      emailTo: ['orders@vendor.example', 'accounts@vendor.example'],
      smsTo: ['+2348031234567'],
      ...body,
    });
    return k ? req.set('Idempotency-Key', k) : req;
  };
  const messagesFor = (id: string) =>
    t.prisma.outboundMessage.findMany({
      where: { entityType: 'PurchaseOrder', entityId: id },
      orderBy: { createdAt: 'asc' },
    });

  // ======================================================================================================== preview
  describe('the Send screen preview', () => {
    it('shows the recipients, who is copied, the wording from the template, and starts the PDF', async () => {
      const o = await approved();
      const r = await ops.get(`/purchase-orders/${o.id}/send-preview`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.poNumber).toBe(o.number);
      expect(r.body.vendor.emails).toEqual(['orders@vendor.example', 'accounts@vendor.example']);
      expect(r.body.email.to).toEqual(['orders@vendor.example', 'accounts@vendor.example']);
      expect(r.body.email.cc).toEqual(
        expect.arrayContaining([adminEmail.toLowerCase(), opsEmail.toLowerCase()]),
      );
      expect(r.body.email.subject).toBe(`Purchase order ${o.number} from GDAS`);
      expect(r.body.email.body).toContain('Cathedral store');
      expect(r.body.sms.to).toEqual(['+2348031234567']);
      expect(r.body.sms.body).toBe(
        `GDAS: Purchase order ${o.number} has been sent to orders@vendor.example. Please confirm delivery date. Thank you.`,
      );
      expect(r.body.pdf).toMatchObject({ kind: 'PURCHASE_ORDER', entityId: o.id });
      expect(['QUEUED', 'RENDERING', 'READY']).toContain(r.body.pdf.status);
    });

    it('previewing sends nothing', async () => {
      const o = await approved();
      await ops.get(`/purchase-orders/${o.id}/send-preview`);
      expect(await messagesFor(o.id)).toHaveLength(0);
      expect((await t.prisma.purchaseOrder.findUniqueOrThrow({ where: { id: o.id } })).status).toBe(
        'APPROVED',
      );
    });

    it('is for Admin and Ops only', async () => {
      const o = await approved();
      for (const c of [att, supply, farm])
        expect((await c.get(`/purchase-orders/${o.id}/send-preview`)).status).toBe(403);
    });
  });

  // ============================================================================================================ PDF
  describe('the purchase order PDF', () => {
    it('is made by the worker for Admin and Ops, with the file attached to the order', async () => {
      const o = await approved();
      const req = await ops.post('/documents', { kind: 'PURCHASE_ORDER', entityId: o.id });
      expect(req.status, JSON.stringify(req.body)).toBe(201);
      const { PdfService } = await import('../../src/pdf/pdf.service');
      await t.app.get(PdfService).generate(req.body.id);
      const done = await ops.get(`/documents/${req.body.id}`);
      expect(done.body.status).toBe('READY');
      expect(done.body.url).toMatch(/^https?:/);
      expect(
        (await t.prisma.purchaseOrder.findUniqueOrThrow({ where: { id: o.id } })).pdfFileId,
      ).not.toBeNull();
    });

    it('an attendant cannot ask for it: it carries vendor prices', async () => {
      const o = await approved();
      expect(
        (await att.post('/documents', { kind: 'PURCHASE_ORDER', entityId: o.id })).status,
      ).toBe(403);
    });
  });

  // ============================================================================================================ send
  describe('Send', () => {
    it('approving does not send; only the Send button does', async () => {
      const o = await approved();
      expect(await messagesFor(o.id)).toHaveLength(0);
      const r = await send(ops, o.id);
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({ status: 'SENT', resent: false });
      expect(
        (await t.prisma.purchaseOrder.findUniqueOrThrow({ where: { id: o.id } })).sentAt,
      ).not.toBeNull();
    });

    it('queues one email to every chosen address, with the PDF and copies, and one SMS per number', async () => {
      const o = await approved();
      const r = await send(ops, o.id, { smsTo: ['+2348031234567', '+2348051234567'] });
      expect(r.body.messageIds).toHaveLength(3);
      const rows = await messagesFor(o.id);
      const email = rows.find((m) => m.channel === 'EMAIL')!;
      expect(email).toMatchObject({
        toAddress: 'orders@vendor.example',
        toMore: ['accounts@vendor.example'],
        templateKey: 'po.send',
      });
      expect(email.ccAddresses).toEqual(
        expect.arrayContaining([adminEmail.toLowerCase(), opsEmail.toLowerCase()]),
      );
      expect(email.attachmentFileIds).toHaveLength(1);
      expect(email.attachmentFileIds[0]).toMatch(/^(doc|file):/);
      expect(email.vendorId).toBe(o.vendorId);
      expect(
        rows
          .filter((m) => m.channel === 'SMS')
          .map((m) => m.toAddress)
          .sort(),
      ).toEqual(['+2348031234567', '+2348051234567']);
    });

    it('what is sent matches what the preview showed', async () => {
      const o = await approved();
      const preview = (await ops.get(`/purchase-orders/${o.id}/send-preview`)).body;
      await send(ops, o.id);
      const rows = await messagesFor(o.id);
      const email = rows.find((m) => m.channel === 'EMAIL')!;
      expect(email.subject).toBe(preview.email.subject);
      expect(email.body).toBe(preview.email.body);
      expect(rows.find((m) => m.channel === 'SMS')!.body).toBe(preview.sms.body);
    });

    it('wording the sender changed is used as written', async () => {
      const o = await approved();
      await send(ops, o.id, {
        subject: 'Urgent order',
        body: 'Please deliver on Tuesday.',
        smsBody: 'GDAS: urgent order.',
      });
      const rows = await messagesFor(o.id);
      expect(rows.find((m) => m.channel === 'EMAIL')).toMatchObject({
        subject: 'Urgent order',
        body: 'Please deliver on Tuesday.',
      });
      expect(rows.find((m) => m.channel === 'SMS')!.body).toBe('GDAS: urgent order.');
      const audit = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'PO_SENT', entityId: o.id },
      });
      expect(audit.after).toMatchObject({ editedWording: true });
    });

    it('delivering the message sends one email to everyone chosen with the PDF and copies, and the SMS is not held back by customer rules', async () => {
      const o = await approved();
      await send(ops, o.id);
      for (const m of await messagesFor(o.id)) await delivery.deliver(m.id);
      expect(emailSend).toHaveBeenCalledTimes(1);
      const sent = emailSend.mock.calls[0]![0] as {
        to: string[];
        cc?: string[];
        attachments: { filename: string }[];
      };
      expect(sent.to).toEqual(['orders@vendor.example', 'accounts@vendor.example']);
      expect(sent.cc).toEqual(expect.arrayContaining([adminEmail.toLowerCase()]));
      expect(sent.attachments).toHaveLength(1);
      expect(sent.attachments[0]!.filename).toMatch(/^Purchase order PO-/);
      expect(smsSend).toHaveBeenCalledTimes(1);
      const rows = await messagesFor(o.id);
      expect(rows.every((m) => m.status === 'SENT')).toBe(true);
    });

    it('needs an Idempotency-Key, and the same key does not send twice', async () => {
      const o = await approved();
      expect((await send(ops, o.id, {}, null)).status).toBe(400);
      const k = key();
      const first = await send(ops, o.id, {}, k);
      const again = await send(ops, o.id, {}, k);
      expect(first.status).toBe(201);
      expect(again.status).toBe(201);
      expect(await messagesFor(o.id)).toHaveLength(2); // one email, one SMS
      expect(await t.prisma.auditLog.count({ where: { action: 'PO_SENT', entityId: o.id } })).toBe(
        1,
      );
    });

    it('sending again (a new key) is a resend: the order stays as it is and the resend is logged', async () => {
      const o = await approved();
      await send(ops, o.id);
      const r = await send(ops, o.id);
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({ status: 'SENT', resent: true });
      expect(
        await t.prisma.auditLog.count({ where: { action: 'PO_RESENT', entityId: o.id } }),
      ).toBe(1);
      expect(await messagesFor(o.id)).toHaveLength(4);
    });

    it('a confirmed order can still be re-sent', async () => {
      const o = await approved();
      await send(ops, o.id);
      await ops.post(`/purchase-orders/${o.id}/confirm`, {});
      expect((await send(ops, o.id)).status).toBe(201);
    });

    it('an order that is not approved cannot be sent, and the answer says to approve it first', async () => {
      const v = await admin.post('/vendors', {
        name: `Unapproved ${++n}`,
        emails: ['x@v.example'],
      });
      const p = await mkProduct(t, { name: `U item ${n}` });
      const pack = await t.prisma.productPack.create({
        data: { productId: p.id, name: 'box', uom: 'EACH', unitsPerPack: '1' },
      });
      const draft = await ops.post('/purchase-orders', {
        vendorId: v.body.id,
        deliveryLocationId: cat,
        lines: [{ productId: p.id, packId: pack.id, qtyPacks: '1', unitPrice: '100' }],
      });
      const r = await send(ops, draft.body.id, { emailTo: ['x@v.example'] });
      expect(r.status).toBe(409);
      expect(r.body.error.message).toMatch(/approve it first/i);
    });

    it('a cancelled order cannot be sent', async () => {
      const o = await approved();
      await ops.post(`/purchase-orders/${o.id}/cancel`, { reason: 'Changed our minds' });
      expect((await send(ops, o.id)).status).toBe(409);
    });

    it('₦250,000: an Operations Manager cannot send it (THRESHOLD_EXCEEDED); an Admin can', async () => {
      const o = await approved({ packs: '5', price: '50000', by: admin });
      const no = await send(ops, o.id);
      expect(no.status).toBe(403);
      expect(no.body.error.code).toBe('THRESHOLD_EXCEEDED');
      expect(no.body.error.message).toMatch(/send/);
      expect(await messagesFor(o.id)).toHaveLength(0);
      const yes = await send(admin, o.id);
      expect(yes.status, JSON.stringify(yes.body)).toBe(201);
      expect(yes.body.status).toBe('SENT');
    });

    it('₦150,000 is within an Operations Manager’s authority to send', async () => {
      const o = await approved({ packs: '3', price: '50000' });
      expect((await send(ops, o.id)).status).toBe(201);
    });

    it('refuses no email address, a malformed one, and a malformed phone number', async () => {
      const o = await approved();
      expect((await send(ops, o.id, { emailTo: [] })).status).toBe(400);
      expect((await send(ops, o.id, { emailTo: ['not-an-email'] })).status).toBe(400);
      expect((await send(ops, o.id, { smsTo: ['123'] })).status).toBe(400);
    });

    it('a vendor with no email on file can still be sent to an address typed on the Send screen', async () => {
      const o = await approved({ vendor: { emails: [], phones: [] } });
      const preview = await ops.get(`/purchase-orders/${o.id}/send-preview`);
      expect(preview.body.email.to).toEqual([]);
      expect(preview.body.sms.to).toEqual([]);
      expect((await send(ops, o.id, { emailTo: ['typed@now.example'], smsTo: [] })).status).toBe(
        201,
      );
    });

    it('a deactivated vendor is not sent a first order, but an order already out can still be re-sent', async () => {
      const first = await approved();
      const second = await approved();
      await send(ops, first.id);
      await admin.post(`/vendors/${first.vendorId}/deactivate`, { reason: 'Closing' });
      await admin.post(`/vendors/${second.vendorId}/deactivate`, { reason: 'Closing' });
      expect((await send(ops, second.id)).status).toBe(409);
      expect((await send(ops, first.id)).status).toBe(201);
    });

    it('an attendant, supply officer and farm manager cannot send', async () => {
      const o = await approved();
      for (const c of [att, supply, farm]) expect((await send(c, o.id)).status).toBe(403);
      expect(
        (await t.http().post(`/api/v1/purchase-orders/${o.id}/send`).send({})).status,
      ).toBeGreaterThanOrEqual(401);
    });

    it('two sends at once with different keys: both are accepted as sends and the order ends up sent once', async () => {
      const o = await approved();
      const [a, b] = await Promise.all([send(ops, o.id), send(admin, o.id)]);
      expect([a.status, b.status]).toEqual([201, 201]);
      expect(await t.prisma.auditLog.count({ where: { action: 'PO_SENT', entityId: o.id } })).toBe(
        1,
      );
      expect(
        await t.prisma.auditLog.count({ where: { action: 'PO_RESENT', entityId: o.id } }),
      ).toBe(1);
    });
  });

  // ==================================================================================================== revisions
  describe('after an amendment', () => {
    it('the revised order is sent with the "Revised" wording and needs sending again', async () => {
      const o = await approved({ packs: '2', price: '10000' });
      await send(ops, o.id);
      const version = (await t.prisma.purchaseOrder.findUniqueOrThrow({ where: { id: o.id } }))
        .version;
      const amended = await ops.post(`/purchase-orders/${o.id}/amend`, {
        version,
        lines: [{ productId: o.p.id, packId: o.pack.id, qtyPacks: '3' }],
        reason: 'One more carton',
      });
      expect(amended.body.status).toBe('APPROVED');
      const preview = await ops.get(`/purchase-orders/${o.id}/send-preview`);
      expect(preview.body.email.subject).toBe(`Revised purchase order ${o.number}/R1 from GDAS`);
      // The text message says the order changed; it must not read like a first order.
      expect(preview.body.sms.body).toMatch(/has been changed/);
      expect(preview.body.sms.body).toContain(`${o.number}/R1`);
      const r = await send(ops, o.id);
      expect(r.body).toMatchObject({ status: 'SENT', resent: false });
      const latest = (await messagesFor(o.id)).filter((m) => m.channel === 'EMAIL').at(-1)!;
      expect(latest.templateKey).toBe('po.revised');
    });
  });

  // ============================================================================================ cancellation notice
  describe('telling the vendor an order is cancelled', () => {
    it('after cancelling an order that had gone out, a notice can be sent; one that never went out has nothing to tell', async () => {
      const out = await approved();
      await send(ops, out.id);
      const c = await ops.post(`/purchase-orders/${out.id}/cancel`, { reason: 'Vendor too slow' });
      expect(c.body.vendorShouldBeTold).toBe(true);
      const preview = await ops.get(`/purchase-orders/${out.id}/send-preview?mode=cancel`);
      expect(preview.body.email.subject).toBe(`Purchase order ${out.number} is cancelled`);
      expect(preview.body.pdf).toBeNull();
      const before = (await messagesFor(out.id)).length;
      const r = await ops
        .post(`/purchase-orders/${out.id}/notify-cancellation`, {
          emailTo: ['orders@vendor.example'],
          smsTo: ['+2348031234567'],
        })
        .set('Idempotency-Key', key());
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body.messageIds).toHaveLength(2);
      expect((await messagesFor(out.id)).length).toBe(before + 2);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'PO_CANCELLATION_NOTICE_SENT', entityId: out.id },
        }),
      ).toBe(1);

      const never = await approved();
      await ops.post(`/purchase-orders/${never.id}/cancel`, { reason: 'Not needed' });
      const nothing = await ops
        .post(`/purchase-orders/${never.id}/notify-cancellation`, { emailTo: ['x@v.example'] })
        .set('Idempotency-Key', key());
      expect(nothing.status).toBe(409);
      expect(nothing.body.error.message).toMatch(/never sent/);
    });

    it('an order that is not cancelled needs no cancellation notice', async () => {
      const o = await approved();
      await send(ops, o.id);
      const r = await ops
        .post(`/purchase-orders/${o.id}/notify-cancellation`, { emailTo: ['x@v.example'] })
        .set('Idempotency-Key', key());
      expect(r.status).toBe(409);
    });
  });

  // ================================================================================================== tracking
  describe('message tracking', () => {
    it('lists every message about the order with its status, for Admin and Ops only', async () => {
      const o = await approved();
      await send(ops, o.id);
      for (const m of await messagesFor(o.id)) await delivery.deliver(m.id);
      const r = await ops.get(`/purchase-orders/${o.id}/messages`);
      expect(r.status).toBe(200);
      expect(r.body.items).toHaveLength(2);
      expect(r.body.items.map((m: { status: string }) => m.status)).toEqual(['SENT', 'SENT']);
      expect(r.body.items.find((m: { channel: string }) => m.channel === 'EMAIL')).toMatchObject({
        toAddress: 'orders@vendor.example',
        toMore: ['accounts@vendor.example'],
      });
      for (const c of [att, supply, farm])
        expect((await c.get(`/purchase-orders/${o.id}/messages`)).status).toBe(403);
    });

    it('a failed message shows its error so the sender knows to re-send', async () => {
      const o = await approved();
      await send(ops, o.id, { smsTo: [] });
      emailSend.mockRejectedValueOnce(
        Object.assign(new Error('Mailbox full'), { name: 'PermanentSendError' }),
      );
      const email = (await messagesFor(o.id)).find((m) => m.channel === 'EMAIL')!;
      await delivery.deliver(email.id).catch(() => undefined);
      const msg = (await ops.get(`/purchase-orders/${o.id}/messages`)).body.items[0];
      expect(['FAILED', 'QUEUED']).toContain(msg.status);
      expect(msg.lastError).toMatch(/Mailbox full/);
    });
  });
});
