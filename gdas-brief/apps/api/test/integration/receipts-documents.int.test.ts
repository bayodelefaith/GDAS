import { randomBytes } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { QueueName, Role } from '@gdas/shared';
import { FILE_STORAGE, type FileStorage } from '../../src/files/file-storage';
import { InventoryService } from '../../src/inventory/inventory.service';
import { PDF_RENDERER, type PdfRenderer } from '../../src/pdf/pdf-renderer';
import { PdfService } from '../../src/pdf/pdf.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
const key = () => `idem-${randomBytes(8).toString('hex')}`;
/** Words on the page without the stylesheet (which legitimately says "margin"). */
const printed = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, '');
const pageCount = (pdf: Buffer) =>
  (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length;

describe('receipts on paper, reprints and PDF documents', () => {
  let t: TestApp;
  let inv: InventoryService;
  let pdf: PdfService;
  let storage: FileStorage;
  let admin: Client;
  let ops: Client;
  let att: Client;
  let att2: Client;
  let attOda: Client;
  let supply: Client;
  let cat: string;
  let adminId: string;
  let phoneSeq = 0;

  beforeAll(async () => {
    t = await startTestApp();
    inv = t.app.get(InventoryService);
    pdf = t.app.get(PdfService);
    storage = t.app.get<FileStorage>(FILE_STORAGE);
    cat = await locationId(t, 'LOC-CAT');
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    att = await t.as(
      await t.createUser({
        role: Role.STORE_ATTENDANT,
        locationCodes: ['LOC-CAT'],
        name: 'Ngozi Eze',
      }),
    );
    att2 = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    attOda = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] }),
    );
    supply = await t.as(
      await t.createUser({ role: Role.SUPPLY_OFFICER, locationCodes: ['LOC-SUP-HOLD'] }),
    );
    for (const c of [att, att2, ops]) {
      expect((await c.post('/shifts/open', { locationId: cat, openingFloat: '1000' })).status).toBe(
        201,
      );
    }
  });
  afterAll(async () => {
    // leave no queued jobs behind for another test file that shares this Redis
    await t?.app
      .get<Queue>(getQueueToken(QueueName.PDF))
      .obliterate({ force: true })
      .catch(() => undefined);
    await t?.close();
  });

  // The cost is low so nothing sells below cost (that would, correctly, ask for a manager). The first test uses a
  // distinctive cost to prove it never reaches the printed receipt.
  const mk = async (price: string, name = `Item ${randomBytes(3).toString('hex')}`, cost = '1') => {
    const p = await mkProduct(t, { name });
    await t.prisma.productPrice.create({
      data: {
        productId: p.id,
        sellingPrice: price,
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        setById: adminId,
      },
    });
    await t.prisma.$transaction((tx) =>
      inv.post(tx, {
        type: 'OPENING',
        productId: p.id,
        locationId: cat,
        qty: '50',
        unitCost: cost,
        refType: 'T',
        refId: 'seed',
        createdById: adminId,
      }),
    );
    return p;
  };
  const sale = async (by: Client, lines: object[], payments: object[], customerId?: string) => {
    const s = await by.post('/sales', { locationId: cat, ...(customerId ? { customerId } : {}) });
    await by.put(`/sales/${s.body.id}/lines`, { lines });
    const done = await by
      .post(`/sales/${s.body.id}/complete`, { payments })
      .set('Idempotency-Key', key());
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    return done.body as { id: string; number: string };
  };
  const customer = async (limit?: string) => {
    const r = await att.post('/customers', {
      name: `Ade Buyer ${++phoneSeq}`,
      phone: `0809${String(10_000_000 + phoneSeq).slice(1)}`,
    });
    if (limit) await admin.post(`/customers/${r.body.id}/credit/approve`, { creditLimit: limit });
    return r.body.id as string;
  };

  describe('printing the till-roll receipt', () => {
    it('the first print is free and complete; every later copy needs a reason and is marked REPRINT', async () => {
      const p = await mk('4300', 'Insecticide', '3999');
      const s = await sale(
        att,
        [{ productId: p.id, qty: '1' }],
        [{ method: 'CASH', amount: '5000' }],
      );

      const first = await att.get(`/sales/${s.id}/receipt-print`);
      expect(first.status).toBe(200);
      expect(first.headers['content-type']).toMatch(/text\/html/);
      for (const text of [
        s.number,
        'Insecticide',
        '₦4,300.00',
        'Change',
        '₦700.00',
        'Ngozi',
        'Cathedral',
        'Thank you for shopping with us.',
        'Please keep this receipt.',
      ]) {
        expect(first.text, text).toContain(text);
      }
      expect(first.text).not.toContain('REPRINT');
      expect(first.text).not.toContain('Eze'); // first name only
      expect(printed(first.text).toLowerCase()).not.toMatch(/cost|margin|profit|3999/);

      // the free copy is used up
      const again = await att.get(`/sales/${s.id}/receipt-print`);
      expect(again.status).toBe(409);
      expect(again.headers['content-type']).toMatch(/application\/json/); // a failed print is not labelled as HTML
      expect(again.body.error.details.reprintRequired).toBe(true);

      // a reprint needs a reason
      expect((await att.post(`/sales/${s.id}/reprint`, {})).status).toBe(400);
      const one = await att.post(`/sales/${s.id}/reprint`, { reason: 'Printer ran out of paper' });
      expect(one.status).toBe(201);
      expect(one.text).toContain('REPRINT #1');
      const two = await att.post(`/sales/${s.id}/reprint`, {
        reason: 'Customer lost it',
        width: '58',
      });
      expect(two.text).toContain('REPRINT #2');
      expect(two.text).toContain('size: 58mm auto');

      const rows = await t.prisma.receiptReprint.findMany({
        where: { saleId: s.id },
        orderBy: { at: 'asc' },
      });
      expect(rows.map((r) => r.reason)).toEqual(['Printer ran out of paper', 'Customer lost it']);
      expect(
        await t.prisma.auditLog.count({ where: { action: 'RECEIPT_REPRINTED', entityId: s.id } }),
      ).toBe(2);
    });

    it('two tablets pressing Print at once get one free copy between them', async () => {
      const p = await mk('100');
      const s = await sale(
        att,
        [{ productId: p.id, qty: '1' }],
        [{ method: 'CASH', amount: '100' }],
      );
      const res = await Promise.all([
        att.get(`/sales/${s.id}/receipt-print`),
        att.get(`/sales/${s.id}/receipt-print`),
        att.get(`/sales/${s.id}/receipt-print`),
      ]);
      expect(res.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    });

    it("shows a credit sale's amount owed and the customer's new balance", async () => {
      const p = await mk('10000');
      const c = await customer('200000');
      const s = await sale(
        att,
        [{ productId: p.id, qty: '1' }],
        [
          { method: 'CASH', amount: '3000' },
          { method: 'CREDIT', amount: '7000' },
        ],
        c,
      );
      const html = (await att.get(`/sales/${s.id}/receipt-print`)).text;
      expect(html).toContain('On credit');
      expect(html).toContain('₦7,000.00');
      expect(html).toContain('Balance owed');
      expect(html).toContain('Ade Buyer');
    });

    it('is limited to your own store, and only completed sales have a receipt', async () => {
      const p = await mk('100');
      const s = await sale(
        att,
        [{ productId: p.id, qty: '1' }],
        [{ method: 'CASH', amount: '100' }],
      );
      expect((await attOda.get(`/sales/${s.id}/receipt-print`)).status).toBe(403);
      expect((await attOda.post(`/sales/${s.id}/reprint`, { reason: 'x' })).status).toBe(403);
      expect((await supply.get(`/sales/${s.id}/receipt-print`)).status).toBe(403);
      const held = await att.post('/sales', { locationId: cat });
      expect((await att.get(`/sales/${held.body.id}/receipt-print`)).status).toBe(404);
    });

    it('prints a name that tries to inject markup as plain text', async () => {
      const p = await mk('100', '<script>alert(1)</script> seed');
      const s = await sale(
        att,
        [{ productId: p.id, qty: '1' }],
        [{ method: 'CASH', amount: '100' }],
      );
      const html = (await att.get(`/sales/${s.id}/receipt-print`)).text;
      expect(html).not.toContain('<script>alert(1)</script>');
      expect(html).toContain('&lt;script&gt;');
    });
  });

  describe("PDF documents (rendered in the worker; here the worker's own function is called)", () => {
    it('queues a request, then renders a one-page receipt PDF and reuses it', async () => {
      const p = await mk('2500');
      const s = await sale(
        att,
        [{ productId: p.id, qty: '2' }],
        [{ method: 'CASH', amount: '5000' }],
      );
      const asked = await att.post('/documents', { kind: 'RECEIPT', entityId: s.id });
      expect(asked.status).toBe(201);
      expect(asked.body).toMatchObject({ kind: 'RECEIPT', status: 'QUEUED', url: null });
      const docId = asked.body.id as string;

      // it sits on the queue for the worker; nobody else may read it
      const queue = t.app.get<Queue>(getQueueToken(QueueName.PDF));
      expect((await queue.getJob(docId))?.data).toEqual({ documentId: docId });
      expect((await att2.get(`/documents/${docId}`)).status).toBe(404);
      expect((await att.get(`/documents/${docId}`)).body.status).toBe('QUEUED');

      await pdf.generate(docId); // what the worker does
      const done = (await att.get(`/documents/${docId}`)).body;
      expect(done).toMatchObject({ status: 'READY', error: null });
      expect(done.url).toMatch(/^https?:\/\//);

      const file = await t.prisma.fileObject.findFirstOrThrow({
        where: { entityType: 'RECEIPT', entityId: s.id },
      });
      expect(file).toMatchObject({ purpose: 'document-pdf', mimeType: 'application/pdf' });
      const bytes = await storage.get(file.key);
      expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
      expect(pageCount(bytes)).toBe(1); // a till roll is one page whatever the length
      expect(
        (await t.prisma.sale.findUniqueOrThrow({ where: { id: s.id } })).receiptPdfFileId,
      ).toBe(file.id);

      // asking again returns the finished one: a receipt never changes
      const second = await att.post('/documents', { kind: 'RECEIPT', entityId: s.id });
      expect(second.body).toMatchObject({ id: docId, status: 'READY' });
      expect(
        await t.prisma.generatedDocument.count({ where: { kind: 'RECEIPT', entityId: s.id } }),
      ).toBe(1);
      // the generic file route stays closed to attendants
      expect((await att.get(`/files/${file.id}/download`)).status).toBeGreaterThanOrEqual(400);
    }, 240_000);

    it('renders the payment receipt, invoice and statement as A4 PDFs', async () => {
      const p = await mk('10000');
      const c = await customer('200000');
      const s = await sale(
        att,
        [{ productId: p.id, qty: '1' }],
        [
          { method: 'CASH', amount: '3000' },
          { method: 'CREDIT', amount: '7000' },
        ],
        c,
      );
      const pay = await ops.post('/customer-payments', {
        customerId: c,
        amount: '2000',
        method: 'TRANSFER',
        reference: 'TRF-1',
      });
      expect(pay.status).toBe(201);
      const invoice = await t.prisma.invoice.findFirstOrThrow({ where: { saleId: s.id } });

      const cases = [
        { kind: 'PAYMENT_RECEIPT', entityId: pay.body.id as string },
        { kind: 'INVOICE', entityId: invoice.id },
        { kind: 'STATEMENT', entityId: c },
      ];
      for (const body of cases) {
        const asked = await ops.post('/documents', body);
        expect(asked.status, JSON.stringify(asked.body)).toBe(201);
        await pdf.generate(asked.body.id as string);
        const view = (await ops.get(`/documents/${asked.body.id}`)).body;
        expect(view.status, body.kind).toBe('READY');
        const file = await t.prisma.fileObject.findFirstOrThrow({
          where: { entityType: body.kind, entityId: body.entityId },
        });
        const bytes = await storage.get(file.key);
        expect(bytes.subarray(0, 5).toString(), body.kind).toBe('%PDF-');
        expect(pageCount(bytes), body.kind).toBeGreaterThanOrEqual(1);
      }
    }, 240_000);

    it('invoices and statements are for managers; receipts follow the store; unknown records are 404', async () => {
      const p = await mk('100');
      const c = await customer();
      const s = await sale(
        att,
        [{ productId: p.id, qty: '1' }],
        [{ method: 'CASH', amount: '100' }],
        c,
      );
      expect((await att.post('/documents', { kind: 'STATEMENT', entityId: c })).status).toBe(403);
      expect((await att.post('/documents', { kind: 'INVOICE', entityId: 'x' })).status).toBe(403);
      expect((await supply.post('/documents', { kind: 'RECEIPT', entityId: s.id })).status).toBe(
        403,
      );
      expect((await attOda.post('/documents', { kind: 'RECEIPT', entityId: s.id })).status).toBe(
        403,
      );
      expect((await ops.post('/documents', { kind: 'STATEMENT', entityId: 'nope' })).status).toBe(
        404,
      );
      expect((await ops.post('/documents', { kind: 'INVOICE', entityId: 'nope' })).status).toBe(
        404,
      );
      expect((await ops.post('/documents', { kind: 'LETTER', entityId: 'x' })).status).toBe(400);
    });

    it('the same person asking twice while one is still rendering gets that one, not a second job', async () => {
      const c = await customer();
      const a = await ops.post('/documents', {
        kind: 'STATEMENT',
        entityId: c,
        from: '2026-01-01',
      });
      const b = await ops.post('/documents', {
        kind: 'STATEMENT',
        entityId: c,
        from: '2026-01-01',
      });
      expect(b.body.id).toBe(a.body.id);
      const other = await ops.post('/documents', {
        kind: 'STATEMENT',
        entityId: c,
        from: '2026-02-01',
      });
      expect(other.body.id).not.toBe(a.body.id); // a different period is a different document
    });

    it('a failing render is retried, then marked failed without leaking the reason to the person', async () => {
      const p = await mk('100');
      const s = await sale(
        att,
        [{ productId: p.id, qty: '1' }],
        [{ method: 'CASH', amount: '100' }],
      );
      const asked = await att.post('/documents', { kind: 'RECEIPT', entityId: s.id });
      const id = asked.body.id as string;
      const renderer = t.app.get<PdfRenderer>(PDF_RENDERER);
      const spy = vi
        .spyOn(renderer, 'render')
        .mockRejectedValue(new Error('chromium exploded at /secret/path'));
      try {
        await expect(pdf.generate(id)).rejects.toThrow(/exploded/);
        const first = await t.prisma.generatedDocument.findUniqueOrThrow({ where: { id } });
        expect(first).toMatchObject({ status: 'QUEUED', attempts: 1 }); // the queue will try again
        expect((await att.get(`/documents/${id}`)).body.status).toBe('QUEUED');
        for (let i = 2; i <= 5; i++) await expect(pdf.generate(id)).rejects.toThrow();
        const last = await t.prisma.generatedDocument.findUniqueOrThrow({ where: { id } });
        expect(last).toMatchObject({ status: 'FAILED', attempts: 5 });
        const view = (await att.get(`/documents/${id}`)).body;
        expect(view.status).toBe('FAILED');
        expect(JSON.stringify(view)).not.toMatch(/chromium|secret/);
        expect(view.url).toBeNull();
      } finally {
        spy.mockRestore();
      }
    });
  });
});
