import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, businessDate } from '@gdas/shared';
import { MemoryFileStorage } from '../../src/files/file-storage';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
const key = () => `idem-${randomBytes(8).toString('hex')}`;
const PDF = Buffer.from('%PDF-1.4\n% signed LPO\n');

describe('water pumped on the farm (D40) and LPOs on purchase orders (D41)', () => {
  let t: TestApp;
  const storage = new MemoryFileStorage();
  let admin: Client;
  let ops: Client;
  let akure: Client;
  let ibadan: Client;
  let attendant: Client;
  let akureFarm: string;
  let cat: string;
  let n = 0;

  beforeAll(async () => {
    t = await startTestApp({ fileStorage: storage });
    admin = await t.as(await t.createUser({ role: Role.ADMIN }));
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    akure = await t.as(await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] }));
    ibadan = await t.as(
      await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-IBD'] }),
    );
    attendant = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    const farms = (await admin.get('/farms')).body as { items: { id: string; name: string }[] };
    akureFarm = farms.items.find((f) => f.name === 'Akure farm')!.id;
    cat = await locationId(t, 'LOC-CAT');
  });
  afterAll(async () => {
    await t?.close();
  });

  describe('water pumped', () => {
    const entry = (over: Record<string, unknown> = {}) => ({
      farmId: akureFarm,
      date: businessDate(),
      minutes: 90,
      rate: '2000',
      rateUnit: 'L_PER_HOUR',
      source: 'Borehole',
      ...over,
    });

    it('the farm manager records a spell of pumping and the volume is worked out', async () => {
      const r = await akure.post('/water-pumping', entry());
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({ minutes: 90, volumeLitres: '3000.000', source: 'Borehole' });
      // A volume sent by the phone is refused, never trusted.
      expect((await akure.post('/water-pumping', entry({ volumeLitres: '9' }))).status).toBe(400);

      const list = await akure.get('/water-pumping');
      expect(list.status).toBe(200);
      expect(list.body.items[0]).toMatchObject({ id: r.body.id, volumeLitres: '3000.000' });
      expect(Number(list.body.thisMonth.litres)).toBeGreaterThanOrEqual(3000);
      expect(list.body.thisMonth.entries).toBeGreaterThanOrEqual(1);
      const audit = await t.prisma.auditLog.findFirst({
        where: { entityType: 'WaterPumping', entityId: r.body.id },
      });
      expect(audit?.action).toBe('WATER_PUMPING_RECORDED');
    });

    it('another farm is out of reach, the future is refused, and a store attendant cannot record', async () => {
      expect((await ibadan.post('/water-pumping', entry())).status).toBe(404);
      expect((await akure.post('/water-pumping', entry({ date: '2099-01-01' }))).status).toBe(400);
      expect((await attendant.post('/water-pumping', entry())).status).toBe(403);
      const theirs = await ibadan.get('/water-pumping');
      expect(theirs.body.items.every((i: { farmId: string }) => i.farmId !== akureFarm)).toBe(true);
    });

    it('can be recorded without signal and is saved once', async () => {
      const id = `water-${randomBytes(8).toString('hex')}`;
      const send = () =>
        akure.post('/water-pumping', entry({ minutes: 30 })).set('X-Offline-Entry', id);
      const a = await send();
      const b = await send();
      expect(a.status, JSON.stringify(a.body)).toBe(201);
      expect(b.body.id).toBe(a.body.id);
      expect(await t.prisma.waterPumping.count({ where: { id: a.body.id } })).toBe(1);
    });

    it('a mistake is voided with a reason and leaves the month total', async () => {
      const r = await akure.post(
        '/water-pumping',
        entry({ minutes: 60, rate: '1', rateUnit: 'M3_PER_HOUR' }),
      );
      expect(r.body.volumeLitres).toBe('1000.000');
      const before = (await akure.get('/water-pumping')).body.thisMonth.litres as string;
      expect((await ibadan.post(`/water-pumping/${r.body.id}/void`, { reason: 'x' })).status).toBe(
        404,
      );
      const v = await akure.post(`/water-pumping/${r.body.id}/void`, { reason: 'Typed twice' });
      expect(v.status, JSON.stringify(v.body)).toBe(200);
      expect(v.body.voidReason).toBe('Typed twice');
      const after = (await akure.get('/water-pumping')).body.thisMonth.litres as string;
      expect(Number(before) - Number(after)).toBe(1000);
      expect((await ops.post(`/water-pumping/${r.body.id}/void`, { reason: 'again' })).status).toBe(
        409,
      );
    });
  });

  describe('water: filters, the overview and the report', () => {
    it('narrows the list to a date range with its total, and sums each farm for the overview', async () => {
      const day = '2026-11-03';
      const r = await akure.post('/water-pumping', {
        farmId: akureFarm,
        date: day,
        minutes: 120,
        rate: '1500',
        rateUnit: 'L_PER_HOUR',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      const ranged = await akure.get(`/water-pumping?from=${day}&to=${day}`);
      expect(ranged.status).toBe(200);
      expect(ranged.body.items.map((i: { id: string }) => i.id)).toContain(r.body.id);
      expect(ranged.body.items.every((i: { date: string }) => i.date === day)).toBe(true);
      expect(Number(ranged.body.period.litres)).toBeGreaterThanOrEqual(3000);
      expect((await akure.get('/water-pumping?from=2026-12-02&to=2026-12-01')).status).toBe(400);

      const mine = await akure.get('/water-pumping/summary');
      expect(mine.status).toBe(200);
      expect(mine.body.byFarm.map((f: { farmName: string }) => f.farmName)).toEqual(['Akure farm']);
      const all = await admin.get('/water-pumping/summary');
      expect(all.body.byFarm.length).toBeGreaterThanOrEqual(2);
      const akr = all.body.byFarm.find((f: { farmId: string }) => f.farmId === akureFarm);
      expect(akr.thisMonthLitres).toBe(mine.body.thisMonth.litres);
      expect([403, 404]).toContain((await attendant.get('/water-pumping/summary')).status);
    });

    it('the Admin runs the water report for every farm; the farm manager for their own', async () => {
      const q = '?from=2026-11-01&to=2026-11-30';
      const byFarm = await admin.get(`/reports/farm.water${q}&groupBy=farm`);
      expect(byFarm.status, JSON.stringify(byFarm.body)).toBe(200);
      expect(byFarm.body.rows.find((x: { farm: string }) => x.farm === 'Akure farm')).toMatchObject(
        {
          entries: expect.any(Number),
        },
      );
      expect(Number(byFarm.body.totals.litres)).toBeGreaterThanOrEqual(3000);
      const byDay = await admin.get(`/reports/farm.water${q}`);
      expect(byDay.body.rows).toContainEqual(
        expect.objectContaining({ period: '2026-11-03', farm: 'Akure farm' }),
      );
      const byMonth = await admin.get(`/reports/farm.water${q}&groupBy=month`);
      expect(byMonth.body.rows[0].period).toBe('2026-11');
      const xlsx = await admin.get(`/reports/farm.water/export.xlsx${q}`);
      expect(xlsx.status).toBe(200);

      const theirs = await ibadan.get(`/reports/farm.water${q}&groupBy=farm`);
      expect(theirs.status).toBe(200);
      expect(theirs.body.rows.every((x: { farm: string }) => x.farm !== 'Akure farm')).toBe(true);
      expect([403, 404]).toContain((await attendant.get(`/reports/farm.water${q}`)).status);
    });
  });

  describe('LPOs and payment on a purchase order', () => {
    const order = async () => {
      const v = await admin.post('/vendors', { name: `LPO Vendor ${++n}`, paymentTermsDays: 0 });
      const p = await mkProduct(t, { name: `LPO item ${++n}` });
      const pack = await t.prisma.productPack.create({
        data: { productId: p.id, name: 'bag', uom: 'EACH', unitsPerPack: '1', isPurchasable: true },
      });
      const po = await admin.post('/purchase-orders', {
        vendorId: v.body.id,
        deliveryLocationId: cat,
        lines: [{ productId: p.id, packId: pack.id, qtyPacks: '10', unitPrice: '10000' }],
      });
      expect(po.status, JSON.stringify(po.body)).toBe(201);
      return { poId: po.body.id as string, vendorId: v.body.id as string };
    };
    const upload = async (c: Client, purpose = 'lpo') => {
      const presign = await c.post('/files/presign', {
        purpose,
        mimeType: 'application/pdf',
        sizeBytes: PDF.length,
        originalName: 'LPO signed.pdf',
      });
      expect(presign.status, JSON.stringify(presign.body)).toBe(200);
      await storage.put(presign.body.key, PDF, 'application/pdf');
      return (await c.post('/files/confirm', { key: presign.body.key })).body.id as string;
    };

    it('the Operations Manager keeps the signed LPO on the order and can take a wrong one off', async () => {
      const { poId } = await order();
      const fileId = await upload(ops);
      const r = await ops.post(`/purchase-orders/${poId}/lpo`, { fileId });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body.lpos).toEqual([
        expect.objectContaining({ id: fileId, name: 'LPO signed.pdf' }),
      ]);
      const list = await admin.get('/purchase-orders');
      expect(list.body.items.find((i: { id: string }) => i.id === poId)).toMatchObject({
        lpoCount: 1,
        paymentStatus: 'NOT_BILLED',
      });
      // The Admin can open it.
      expect((await admin.get(`/files/${fileId}/url`)).status).toBe(200);

      const del = await ops.delete(`/purchase-orders/${poId}/lpo/${fileId}`);
      expect(del.status, JSON.stringify(del.body)).toBe(200);
      expect(del.body.lpos).toEqual([]);
      const audit = await t.prisma.auditLog.findMany({
        where: { entityType: 'PurchaseOrder', entityId: poId, action: { startsWith: 'PO_LPO' } },
      });
      expect(audit.map((a) => a.action).sort()).toEqual(['PO_LPO_ATTACHED', 'PO_LPO_REMOVED']);
    });

    it('only an LPO file can be attached, and only the Admin or Operations Manager can attach one', async () => {
      const { poId } = await order();
      const wrong = await upload(ops, 'vendor-invoice');
      expect((await ops.post(`/purchase-orders/${poId}/lpo`, { fileId: wrong })).status).toBe(400);
      expect(
        (
          await attendant.post('/files/presign', {
            purpose: 'lpo',
            mimeType: 'application/pdf',
            sizeBytes: PDF.length,
            originalName: 'x.pdf',
          })
        ).status,
      ).toBe(200); // uploading is open, attaching is not
      const fileId = await upload(admin);
      expect((await attendant.post(`/purchase-orders/${poId}/lpo`, { fileId })).status).toBe(403);
      expect((await akure.post(`/purchase-orders/${poId}/lpo`, { fileId })).status).toBe(403);
      // The attendant's view of an order carries neither the LPOs nor the payment.
      const mine = await attendant.get(`/purchase-orders/${poId}`);
      expect(mine.body.lpos).toBeUndefined();
      expect(mine.body.payment).toBeUndefined();
    });

    it('is tracked from not billed, to unpaid, part paid and paid as bills and payments come in', async () => {
      const { poId, vendorId } = await order();
      const status = async () => (await ops.get(`/purchase-orders/${poId}`)).body.payment;
      expect(await status()).toMatchObject({
        status: 'NOT_BILLED',
        billed: '0.00',
        notBilled: '100000.00',
      });

      const inv = await admin.post('/vendor-invoices', {
        vendorId,
        invoiceNo: `LPO-INV-${++n}`,
        invoiceDate: businessDate(),
        dueDate: '2099-12-31',
        amount: '100000',
        poIds: [poId],
      });
      expect(inv.status, JSON.stringify(inv.body)).toBe(201);
      expect(await status()).toMatchObject({
        status: 'UNPAID',
        billed: '100000.00',
        outstanding: '100000.00',
      });

      const pay = (amount: string) =>
        admin
          .post('/vendor-payments')
          .send({
            vendorId,
            amount,
            method: 'TRANSFER',
            reference: `TRF-${++n}`,
            allocations: [{ invoiceId: inv.body.id, amount }],
          })
          .set('Idempotency-Key', key());
      {
        const r = await pay('40000');
        expect(r.status, JSON.stringify(r.body)).toBe(201);
      }
      expect(await status()).toMatchObject({
        status: 'PART_PAID',
        paid: '40000.00',
        outstanding: '60000.00',
      });
      expect((await pay('60000')).status).toBe(201);
      const done = await status();
      expect(done).toMatchObject({ status: 'PAID', outstanding: '0.00' });
      expect(done.bills).toEqual([
        expect.objectContaining({
          id: inv.body.id,
          amountPaid: '100000.00',
          sharedWithOtherOrders: false,
        }),
      ]);
      const list = await ops.get('/purchase-orders');
      expect(list.body.items.find((i: { id: string }) => i.id === poId).paymentStatus).toBe('PAID');
    });

    it('an LPO can be kept on a new order as it is created', async () => {
      const v = await admin.post('/vendors', { name: `LPO Vendor ${++n}`, paymentTermsDays: 0 });
      const p = await mkProduct(t, { name: `LPO item ${++n}` });
      const pack = await t.prisma.productPack.create({
        data: { productId: p.id, name: 'bag', uom: 'EACH', unitsPerPack: '1', isPurchasable: true },
      });
      const body = (lpoFileIds: string[]) => ({
        vendorId: v.body.id,
        deliveryLocationId: cat,
        lines: [{ productId: p.id, packId: pack.id, qtyPacks: '2', unitPrice: '5000' }],
        lpoFileIds,
      });
      const fileId = await upload(ops);
      const r = await ops.post('/purchase-orders', body([fileId]));
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body.lpos).toEqual([expect.objectContaining({ id: fileId })]);
      // Not by a store attendant, and only LPO files.
      const theirs = await upload(attendant);
      expect(
        (
          await attendant.post('/purchase-orders', {
            ...body([theirs]),
            lines: [{ productId: p.id, packId: pack.id, qtyPacks: '2' }],
          })
        ).status,
      ).toBe(403);
      expect(
        (await ops.post('/purchase-orders', body([await upload(ops, 'vendor-invoice')]))).status,
      ).toBe(400);
    });

    it('the order list filters by payment, for the Admin and Operations Manager only', async () => {
      const approved = async () => {
        const o = await order();
        expect((await admin.post(`/purchase-orders/${o.poId}/approve`)).status).toBe(201);
        return o;
      };
      const notBilled = await approved();
      const owed = await approved();
      const paid = await approved();
      const draft = await order(); // a draft has no payment state yet
      const bill = async (o: { poId: string; vendorId: string }) =>
        (
          await admin.post('/vendor-invoices', {
            vendorId: o.vendorId,
            invoiceNo: `F-INV-${++n}`,
            invoiceDate: businessDate(),
            dueDate: '2099-12-31',
            amount: '100000',
            poIds: [o.poId],
          })
        ).body.id as string;
      await bill(owed);
      const paidBill = await bill(paid);
      const pay = await admin
        .post('/vendor-payments')
        .send({
          vendorId: paid.vendorId,
          amount: '100000',
          method: 'TRANSFER',
          reference: `TRF-${++n}`,
          allocations: [{ invoiceId: paidBill, amount: '100000' }],
        })
        .set('Idempotency-Key', key());
      expect(pay.status, JSON.stringify(pay.body)).toBe(201);

      const ids = async (f: string) =>
        (
          (await ops.get(`/purchase-orders?payment=${f}&pageSize=100`)).body.items as {
            id: string;
          }[]
        ).map((i) => i.id);
      const owedIds = await ids('OWED');
      expect(owedIds).toEqual(expect.arrayContaining([notBilled.poId, owed.poId]));
      expect(owedIds).not.toContain(paid.poId);
      expect(owedIds).not.toContain(draft.poId);
      expect(await ids('PAID')).toContain(paid.poId);
      expect(await ids('PAID')).not.toContain(owed.poId);
      expect(await ids('UNPAID')).toContain(owed.poId);
      expect(await ids('NOT_BILLED')).toContain(notBilled.poId);
      expect(await ids('NOT_BILLED')).not.toContain(owed.poId);
      expect((await attendant.get('/purchase-orders?payment=OWED')).status).toBe(403);
    });
  });
});
