import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, businessDate } from '@gdas/shared';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
const key = () => `idem-${randomBytes(8).toString('hex')}`;
const FUTURE = '2099-12-31';
const addDays = (bd: string, n: number) => {
  const d = new Date(`${bd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Phase 3, slice 5: vendor invoices, three-way match, payments, credit notes, write-offs, aging and statements. */
describe('vendor invoices, payments and payables', () => {
  let t: TestApp;
  let admin: Client;
  let adminId: string;
  let ops: Client;
  let opsId: string;
  let att: Client;
  let farm: Client;
  let supply: Client;
  let cat: string;
  let n = 0;

  beforeAll(async () => {
    t = await startTestApp();
    cat = await locationId(t, 'LOC-CAT');
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    const o = await t.createUser({ role: Role.OPS_MANAGER });
    opsId = o.id;
    ops = await t.as(o);
    await t.createUser({ role: Role.OPS_MANAGER }); // a second Ops Manager, who should also be alerted
    att = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    farm = await t.as(await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] }));
    supply = await t.as(
      await t.createUser({ role: Role.SUPPLY_OFFICER, locationCodes: ['LOC-SUP-HOLD'] }),
    );
  });
  afterAll(async () => {
    await t?.close();
  });

  // ---- fixtures ------------------------------------------------------------------------------------------------
  const vendor = async (terms = 0) => {
    const r = await admin.post('/vendors', { name: `Pay Vendor ${++n}`, paymentTermsDays: terms });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  };
  const item = async () => {
    const p = await mkProduct(t, { name: `Pay item ${++n}` });
    const pack = await t.prisma.productPack.create({
      data: {
        productId: p.id,
        name: 'carton',
        uom: 'EACH',
        unitsPerPack: '1',
        isPurchasable: true,
      },
    });
    return { id: p.id, packId: pack.id };
  };
  /** Receives `packs` of a new item at `price` from `vendorId`; returns the posted receipt and the item. */
  const received = async (vendorId: string, packs: string, price: string) => {
    const it = await item();
    const po = await admin.post('/purchase-orders', {
      vendorId,
      deliveryLocationId: cat,
      lines: [{ productId: it.id, packId: it.packId, qtyPacks: packs, unitPrice: price }],
    });
    expect(po.status, JSON.stringify(po.body)).toBe(201);
    expect((await admin.post(`/purchase-orders/${po.body.id}/approve`)).status).toBe(201);
    await t.prisma.purchaseOrder.update({
      where: { id: po.body.id },
      data: { status: 'SENT', sentAt: new Date() },
    });
    const row = await t.prisma.purchaseOrder.findUniqueOrThrow({
      where: { id: po.body.id },
      include: { lines: true },
    });
    const g = await admin.post('/goods-receipts', {
      poId: po.body.id,
      lines: [{ poLineId: row.lines[0]!.id, qtyPacks: packs }],
    });
    expect(g.status, JSON.stringify(g.body)).toBe(201);
    const p = await admin.post(`/goods-receipts/${g.body.id}/post`).set('Idempotency-Key', key());
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    return { it, poId: po.body.id as string, grnId: g.body.id as string };
  };

  type InvoiceBody = Record<string, unknown>;
  const invoice = (c: Client, body: InvoiceBody) => c.post('/vendor-invoices', body);
  /** A plain invoice with nothing to match against (UNMATCHED), due on `due`. */
  const plain = async (vendorId: string, amount: string, due: string, c: Client = admin) => {
    const monthBefore = addDays(due, -30);
    const r = await invoice(c, {
      vendorId,
      invoiceNo: `INV-${++n}`,
      invoiceDate: monthBefore > businessDate() ? businessDate() : monthBefore,
      dueDate: due,
      amount,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as { id: string; invoiceNo: string };
  };
  const pay = (c: Client, body: object, k: string | null = key()) => {
    const req = c.post('/vendor-payments').send(body);
    return k ? req.set('Idempotency-Key', k) : req;
  };
  const get = async (id: string) => (await admin.get(`/vendor-invoices/${id}`)).body;
  const creditNote = (vendorId: string, amount: string) =>
    t.prisma.vendorCreditNote.create({
      data: { vendorId, amount, createdById: adminId, note: 'Returned goods' },
    });

  // ============================================================================== who may use it
  describe('who can see and use vendor invoices and payments', () => {
    it('attendants, farm managers and supply officers are refused everywhere', async () => {
      const v = await vendor();
      for (const c of [att, farm, supply]) {
        expect((await c.get('/vendor-invoices')).status).toBe(403);
        expect((await invoice(c, { vendorId: v })).status).toBe(403);
        expect((await c.get('/vendor-payments')).status).toBe(403);
        expect((await pay(c, { vendorId: v })).status).toBe(403);
        expect((await c.get('/payables/aging')).status).toBe(403);
        expect((await c.get(`/vendors/${v}/statement`)).status).toBe(403);
        expect((await c.get(`/vendors/${v}/credit-notes`)).status).toBe(403);
      }
    });

    it('the Operations Manager can record invoices, pay them and read the payables', async () => {
      const v = await vendor();
      const i = await plain(v, '5000', FUTURE, ops);
      expect((await ops.get('/vendor-invoices')).status).toBe(200);
      const p = await pay(ops, { vendorId: v, amount: '5000', method: 'CASH' });
      expect(p.status, JSON.stringify(p.body)).toBe(201);
      expect((await ops.get('/payables/aging')).status).toBe(200);
      expect((await ops.get(`/vendors/${v}/statement`)).status).toBe(200);
      expect((await get(i.id)).status).toBe('PAID');
    });
  });

  // ============================================================================== recording and matching
  describe('recording an invoice and matching it', () => {
    it('an invoice for exactly what was received and agreed is MATCHED, with no alert', async () => {
      const v = await vendor();
      const r = await received(v, '10', '1000');
      const before = await t.prisma.inAppNotification.count({
        where: { type: 'alert.invoice_variance' },
      });
      const inv = await invoice(ops, {
        vendorId: v,
        invoiceNo: `M-${++n}`,
        invoiceDate: '2026-11-01',
        amount: '10000',
        grnIds: [r.grnId],
        lines: [{ productId: r.it.id, packId: r.it.packId, qtyPacks: '10', unitPrice: '1000' }],
      });
      expect(inv.status, JSON.stringify(inv.body)).toBe(201);
      expect(inv.body.matchStatus).toBe('MATCHED');
      expect(inv.body.amount).toBe('10000.00');
      expect(inv.body.balance).toBe('10000.00');
      expect(
        await t.prisma.inAppNotification.count({ where: { type: 'alert.invoice_variance' } }),
      ).toBe(before);
    });

    it('a price 1.5% over the agreed price is within the 2% tolerance', async () => {
      const v = await vendor();
      const r = await received(v, '10', '1000');
      const inv = await invoice(ops, {
        vendorId: v,
        invoiceNo: `T-${++n}`,
        invoiceDate: '2026-11-01',
        amount: '10150',
        grnIds: [r.grnId],
        lines: [{ productId: r.it.id, packId: r.it.packId, qtyPacks: '10', unitPrice: '1015' }],
      });
      expect(inv.body.matchStatus).toBe('MATCHED');
    });

    it('a price 5% over is a PRICE_VARIANCE and Admin and the other Ops Manager are alerted, not the person who entered it', async () => {
      const v = await vendor();
      const r = await received(v, '10', '1000');
      const inv = await invoice(ops, {
        vendorId: v,
        invoiceNo: `P-${++n}`,
        invoiceDate: '2026-11-01',
        amount: '10500',
        grnIds: [r.grnId],
        lines: [{ productId: r.it.id, packId: r.it.packId, qtyPacks: '10', unitPrice: '1050' }],
      });
      expect(inv.status, JSON.stringify(inv.body)).toBe(201);
      expect(inv.body.matchStatus).toBe('PRICE_VARIANCE');
      const alerts = await t.prisma.inAppNotification.findMany({
        where: { type: 'alert.invoice_variance', entityId: inv.body.id },
      });
      const who = alerts.map((a) => a.userId);
      expect(who).toContain(adminId);
      expect(who.length).toBeGreaterThanOrEqual(2);
      expect(who).not.toContain(opsId);
    });

    it('billing for more than arrived is a QTY_VARIANCE', async () => {
      const v = await vendor();
      const r = await received(v, '10', '1000');
      const inv = await invoice(ops, {
        vendorId: v,
        invoiceNo: `Q-${++n}`,
        invoiceDate: '2026-11-01',
        amount: '12000',
        grnIds: [r.grnId],
        lines: [{ productId: r.it.id, packId: r.it.packId, qtyPacks: '12', unitPrice: '1000' }],
      });
      expect(inv.body.matchStatus).toBe('QTY_VARIANCE');
    });

    it('with no lines the goods total (invoice minus VAT) is compared with what arrived', async () => {
      const v = await vendor();
      const r = await received(v, '10', '1000');
      const ok = await invoice(ops, {
        vendorId: v,
        invoiceNo: `V-${++n}`,
        invoiceDate: '2026-11-01',
        amount: '10750',
        vatAmount: '750',
        grnIds: [r.grnId],
      });
      expect(ok.body.matchStatus).toBe('MATCHED');
      const off = await invoice(ops, {
        vendorId: v,
        invoiceNo: `V-${++n}`,
        invoiceDate: '2026-11-01',
        amount: '10750',
        grnIds: [r.grnId], // no VAT entered, so the goods total is 10,750: 7.5% over
      });
      expect(off.body.matchStatus).toBe('PRICE_VARIANCE');
    });

    it('with nothing received to compare it is UNMATCHED', async () => {
      const v = await vendor();
      const i = await plain(v, '4000', FUTURE);
      expect((await get(i.id)).matchStatus).toBe('UNMATCHED');
    });

    it('the same invoice number from the same vendor is refused; another vendor may reuse it', async () => {
      const v = await vendor();
      const w = await vendor();
      const body = { invoiceNo: 'SAME-1', invoiceDate: '2026-11-01', amount: '100' };
      expect((await invoice(admin, { vendorId: v, ...body })).status).toBe(201);
      const dup = await invoice(admin, { vendorId: v, ...body });
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('DUPLICATE');
      expect((await invoice(admin, { vendorId: w, ...body })).status).toBe(201);
    });

    it('lines that do not add up to the invoice (less VAT) are refused', async () => {
      const v = await vendor();
      const r = await received(v, '10', '1000');
      const bad = await invoice(admin, {
        vendorId: v,
        invoiceNo: `L-${++n}`,
        invoiceDate: '2026-11-01',
        amount: '10000',
        grnIds: [r.grnId],
        lines: [{ productId: r.it.id, packId: r.it.packId, qtyPacks: '10', unitPrice: '900' }],
      });
      expect(bad.status).toBe(400);
    });

    it('an order or receipt from another vendor cannot be attached', async () => {
      const v = await vendor();
      const other = await received(await vendor(), '2', '100');
      const bad = await invoice(admin, {
        vendorId: v,
        invoiceNo: `X-${++n}`,
        invoiceDate: '2026-11-01',
        amount: '200',
        grnIds: [other.grnId],
      });
      expect(bad.status).toBe(400);
    });

    it("the due date defaults to the invoice date plus the vendor's payment terms", async () => {
      const v = await vendor(30);
      const r = await invoice(admin, {
        vendorId: v,
        invoiceNo: `D-${++n}`,
        invoiceDate: '2026-11-01',
        amount: '100',
      });
      expect(r.body.dueDate).toBe('2026-12-01');
    });

    it('a due date before the invoice date is refused', async () => {
      const v = await vendor();
      const r = await invoice(admin, {
        vendorId: v,
        invoiceNo: `E-${++n}`,
        invoiceDate: '2026-11-10',
        dueDate: '2026-11-01',
        amount: '100',
      });
      expect(r.status).toBe(400);
    });

    it('editing checks the version and re-runs the match; match can also be run again on demand', async () => {
      const v = await vendor();
      const r = await received(v, '10', '1000');
      const inv = await invoice(admin, {
        vendorId: v,
        invoiceNo: `U-${++n}`,
        invoiceDate: '2026-11-01',
        amount: '10750',
        grnIds: [r.grnId],
      });
      expect(inv.body.matchStatus).toBe('PRICE_VARIANCE');
      const stale = await admin
        .patch(`/vendor-invoices/${inv.body.id}`)
        .send({ version: 99, vatAmount: '750' });
      expect(stale.status).toBe(409);
      const fixed = await admin
        .patch(`/vendor-invoices/${inv.body.id}`)
        .send({ version: inv.body.version, vatAmount: '750' });
      expect(fixed.status, JSON.stringify(fixed.body)).toBe(200);
      expect(fixed.body.matchStatus).toBe('MATCHED');
      const again = await admin.post(`/vendor-invoices/${inv.body.id}/match`);
      expect(again.status).toBe(201);
      expect(again.body.matchStatus).toBe('MATCHED');
    });

    it('recording an invoice writes an audit row', async () => {
      const v = await vendor();
      const i = await plain(v, '100', FUTURE);
      const rows = await t.prisma.auditLog.findMany({
        where: { entityType: 'VendorInvoice', entityId: i.id },
      });
      expect(rows.length).toBeGreaterThan(0);
    });

    it('the database refuses an invoice paid for more than it is worth', async () => {
      const v = await vendor();
      const i = await plain(v, '100', FUTURE);
      await expect(
        t.prisma.vendorInvoice.update({ where: { id: i.id }, data: { amountPaid: '100.01' } }),
      ).rejects.toThrow(/vendor_invoices_amounts/);
    });
  });

  // ============================================================================== paying
  describe('paying a vendor', () => {
    it('spreads a payment over open invoices, oldest due first', async () => {
      const v = await vendor();
      const mid = await plain(v, '1000', '2020-02-01');
      const oldest = await plain(v, '2000', '2020-01-01');
      const later = await plain(v, '3000', FUTURE);
      const p = await pay(admin, {
        vendorId: v,
        amount: '2500',
        method: 'TRANSFER',
        reference: 'TRF-1',
      });
      expect(p.status, JSON.stringify(p.body)).toBe(201);
      expect(p.body.number).toMatch(/^VPY-/);
      expect(p.body.unallocated).toBe('0.00');
      expect(p.body.allocations).toHaveLength(2);
      const a = await get(oldest.id);
      const b = await get(mid.id);
      const c = await get(later.id);
      expect([a.status, a.amountPaid, a.balance]).toEqual(['PAID', '2000.00', '0.00']);
      expect([b.amountPaid, b.balance, b.status]).toEqual(['500.00', '500.00', 'OVERDUE']);
      expect([c.amountPaid, c.status]).toEqual(['0.00', 'UNPAID']);
    });

    it('what is left over stays on account', async () => {
      const v = await vendor();
      const i = await plain(v, '1000', FUTURE);
      const p = await pay(admin, { vendorId: v, amount: '1500', method: 'CASH' });
      expect(p.status, JSON.stringify(p.body)).toBe(201);
      expect(p.body.unallocated).toBe('500.00');
      expect((await get(i.id)).status).toBe('PAID');
    });

    it('pays only the invoices named, in the amounts given', async () => {
      const v = await vendor();
      const a = await plain(v, '1000', '2020-01-01');
      const b = await plain(v, '1000', FUTURE);
      const p = await pay(admin, {
        vendorId: v,
        amount: '400',
        method: 'CASH',
        allocations: [{ invoiceId: b.id, amount: '400' }],
      });
      expect(p.status, JSON.stringify(p.body)).toBe(201);
      expect((await get(a.id)).amountPaid).toBe('0.00');
      expect((await get(b.id)).amountPaid).toBe('400.00');
      expect((await get(b.id)).status).toBe('PART_PAID');
    });

    it('refuses to put more on an invoice than is owed on it', async () => {
      const v = await vendor();
      const i = await plain(v, '1000', FUTURE);
      const r = await pay(admin, {
        vendorId: v,
        amount: '1200',
        method: 'CASH',
        allocations: [{ invoiceId: i.id, amount: '1200' }],
      });
      expect(r.status).toBe(400);
      expect((await get(i.id)).amountPaid).toBe('0.00');
    });

    it('refuses an invoice that belongs to another vendor', async () => {
      const v = await vendor();
      const other = await plain(await vendor(), '1000', FUTURE);
      const r = await pay(admin, {
        vendorId: v,
        amount: '100',
        method: 'CASH',
        allocations: [{ invoiceId: other.id, amount: '100' }],
      });
      expect(r.status).toBe(400);
    });

    it('a transfer or a cheque needs a reference; cash does not', async () => {
      const v = await vendor();
      await plain(v, '1000', FUTURE);
      expect((await pay(admin, { vendorId: v, amount: '100', method: 'TRANSFER' })).status).toBe(
        400,
      );
      expect((await pay(admin, { vendorId: v, amount: '100', method: 'CHEQUE' })).status).toBe(400);
      expect((await pay(admin, { vendorId: v, amount: '100', method: 'CASH' })).status).toBe(201);
    });

    it('a payment cannot be dated in the future', async () => {
      const v = await vendor();
      await plain(v, '1000', FUTURE);
      const r = await pay(admin, {
        vendorId: v,
        amount: '100',
        method: 'CASH',
        paidOn: addDays(businessDate(), 3),
      });
      expect(r.status).toBe(400);
    });

    it('the same Idempotency-Key does not pay twice', async () => {
      const v = await vendor();
      const i = await plain(v, '1000', FUTURE);
      const k = key();
      const first = await pay(admin, { vendorId: v, amount: '300', method: 'CASH' }, k);
      const second = await pay(admin, { vendorId: v, amount: '300', method: 'CASH' }, k);
      expect(first.status).toBe(201);
      expect(second.body.id).toBe(first.body.id);
      expect((await get(i.id)).amountPaid).toBe('300.00');
      expect(await t.prisma.vendorPayment.count({ where: { vendorId: v } })).toBe(1);
    });

    it('two payments at once cannot both pay the same balance', async () => {
      const v = await vendor();
      const i = await plain(v, '1000', FUTURE);
      const [a, b] = await Promise.all([
        pay(admin, { vendorId: v, amount: '1000', method: 'CASH' }),
        pay(ops, { vendorId: v, amount: '1000', method: 'CASH' }),
      ]);
      expect([a.status, b.status]).toEqual([201, 201]);
      const inv = await get(i.id);
      expect(inv.amountPaid).toBe('1000.00');
      const onAccount = [a.body.unallocated, b.body.unallocated].sort();
      expect(onAccount).toEqual(['0.00', '1000.00']);
    });

    it('an invoice with a price or quantity variance is paid only once the payer confirms, and that is recorded', async () => {
      const v = await vendor();
      const r = await received(v, '10', '1000');
      const inv = await invoice(ops, {
        vendorId: v,
        invoiceNo: `AK-${++n}`,
        invoiceDate: '2026-11-01',
        amount: '10500',
        grnIds: [r.grnId],
        lines: [{ productId: r.it.id, packId: r.it.packId, qtyPacks: '10', unitPrice: '1050' }],
      });
      expect(inv.body.matchStatus).toBe('PRICE_VARIANCE');
      const refused = await pay(admin, { vendorId: v, amount: '10500', method: 'CASH' });
      expect(refused.status).toBe(409);
      expect(JSON.stringify(refused.body)).toContain(inv.body.invoiceNo);
      expect((await get(inv.body.id)).amountPaid).toBe('0.00');
      const ok = await pay(admin, {
        vendorId: v,
        amount: '10500',
        method: 'CASH',
        acknowledgeVariance: true,
      });
      expect(ok.status, JSON.stringify(ok.body)).toBe(201);
      const after = await get(inv.body.id);
      expect(after.status).toBe('PAID');
      expect(after.varianceAcknowledgedAt).toBeTruthy();
      const audit = await t.prisma.auditLog.findMany({
        where: { action: 'VENDOR_INVOICE_VARIANCE_ACKNOWLEDGED', entityId: inv.body.id },
      });
      expect(audit).toHaveLength(1);
    });

    it('a UNMATCHED invoice needs no confirmation', async () => {
      const v = await vendor();
      await plain(v, '100', FUTURE);
      expect((await pay(admin, { vendorId: v, amount: '100', method: 'CASH' })).status).toBe(201);
    });

    it('records the payment in the audit log', async () => {
      const v = await vendor();
      await plain(v, '100', FUTURE);
      const p = await pay(admin, { vendorId: v, amount: '100', method: 'CASH' });
      const rows = await t.prisma.auditLog.findMany({
        where: { action: 'VENDOR_PAYMENT_RECORDED', entityId: p.body.id },
      });
      expect(rows).toHaveLength(1);
    });

    it('lists and shows payments; filters by vendor', async () => {
      const v = await vendor();
      await plain(v, '100', FUTURE);
      const p = await pay(admin, { vendorId: v, amount: '100', method: 'CASH' });
      const list = await admin.get('/vendor-payments').query({ vendorId: v });
      expect(list.status).toBe(200);
      expect(list.body.total).toBe(1);
      const one = await admin.get(`/vendor-payments/${p.body.id}`);
      expect(one.body.vendor.id).toBe(v);
      expect((await admin.get('/vendor-payments/nope')).status).toBe(404);
    });

    it('money paid on account can be put against an invoice later, but only up to what is left', async () => {
      const v = await vendor();
      const p = await pay(admin, { vendorId: v, amount: '1000', method: 'CASH' });
      expect(p.body.unallocated).toBe('1000.00');
      const i = await plain(v, '600', FUTURE);
      const j = await plain(v, '900', FUTURE);
      const settle = await admin
        .post(`/vendor-payments/${p.body.id}/allocate`)
        .set('Idempotency-Key', key())
        .send({ allocations: [{ invoiceId: i.id, amount: '600' }] });
      expect(settle.status, JSON.stringify(settle.body)).toBe(201);
      expect(settle.body.unallocated).toBe('400.00');
      expect((await get(i.id)).status).toBe('PAID');
      const tooMuch = await admin
        .post(`/vendor-payments/${p.body.id}/allocate`)
        .set('Idempotency-Key', key())
        .send({ allocations: [{ invoiceId: j.id, amount: '500' }] });
      expect(tooMuch.status).toBe(400);
      const rest = await admin
        .post(`/vendor-payments/${p.body.id}/allocate`)
        .set('Idempotency-Key', key())
        .send({ allocations: [{ invoiceId: j.id, amount: '400' }] });
      expect(rest.body.unallocated).toBe('0.00');
      expect((await get(j.id)).amountPaid).toBe('400.00');
    });
  });

  // ============================================================================== credit notes
  describe('credit notes from vendor returns', () => {
    it('settles invoices and is used up as it goes', async () => {
      const v = await vendor();
      const note = await creditNote(v, '1500');
      const i = await plain(v, '1000', FUTURE);
      const listed = await admin.get(`/vendors/${v}/credit-notes`);
      expect(listed.body.items[0].remaining).toBe('1500.00');
      const r = await admin
        .post(`/vendor-credit-notes/${note.id}/apply`)
        .set('Idempotency-Key', key())
        .send({ allocations: [{ invoiceId: i.id, amount: '1000' }] });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body.items[0].remaining).toBe('500.00');
      expect((await get(i.id)).status).toBe('PAID');
    });

    it('cannot be used for more than is left on it', async () => {
      const v = await vendor();
      const note = await creditNote(v, '500');
      const i = await plain(v, '1000', FUTURE);
      const r = await admin
        .post(`/vendor-credit-notes/${note.id}/apply`)
        .set('Idempotency-Key', key())
        .send({ allocations: [{ invoiceId: i.id, amount: '600' }] });
      expect(r.status).toBe(400);
      expect((await get(i.id)).amountPaid).toBe('0.00');
    });

    it('cannot be put against another vendor’s invoice', async () => {
      const v = await vendor();
      const note = await creditNote(v, '500');
      const other = await plain(await vendor(), '1000', FUTURE);
      const r = await admin
        .post(`/vendor-credit-notes/${note.id}/apply`)
        .set('Idempotency-Key', key())
        .send({ allocations: [{ invoiceId: other.id, amount: '100' }] });
      expect(r.status).toBe(400);
    });

    it('attendants cannot apply one', async () => {
      const v = await vendor();
      const note = await creditNote(v, '500');
      const i = await plain(v, '1000', FUTURE);
      const r = await att
        .post(`/vendor-credit-notes/${note.id}/apply`)
        .set('Idempotency-Key', key())
        .send({ allocations: [{ invoiceId: i.id, amount: '100' }] });
      expect(r.status).toBe(403);
    });
  });

  // ============================================================================== cancel and write off
  describe('cancelling and writing off', () => {
    it('an unpaid invoice can be cancelled with a reason, and then drops out of what is owed', async () => {
      const v = await vendor();
      const i = await plain(v, '1000', '2020-01-01');
      expect((await admin.post(`/vendor-invoices/${i.id}/cancel`).send({})).status).toBe(400);
      const r = await ops.post(`/vendor-invoices/${i.id}/cancel`).send({ reason: 'Entered twice' });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body.status).toBe('CANCELLED');
      expect(r.body.balance).toBe('0.00');
      const aging = await admin.get('/payables/aging').query({ vendorId: v });
      expect(aging.body.vendors).toHaveLength(0);
      const st = await admin.get(`/vendors/${v}/statement`);
      expect(st.body.lines).toHaveLength(0);
    });

    it('an invoice with a payment on it cannot be cancelled', async () => {
      const v = await vendor();
      const i = await plain(v, '1000', FUTURE);
      await pay(admin, { vendorId: v, amount: '200', method: 'CASH' });
      const r = await admin.post(`/vendor-invoices/${i.id}/cancel`).send({ reason: 'Oops' });
      expect(r.status).toBe(409);
    });

    it('writing off is Admin only; the Operations Manager is refused', async () => {
      const v = await vendor();
      const i = await plain(v, '1000', FUTURE);
      const denied = await ops
        .post(`/vendor-invoices/${i.id}/write-off`)
        .send({ reason: 'Vendor closed' });
      expect(denied.status).toBe(403);
      expect((await get(i.id)).status).toBe('UNPAID');
    });

    it('Admin writes off what is still owed, with a reason, and the statement shows it', async () => {
      const v = await vendor();
      const i = await plain(v, '1000', FUTURE);
      await pay(admin, { vendorId: v, amount: '300', method: 'CASH' });
      expect((await admin.post(`/vendor-invoices/${i.id}/write-off`).send({})).status).toBe(400);
      const r = await admin
        .post(`/vendor-invoices/${i.id}/write-off`)
        .send({ reason: 'Settled by agreement' });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body.status).toBe('WRITTEN_OFF');
      expect(r.body.writtenOffAmount).toBe('700.00');
      expect(r.body.balance).toBe('0.00');
      const st = await admin.get(`/vendors/${v}/statement`);
      expect(st.body.lines.map((l: { kind: string }) => l.kind).sort()).toEqual(
        ['INVOICE', 'PAYMENT', 'WRITE_OFF'].sort(),
      );
      expect(st.body.closingBalance).toBe('0.00');
      expect(
        (await admin.post(`/vendor-invoices/${i.id}/write-off`).send({ reason: 'again' })).status,
      ).toBe(409);
      const audit = await t.prisma.auditLog.findMany({
        where: { entityId: i.id, entityType: 'VendorInvoice' },
      });
      expect(audit.length).toBeGreaterThanOrEqual(2);
    });
  });

  // ============================================================================== aging and statements
  describe('payables aging and vendor statement', () => {
    it('puts each open balance in the right age bucket, per vendor and in total', async () => {
      const v = await vendor();
      const today = businessDate();
      await plain(v, '100', addDays(today, 10)); // not yet due
      await plain(v, '200', addDays(today, -10)); // 1-30
      await plain(v, '300', addDays(today, -45)); // 31-60
      await plain(v, '400', addDays(today, -75)); // 61-90
      await plain(v, '500', addDays(today, -200)); // 90+
      const r = await admin.get('/payables/aging').query({ vendorId: v });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.vendors).toHaveLength(1);
      const row = r.body.vendors[0];
      expect([row.CURRENT, row.D1_30, row.D31_60, row.D61_90, row.D90_PLUS, row.total]).toEqual([
        '100.00',
        '200.00',
        '300.00',
        '400.00',
        '500.00',
        '1500.00',
      ]);
      expect(r.body.totals.total).toBe('1500.00');
    });

    it('counts only what is still owed and shows money on account and unused credit beside it', async () => {
      const v = await vendor();
      const early = await pay(admin, { vendorId: v, amount: '100', method: 'CASH' }); // nothing to pay yet: on account
      expect(early.body.unallocated).toBe('100.00');
      await plain(v, '1000', '2020-01-01');
      await pay(admin, { vendorId: v, amount: '400', method: 'CASH' });
      await creditNote(v, '250');
      const r = await admin.get('/payables/aging').query({ vendorId: v });
      const row = r.body.vendors[0];
      expect(row.D90_PLUS).toBe('600.00');
      expect(row.unusedCredit).toBe('250.00');
      expect(row.paidOnAccount).toBe('100.00');
    });

    it('a paid invoice is not in the aging', async () => {
      const v = await vendor();
      await plain(v, '100', '2020-01-01');
      await pay(admin, { vendorId: v, amount: '100', method: 'CASH' });
      const r = await admin.get('/payables/aging').query({ vendorId: v });
      expect(r.body.vendors).toHaveLength(0);
    });

    it('the statement runs a balance: invoices add, payments and credit notes take away', async () => {
      const v = await vendor();
      await invoice(admin, {
        vendorId: v,
        invoiceNo: `S-${++n}`,
        invoiceDate: '2020-03-01',
        dueDate: '2020-04-01',
        amount: '1000',
      });
      await invoice(admin, {
        vendorId: v,
        invoiceNo: `S-${++n}`,
        invoiceDate: '2020-03-10',
        dueDate: '2020-04-10',
        amount: '500',
      });
      await pay(admin, { vendorId: v, amount: '700', method: 'CASH', paidOn: '2020-03-15' });
      const st = await admin.get(`/vendors/${v}/statement`);
      expect(st.status, JSON.stringify(st.body)).toBe(200);
      expect(st.body.openingBalance).toBe('0.00');
      expect(st.body.lines.map((l: { balance: string }) => l.balance)).toEqual([
        '1000.00',
        '1500.00',
        '800.00',
      ]);
      expect(st.body.closingBalance).toBe('800.00');
      expect(st.body.openInvoices).toBe(2);
      expect(st.body.overdue).toBe('800.00');
    });

    it('a period starts from the balance carried forward', async () => {
      const v = await vendor();
      await invoice(admin, {
        vendorId: v,
        invoiceNo: `S-${++n}`,
        invoiceDate: '2020-03-01',
        dueDate: '2020-04-01',
        amount: '1000',
      });
      await invoice(admin, {
        vendorId: v,
        invoiceNo: `S-${++n}`,
        invoiceDate: '2020-05-01',
        dueDate: '2020-06-01',
        amount: '250',
      });
      const st = await admin
        .get(`/vendors/${v}/statement`)
        .query({ from: '2020-04-01', to: '2020-12-31' });
      expect(st.body.openingBalance).toBe('1000.00');
      expect(st.body.lines).toHaveLength(1);
      expect(st.body.closingBalance).toBe('1250.00');
    });

    it('lists the orders and receipts for reference', async () => {
      const v = await vendor();
      const r = await received(v, '3', '100');
      const st = await admin.get(`/vendors/${v}/statement`);
      expect(st.body.orders.map((o: { id: string }) => o.id)).toContain(r.poId);
      expect(st.body.receipts.map((g: { id: string }) => g.id)).toContain(r.grnId);
    });

    it('an unknown vendor is a 404', async () => {
      expect((await admin.get('/vendors/nope/statement')).status).toBe(404);
    });
  });

  // ============================================================================== database rules
  describe('rules the database holds', () => {
    it('refuses a payment with more on account than it is worth, and a due date before the invoice date', async () => {
      const v = await vendor();
      await expect(
        t.prisma.vendorPayment.create({
          data: {
            number: `VPY-X-${++n}`,
            vendorId: v,
            paidAt: new Date('2020-01-01T00:00:00Z'),
            amount: '100',
            unallocated: '150',
            method: 'CASH',
            recordedById: adminId,
          },
        }),
      ).rejects.toThrow(/vendor_payments_amounts/);
      await expect(
        t.prisma.vendorInvoice.create({
          data: {
            vendorId: v,
            invoiceNo: `DB-${++n}`,
            invoiceDate: new Date('2020-02-01T00:00:00Z'),
            dueDate: new Date('2020-01-01T00:00:00Z'),
            amount: '100',
            enteredById: adminId,
          },
        }),
      ).rejects.toThrow(/vendor_invoices_due_not_before_invoice/);
    });
  });
});
