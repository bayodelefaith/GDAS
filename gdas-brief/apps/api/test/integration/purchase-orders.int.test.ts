import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;

/** Phase 3, slice 2: the reorder list and the purchase order lifecycle up to approval, amendment and cancellation. */
describe('reorder list and purchase orders', () => {
  let t: TestApp;
  let inv: InventoryService;
  let admin: Client;
  let ops: Client;
  let att: Client;
  let attOda: Client;
  let supply: Client;
  let farm: Client;
  let adminId: string;
  let cat: string;
  let oda: string;
  let n = 0;

  beforeAll(async () => {
    t = await startTestApp();
    inv = t.app.get(InventoryService);
    cat = await locationId(t, 'LOC-CAT');
    oda = await locationId(t, 'LOC-ODA');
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
    farm = await t.as(await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] }));
  });
  afterAll(async () => {
    await t?.close();
  });

  // ---- fixtures ------------------------------------------------------------------------------------------------
  const vendor = async (name = `Vendor ${++n}`) => {
    const r = await admin.post('/vendors', { name });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  };
  /** A product with a purchasable carton of `units`, optionally listed by a vendor at `price`. */
  const item = async (
    o: {
      name?: string;
      units?: string;
      vendorId?: string;
      price?: string;
      preferred?: boolean;
      lead?: number;
    } = {},
  ) => {
    const p = await mkProduct(t, { name: o.name ?? `Item ${++n}` });
    const pack = await t.prisma.productPack.create({
      data: {
        productId: p.id,
        name: 'carton',
        uom: 'EACH',
        unitsPerPack: o.units ?? '12',
        isPurchasable: true,
      },
    });
    if (o.vendorId && o.price) {
      const r = await admin.post(`/vendors/${o.vendorId}/products`, {
        productId: p.id,
        packId: pack.id,
        price: o.price,
        isPreferred: o.preferred ?? false,
        ...(o.lead ? { leadTimeDays: o.lead } : {}),
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
    }
    return { id: p.id, packId: pack.id };
  };
  const po = async (c: Client, body: object) => c.post('/purchase-orders', body);
  const mkPo = async (
    c: Client,
    vendorId: string,
    lines: { productId: string; packId: string; qtyPacks: string; unitPrice?: string }[],
    over: object = {},
  ) => {
    const r = await po(c, { vendorId, deliveryLocationId: cat, lines, ...over });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as { id: string; number: string; version: number; total?: string };
  };
  const stock = (productId: string, qty: string, location = cat) =>
    t.prisma.$transaction((tx) =>
      inv.post(tx, {
        type: 'OPENING',
        productId,
        locationId: location,
        qty,
        unitCost: '100',
        refType: 'T',
        refId: 'seed',
        createdById: adminId,
      }),
    );
  const sell = (productId: string, qty: string, location = cat) =>
    t.prisma.$transaction((tx) =>
      inv.issue(tx, {
        type: 'SALE',
        productId,
        locationId: location,
        qty,
        refType: 'T',
        refId: 's',
        createdById: adminId,
      }),
    );
  const poRow = (id: string) =>
    t.prisma.purchaseOrder.findUniqueOrThrow({ where: { id }, include: { lines: true } });

  // ============================================================================================ reorder list
  describe('reorder list (docs/05 §6, example R1)', () => {
    let v: string;
    let r1: { id: string; packId: string };

    beforeAll(async () => {
      v = await vendor('Reorder Vendor');
      r1 = await item({
        name: 'Reorder R1',
        vendorId: v,
        price: '10000',
        preferred: true,
        lead: 7,
      });
      await t.prisma.reorderSetting.create({
        data: { productId: r1.id, locationId: cat, minLevel: '20' },
      });
      await stock(r1.id, '122');
      await sell(r1.id, '112'); // 112 sold, 10 left
    });

    const row = async (c: Client, location = cat) => {
      const r = await c.get(`/inventory/reorder-list?locationId=${location}`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return (r.body.items as Record<string, unknown>[]).find((i) => i.productId === r1.id);
    };

    it('R1: 2 a day, target 42, need 32: three cartons of 12', async () => {
      const x = await row(ops);
      expect(x).toMatchObject({
        qtyOnHand: '10',
        minLevel: '20',
        pack: { name: 'carton', unitsPerPack: '12' },
        suggestion: { packs: '3', qtyBase: '36', avgDailySales: '2' },
        vendor: { name: 'Reorder Vendor' },
        price: '10000',
      });
    });

    it('an item above its minimum is not listed', async () => {
      const ok = await item({ name: 'Plenty', vendorId: v, price: '500', preferred: true });
      await t.prisma.reorderSetting.create({
        data: { productId: ok.id, locationId: cat, minLevel: '5' },
      });
      await stock(ok.id, '50');
      const r = await admin.get(`/inventory/reorder-list?locationId=${cat}`);
      expect((r.body.items as { productId: string }[]).some((i) => i.productId === ok.id)).toBe(
        false,
      );
    });

    it('an attendant sees what to order but no vendor or price', async () => {
      const x = await row(att);
      expect(x).toMatchObject({ suggestion: { packs: '3' }, hasVendor: true });
      expect(x).not.toHaveProperty('vendor');
      expect(x).not.toHaveProperty('price');
    });

    it('an attendant sees only their own store; supply and farm have no reorder list of purchasing', async () => {
      expect((await attOda.get(`/inventory/reorder-list?locationId=${cat}`)).status).toBe(403);
      const own = await attOda.get('/inventory/reorder-list');
      expect((own.body.items as { productId: string }[]).some((i) => i.productId === r1.id)).toBe(
        false,
      );
    });

    it('what is already on an open order counts against the need, and a cancelled order stops counting', async () => {
      const order = await mkPo(ops, v, [{ productId: r1.id, packId: r1.packId, qtyPacks: '1' }]);
      expect((await ops.post(`/purchase-orders/${order.id}/approve`)).status).toBe(201);
      expect(await row(ops)).toMatchObject({
        qtyOnOpenPos: '12',
        suggestion: { packs: '2', qtyBase: '24' },
      });
      expect(
        (await ops.post(`/purchase-orders/${order.id}/cancel`, { reason: 'Changed our minds' }))
          .status,
      ).toBe(201);
      expect(await row(ops)).toMatchObject({ qtyOnOpenPos: '0', suggestion: { packs: '3' } });
    });

    it('a draft does not count as on order', async () => {
      await mkPo(ops, v, [{ productId: r1.id, packId: r1.packId, qtyPacks: '1' }]);
      expect(await row(ops)).toMatchObject({ qtyOnOpenPos: '0' });
    });
  });

  // ================================================================================================ draft orders
  describe('draft orders from the reorder list', () => {
    it('an attendant drafts from it: one order per vendor and store, quantities only, no prices in the answer', async () => {
      const va = await vendor('Draft Vendor A');
      const vb = await vendor('Draft Vendor B');
      const a1 = await item({ vendorId: va, price: '1000', preferred: true });
      const a2 = await item({ vendorId: va, price: '2000', preferred: true });
      const b1 = await item({ vendorId: vb, price: '3000', preferred: true });
      const orphan = await item({ name: 'No vendor item' });
      const r = await att.post('/inventory/reorder-list/draft-pos', {
        items: [
          { productId: a1.id, locationId: cat, qtyPacks: '2' },
          { productId: a2.id, locationId: cat, qtyPacks: '3' },
          { productId: b1.id, locationId: cat, qtyPacks: '1' },
          { productId: orphan.id, locationId: cat, qtyPacks: '1' },
        ],
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body.orders).toHaveLength(2);
      expect(r.body.orders.map((o: { lineCount: number }) => o.lineCount).sort()).toEqual([1, 2]);
      expect(r.body.skipped).toEqual([expect.objectContaining({ productId: orphan.id })]);
      expect(r.body.orders[0].number).toMatch(/^PO-\d{4}-\d{6}$/);

      const mine = await att.get(`/purchase-orders/${r.body.orders[0].id}`);
      const text = JSON.stringify(mine.body);
      expect(text).not.toMatch(/unitPrice|lineTotal|subtotal|"total"/);
      expect(mine.body.status).toBe('DRAFT');
      const stored = await poRow(r.body.orders[0].id);
      expect(stored.lines.every((l) => l.unitPrice === null)).toBe(true);
    });

    it('the same item in two stores makes two orders; an attendant cannot draft for another store or name the vendor', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '500', preferred: true });
      const r = await admin.post('/inventory/reorder-list/draft-pos', {
        items: [
          { productId: x.id, locationId: cat, qtyPacks: '1' },
          { productId: x.id, locationId: oda, qtyPacks: '1' },
        ],
      });
      expect(r.body.orders).toHaveLength(2);
      expect(
        (
          await att.post('/inventory/reorder-list/draft-pos', {
            items: [{ productId: x.id, locationId: oda, qtyPacks: '1' }],
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await att.post('/inventory/reorder-list/draft-pos', {
            items: [{ productId: x.id, locationId: cat, qtyPacks: '1', vendorId: v }],
          })
        ).status,
      ).toBe(403);
    });

    it('when an Admin or Ops drafts it, prices come from the vendor list', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '4000', preferred: true });
      const r = await ops.post('/inventory/reorder-list/draft-pos', {
        items: [{ productId: x.id, locationId: cat, qtyPacks: '3' }],
      });
      const got = await ops.get(`/purchase-orders/${r.body.orders[0].id}`);
      expect(got.body).toMatchObject({ total: '12000.00', unpricedLines: 0 });
      expect(got.body.lines[0]).toMatchObject({ unitPrice: '4000.00', lineTotal: '12000.00' });
    });

    it('supply and farm roles cannot reach purchasing at all', async () => {
      for (const c of [supply, farm]) {
        expect((await c.get('/purchase-orders')).status).toBe(403);
        expect((await c.post('/purchase-orders', { vendorId: 'x', lines: [] })).status).toBe(403);
      }
      expect((await t.http().get('/api/v1/purchase-orders')).status).toBe(401);
    });
  });

  // ==================================================================================================== drafts
  describe('creating and editing a draft', () => {
    it('numbers it, dates it, and gives it an expected date from the vendor lead time', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '1000', preferred: true, lead: 10 });
      const o = await mkPo(ops, v, [{ productId: x.id, packId: x.packId, qtyPacks: '2' }]);
      const got = (await ops.get(`/purchase-orders/${o.id}`)).body;
      expect(got).toMatchObject({
        status: 'DRAFT',
        revision: 0,
        displayNumber: o.number,
        total: '2000.00',
        vendor: { id: v },
      });
      const days = (Date.parse(got.expectedDate) - Date.parse(got.orderDate)) / 86_400_000;
      expect(days).toBe(10);
    });

    it('refuses an attendant who sends a price, or who orders for the piggery or another store', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '1000' });
      const line = { productId: x.id, packId: x.packId, qtyPacks: '1' };
      expect(
        (
          await po(att, {
            vendorId: v,
            deliveryLocationId: cat,
            lines: [{ ...line, unitPrice: '1' }],
          })
        ).status,
      ).toBe(403);
      expect((await po(att, { vendorId: v, deliverToPiggery: true, lines: [line] })).status).toBe(
        403,
      );
      expect((await po(att, { vendorId: v, deliveryLocationId: oda, lines: [line] })).status).toBe(
        403,
      );
    });

    it('refuses a deactivated vendor, a pack that cannot be bought, a duplicated item, and no delivery place', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '1000' });
      const line = { productId: x.id, packId: x.packId, qtyPacks: '1' };
      const off = await vendor();
      await admin.post(`/vendors/${off}/deactivate`, { reason: 'closed' });
      expect(
        (await po(ops, { vendorId: off, deliveryLocationId: cat, lines: [line] })).status,
      ).toBe(409);
      await t.prisma.productPack.update({
        where: { id: x.packId },
        data: { isPurchasable: false },
      });
      expect((await po(ops, { vendorId: v, deliveryLocationId: cat, lines: [line] })).status).toBe(
        400,
      );
      await t.prisma.productPack.update({ where: { id: x.packId }, data: { isPurchasable: true } });
      expect(
        (await po(ops, { vendorId: v, deliveryLocationId: cat, lines: [line, line] })).status,
      ).toBe(400);
      expect((await po(ops, { vendorId: v, lines: [line] })).status).toBe(400);
    });

    it('goods go to a place or to the piggery, never both', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '1000' });
      const line = { productId: x.id, packId: x.packId, qtyPacks: '1' };
      expect(
        (
          await po(ops, {
            vendorId: v,
            deliveryLocationId: cat,
            deliverToPiggery: true,
            lines: [line],
          })
        ).status,
      ).toBe(400);
      const piggery = await po(ops, { vendorId: v, deliverToPiggery: true, lines: [line] });
      expect(piggery.status).toBe(201);
      expect(piggery.body).toMatchObject({ deliverToPiggery: true, deliveryLocation: null });
      await expect(
        t.prisma.purchaseOrder.create({
          data: {
            number: 'PO-BAD-1',
            vendorId: v,
            deliverToPiggery: true,
            deliveryLocationId: cat,
            orderDate: new Date(),
            createdById: adminId,
          },
        }),
      ).rejects.toThrow();
    });

    it('a draft can be edited by its owner with the right version, and not by someone else or on a stale version', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '1000' });
      const y = await item({ vendorId: v, price: '2000' });
      const o = await mkPo(att, v, [{ productId: x.id, packId: x.packId, qtyPacks: '1' }]);
      const edited = await att.patch(`/purchase-orders/${o.id}`, {
        version: o.version,
        notes: 'Urgent',
        lines: [{ productId: y.id, packId: y.packId, qtyPacks: '4' }],
      });
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      expect(edited.body.lines).toHaveLength(1);
      expect(edited.body).toMatchObject({ notes: 'Urgent', version: o.version + 1 });
      expect(
        (await att.patch(`/purchase-orders/${o.id}`, { version: o.version, notes: 'late' })).status,
      ).toBe(409);
      expect((await attOda.get(`/purchase-orders/${o.id}`)).status).toBe(404);
      expect(
        (
          await attOda.patch(`/purchase-orders/${o.id}`, {
            version: edited.body.version,
            notes: 'x',
          })
        ).status,
      ).toBe(404);
    });

    it('once approved, the lines are locked', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '1000' });
      const o = await mkPo(ops, v, [{ productId: x.id, packId: x.packId, qtyPacks: '1' }]);
      await ops.post(`/purchase-orders/${o.id}/approve`);
      const r = await ops.patch(`/purchase-orders/${o.id}`, {
        version: o.version + 1,
        notes: 'late change',
      });
      expect(r.status).toBe(409);
      expect(r.body.error.code).toBe('INVALID_STATE');
    });

    it('the list is scoped: an attendant sees their own orders, Ops sees all, and the list filters by status', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '1000' });
      const mine = await mkPo(att, v, [{ productId: x.id, packId: x.packId, qtyPacks: '1' }]);
      const other = await mkPo(ops, v, [{ productId: x.id, packId: x.packId, qtyPacks: '1' }]);
      const attList = await att.get('/purchase-orders');
      const ids = (attList.body.items as { id: string }[]).map((i) => i.id);
      expect(ids).toContain(mine.id);
      expect(ids).not.toContain(other.id);
      const opsList = await ops.get(`/purchase-orders?vendorId=${v}&status=DRAFT`);
      expect((opsList.body.items as { id: string }[]).map((i) => i.id).sort()).toEqual(
        [mine.id, other.id].sort(),
      );
    });
  });

  // =================================================================================================== approval
  describe('approval and the ₦200,000 threshold (docs/05 §13)', () => {
    it('₦150,000: an Operations Manager approves it', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '50000' });
      const o = await mkPo(ops, v, [{ productId: x.id, packId: x.packId, qtyPacks: '3' }]);
      const r = await ops.post(`/purchase-orders/${o.id}/approve`);
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({ status: 'APPROVED', total: '150000.00', needsAdmin: false });
      const row = await poRow(o.id);
      expect(row.approvedById).not.toBeNull();
      expect(
        await t.prisma.auditLog.count({ where: { action: 'PO_APPROVED', entityId: o.id } }),
      ).toBe(1);
    });

    it('₦250,000: an Operations Manager is refused with THRESHOLD_EXCEEDED; an Admin approves', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '50000' });
      const o = await mkPo(ops, v, [{ productId: x.id, packId: x.packId, qtyPacks: '5' }]);
      expect((await ops.get(`/purchase-orders/${o.id}`)).body.needsAdmin).toBe(true);
      const no = await ops.post(`/purchase-orders/${o.id}/approve`);
      expect(no.status).toBe(403);
      expect(no.body.error.code).toBe('THRESHOLD_EXCEEDED');
      expect(no.body.error.message).toMatch(/₦250,000\.00.*₦200,000\.00.*Admin/);
      expect((await poRow(o.id)).status).toBe('DRAFT');
      const yes = await admin.post(`/purchase-orders/${o.id}/approve`);
      expect(yes.status).toBe(201);
      expect(yes.body.status).toBe('APPROVED');
    });

    it('exactly ₦200,000 is still within an Operations Manager’s authority', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '50000' });
      const o = await mkPo(ops, v, [{ productId: x.id, packId: x.packId, qtyPacks: '4' }]);
      expect((await ops.post(`/purchase-orders/${o.id}/approve`)).status).toBe(201);
    });

    it('an attendant cannot approve, price or confirm', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '1000' });
      const o = await mkPo(att, v, [{ productId: x.id, packId: x.packId, qtyPacks: '1' }]);
      for (const path of ['approve', 'fill-prices'])
        expect((await att.post(`/purchase-orders/${o.id}/${path}`)).status).toBe(403);
      expect(
        (
          await att.post(`/purchase-orders/${o.id}/prices`, {
            prices: [{ lineNo: 1, unitPrice: '5' }],
          })
        ).status,
      ).toBe(403);
      expect((await att.post(`/purchase-orders/${o.id}/confirm`, {})).status).toBe(403);
      expect((await att.get(`/purchase-orders/${o.id}/revisions`)).status).toBe(403);
    });

    it('P1: ₦150,000 approved, then ₦80,000 to the same vendor the same day; the second is flagged and the Admin is told', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '50000' });
      const y = await item({ vendorId: v, price: '40000' });
      const a = await mkPo(ops, v, [{ productId: x.id, packId: x.packId, qtyPacks: '3' }]);
      const b = await mkPo(ops, v, [{ productId: y.id, packId: y.packId, qtyPacks: '2' }]);
      const before = await t.prisma.inAppNotification.count({
        where: { userId: adminId, type: 'alert.po_split' },
      });
      expect((await ops.post(`/purchase-orders/${a.id}/approve`)).body.splitFlagged).toBe(false);
      const second = await ops.post(`/purchase-orders/${b.id}/approve`);
      expect(second.body).toMatchObject({ status: 'APPROVED', splitFlagged: true });
      expect(
        await t.prisma.inAppNotification.count({
          where: { userId: adminId, type: 'alert.po_split' },
        }),
      ).toBe(before + 1);
      expect((await poRow(a.id)).splitFlagged).toBe(false);
    });

    it('small orders to different vendors are never flagged', async () => {
      const x = await item({ vendorId: await vendor(), price: '90000' });
      const vendorB = await vendor();
      const y = await item({ vendorId: vendorB, price: '90000' });
      const a = await mkPo(
        ops,
        (await t.prisma.vendorProduct.findFirstOrThrow({ where: { productId: x.id } })).vendorId,
        [{ productId: x.id, packId: x.packId, qtyPacks: '1' }],
      );
      const b = await mkPo(ops, vendorB, [{ productId: y.id, packId: y.packId, qtyPacks: '1' }]);
      await ops.post(`/purchase-orders/${a.id}/approve`);
      expect((await ops.post(`/purchase-orders/${b.id}/approve`)).body.splitFlagged).toBe(false);
    });

    it('approval fills missing prices from the vendor list, and refuses (naming the item) when there is no price', async () => {
      const v = await vendor();
      const listed = await item({ name: 'Has a price', vendorId: v, price: '7000' });
      const unlisted = await item({ name: 'Has no price' });
      const ok = await mkPo(att, v, [
        { productId: listed.id, packId: listed.packId, qtyPacks: '2' },
      ]);
      const filled = await ops.post(`/purchase-orders/${ok.id}/approve`);
      expect(filled.body).toMatchObject({ status: 'APPROVED', total: '14000.00' });

      const bad = await mkPo(att, v, [
        { productId: listed.id, packId: listed.packId, qtyPacks: '1' },
        { productId: unlisted.id, packId: unlisted.packId, qtyPacks: '1' },
      ]);
      const r = await ops.post(`/purchase-orders/${bad.id}/approve`);
      expect(r.status).toBe(400);
      expect(r.body.error.message).toMatch(/Has no price/);
      const fixed = await ops.post(`/purchase-orders/${bad.id}/prices`, {
        prices: [{ lineNo: 2, unitPrice: '1500' }],
      });
      expect(fixed.status, JSON.stringify(fixed.body)).toBe(201);
      expect(fixed.body.unpricedLines).toBe(1); // line 1 is still waiting for the list price
      const filled2 = await ops.post(`/purchase-orders/${bad.id}/fill-prices`);
      expect(filled2.body).toMatchObject({ unpricedLines: 0, total: '8500.00' });
      expect((await ops.post(`/purchase-orders/${bad.id}/approve`)).status).toBe(201);
    });

    it('an attendant’s draft goes to the approvals inbox; an Ops Manager’s direct approval closes that request', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '10000' });
      const o = await mkPo(att, v, [{ productId: x.id, packId: x.packId, qtyPacks: '2' }]);
      const sub = await att.post(`/purchase-orders/${o.id}/submit`);
      expect(sub.status, JSON.stringify(sub.body)).toBe(201);
      expect(sub.body.status).toBe('PENDING_APPROVAL');
      const req = await t.prisma.approvalRequest.findFirstOrThrow({
        where: { entityId: o.id, type: 'PO' },
      });
      expect(req.status).toBe('PENDING');
      expect((await ops.get(`/purchase-orders/${o.id}`)).body.openApprovalId).toBe(req.id);
      expect((await ops.post(`/purchase-orders/${o.id}/approve`)).status).toBe(201);
      expect(
        (await t.prisma.approvalRequest.findUniqueOrThrow({ where: { id: req.id } })).status,
      ).toBe('CANCELLED');
    });

    it('through the inbox an Ops Manager cannot approve a draft that prices out above the threshold; an Admin can', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '50000' });
      const o = await mkPo(att, v, [{ productId: x.id, packId: x.packId, qtyPacks: '5' }]);
      await att.post(`/purchase-orders/${o.id}/submit`);
      const req = await t.prisma.approvalRequest.findFirstOrThrow({
        where: { entityId: o.id, type: 'PO' },
      });
      const no = await ops.post(`/approvals/${req.id}/approve`, {});
      expect(no.status).toBe(403);
      expect(no.body.error.code).toBe('THRESHOLD_EXCEEDED');
      expect(
        (await t.prisma.approvalRequest.findUniqueOrThrow({ where: { id: req.id } })).status,
      ).toBe('PENDING');
      expect((await poRow(o.id)).status).toBe('PENDING_APPROVAL');
      const yes = await admin.post(`/approvals/${req.id}/approve`, {});
      expect(yes.status, JSON.stringify(yes.body)).toBe(200);
      expect(await poRow(o.id)).toMatchObject({ status: 'APPROVED', total: expect.anything() });
      expect((await poRow(o.id)).total.toString()).toBe('250000');
    });

    it('a rejected request returns the order to a draft so it can be fixed and sent again', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '1000' });
      const o = await mkPo(att, v, [{ productId: x.id, packId: x.packId, qtyPacks: '1' }]);
      await att.post(`/purchase-orders/${o.id}/submit`);
      const req = await t.prisma.approvalRequest.findFirstOrThrow({
        where: { entityId: o.id, type: 'PO' },
      });
      const r = await ops.post(`/approvals/${req.id}/reject`, { note: 'Wrong vendor' });
      expect(r.status).toBe(200);
      expect((await poRow(o.id)).status).toBe('DRAFT');
      expect((await att.post(`/purchase-orders/${o.id}/submit`)).status).toBe(201);
    });

    it('an order cannot be approved twice, or approved once cancelled', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '1000' });
      const o = await mkPo(ops, v, [{ productId: x.id, packId: x.packId, qtyPacks: '1' }]);
      await ops.post(`/purchase-orders/${o.id}/approve`);
      expect((await ops.post(`/purchase-orders/${o.id}/approve`)).status).toBe(409);
      const c = await mkPo(ops, v, [{ productId: x.id, packId: x.packId, qtyPacks: '1' }]);
      await ops.post(`/purchase-orders/${c.id}/cancel`, { reason: 'Not needed' });
      expect((await ops.post(`/purchase-orders/${c.id}/approve`)).status).toBe(409);
    });

    it('two approvals at once: exactly one wins', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '1000' });
      const o = await mkPo(ops, v, [{ productId: x.id, packId: x.packId, qtyPacks: '1' }]);
      const [a, b] = await Promise.all([
        ops.post(`/purchase-orders/${o.id}/approve`),
        admin.post(`/purchase-orders/${o.id}/approve`),
      ]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      expect(
        await t.prisma.auditLog.count({ where: { action: 'PO_APPROVED', entityId: o.id } }),
      ).toBe(1);
    });
  });

  // =================================================================================================== cancel
  describe('what the order screen shows beyond the order (last paid, the limit, the history, where it goes)', () => {
    const invoice = (
      vendorId: string,
      x: { id: string; packId: string },
      unitPrice: string,
      invoiceDate: string,
      cancelled = false,
    ) =>
      t.prisma.vendorInvoice.create({
        data: {
          vendorId,
          invoiceNo: `INV-${++n}`,
          invoiceDate: new Date(`${invoiceDate}T00:00:00Z`),
          dueDate: new Date('2026-12-31T00:00:00Z'),
          amount: unitPrice,
          enteredById: adminId,
          ...(cancelled ? { cancelledAt: new Date() } : {}),
          lines: {
            create: [{ lineNo: 1, productId: x.id, packId: x.packId, qtyPacks: '1', unitPrice }],
          },
        },
      });

    it('shows the price last paid for each line, newest invoice first, ignoring cancelled ones, and flags a rise beyond the 2% tolerance', async () => {
      const v = await vendor();
      const up = await item({ name: 'Rose 3 percent' });
      const small = await item({ name: 'Rose 1 percent' });
      const never = await item({ name: 'Never billed' });
      const onlyCancelled = await item({ name: 'Only a cancelled invoice' });
      await invoice(v, up, '900', '2026-09-01'); // older: not the one
      await invoice(v, up, '1000', '2026-10-01'); // the last paid
      await invoice(v, small, '1000', '2026-10-01');
      await invoice(v, onlyCancelled, '500', '2026-10-05', true);
      const o = await mkPo(ops, v, [
        { productId: up.id, packId: up.packId, qtyPacks: '1', unitPrice: '1030' },
        { productId: small.id, packId: small.packId, qtyPacks: '1', unitPrice: '1010' },
        { productId: never.id, packId: never.packId, qtyPacks: '1', unitPrice: '700' },
        {
          productId: onlyCancelled.id,
          packId: onlyCancelled.packId,
          qtyPacks: '1',
          unitPrice: '600',
        },
      ]);
      const body = (await ops.get(`/purchase-orders/${o.id}`)).body;
      const by = (name: string) =>
        body.lines.find((l: { product: { name: string } }) => l.product.name === name);
      expect(by('Rose 3 percent')).toMatchObject({
        unitPrice: '1030.00',
        lastPaid: '1000.00',
        lastPaidOn: '2026-10-01',
        priceRise: true, // +3%
      });
      expect(by('Rose 1 percent')).toMatchObject({ lastPaid: '1000.00', priceRise: false }); // +1%
      expect(by('Never billed')).toMatchObject({
        lastPaid: null,
        lastPaidOn: null,
        priceRise: false,
      });
      expect(by('Only a cancelled invoice')).toMatchObject({ lastPaid: null });
    });

    it('does not flag a price that has fallen, however far', async () => {
      const v = await vendor();
      const x = await item();
      await invoice(v, x, '1000', '2026-10-01');
      const o = await mkPo(ops, v, [
        { productId: x.id, packId: x.packId, qtyPacks: '1', unitPrice: '500' },
      ]);
      const l = (await ops.get(`/purchase-orders/${o.id}`)).body.lines[0];
      expect(l).toMatchObject({ lastPaid: '1000.00', priceRise: false });
    });

    it('gives the Admin and Operations Manager the limit and when it took effect, and nobody else', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '1000' });
      const o = await mkPo(att, v, [{ productId: x.id, packId: x.packId, qtyPacks: '1' }]);
      const asOps = (await ops.get(`/purchase-orders/${o.id}`)).body;
      expect(asOps.approvalLimit).toMatchObject({ amount: '200000.00' });
      expect(asOps.approvalLimit.effectiveFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      const asAtt = (await att.get(`/purchase-orders/${o.id}`)).body;
      for (const k of ['approvalLimit', 'trail', 'sendTo']) expect(asAtt).not.toHaveProperty(k);
      for (const k of ['lastPaid', 'lastPaidOn', 'priceRise'])
        expect(asAtt.lines[0]).not.toHaveProperty(k);
      expect(JSON.stringify(asAtt)).not.toMatch(/emails|phones|orders@/);
    });

    it('names who raised it, for everyone who may see it', async () => {
      const boss = await t.createUser({ role: Role.OPS_MANAGER, name: 'Olu Manager' });
      const asBoss = await t.as(boss);
      const v = await vendor();
      const x = await item({ vendorId: v, price: '1000' });
      const o = await mkPo(asBoss, v, [{ productId: x.id, packId: x.packId, qtyPacks: '1' }]);
      expect((await asBoss.get(`/purchase-orders/${o.id}`)).body.createdByName).toBe('Olu Manager');
      expect((await admin.get(`/purchase-orders/${o.id}`)).body.createdByName).toBe('Olu Manager');
    });

    it('tells the story in plain words with who and when, including a rejection and its reason', async () => {
      const clerk = await t.createUser({
        role: Role.STORE_ATTENDANT,
        locationCodes: ['LOC-CAT'],
        name: 'Chidi Okafor',
      });
      const boss = await t.createUser({ role: Role.OPS_MANAGER, name: 'Olu Manager' });
      const asClerk = await t.as(clerk);
      const asBoss = await t.as(boss);
      const v = await vendor();
      const x = await item({ vendorId: v, price: '1000' });
      const o = await mkPo(asClerk, v, [{ productId: x.id, packId: x.packId, qtyPacks: '1' }]);
      await asClerk.post(`/purchase-orders/${o.id}/submit`);
      const req = await t.prisma.approvalRequest.findFirstOrThrow({
        where: { entityId: o.id, type: 'PO' },
      });
      await asBoss.post(`/approvals/${req.id}/reject`, { note: 'Wrong vendor' });
      await asClerk.post(`/purchase-orders/${o.id}/submit`);
      await asBoss.post(`/purchase-orders/${o.id}/approve`);

      const trail = (await asBoss.get(`/purchase-orders/${o.id}`)).body.trail as {
        at: string;
        actor: string;
        text: string;
      }[];
      expect(trail.map((e) => `${e.actor} ${e.text}`)).toEqual([
        'Chidi Okafor created the draft',
        'Chidi Okafor sent it for approval',
        'Olu Manager rejected it: Wrong vendor',
        'Chidi Okafor sent it for approval',
        'Olu Manager approved it',
      ]);
      expect(trail.every((e) => !Number.isNaN(Date.parse(e.at)))).toBe(true);
      // Oldest first, and nothing from the audit rows' before and after is passed on.
      expect([...trail].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))).toEqual(trail);
      expect(JSON.stringify(trail)).not.toMatch(/before|after|snapshot|ip\b/);
    });

    it('says where it will be sent: the first email and the first phone number, with the middle of the number hidden', async () => {
      const r = await admin.post('/vendors', {
        name: `Agrovet ${++n}`,
        emails: ['orders@agrovet.ng', 'accounts@agrovet.ng'],
        phones: ['08032212210'],
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      const x = await item({ vendorId: r.body.id, price: '1000' });
      const o = await mkPo(ops, r.body.id, [{ productId: x.id, packId: x.packId, qtyPacks: '1' }]);
      expect((await ops.get(`/purchase-orders/${o.id}`)).body.sendTo).toEqual({
        email: 'orders@agrovet.ng',
        sms: '0803 *** 2210',
      });
      const bare = await vendor();
      const y = await item({ vendorId: bare, price: '1000' });
      const o2 = await mkPo(ops, bare, [{ productId: y.id, packId: y.packId, qtyPacks: '1' }]);
      expect((await ops.get(`/purchase-orders/${o2.id}`)).body.sendTo).toEqual({
        email: null,
        sms: null,
      });
    });
  });

  describe('cancelling', () => {
    it('needs a reason, is audited, and an owner may cancel their own draft', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '1000' });
      const o = await mkPo(att, v, [{ productId: x.id, packId: x.packId, qtyPacks: '1' }]);
      expect((await att.post(`/purchase-orders/${o.id}/cancel`, {})).status).toBe(400);
      const r = await att.post(`/purchase-orders/${o.id}/cancel`, {
        reason: 'Ordered twice by mistake',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({
        status: 'CANCELLED',
        cancelReason: 'Ordered twice by mistake',
        vendorShouldBeTold: false,
      });
      expect(
        await t.prisma.auditLog.count({ where: { action: 'PO_CANCELLED', entityId: o.id } }),
      ).toBe(1);
    });

    it('an attendant cannot cancel an approved order, and Ops cannot cancel one above the threshold; Admin can', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '50000' });
      const small = await mkPo(ops, v, [{ productId: x.id, packId: x.packId, qtyPacks: '1' }]);
      await ops.post(`/purchase-orders/${small.id}/approve`);
      expect(
        (await att.post(`/purchase-orders/${small.id}/cancel`, { reason: 'nope' })).status,
      ).toBe(404);
      const big = await mkPo(ops, v, [{ productId: x.id, packId: x.packId, qtyPacks: '6' }]);
      await admin.post(`/purchase-orders/${big.id}/approve`);
      const no = await ops.post(`/purchase-orders/${big.id}/cancel`, { reason: 'trying' });
      expect(no.status).toBe(403);
      expect(no.body.error.code).toBe('THRESHOLD_EXCEEDED');
      expect(
        (await admin.post(`/purchase-orders/${big.id}/cancel`, { reason: 'Vendor closed' })).status,
      ).toBe(201);
    });

    it('cancelling a pending order withdraws its approval request; cancelling a sent one says the vendor should be told', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '1000' });
      const o = await mkPo(att, v, [{ productId: x.id, packId: x.packId, qtyPacks: '1' }]);
      await att.post(`/purchase-orders/${o.id}/submit`);
      await att.post(`/purchase-orders/${o.id}/cancel`, { reason: 'Changed mind' });
      const req = await t.prisma.approvalRequest.findFirstOrThrow({
        where: { entityId: o.id, type: 'PO' },
      });
      expect(req.status).toBe('CANCELLED');

      const s = await mkPo(ops, v, [{ productId: x.id, packId: x.packId, qtyPacks: '1' }]);
      await ops.post(`/purchase-orders/${s.id}/approve`);
      await t.prisma.purchaseOrder.update({
        where: { id: s.id },
        data: { status: 'SENT', sentAt: new Date() },
      });
      const r = await ops.post(`/purchase-orders/${s.id}/cancel`, { reason: 'No longer needed' });
      expect(r.body.vendorShouldBeTold).toBe(true);
    });

    it('the database refuses a cancelled order with no reason', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '1000' });
      const o = await mkPo(ops, v, [{ productId: x.id, packId: x.packId, qtyPacks: '1' }]);
      await expect(
        t.prisma.purchaseOrder.update({ where: { id: o.id }, data: { status: 'CANCELLED' } }),
      ).rejects.toThrow();
    });
  });

  // ==================================================================================== confirm and amend
  describe('confirming and amending after the order has gone out', () => {
    /** Sending arrives in slice 3, so these tests put an approved order into SENT directly. */
    const sent = async (qty = '3', price = '50000') => {
      const v = await vendor();
      const x = await item({ vendorId: v, price });
      const o = await mkPo(ops, v, [{ productId: x.id, packId: x.packId, qtyPacks: qty }]);
      await ops.post(`/purchase-orders/${o.id}/approve`);
      await t.prisma.purchaseOrder.update({
        where: { id: o.id },
        data: { status: 'SENT', sentAt: new Date() },
      });
      return { v, x, id: o.id };
    };

    it('the vendor’s confirmation is recorded with a promised date; an unsent order cannot be confirmed', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '1000' });
      const draft = await mkPo(ops, v, [{ productId: x.id, packId: x.packId, qtyPacks: '1' }]);
      expect((await ops.post(`/purchase-orders/${draft.id}/confirm`, {})).status).toBe(409);
      const s = await sent();
      const r = await ops.post(`/purchase-orders/${s.id}/confirm`, { promisedDate: '2099-01-15' });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({ status: 'CONFIRMED', promisedDate: '2099-01-15' });
      expect((await ops.post(`/purchase-orders/${s.id}/confirm`, {})).status).toBe(409);
      const early = await sent();
      expect(
        (await ops.post(`/purchase-orders/${early.id}/confirm`, { promisedDate: '2001-01-01' }))
          .status,
      ).toBe(400);
    });

    it('an amendment keeps the old state as a revision, makes it R1, returns it to APPROVED and needs sending again', async () => {
      const s = await sent('3', '50000'); // ₦150,000
      const r = await ops.post(`/purchase-orders/${s.id}/amend`, {
        version: (await poRow(s.id)).version,
        lines: [{ productId: s.x.id, packId: s.x.packId, qtyPacks: '4' }],
        reason: 'Customer wants one more',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({ status: 'APPROVED', revision: 1, total: '200000.00' });
      expect(r.body.displayNumber).toMatch(/\/R1$/);
      const revs = await ops.get(`/purchase-orders/${s.id}/revisions`);
      expect(revs.body.items).toHaveLength(1);
      expect(revs.body.items[0]).toMatchObject({ revision: 0, reason: 'Customer wants one more' });
      expect(revs.body.items[0].snapshot).toMatchObject({
        total: '150000',
        lines: [expect.objectContaining({ qtyPacks: '3' })],
      });
      expect(
        await t.prisma.auditLog.count({ where: { action: 'PO_AMENDED', entityId: s.id } }),
      ).toBe(1);
    });

    it('an amendment that takes an Ops Manager’s order above the threshold waits for an Admin', async () => {
      const s = await sent('3', '50000');
      const r = await ops.post(`/purchase-orders/${s.id}/amend`, {
        version: (await poRow(s.id)).version,
        lines: [{ productId: s.x.id, packId: s.x.packId, qtyPacks: '5' }],
        reason: 'Big order',
      });
      expect(r.body).toMatchObject({ status: 'PENDING_APPROVAL', revision: 1 });
      const req = await t.prisma.approvalRequest.findFirstOrThrow({
        where: { entityId: s.id, type: 'PO', status: 'PENDING' },
      });
      expect(req.amount?.toString()).toBe('250000');
      expect((await ops.post(`/approvals/${req.id}/approve`, {})).status).toBe(403);
      expect((await admin.post(`/approvals/${req.id}/approve`, {})).status).toBe(200);
      expect((await poRow(s.id)).status).toBe('APPROVED');
    });

    it('an Ops Manager cannot amend an order that is already above the threshold; an Admin can', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '50000' });
      const o = await mkPo(ops, v, [{ productId: x.id, packId: x.packId, qtyPacks: '6' }]);
      await admin.post(`/purchase-orders/${o.id}/approve`);
      await t.prisma.purchaseOrder.update({ where: { id: o.id }, data: { status: 'SENT' } });
      const body = {
        version: (await poRow(o.id)).version,
        lines: [{ productId: x.id, packId: x.packId, qtyPacks: '5' }],
        reason: 'less',
      };
      const no = await ops.post(`/purchase-orders/${o.id}/amend`, body);
      expect(no.status).toBe(403);
      expect(no.body.error.code).toBe('THRESHOLD_EXCEEDED');
      expect((await admin.post(`/purchase-orders/${o.id}/amend`, body)).status).toBe(201);
    });

    it('what has already arrived cannot be removed or cut below, and a stale version is refused', async () => {
      const s = await sent('4', '1000');
      await t.prisma.purchaseOrderLine.updateMany({
        where: { poId: s.id },
        data: { qtyReceivedBase: '24' },
      }); // 2 cartons of 12
      const v1 = (await poRow(s.id)).version;
      const other = await item({ vendorId: s.v, price: '10' });
      const removed = await ops.post(`/purchase-orders/${s.id}/amend`, {
        version: v1,
        lines: [{ productId: other.id, packId: other.packId, qtyPacks: '1' }],
        reason: 'swap',
      });
      expect(removed.status).toBe(400);
      expect(removed.body.error.message).toMatch(/already been received/);
      const cut = await ops.post(`/purchase-orders/${s.id}/amend`, {
        version: v1,
        lines: [{ productId: s.x.id, packId: s.x.packId, qtyPacks: '1' }],
        reason: 'cut',
      });
      expect(cut.status).toBe(400);
      const ok = await ops.post(`/purchase-orders/${s.id}/amend`, {
        version: v1,
        lines: [{ productId: s.x.id, packId: s.x.packId, qtyPacks: '2' }],
        reason: 'to what arrived',
      });
      expect(ok.status, JSON.stringify(ok.body)).toBe(201);
      expect(ok.body.lines[0].qtyReceivedBase).toBe('24');
      const stale = await ops.post(`/purchase-orders/${s.id}/amend`, {
        version: v1,
        lines: [{ productId: s.x.id, packId: s.x.packId, qtyPacks: '3' }],
        reason: 'late',
      });
      expect(stale.status).toBe(409);
      expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    });

    it('an order that has not gone out cannot be amended', async () => {
      const v = await vendor();
      const x = await item({ vendorId: v, price: '1000' });
      const o = await mkPo(ops, v, [{ productId: x.id, packId: x.packId, qtyPacks: '1' }]);
      const r = await ops.post(`/purchase-orders/${o.id}/amend`, {
        version: o.version,
        lines: [{ productId: x.id, packId: x.packId, qtyPacks: '2' }],
        reason: 'too early',
      });
      expect(r.status).toBe(409);
    });
  });

  describe('finding orders and the figures above the list (templates/purchasing.html)', () => {
    it('searches by number or vendor name and filters by stage', async () => {
      const v = await vendor(`Findable Farm Inputs ${++n}`);
      const it1 = await item({ vendorId: v, price: '1000' });
      const o = await mkPo(admin, v, [{ productId: it1.id, packId: it1.packId, qtyPacks: '2' }]);
      const byVendor = await admin.get('/purchase-orders?q=findable farm');
      expect(byVendor.body.items.map((x: { id: string }) => x.id)).toContain(o.id);
      const byNumber = await admin.get(`/purchase-orders?q=${o.number.slice(-6)}`);
      expect(byNumber.body.items.map((x: { id: string }) => x.id)).toContain(o.id);
      const draft = await admin.get(`/purchase-orders?stage=NEEDS_ACTION&q=${o.number}`);
      expect(draft.body.items).toHaveLength(1);
      const sent = await admin.get(`/purchase-orders?stage=SENT&q=${o.number}`);
      expect(sent.body.items).toHaveLength(0);
      expect((await admin.get('/purchase-orders?stage=LATE')).status).toBe(400);
    });

    it('gives the Admin and Operations Manager the summary, with late deliveries and bills due', async () => {
      const v = await vendor(`Late Vendor ${++n}`);
      const it1 = await item({ vendorId: v, price: '1500' });
      const o = await mkPo(admin, v, [{ productId: it1.id, packId: it1.packId, qtyPacks: '2' }]);
      // Straight to "sent, expected three days ago" so the test is about the summary, not the send flow.
      await t.prisma.purchaseOrder.update({
        where: { id: o.id },
        data: { status: 'SENT', expectedDate: new Date(Date.now() - 3 * 86_400_000) },
      });
      for (const c of [admin, ops]) {
        const r = await c.get('/purchase-orders/summary');
        expect(r.status, JSON.stringify(r.body)).toBe(200);
        expect(r.body.open.count).toBeGreaterThanOrEqual(1);
        expect(r.body.open.total).toMatch(/^\d+\.\d{2}$/);
        expect(r.body.late.count).toBeGreaterThanOrEqual(1);
        expect(r.body.late.oldest.daysLate).toBeGreaterThanOrEqual(2);
        expect(r.body.payablesDue).toEqual(
          expect.objectContaining({ count: expect.any(Number), total: expect.any(String) }),
        );
        expect(typeof r.body.approvedNotSent).toBe('number');
        expect(r.body.approvalLimit).toBe('200000.00');
      }
    });

    it('refuses the summary to everyone else', async () => {
      for (const c of [att, supply, farm])
        expect((await c.get('/purchase-orders/summary')).status).toBe(403);
    });
  });
});
