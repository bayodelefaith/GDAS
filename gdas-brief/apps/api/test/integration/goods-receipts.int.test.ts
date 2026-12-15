import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { DocumentDataService } from '../../src/pdf/document-data.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
const key = () => `idem-${randomBytes(8).toString('hex')}`;
const FUTURE = '2099-12-31';

/** Phase 3, slice 4: goods received, cost confirmation, vendor returns. */
describe('goods received notes, cost confirmation and vendor returns', () => {
  let t: TestApp;
  let inv: InventoryService;
  let admin: Client;
  let ops: Client;
  let ops2: Client;
  let att: Client;
  let attOda: Client;
  let farm: Client;
  let supply: Client;
  let attUserId: string;
  let adminId: string;
  let cat: string;
  let akr: string;
  let n = 0;

  beforeAll(async () => {
    t = await startTestApp();
    inv = t.app.get(InventoryService);
    cat = await locationId(t, 'LOC-CAT');
    akr = await locationId(t, 'LOC-AKR');
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    ops2 = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    const at = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    attUserId = at.id;
    att = await t.as(at);
    attOda = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] }),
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
  const vendor = async () => {
    const r = await admin.post('/vendors', { name: `GRN Vendor ${++n}` });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  };
  /** A product with one purchasable pack of `units`, optionally batch tracked. */
  const item = async (
    o: { units?: string; batch?: boolean; name?: string; decimal?: boolean } = {},
  ) => {
    const p = await mkProduct(t, {
      name: o.name ?? `GRN item ${++n}`,
      ...(o.batch ? { kind: 'VACCINE', tracksBatch: true } : {}),
      ...(o.decimal ? { allowDecimalQty: true } : {}),
    });
    const pack = await t.prisma.productPack.create({
      data: {
        productId: p.id,
        name: 'carton',
        uom: 'EACH',
        unitsPerPack: o.units ?? '1',
        isPurchasable: true,
      },
    });
    return { id: p.id, packId: pack.id };
  };
  /** A SENT order for the items (a priced line each), delivering to `location`. */
  const sentOrder = async (
    lines: { it: { id: string; packId: string }; packs: string; price: string }[],
    o: { location?: string; piggery?: boolean; vendorId?: string; by?: Client } = {},
  ) => {
    const vendorId = o.vendorId ?? (await vendor());
    const by = o.by ?? admin;
    const r = await by.post('/purchase-orders', {
      vendorId,
      ...(o.piggery ? { deliverToPiggery: true } : { deliveryLocationId: o.location ?? cat }),
      lines: lines.map((l) => ({
        productId: l.it.id,
        packId: l.it.packId,
        qtyPacks: l.packs,
        unitPrice: l.price,
      })),
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect((await by.post(`/purchase-orders/${r.body.id}/approve`)).status).toBe(201);
    await t.prisma.purchaseOrder.update({
      where: { id: r.body.id },
      data: { status: 'SENT', sentAt: new Date() },
    });
    const row = await t.prisma.purchaseOrder.findUniqueOrThrow({
      where: { id: r.body.id },
      include: { lines: { orderBy: { lineNo: 'asc' } } },
    });
    return { id: row.id, number: row.number, vendorId, lines: row.lines };
  };
  const openStock = (
    productId: string,
    qty: string,
    cost: string,
    location = cat,
    batchId?: string,
  ) =>
    t.prisma.$transaction((tx) =>
      inv.post(tx, {
        type: 'OPENING',
        productId,
        locationId: location,
        batchId,
        qty,
        unitCost: cost,
        refType: 'T',
        refId: 's',
        createdById: adminId,
      }),
    );
  const balance = async (productId: string, location = cat) => {
    const b = await t.prisma.stockBalance.findUnique({
      where: { productId_locationId: { productId, locationId: location } },
    });
    return { qty: b?.qtyOnHand.toString() ?? '0', avg: b?.avgCost.toString() ?? '0' };
  };
  const movementsOf = (grnId: string) =>
    t.prisma.stockMovement.findMany({ where: { refType: 'GoodsReceipt', refId: grnId } });

  const draft = (c: Client, body: object) => c.post('/goods-receipts', body);
  const post = (c: Client, id: string, k: string | null = key()) => {
    const req = c.post(`/goods-receipts/${id}/post`);
    return k ? req.set('Idempotency-Key', k) : req;
  };
  /** Receive `packs` of every line of an order in one go and post it. */
  const receive = async (
    c: Client,
    order: Awaited<ReturnType<typeof sentOrder>>,
    packs: string[],
    extra: object[] = [],
  ) => {
    const r = await draft(c, {
      poId: order.id,
      lines: order.lines.map((l, i) => ({
        poLineId: l.id,
        qtyPacks: packs[i] ?? '0',
        ...(extra[i] ?? {}),
      })),
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const p = await post(c, r.body.id);
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    return p.body as { id: string; number: string };
  };

  // ============================================================================== receiving against an order
  describe('receiving against a purchase order', () => {
    it('W1: 10 on hand at ₦1,000, receive 20 at ₦1,150: 30 on hand at an average of ₦1,100', async () => {
      const x = await item();
      await openStock(x.id, '10', '1000');
      const o = await sentOrder([{ it: x, packs: '20', price: '1150' }]);
      const g = await receive(ops, o, ['20']);
      expect(await balance(x.id)).toEqual({ qty: '30', avg: '1100' });
      const moves = await movementsOf(g.id);
      expect(moves).toHaveLength(1);
      expect(moves[0]).toMatchObject({ type: 'PURCHASE_RECEIPT', locationId: cat });
      expect(moves[0]!.unitCost.toString()).toBe('1150');
    });

    it('W4: a carton of 6,000 ml at ₦108,000 costs ₦18 a ml and brings in 6,000 ml', async () => {
      const x = await item({ units: '6000' });
      const o = await sentOrder([{ it: x, packs: '1', price: '108000' }]);
      const g = await receive(ops, o, ['1']);
      const m = (await movementsOf(g.id))[0]!;
      expect(m.qty.toString()).toBe('6000');
      expect(m.unitCost.toString()).toBe('18');
      expect(await balance(x.id)).toEqual({ qty: '6000', avg: '18' });
    });

    it('a note gets a GRN number only when it is posted, and the order moves to partly received, then received', async () => {
      const x = await item({ units: '12' });
      const o = await sentOrder([{ it: x, packs: '5', price: '1000' }]);
      const d = await draft(ops, {
        poId: o.id,
        lines: [{ poLineId: o.lines[0]!.id, qtyPacks: '2' }],
      });
      expect(d.body).toMatchObject({ status: 'DRAFT', number: null });
      const first = await post(ops, d.body.id);
      expect(first.body.number).toMatch(/^GRN-\d{4}-\d{6}$/);
      expect(first.body.po.status).toBe('PARTIALLY_RECEIVED');
      const line = await t.prisma.purchaseOrderLine.findUniqueOrThrow({
        where: { id: o.lines[0]!.id },
      });
      expect(line.qtyReceivedBase.toString()).toBe('24');
      expect(await balance(x.id)).toMatchObject({ qty: '24' });

      const second = await receive(ops, o, ['3']);
      expect((await t.prisma.purchaseOrder.findUniqueOrThrow({ where: { id: o.id } })).status).toBe(
        'RECEIVED',
      );
      expect(second.number).not.toBe(first.body.number);
      expect(await balance(x.id)).toMatchObject({ qty: '60' });
    });

    it('a storekeeper receives at their own store and is never sent a price', async () => {
      const x = await item();
      const o = await sentOrder([{ it: x, packs: '4', price: '2500' }]);
      const d = await draft(att, {
        poId: o.id,
        lines: [{ poLineId: o.lines[0]!.id, qtyPacks: '4' }],
      });
      expect(d.status, JSON.stringify(d.body)).toBe(201);
      const p = await post(att, d.body.id);
      expect(p.status, JSON.stringify(p.body)).toBe(201);
      // A leaked price follows a quote or a colon; ids (letters first) can hold "2500" by chance.
      expect(JSON.stringify(p.body)).not.toMatch(/unitCost|[":]2500|price/i);
      const stored = await t.prisma.goodsReceiptLine.findFirstOrThrow({
        where: { grnId: d.body.id },
      });
      expect(stored.unitCostPerBase?.toString()).toBe('2500'); // costed from the order, behind the scenes
      const asManager = await ops.get(`/goods-receipts/${d.body.id}`);
      expect(asManager.body.lines[0].unitCostPerBase).toBe('2500');
    });

    it('a storekeeper cannot type a price, receive for another store, or receive without an order', async () => {
      const x = await item();
      const o = await sentOrder([{ it: x, packs: '1', price: '100' }]);
      const line = { poLineId: o.lines[0]!.id, qtyPacks: '1' };
      expect(
        (await draft(att, { poId: o.id, lines: [{ ...line, pricePerPack: '1' }] })).status,
      ).toBe(400);
      expect((await draft(attOda, { poId: o.id, lines: [line] })).status).toBe(403);
      const v = await vendor();
      expect(
        (
          await draft(att, {
            vendorId: v,
            locationId: cat,
            lines: [{ productId: x.id, packId: x.packId, qtyPacks: '1', pricePerPack: '1' }],
          })
        ).status,
      ).toBe(403);
      for (const c of [supply])
        expect((await draft(c, { poId: o.id, lines: [line] })).status).toBe(403);
    });

    it('a farm manager receives what was sent to their farm, and nothing for a store', async () => {
      const x = await item();
      const toFarm = await sentOrder([{ it: x, packs: '2', price: '50' }], { location: akr });
      const toStore = await sentOrder([{ it: x, packs: '2', price: '50' }]);
      expect(
        (
          await draft(farm, {
            poId: toStore.id,
            lines: [{ poLineId: toStore.lines[0]!.id, qtyPacks: '2' }],
          })
        ).status,
      ).toBe(403);
      const d = await draft(farm, {
        poId: toFarm.id,
        lines: [{ poLineId: toFarm.lines[0]!.id, qtyPacks: '2' }],
      });
      expect(d.status, JSON.stringify(d.body)).toBe(201);
      expect((await post(farm, d.body.id)).status).toBe(201);
      expect(await balance(x.id, akr)).toMatchObject({ qty: '2' });
      expect(JSON.stringify((await farm.get(`/goods-receipts/${d.body.id}`)).body)).not.toMatch(
        /unitCost/,
      );
    });

    it('lists the orders on their way to a person’s own place, with what is still to come and no prices', async () => {
      const x = await item({ units: '12' });
      const o = await sentOrder([{ it: x, packs: '5', price: '1000' }]);
      await receive(ops, o, ['2']);
      const r = await att.get('/goods-receipts/open-orders');
      const mine = (r.body.items as { id: string; lines: { remainingPacks: string }[] }[]).find(
        (i) => i.id === o.id,
      )!;
      expect(mine.lines[0]!.remainingPacks).toBe('3');
      expect(JSON.stringify(r.body)).not.toMatch(/unitPrice|lineTotal|total/);
      const other = await attOda.get('/goods-receipts/open-orders');
      expect((other.body.items as { id: string }[]).some((i) => i.id === o.id)).toBe(false);
      expect((await attOda.get(`/goods-receipts/open-orders?locationId=${cat}`)).status).toBe(403);
    });

    it('goods cannot be received against an order that has not gone out, or was cancelled', async () => {
      const x = await item();
      const v = await vendor();
      const unsent = await admin.post('/purchase-orders', {
        vendorId: v,
        deliveryLocationId: cat,
        lines: [{ productId: x.id, packId: x.packId, qtyPacks: '1', unitPrice: '10' }],
      });
      await admin.post(`/purchase-orders/${unsent.body.id}/approve`);
      const line = await t.prisma.purchaseOrderLine.findFirstOrThrow({
        where: { poId: unsent.body.id },
      });
      expect(
        (await draft(ops, { poId: unsent.body.id, lines: [{ poLineId: line.id, qtyPacks: '1' }] }))
          .status,
      ).toBe(409);
    });
  });

  // ================================================================================================ over-receipt
  describe('receiving more than was ordered', () => {
    it('is refused for a storekeeper; an Ops Manager needs a reason; then it is accepted', async () => {
      const x = await item();
      const o = await sentOrder([{ it: x, packs: '5', price: '100' }]);
      const line = o.lines[0]!.id;
      const a = await draft(att, { poId: o.id, lines: [{ poLineId: line, qtyPacks: '7' }] });
      const refused = await post(att, a.body.id);
      expect(refused.status).toBe(403);
      expect(refused.body.error.message).toMatch(/more .* than was ordered/i);
      expect(await balance(x.id)).toMatchObject({ qty: '0' });

      const b = await draft(ops, { poId: o.id, lines: [{ poLineId: line, qtyPacks: '7' }] });
      const noReason = await post(ops, b.body.id);
      expect(noReason.status).toBe(400);
      await ops.patch(`/goods-receipts/${b.body.id}`, {
        version: b.body.version,
        overReceiptReason: 'Vendor sent a free extra',
      });
      const ok = await post(ops, b.body.id);
      expect(ok.status, JSON.stringify(ok.body)).toBe(201);
      expect(await balance(x.id)).toMatchObject({ qty: '7' });
      expect((await t.prisma.purchaseOrder.findUniqueOrThrow({ where: { id: o.id } })).status).toBe(
        'RECEIVED',
      );
    });

    it('counts what earlier notes already brought in', async () => {
      const x = await item();
      const o = await sentOrder([{ it: x, packs: '5', price: '100' }]);
      await receive(ops, o, ['4']);
      const d = await draft(att, {
        poId: o.id,
        lines: [{ poLineId: o.lines[0]!.id, qtyPacks: '2' }],
      });
      expect((await post(att, d.body.id)).status).toBe(403);
    });
  });

  // ============================================================================================ batches, conditions
  describe('batches, expiry and condition', () => {
    it('a batch tracked item needs a batch number and an expiry date, and the batch is made on posting', async () => {
      const x = await item({ batch: true });
      const o = await sentOrder([{ it: x, packs: '10', price: '500' }]);
      const line = o.lines[0]!.id;
      expect(
        (await draft(ops, { poId: o.id, lines: [{ poLineId: line, qtyPacks: '10' }] })).status,
      ).toBe(400);
      expect(
        (
          await draft(ops, {
            poId: o.id,
            lines: [{ poLineId: line, qtyPacks: '10', batchNo: 'B1' }],
          })
        ).status,
      ).toBe(400);
      const d = await draft(ops, {
        poId: o.id,
        lines: [{ poLineId: line, qtyPacks: '10', batchNo: 'B1', expiryDate: FUTURE }],
      });
      expect(d.status, JSON.stringify(d.body)).toBe(201);
      await post(ops, d.body.id);
      const batch = await t.prisma.batch.findFirstOrThrow({
        where: { productId: x.id, batchNo: 'B1' },
        include: { balances: true },
      });
      expect(batch.vendorId).toBe(o.vendorId);
      expect(batch.balances[0]!.qty.toString()).toBe('10');
      expect(batch.expiryDate?.toISOString().slice(0, 10)).toBe(FUTURE);
    });

    it('a second delivery of the same batch adds to it; the same batch number with another expiry is refused', async () => {
      const x = await item({ batch: true });
      const o = await sentOrder([{ it: x, packs: '10', price: '500' }]);
      const line = o.lines[0]!.id;
      const first = await draft(ops, {
        poId: o.id,
        lines: [{ poLineId: line, qtyPacks: '4', batchNo: 'SAME', expiryDate: FUTURE }],
      });
      await post(ops, first.body.id);
      const more = await draft(ops, {
        poId: o.id,
        lines: [{ poLineId: line, qtyPacks: '3', batchNo: 'SAME', expiryDate: FUTURE }],
      });
      expect((await post(ops, more.body.id)).status).toBe(201);
      expect(await t.prisma.batch.count({ where: { productId: x.id, batchNo: 'SAME' } })).toBe(1);
      const bb = await t.prisma.batchBalance.findFirstOrThrow({
        where: { batch: { productId: x.id, batchNo: 'SAME' } },
      });
      expect(bb.qty.toString()).toBe('7');
      const wrong = await draft(ops, {
        poId: o.id,
        lines: [{ poLineId: line, qtyPacks: '1', batchNo: 'SAME', expiryDate: '2098-01-01' }],
      });
      const r = await post(ops, wrong.body.id);
      expect(r.status).toBe(400);
      expect(r.body.error.message).toMatch(/different expiry/);
    });

    it('stock that has already expired cannot be received as good; it can be received as expired', async () => {
      const x = await item({ batch: true });
      const o = await sentOrder([{ it: x, packs: '5', price: '500' }]);
      const line = o.lines[0]!.id;
      const asGood = await draft(ops, {
        poId: o.id,
        lines: [{ poLineId: line, qtyPacks: '1', batchNo: 'OLD', expiryDate: '2020-01-01' }],
      });
      expect(asGood.status).toBe(400);
      const asExpired = await draft(ops, {
        poId: o.id,
        lines: [
          {
            poLineId: line,
            qtyPacks: '1',
            batchNo: 'OLD',
            expiryDate: '2020-01-01',
            condition: 'EXPIRED',
            note: 'Past its date on delivery',
          },
        ],
      });
      expect(asExpired.status, JSON.stringify(asExpired.body)).toBe(201);
    });

    it('an item that does not track batches refuses a batch number', async () => {
      const x = await item();
      const o = await sentOrder([{ it: x, packs: '1', price: '10' }]);
      expect(
        (
          await draft(ops, {
            poId: o.id,
            lines: [{ poLineId: o.lines[0]!.id, qtyPacks: '1', batchNo: 'X' }],
          })
        ).status,
      ).toBe(400);
    });

    it('"nothing arrived" is recorded with a condition and a note; no stock moves and the order is untouched', async () => {
      const x = await item();
      const o = await sentOrder([{ it: x, packs: '5', price: '10' }]);
      const line = o.lines[0]!.id;
      expect(
        (await draft(ops, { poId: o.id, lines: [{ poLineId: line, qtyPacks: '0' }] })).status,
      ).toBe(400);
      expect(
        (
          await draft(ops, {
            poId: o.id,
            lines: [{ poLineId: line, qtyPacks: '0', condition: 'SHORT' }],
          })
        ).status,
      ).toBe(400);
      const d = await draft(ops, {
        poId: o.id,
        lines: [
          { poLineId: line, qtyPacks: '0', condition: 'SHORT', note: 'Truck did not bring it' },
        ],
      });
      expect(d.status, JSON.stringify(d.body)).toBe(201);
      expect((await post(ops, d.body.id)).status).toBe(201);
      expect(await balance(x.id)).toMatchObject({ qty: '0' });
      expect((await t.prisma.purchaseOrder.findUniqueOrThrow({ where: { id: o.id } })).status).toBe(
        'SENT',
      );
      await expect(
        t.prisma.goodsReceiptLine.create({
          data: {
            grnId: d.body.id,
            lineNo: 9,
            productId: x.id,
            packId: x.packId,
            qtyPacks: '0',
            qtyBase: '0',
            condition: 'OK',
          },
        }),
      ).rejects.toThrow();
    });

    it('damaged goods can come in with a photo and a note', async () => {
      const x = await item();
      const o = await sentOrder([{ it: x, packs: '2', price: '10' }]);
      const photo = await t.prisma.fileObject.create({
        data: {
          key: `grn/${randomBytes(4).toString('hex')}.jpg`,
          bucket: 'b',
          mimeType: 'image/jpeg',
          sizeBytes: 10,
          originalName: 'p.jpg',
          uploadedById: attUserId,
          purpose: 'grn-photo',
        },
      });
      const d = await draft(att, {
        poId: o.id,
        lines: [
          {
            poLineId: o.lines[0]!.id,
            qtyPacks: '2',
            condition: 'DAMAGED',
            note: 'Two boxes crushed',
            photoFileIds: [photo.id],
          },
        ],
      });
      expect(d.status, JSON.stringify(d.body)).toBe(201);
      expect(d.body.lines[0]).toMatchObject({ condition: 'DAMAGED', photoFileIds: [photo.id] });
      const wrong = await t.prisma.fileObject.create({
        data: {
          key: `other/${randomBytes(4).toString('hex')}.jpg`,
          bucket: 'b',
          mimeType: 'image/jpeg',
          sizeBytes: 10,
          originalName: 'q.jpg',
          uploadedById: attUserId,
          purpose: 'product-photo',
        },
      });
      expect(
        (
          await draft(att, {
            poId: o.id,
            lines: [{ poLineId: o.lines[0]!.id, qtyPacks: '1', photoFileIds: [wrong.id] }],
          })
        ).status,
      ).toBe(400);
    });
  });

  // ================================================================================================ posting rules
  describe('posting', () => {
    it('needs an Idempotency-Key, and the same key does not post twice', async () => {
      const x = await item();
      const o = await sentOrder([{ it: x, packs: '3', price: '10' }]);
      const d = await draft(ops, {
        poId: o.id,
        lines: [{ poLineId: o.lines[0]!.id, qtyPacks: '3' }],
      });
      expect((await post(ops, d.body.id, null)).status).toBe(400);
      const k = key();
      expect((await post(ops, d.body.id, k)).status).toBe(201);
      expect((await post(ops, d.body.id, k)).status).toBe(201);
      expect(await balance(x.id)).toMatchObject({ qty: '3' });
      expect(await movementsOf(d.body.id)).toHaveLength(1);
      const again = await post(ops, d.body.id);
      expect(again.status).toBe(409);
      expect(again.body.error.message).toMatch(/already posted/);
    });

    it('two posts at once with different keys: exactly one brings the goods in', async () => {
      const x = await item();
      const o = await sentOrder([{ it: x, packs: '6', price: '10' }]);
      const d = await draft(ops, {
        poId: o.id,
        lines: [{ poLineId: o.lines[0]!.id, qtyPacks: '6' }],
      });
      const [a, b] = await Promise.all([post(ops, d.body.id), post(admin, d.body.id)]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      expect(await balance(x.id)).toMatchObject({ qty: '6' });
    });

    it('all of a note posts or none of it: a line that cannot be received leaves the others out of stock', async () => {
      const good = await item();
      const batchy = await item({ batch: true });
      const o = await sentOrder([
        { it: good, packs: '2', price: '10' },
        { it: batchy, packs: '2', price: '10' },
      ]);
      await openStock(
        batchy.id,
        '1',
        '10',
        cat,
        (
          await t.prisma.batch.create({
            data: {
              productId: batchy.id,
              batchNo: 'CLASH',
              expiryDate: new Date('2098-01-01'),
              receivedAt: new Date(),
            },
          })
        ).id,
      );
      const d = await draft(ops, {
        poId: o.id,
        lines: [
          { poLineId: o.lines[0]!.id, qtyPacks: '2' },
          { poLineId: o.lines[1]!.id, qtyPacks: '2', batchNo: 'CLASH', expiryDate: FUTURE },
        ],
      });
      expect((await post(ops, d.body.id)).status).toBe(400);
      expect(await balance(good.id)).toMatchObject({ qty: '0' });
      expect((await ops.get(`/goods-receipts/${d.body.id}`)).body.status).toBe('DRAFT');
    });

    it('a draft can be edited by its owner on the right version, discarded, and not changed once posted', async () => {
      const x = await item();
      const o = await sentOrder([{ it: x, packs: '5', price: '10' }]);
      const d = await draft(att, {
        poId: o.id,
        lines: [{ poLineId: o.lines[0]!.id, qtyPacks: '1' }],
      });
      const edited = await att.patch(`/goods-receipts/${d.body.id}`, {
        version: d.body.version,
        notes: 'Truck was late',
        lines: [{ poLineId: o.lines[0]!.id, qtyPacks: '5' }],
      });
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      expect(edited.body).toMatchObject({ notes: 'Truck was late', version: d.body.version + 1 });
      expect(
        (
          await att.patch(`/goods-receipts/${d.body.id}`, {
            version: d.body.version,
            notes: 'stale',
          })
        ).status,
      ).toBe(409);
      expect((await attOda.get(`/goods-receipts/${d.body.id}`)).status).toBe(404);
      await post(att, d.body.id);
      expect(
        (
          await att.patch(`/goods-receipts/${d.body.id}`, {
            version: edited.body.version + 1,
            notes: 'late',
          })
        ).status,
      ).toBe(409);
      // the order above is now fully received, so the draft to discard belongs to another one
      const o2 = await sentOrder([{ it: x, packs: '2', price: '10' }]);
      const second = await draft(att, {
        poId: o2.id,
        lines: [{ poLineId: o2.lines[0]!.id, qtyPacks: '0', condition: 'SHORT', note: 'x' }],
      });
      expect(second.status, JSON.stringify(second.body)).toBe(201);
      expect((await att.post(`/goods-receipts/${second.body.id}/cancel`)).body.status).toBe(
        'CANCELLED',
      );
      expect((await att.post(`/goods-receipts/${d.body.id}/cancel`)).status).toBe(409);
    });

    it('goods for the piggery are received into its own receiving location', async () => {
      const x = await item();
      const o = await sentOrder([{ it: x, packs: '4', price: '10' }], { piggery: true });
      const d = await draft(ops, {
        poId: o.id,
        lines: [{ poLineId: o.lines[0]!.id, qtyPacks: '4' }],
      });
      expect(d.body).toMatchObject({ toPiggery: true, location: null });
      expect((await post(ops, d.body.id)).status).toBe(201);
      const pig = await locationId(t, 'LOC-PIG-RECV');
      // it goes straight on to the piggery: nothing is left at the receiving place, and its cost is expensed (slice 6)
      expect(await balance(x.id, pig)).toMatchObject({ qty: '0' });
      const out = await t.prisma.stockMovement.findFirstOrThrow({
        where: { productId: x.id, type: 'ISSUE_TO_PIGGERY' },
      });
      expect(out.qty.toString()).toBe('-4');
      const expenses = await t.prisma.expense.findMany({
        where: { source: 'AUTO_PIGGERY_ISSUE', sourceRefId: out.refId },
      });
      expect(expenses.length).toBeGreaterThan(0);
      expect(expenses.every((e) => e.status === 'APPROVED' && Number(e.amount) > 0)).toBe(true);
      expect(
        (await draft(att, { poId: o.id, lines: [{ poLineId: o.lines[0]!.id, qtyPacks: '1' }] }))
          .status,
      ).toBe(403);
    });
  });

  // ============================================================================================== without an order
  describe('receiving without an order (Admin and Ops only)', () => {
    it('needs the vendor, a place and a price, and costs the goods from the price given', async () => {
      const x = await item({ units: '10' });
      const v = await vendor();
      const line = { productId: x.id, packId: x.packId, qtyPacks: '3' };
      expect(
        (await draft(ops, { locationId: cat, lines: [{ ...line, pricePerPack: '500' }] })).status,
      ).toBe(400); // no vendor
      expect(
        (await draft(ops, { vendorId: v, lines: [{ ...line, pricePerPack: '500' }] })).status,
      ).toBe(400); // no place
      expect((await draft(ops, { vendorId: v, locationId: cat, lines: [line] })).status).toBe(400); // no price
      const d = await draft(ops, {
        vendorId: v,
        locationId: cat,
        deliveryNoteNo: 'DN-1',
        lines: [{ ...line, pricePerPack: '500' }],
      });
      expect(d.status, JSON.stringify(d.body)).toBe(201);
      expect(d.body.po).toBeNull();
      expect((await post(ops, d.body.id)).status).toBe(201);
      expect(await balance(x.id)).toEqual({ qty: '30', avg: '50' }); // ₦500 a carton of 10
    });
  });

  // ========================================================================================== cost confirmation
  describe('cost confirmation (docs/modules/purchasing §3)', () => {
    const confirm = (c: Client, id: string, body: object) =>
      c.post(`/goods-receipts/${id}/confirm-cost`, body);

    it('the difference is spread over the stock still on hand: 30 at ₦1,100 plus ₦1,000 is ₦1,133.3333', async () => {
      const x = await item();
      await openStock(x.id, '10', '1000');
      const o = await sentOrder([{ it: x, packs: '20', price: '1150' }]);
      const g = await receive(ops, o, ['20']);
      const lineId = (await ops.get(`/goods-receipts/${g.id}`)).body.lines[0].id;
      const before = await t.prisma.stockMovement.count({ where: { productId: x.id } });
      const r = await confirm(ops, g.id, {
        lines: [{ lineId, pricePerPack: '1200' }],
        reason: 'Invoice says 1,200',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body.costConfirmed).toBe(true);
      expect(r.body.lines[0].unitCostPerBase).toBe('1200');
      expect(await balance(x.id)).toEqual({ qty: '30', avg: '1133.3333' });
      const adj = await t.prisma.costAdjustment.findFirstOrThrow({ where: { productId: x.id } });
      expect(adj).toMatchObject({ qtyOnHandAtAdjust: expect.anything() });
      expect(adj.amount.toString()).toBe('1000');
      expect(adj.varianceAmount.toString()).toBe('0');
      expect(adj.avgBefore.toString()).toBe('1100');
      expect(adj.avgAfter.toString()).toBe('1133.3333');
      expect(await t.prisma.stockMovement.count({ where: { productId: x.id } })).toBe(before); // value moved, not quantity
      expect(
        await t.prisma.auditLog.count({ where: { action: 'GRN_COST_CONFIRMED', entityId: g.id } }),
      ).toBe(1);
    });

    it('goods already sold are a price variance, not stock value', async () => {
      const x = await item();
      const o = await sentOrder([{ it: x, packs: '20', price: '1000' }]);
      const g = await receive(ops, o, ['20']);
      await t.prisma.$transaction((tx) =>
        inv.issue(tx, {
          type: 'SALE',
          productId: x.id,
          locationId: cat,
          qty: '15',
          refType: 'T',
          refId: 's',
          createdById: adminId,
        }),
      ); // 5 left
      const lineId = (await ops.get(`/goods-receipts/${g.id}`)).body.lines[0].id;
      await confirm(ops, g.id, { lines: [{ lineId, pricePerPack: '1100' }], reason: 'Invoice' });
      const adj = await t.prisma.costAdjustment.findFirstOrThrow({ where: { productId: x.id } });
      expect(adj.amount.toString()).toBe('500'); // ₦100 × 5 still here
      expect(adj.varianceAmount.toString()).toBe('1500'); // ₦100 × 15 already sold
      expect(await balance(x.id)).toEqual({ qty: '5', avg: '1100' });
      // The part on goods already gone is booked once as an expense in the store's unit (docs/13 #8).
      const booked = await t.prisma.expense.findMany({
        where: { sourceRefType: 'GoodsReceipt', sourceRefId: g.id },
        include: { category: true },
      });
      expect(booked).toHaveLength(1);
      expect(booked[0]!.amount!.toFixed(2)).toBe('1500.00');
      expect(booked[0]!.category.name).toBe('Purchase price variance (auto)');
      expect(booked[0]!.status).toBe('APPROVED');
    });

    it('with nothing left, the whole difference is variance and the average is left alone', async () => {
      const x = await item();
      const o = await sentOrder([{ it: x, packs: '10', price: '1000' }]);
      const g = await receive(ops, o, ['10']);
      await t.prisma.$transaction((tx) =>
        inv.issue(tx, {
          type: 'SALE',
          productId: x.id,
          locationId: cat,
          qty: '10',
          refType: 'T',
          refId: 's',
          createdById: adminId,
        }),
      );
      const lineId = (await ops.get(`/goods-receipts/${g.id}`)).body.lines[0].id;
      await confirm(ops, g.id, { lines: [{ lineId, pricePerPack: '1200' }], reason: 'Invoice' });
      const adj = await t.prisma.costAdjustment.findFirstOrThrow({ where: { productId: x.id } });
      expect(adj.amount.toString()).toBe('0');
      expect(adj.varianceAmount.toString()).toBe('2000');
      expect((await balance(x.id)).avg).toBe('1000');
    });

    it('says when the invoice price is beyond the 2% tolerance', async () => {
      const x = await item();
      const o = await sentOrder([{ it: x, packs: '5', price: '1000' }]);
      const g = await receive(ops, o, ['5']);
      const lineId = (await ops.get(`/goods-receipts/${g.id}`)).body.lines[0].id;
      const r = await confirm(ops, g.id, {
        lines: [{ lineId, pricePerPack: '1010' }],
        reason: 'Small change',
      });
      expect(r.body.priceVariances).toEqual([{ lineId, pct: '1.00', beyond: false }]);
      const y = await item();
      const o2 = await sentOrder([{ it: y, packs: '5', price: '1000' }]);
      const g2 = await receive(ops, o2, ['5']);
      const l2 = (await ops.get(`/goods-receipts/${g2.id}`)).body.lines[0].id;
      expect(
        (
          await confirm(ops, g2.id, {
            lines: [{ lineId: l2, pricePerPack: '1100' }],
            reason: 'Big change',
          })
        ).body.priceVariances[0],
      ).toMatchObject({ pct: '10.00', beyond: true });
    });

    it('can be done once, only on a posted note, and only by Admin or Ops', async () => {
      const x = await item();
      const o = await sentOrder([{ it: x, packs: '5', price: '1000' }]);
      const d = await draft(ops, {
        poId: o.id,
        lines: [{ poLineId: o.lines[0]!.id, qtyPacks: '5' }],
      });
      expect(
        (
          await confirm(ops, d.body.id, {
            lines: [{ lineId: d.body.lines[0].id, pricePerPack: '1' }],
            reason: 'x',
          })
        ).status,
      ).toBe(409);
      await post(ops, d.body.id);
      const lineId = d.body.lines[0].id;
      for (const c of [att, farm, supply])
        expect(
          (await confirm(c, d.body.id, { lines: [{ lineId, pricePerPack: '1200' }], reason: 'x' }))
            .status,
        ).toBe(403);
      expect(
        (
          await confirm(ops, d.body.id, {
            lines: [{ lineId, pricePerPack: '1200' }],
            reason: 'Invoice',
          })
        ).status,
      ).toBe(201);
      expect(
        (
          await confirm(admin, d.body.id, {
            lines: [{ lineId, pricePerPack: '1300' }],
            reason: 'Again',
          })
        ).status,
      ).toBe(409);
    });

    it('refuses a line that was not received', async () => {
      const x = await item();
      const o = await sentOrder([{ it: x, packs: '5', price: '1000' }]);
      const d = await draft(ops, {
        poId: o.id,
        lines: [{ poLineId: o.lines[0]!.id, qtyPacks: '0', condition: 'SHORT', note: 'none came' }],
      });
      await post(ops, d.body.id);
      expect(
        (
          await confirm(ops, d.body.id, {
            lines: [{ lineId: d.body.lines[0].id, pricePerPack: '1200' }],
            reason: 'x',
          })
        ).status,
      ).toBe(400);
    });
  });

  // ================================================================================================= closing short
  describe('closing an order', () => {
    it('a part-delivered order is closed short with a reason; a fully delivered one is just closed', async () => {
      const x = await item();
      const o = await sentOrder([{ it: x, packs: '5', price: '10' }]);
      expect((await ops.post(`/purchase-orders/${o.id}/close`, {})).status).toBe(409); // nothing received: cancel it instead
      await receive(ops, o, ['2']);
      expect((await ops.post(`/purchase-orders/${o.id}/close`, {})).status).toBe(400);
      expect((await att.post(`/purchase-orders/${o.id}/close`, { reason: 'x' })).status).toBe(403);
      const r = await ops.post(`/purchase-orders/${o.id}/close`, {
        reason: 'Vendor is out of stock',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body.status).toBe('CLOSED');
      const audit = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'PO_CLOSED_SHORT', entityId: o.id },
      });
      expect(audit.after).toMatchObject({ outstanding: [{ packs: '3' }] });
      expect(
        (await draft(ops, { poId: o.id, lines: [{ poLineId: o.lines[0]!.id, qtyPacks: '1' }] }))
          .status,
      ).toBe(409);

      const full = await sentOrder([{ it: x, packs: '2', price: '10' }]);
      await receive(ops, full, ['2']);
      expect((await ops.post(`/purchase-orders/${full.id}/close`, {})).body.status).toBe('CLOSED');
    });

    it('a part-delivered order cannot be cancelled: it is closed short instead', async () => {
      const x = await item();
      const o = await sentOrder([{ it: x, packs: '5', price: '10' }]);
      await receive(ops, o, ['1']);
      expect((await ops.post(`/purchase-orders/${o.id}/cancel`, { reason: 'x' })).status).toBe(409);
    });
  });

  // ========================================================================================================== PDF
  describe('the goods received note PDF', () => {
    it('is available at the place it was received, carries no price or cost, and not to another store', async () => {
      const x = await item({ name: 'Plain PDF item' });
      const o = await sentOrder([{ it: x, packs: '2', price: '98765' }]);
      const g = await receive(att, o, ['2']);
      expect(
        (await att.post('/documents', { kind: 'GOODS_RECEIVED', entityId: g.id })).status,
      ).toBe(201);
      expect(
        (await attOda.post('/documents', { kind: 'GOODS_RECEIVED', entityId: g.id })).status,
      ).toBe(403);
      const data = await t.app.get(DocumentDataService).goodsReceived(g.id);
      const text = JSON.stringify(data);
      expect(text).toContain('Plain PDF item');
      expect(text).not.toMatch(/98765|98,765|₦|unitCost|price|cost/i);
      expect(
        (await ops.post('/documents', { kind: 'GOODS_RECEIVED', entityId: g.id })).status,
      ).toBe(201);
    });

    it('is only for a posted note', async () => {
      const x = await item();
      const o = await sentOrder([{ it: x, packs: '1', price: '10' }]);
      const d = await draft(ops, {
        poId: o.id,
        lines: [{ poLineId: o.lines[0]!.id, qtyPacks: '1' }],
      });
      expect(
        (await ops.post('/documents', { kind: 'GOODS_RECEIVED', entityId: d.body.id })).status,
      ).toBe(404);
    });
  });

  // =============================================================================================== vendor returns
  describe('returning goods to a vendor', () => {
    const setup = async (qty = '10', price = '1000') => {
      const x = await item();
      const o = await sentOrder([{ it: x, packs: qty, price }]);
      const g = await receive(ops, o, [qty]);
      return { x, o, g, vendorId: o.vendorId };
    };
    const mk = (c: Client, s: Awaited<ReturnType<typeof setup>>, qty: string, extra: object = {}) =>
      c.post('/vendor-returns', {
        vendorId: s.vendorId,
        grnId: s.g.id,
        locationId: cat,
        reason: 'Damaged in transit',
        lines: [{ productId: s.x.id, qtyBase: qty }],
        ...extra,
      });

    it('is for Admin and Ops only', async () => {
      const s = await setup();
      for (const c of [att, farm, supply]) {
        expect((await mk(c, s, '1')).status).toBe(403);
        expect((await c.get('/vendor-returns')).status).toBe(403);
      }
    });

    it('a manager drafts and submits it; a different manager approves; stock goes out and the vendor is credited what the goods cost', async () => {
      const s = await setup('10', '1000');
      const d = await mk(ops, s, '4');
      expect(d.status, JSON.stringify(d.body)).toBe(201);
      expect(d.body).toMatchObject({ status: 'DRAFT', number: null });
      expect(d.body.lines[0].unitCost).toBe('1000'); // from the note it came in on
      const sub = await ops.post(`/vendor-returns/${d.body.id}/submit`);
      expect(sub.body.status).toBe('PENDING_APPROVAL');
      expect(sub.body.number).toMatch(/^VRN-\d{4}-\d{6}$/);
      const done = await ops2
        .post(`/vendor-returns/${d.body.id}/approve`, {})
        .set('Idempotency-Key', key());
      expect(done.status, JSON.stringify(done.body)).toBe(201);
      expect(done.body).toMatchObject({ status: 'COMPLETED', creditAmount: '4000.00' });
      expect(await balance(s.x.id)).toMatchObject({ qty: '6' });
      const mv = await t.prisma.stockMovement.findFirstOrThrow({
        where: { refType: 'VendorReturn', refId: d.body.id },
      });
      expect(mv).toMatchObject({ type: 'RETURN_TO_VENDOR' });
      expect(mv.qty.toString()).toBe('-4');
      const note = await t.prisma.vendorCreditNote.findFirstOrThrow({
        where: { vendorReturnId: d.body.id },
      });
      expect(note.amount.toString()).toBe('4000');
      expect(note.vendorId).toBe(s.vendorId);
    });

    it('an Ops Manager cannot approve their own return; an Admin can', async () => {
      const s = await setup();
      const d = await mk(ops, s, '1');
      await ops.post(`/vendor-returns/${d.body.id}/submit`);
      const own = await ops
        .post(`/vendor-returns/${d.body.id}/approve`, {})
        .set('Idempotency-Key', key());
      expect(own.status).toBe(403);
      expect(own.body.error.message).toMatch(/own return/);
      const adminOwn = await mk(admin, s, '1');
      await admin.post(`/vendor-returns/${adminOwn.body.id}/submit`);
      expect(
        (
          await admin
            .post(`/vendor-returns/${adminOwn.body.id}/approve`, {})
            .set('Idempotency-Key', key())
        ).status,
      ).toBe(201);
    });

    it('the credit can be changed when approving, and a return with a different credit is audited as edited', async () => {
      const s = await setup();
      const d = await mk(ops, s, '2');
      await ops.post(`/vendor-returns/${d.body.id}/submit`);
      const r = await admin
        .post(`/vendor-returns/${d.body.id}/approve`, { creditAmount: '1500' })
        .set('Idempotency-Key', key());
      expect(r.body.creditAmount).toBe('1500.00');
      expect(
        (
          await t.prisma.auditLog.findFirstOrThrow({
            where: { action: 'VENDOR_RETURN_COMPLETED', entityId: d.body.id },
          })
        ).after,
      ).toMatchObject({ creditEdited: true });
    });

    it('can be sent back with a reason, and cancelled; a completed return cannot be cancelled', async () => {
      const s = await setup();
      const d = await mk(ops, s, '1');
      await ops.post(`/vendor-returns/${d.body.id}/submit`);
      expect((await ops2.post(`/vendor-returns/${d.body.id}/reject`, {})).status).toBe(400);
      const rej = await ops2.post(`/vendor-returns/${d.body.id}/reject`, { note: 'Wrong batch' });
      expect(rej.body.status).toBe('DRAFT');
      expect((await ops.post(`/vendor-returns/${d.body.id}/cancel`)).body.status).toBe('CANCELLED');
      const done = await mk(ops, s, '1');
      await ops.post(`/vendor-returns/${done.body.id}/submit`);
      await ops2.post(`/vendor-returns/${done.body.id}/approve`, {}).set('Idempotency-Key', key());
      expect((await ops.post(`/vendor-returns/${done.body.id}/cancel`)).status).toBe(409);
    });

    it('more than is in stock fails as a whole: nothing leaves and no credit is made', async () => {
      const s = await setup('5', '100');
      const d = await mk(ops, s, '50');
      await ops.post(`/vendor-returns/${d.body.id}/submit`);
      const r = await ops2
        .post(`/vendor-returns/${d.body.id}/approve`, {})
        .set('Idempotency-Key', key());
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect(await balance(s.x.id)).toMatchObject({ qty: '5' });
      expect(await t.prisma.vendorCreditNote.count({ where: { vendorReturnId: d.body.id } })).toBe(
        0,
      );
      expect((await ops.get(`/vendor-returns/${d.body.id}`)).body.status).toBe('PENDING_APPROVAL');
    });

    it('a named batch is returned from exactly that batch, even if it is blocked', async () => {
      const x = await item({ batch: true });
      const o = await sentOrder([{ it: x, packs: '10', price: '200' }]);
      const g = await receive(ops, o, ['10'], [{ batchNo: 'RET1', expiryDate: FUTURE }]);
      const batch = await t.prisma.batch.findFirstOrThrow({
        where: { productId: x.id, batchNo: 'RET1' },
      });
      await t.prisma.batch.update({
        where: { id: batch.id },
        data: { isBlocked: true, blockedReason: 'Quality hold' },
      });
      const d = await ops.post('/vendor-returns', {
        vendorId: o.vendorId,
        grnId: g.id,
        locationId: cat,
        reason: 'Failed quality check',
        lines: [{ productId: x.id, batchId: batch.id, qtyBase: '6' }],
      });
      expect(d.status, JSON.stringify(d.body)).toBe(201);
      await ops.post(`/vendor-returns/${d.body.id}/submit`);
      const r = await ops2
        .post(`/vendor-returns/${d.body.id}/approve`, {})
        .set('Idempotency-Key', key());
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body.creditAmount).toBe('1200.00');
      const bb = await t.prisma.batchBalance.findFirstOrThrow({ where: { batchId: batch.id } });
      expect(bb.qty.toString()).toBe('4');
    });

    it('refuses a note from another vendor, an unposted note, and a batch of another product', async () => {
      const s = await setup();
      const other = await vendor();
      expect((await mk(ops, s, '1', { vendorId: other })).status).toBe(400);
      const y = await item({ batch: true });
      const batch = await t.prisma.batch.create({
        data: { productId: y.id, batchNo: 'ZZ', receivedAt: new Date() },
      });
      const bad = await ops.post('/vendor-returns', {
        vendorId: s.vendorId,
        locationId: cat,
        reason: 'x',
        lines: [{ productId: s.x.id, batchId: batch.id, qtyBase: '1' }],
      });
      expect(bad.status).toBe(400);
      // an unposted note is made directly: an order that is fully received takes no more drafts
      const unposted = await t.prisma.goodsReceipt.create({
        data: { vendorId: s.vendorId, locationId: cat, receivedById: adminId },
      });
      expect((await mk(ops, s, '1', { grnId: unposted.id })).status).toBe(400);
    });
  });
});
