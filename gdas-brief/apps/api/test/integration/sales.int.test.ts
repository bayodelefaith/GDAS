import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addBusinessDays, businessDate, Role } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkBatch, mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
const key = () => `idem-${randomBytes(8).toString('hex')}`;

/**
 * Sale lifecycle (Phase 2, slice 2). Nothing in this file closes a shift, so the store day stays open for every test;
 * shift closing and day close live in shifts.int.test.ts.
 */
describe('sales: cart, approvals, completion', () => {
  let t: TestApp;
  let inv: InventoryService;
  let admin: Client;
  let ops: Client;
  let opsUser: { email: string };
  let adminUser: { email: string };
  let attUser: Awaited<ReturnType<TestApp['createUser']>>;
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
    cat = await locationId(t, 'LOC-CAT');
    const a = await t.createUser({ role: Role.ADMIN, pin: '1357' });
    adminId = a.id;
    adminUser = a;
    admin = await t.as(a);
    const o = await t.createUser({ role: Role.OPS_MANAGER, pin: '2580' });
    opsUser = o;
    ops = await t.as(o);
    attUser = await t.createUser({
      role: Role.STORE_ATTENDANT,
      locationCodes: ['LOC-CAT'],
      pin: '4321',
    });
    att = await t.as(attUser);
    att2 = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    attOda = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] }),
    );
    supply = await t.as(
      await t.createUser({ role: Role.SUPPLY_OFFICER, locationCodes: ['LOC-SUP-HOLD'] }),
    );
    for (const c of [att, att2, ops, admin]) {
      const r = await c.post('/shifts/open', { locationId: cat, openingFloat: '10000' });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
    }
    expect(
      (
        await attOda.post('/shifts/open', {
          locationId: await locationId(t, 'LOC-ODA'),
          openingFloat: '0',
        })
      ).status,
    ).toBe(201);
  });
  afterAll(async () => {
    await t?.close();
  });

  // ---- fixtures ----------------------------------------------------------------------------------------------
  const price = (
    productId: string,
    sellingPrice: string,
    packId: string | null = null,
    at = '2026-01-01T00:00:00Z',
  ) =>
    t.prisma.productPrice.create({
      data: { productId, packId, sellingPrice, effectiveFrom: new Date(at), setById: adminId },
    });
  const stock = (productId: string, qty: string, cost: string, batchId?: string) =>
    t.prisma.$transaction((tx) =>
      inv.post(tx, {
        type: 'OPENING',
        productId,
        locationId: cat,
        batchId,
        qty,
        unitCost: cost,
        refType: 'T',
        refId: 'seed',
        createdById: adminId,
      }),
    );
  const onHand = async (productId: string) =>
    (
      await t.prisma.stockBalance.findUnique({
        where: { productId_locationId: { productId, locationId: cat } },
      })
    )?.qtyOnHand.toString() ?? '0';
  const mk = async (
    o: {
      name?: string;
      qty?: string;
      cost?: string;
      price?: string;
      restricted?: boolean;
      decimal?: boolean;
      uom?: string;
      type?: 'INPUT' | 'PRODUCE' | 'SERVICE';
    } = {},
  ) => {
    const p = await mkProduct(t, {
      name: o.name,
      allowDecimalQty: o.decimal,
      baseUom: o.uom,
      type: o.type,
    });
    if (o.restricted)
      await t.prisma.product.update({ where: { id: p.id }, data: { isRestricted: true } });
    if (o.price) await price(p.id, o.price);
    if (o.qty) await stock(p.id, o.qty, o.cost ?? '100');
    return p;
  };
  const sale = async (c: Client = att, customerId?: string) => {
    const r = await c.post('/sales', { locationId: cat, ...(customerId ? { customerId } : {}) });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  };
  const lines = (c: Client, id: string, ls: object[], billDiscount?: object) =>
    c.put(`/sales/${id}/lines`, { lines: ls, ...(billDiscount ? { billDiscount } : {}) });
  const complete = (c: Client, id: string, payments: object[], k = key()) =>
    c.post(`/sales/${id}/complete`, { payments }).set('Idempotency-Key', k);
  const customer = async (over: Record<string, unknown> = {}) => {
    const r = await att.post('/customers', {
      name: `Cust ${++phoneSeq}`,
      phone: `0805${String(10_000_000 + phoneSeq).slice(1)}`,
      ...over,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  };
  const movements = (saleId: string) =>
    t.prisma.stockMovement.findMany({ where: { refType: 'Sale', refId: saleId } });

  describe('the cart', () => {
    it('needs an open shift; creates a HELD sale and prices lines at the current price', async () => {
      const noShift = await supply.post('/sales', { locationId: cat });
      expect([403, 409]).toContain(noShift.status);
      const p = await mk({ qty: '50', price: '1000' });
      const id = await sale();
      const r = await lines(att, id, [{ productId: p.id, qty: '3' }]);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({
        status: 'HELD',
        subtotal: '3000',
        discountTotal: '0',
        total: '3000',
      });
      expect(r.body.lines[0]).toMatchObject({
        qty: '3',
        qtyBase: '3',
        unitPrice: '1000',
        lineTotal: '3000',
      });
      expect(await onHand(p.id)).toBe('50'); // nothing is reserved while held
    });

    it('sells in packs (qty in packs, stock in base units) at the pack price', async () => {
      const p = await mk({ name: 'Maize seed', qty: '100', cost: '40', uom: 'KG', decimal: true });
      const pack = await t.prisma.productPack.create({
        data: {
          productId: p.id,
          name: '25 kg bag',
          uom: 'BAG',
          unitsPerPack: '25',
          isDefaultSale: true,
        },
      });
      await price(p.id, '2000', pack.id);
      const id = await sale();
      const r = await lines(att, id, [{ productId: p.id, qty: '2' }]); // no pack named: the default sale pack is used
      expect(r.body.lines[0]).toMatchObject({
        packName: '25 kg bag',
        qty: '2',
        qtyBase: '50',
        unitPrice: '2000',
        lineTotal: '4000',
      });
      expect((await complete(att, id, [{ method: 'CASH', amount: '4000' }])).status).toBe(201);
      expect(await onHand(p.id)).toBe('50');
    });

    it('weighs produce by the kilo and rounds the line to 2 dp', async () => {
      const p = await mk({
        name: 'Tomatoes',
        qty: '40',
        cost: '500',
        price: '850',
        uom: 'KG',
        decimal: true,
        type: 'PRODUCE',
      });
      const id = await sale();
      const r = await lines(att, id, [{ productId: p.id, qty: '2.345' }]);
      expect(r.body.total).toBe('1993.25');
      expect((await complete(att, id, [{ method: 'CASH', amount: '2000' }])).body.changeGiven).toBe(
        '6.75',
      );
      expect(await onHand(p.id)).toBe('37.655');
    });

    it('refuses fractions of an item that is counted in whole units, and an item with no price', async () => {
      const whole = await mk({ qty: '10', price: '100' });
      const noPrice = await mk({ qty: '10' });
      const id = await sale();
      expect((await lines(att, id, [{ productId: whole.id, qty: '1.5' }])).status).toBe(400);
      expect((await lines(att, id, [{ productId: noPrice.id, qty: '1' }])).status).toBe(400);
    });

    it('adds the same product twice into one line and keeps at most 200 lines', async () => {
      const p = await mk({ qty: '50', price: '100' });
      const id = await sale();
      const r = await lines(att, id, [
        { productId: p.id, qty: '2' },
        { productId: p.id, qty: '3' },
      ]);
      expect(r.body.lines).toHaveLength(1);
      expect(r.body.lines[0].qty).toBe('5');
      const many = Array.from({ length: 201 }, (_, i) => ({ productId: p.id + i, qty: '1' }));
      expect((await lines(att, id, many)).status).toBe(400);
    });

    it('splits a bill discount over the lines and keeps the totals exact', async () => {
      const p = await mk({ qty: '50', price: '100' });
      const q = await mk({ qty: '50', price: '100' });
      const r = await mk({ qty: '50', price: '100' });
      const id = await sale();
      const res = await lines(
        att,
        id,
        [
          { productId: p.id, qty: '1' },
          { productId: q.id, qty: '1' },
          { productId: r.id, qty: '1' },
        ],
        { kind: 'AMOUNT', value: '10' },
      );
      expect(res.body.lines.map((l: { discountAmount: string }) => l.discountAmount)).toEqual([
        '3.33',
        '3.33',
        '3.34',
      ]);
      expect(res.body).toMatchObject({ subtotal: '300', discountTotal: '10', total: '290' });
    });

    it('another cashier cannot edit or void my cart, but a manager can step in', async () => {
      const p = await mk({ qty: '5', price: '100' });
      const id = await sale(att);
      expect((await lines(att2, id, [{ productId: p.id, qty: '1' }])).status).toBe(403);
      expect((await att2.post(`/sales/${id}/void`, { reason: 'x' })).status).toBe(403);
      expect((await lines(ops, id, [{ productId: p.id, qty: '1' }])).status).toBe(200);
      expect((await attOda.get(`/sales/${id}`)).status).toBe(403); // another store
    });

    it("lists my held carts; a manager sees everyone's", async () => {
      const id = await sale(att);
      const mine = (await att.get('/sales/held')).body.items.map((s: { id: string }) => s.id);
      expect(mine).toContain(id);
      expect(
        (await att2.get('/sales/held')).body.items.map((s: { id: string }) => s.id),
      ).not.toContain(id);
      expect((await ops.get('/sales/held')).body.items.map((s: { id: string }) => s.id)).toContain(
        id,
      );
    });

    it('only roles that sell can use sales', async () => {
      expect((await supply.get('/sales')).status).toBe(403);
    });
  });

  describe('completing a sale', () => {
    it('cash with change: stock falls, a receipt number is issued, cost is kept but hidden from attendants', async () => {
      const p = await mk({ qty: '20', cost: '600', price: '1075' });
      const id = await sale();
      await lines(att, id, [{ productId: p.id, qty: '4' }]);
      const res = await complete(att, id, [{ method: 'CASH', amount: '5000' }]);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body).toMatchObject({
        status: 'COMPLETED',
        total: '4300',
        paidNow: '4300',
        creditAmount: '0',
        changeGiven: '700',
      });
      expect(res.body.number).toMatch(/^CAT-R-\d{4}-\d{6}$/);
      expect(res.body.payments).toHaveLength(1);
      expect(res.body.payments[0]).toMatchObject({ method: 'CASH', amount: '4300' }); // change is not stored as payment
      expect(await onHand(p.id)).toBe('16');
      const m = await movements(id);
      expect(m).toHaveLength(1);
      expect(m[0]!.type).toBe('SALE');
      // the attendant never receives cost; the manager does
      expect(JSON.stringify(res.body)).not.toMatch(/unitCost|lineCost|avgCost/);
      const asOps = (await ops.get(`/sales/${id}`)).body;
      expect(asOps.lines[0]).toMatchObject({ unitCost: '600', lineCost: '2400' });
    });

    it('split payment: transfer exact, cash covers the rest', async () => {
      const p = await mk({ qty: '10', price: '2500' });
      const id = await sale();
      await lines(att, id, [{ productId: p.id, qty: '4' }]); // 10,000
      expect(
        (
          await complete(att, id, [
            { method: 'TRANSFER', amount: '6000' },
            { method: 'CASH', amount: '5000' },
          ])
        ).status,
      ).toBe(400); // no reference
      const res = await complete(att, id, [
        { method: 'TRANSFER', amount: '6000', reference: 'TRF-77' },
        { method: 'CASH', amount: '5000' },
      ]);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.changeGiven).toBe('1000');
      expect(
        res.body.payments.map((x: { method: string; amount: string }) => [x.method, x.amount]),
      ).toEqual([
        ['TRANSFER', '6000'],
        ['CASH', '4000'],
      ]);
    });

    it('refuses short payment, overpaying by card, an empty cart and a zero-value sale', async () => {
      const p = await mk({ qty: '10', price: '1000' });
      const free = await mk({ qty: '10', price: '1000' });
      const id = await sale();
      expect((await complete(att, id, [{ method: 'CASH', amount: '10' }])).status).toBe(400); // empty cart
      await lines(att, id, [{ productId: p.id, qty: '1' }]);
      expect((await complete(att, id, [{ method: 'CASH', amount: '999.99' }])).status).toBe(400);
      expect((await complete(att, id, [{ method: 'CARD', amount: '1000.01' }])).status).toBe(400);
      expect(await onHand(p.id)).toBe('10');
      const id2 = await sale();
      await lines(att, id2, [
        { productId: free.id, qty: '1', discount: { kind: 'PCT', value: '100' } },
      ]);
      expect((await complete(att, id2, [{ method: 'CASH', amount: '1' }])).status).toBe(400);
    });

    it('takes batch stock first-expiry-first-out and records which batches were used', async () => {
      const p = await mkProduct(t, { kind: 'FEED', tracksBatch: true, name: 'Layer feed' });
      await price(p.id, '300');
      const early = await mkBatch(t, p.id, 'EARLY', { expiry: '2030-01-01' });
      const late = await mkBatch(t, p.id, 'LATE', { expiry: '2031-01-01' });
      await stock(p.id, '6', '100', late.id);
      await stock(p.id, '4', '100', early.id);
      const id = await sale();
      await lines(att, id, [{ productId: p.id, qty: '5' }]);
      expect((await complete(att, id, [{ method: 'CASH', amount: '1500' }])).status).toBe(201);
      const links = await t.prisma.saleLineBatch.findMany({
        where: { saleLine: { saleId: id } },
        include: { batch: true },
      });
      expect(Object.fromEntries(links.map((l) => [l.batch.batchNo, l.qtyBase.toString()]))).toEqual(
        { EARLY: '4', LATE: '1' },
      );
    });

    it('never sells an expired batch', async () => {
      const p = await mkProduct(t, { kind: 'FEED', tracksBatch: true });
      await price(p.id, '300');
      const old = await mkBatch(t, p.id, 'OLD', { expiry: '2020-01-01' });
      await stock(p.id, '10', '100', old.id);
      const id = await sale();
      await lines(att, id, [{ productId: p.id, qty: '1' }]);
      const res = await complete(att, id, [{ method: 'CASH', amount: '300' }]);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
    });

    it('refuses to put more in the cart than the store holds, as the item goes in', async () => {
      const p = await mk({ name: 'Two left', qty: '2', price: '100' });
      const id = await sale();
      const over = await lines(att, id, [{ productId: p.id, qty: '3' }]);
      expect(over.status).toBe(409);
      expect(over.body.error.code).toBe('INSUFFICIENT_STOCK');
      expect(over.body.error.message).toContain('Only 2');
      expect((await lines(att, id, [{ productId: p.id, qty: '2' }])).status).toBe(200);
      expect((await att.get(`/sales/${id}`)).body.lines[0].qty).toBe('2');
    });

    it('lists every short item and changes nothing when stock ran out after it went into the cart', async () => {
      const a = await mk({ name: 'Short A', qty: '1', price: '100' });
      const b = await mk({ name: 'Short B', qty: '2', price: '100' });
      const ok = await mk({ name: 'Plenty', qty: '10', price: '100' });
      const id = await sale();
      const cart = [
        { productId: a.id, qty: '1' },
        { productId: ok.id, qty: '1' },
        { productId: b.id, qty: '2' },
      ];
      expect((await lines(att, id, cart)).status).toBe(200);
      // Another till sells the same last units first.
      const other = await sale();
      expect((await lines(att, other, [cart[0]!, cart[2]!])).status).toBe(200);
      expect((await complete(att, other, [{ method: 'CASH', amount: '300' }])).status).toBe(201);
      const res = await complete(att, id, [{ method: 'CASH', amount: '1500' }]);
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
      expect(
        res.body.error.details.items.map((i: { productName: string }) => i.productName).sort(),
      ).toEqual(['Short A', 'Short B']);
      expect(await movements(id)).toHaveLength(0); // the line that had stock was rolled back too
      expect(await onHand(ok.id)).toBe('10');
      expect((await att.get(`/sales/${id}`)).body.status).toBe('HELD');
    });

    it('services are sold without stock', async () => {
      const svc = await mkProduct(t, { type: 'SERVICE', name: 'Soil test' });
      await price(svc.id, '5000');
      const id = await sale();
      await lines(att, id, [{ productId: svc.id, qty: '1' }]);
      expect((await complete(att, id, [{ method: 'CASH', amount: '5000' }])).status).toBe(201);
      expect(await movements(id)).toHaveLength(0);
    });

    it('a price that changed while the cart was held must be accepted before completing', async () => {
      const p = await mk({ qty: '10', price: '1000' });
      const id = await sale();
      await lines(att, id, [{ productId: p.id, qty: '2' }]);
      await price(p.id, '1200', null, new Date(Date.now() - 1000).toISOString());
      const view = (await att.get(`/sales/${id}`)).body;
      expect(view.priceChanges).toEqual([expect.objectContaining({ was: '1000', now: '1200' })]);
      const blocked = await complete(att, id, [{ method: 'CASH', amount: '2000' }]);
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.details.priceChanges).toHaveLength(1);
      const repriced = await att.post(`/sales/${id}/reprice`);
      expect(repriced.body.total).toBe('2400');
      expect(repriced.body.priceChanges).toEqual([]);
      expect((await complete(att, id, [{ method: 'CASH', amount: '2400' }])).status).toBe(201);
    });

    it('is idempotent: the same key twice gives the same sale and one set of movements; no key is refused', async () => {
      const p = await mk({ qty: '10', price: '500' });
      const id = await sale();
      await lines(att, id, [{ productId: p.id, qty: '2' }]);
      const k = key();
      const first = await complete(att, id, [{ method: 'CASH', amount: '1000' }], k);
      const again = await complete(att, id, [{ method: 'CASH', amount: '1000' }], k);
      expect(first.status).toBe(201);
      expect(again.body.number).toBe(first.body.number);
      expect(await movements(id)).toHaveLength(1);
      expect(await onHand(p.id)).toBe('8');
      const noKey = await att.post(`/sales/${id}/complete`, {
        payments: [{ method: 'CASH', amount: '1000' }],
      });
      expect(noKey.status).toBe(400);
      // a different key on an already completed sale returns the sale and still sells nothing more
      const other = await complete(att, id, [{ method: 'CASH', amount: '1000' }]);
      expect(other.body.number).toBe(first.body.number);
      expect(await movements(id)).toHaveLength(1);
    });

    it('three simultaneous completions of one cart sell it once', async () => {
      const p = await mk({ qty: '10', price: '500' });
      const id = await sale();
      await lines(att, id, [{ productId: p.id, qty: '2' }]);
      const res = await Promise.all(
        [1, 2, 3].map(() => complete(att, id, [{ method: 'CASH', amount: '1000' }])),
      );
      expect(res.every((r) => r.status === 201)).toBe(true);
      expect(new Set(res.map((r) => r.body.number)).size).toBe(1);
      expect(await movements(id)).toHaveLength(1);
      expect(await onHand(p.id)).toBe('8');
    });

    it('two cashiers racing for the last item: exactly one gets it, stock never goes negative', async () => {
      const p = await mk({ qty: '1', price: '700' });
      const a = await sale(att);
      const b = await sale(att2);
      await lines(att, a, [{ productId: p.id, qty: '1' }]);
      await lines(att2, b, [{ productId: p.id, qty: '1' }]);
      const [ra, rb] = await Promise.all([
        complete(att, a, [{ method: 'CASH', amount: '700' }]),
        complete(att2, b, [{ method: 'CASH', amount: '700' }]),
      ]);
      expect([ra.status, rb.status].sort()).toEqual([201, 409]);
      expect(await onHand(p.id)).toBe('0');
    });

    it('void works on a held cart only; a completed sale is corrected by a return', async () => {
      const p = await mk({ qty: '5', price: '100' });
      const held = await sale();
      await lines(att, held, [{ productId: p.id, qty: '1' }]);
      const v = await att.post(`/sales/${held}/void`, { reason: 'Customer left' });
      expect(v.body).toMatchObject({ status: 'VOIDED', voidReason: 'Customer left' });
      expect((await complete(att, held, [{ method: 'CASH', amount: '100' }])).status).toBe(409);
      const done = await sale();
      await lines(att, done, [{ productId: p.id, qty: '1' }]);
      await complete(att, done, [{ method: 'CASH', amount: '100' }]);
      expect((await att.post(`/sales/${done}/void`, { reason: 'x' })).status).toBe(409);
    });

    it('writes an audit row with the payments', async () => {
      const p = await mk({ qty: '5', price: '100' });
      const id = await sale();
      await lines(att, id, [{ productId: p.id, qty: '1' }]);
      await complete(att, id, [{ method: 'CASH', amount: '100' }]);
      const rows = await t.prisma.auditLog.findMany({
        where: { entityType: 'Sale', entityId: id },
        orderBy: { at: 'asc' },
      });
      expect(rows.map((r) => r.action)).toEqual(['SALE_CREATED', 'SALE_COMPLETED']);
    });
  });

  describe('discounts and approvals (docs/05 §8)', () => {
    it('up to 5% needs no approval; above it a manager must approve this exact cart', async () => {
      const p = await mk({ qty: '10', cost: '100', price: '1000' });
      const okId = await sale();
      await lines(att, okId, [
        { productId: p.id, qty: '1', discount: { kind: 'PCT', value: '5' } },
      ]);
      expect((await att.get(`/sales/${okId}`)).body.requirements.needsDiscountApproval).toBe(false);
      expect((await complete(att, okId, [{ method: 'CASH', amount: '950' }])).status).toBe(201);

      const id = await sale();
      await lines(att, id, [{ productId: p.id, qty: '1', discount: { kind: 'PCT', value: '6' } }]);
      expect((await att.get(`/sales/${id}`)).body.requirements.needsDiscountApproval).toBe(true);
      const blocked = await complete(att, id, [{ method: 'CASH', amount: '940' }]);
      expect(blocked.status).toBe(409);
      expect(blocked.body.error.code).toBe('APPROVAL_REQUIRED');

      // a wrong PIN approves nothing; the right manager PIN does
      expect(
        (
          await att.post(`/sales/${id}/approvals`, {
            type: 'DISCOUNT',
            approver: { identifier: opsUser.email, pin: '0000' },
          })
        ).status,
      ).toBeGreaterThanOrEqual(400);
      const approved = await att.post(`/sales/${id}/approvals`, {
        type: 'DISCOUNT',
        approver: { identifier: opsUser.email, pin: '2580' },
      });
      expect(approved.status, JSON.stringify(approved.body)).toBe(201);
      expect(approved.body.requirements.discountApproved).toBe(true);
      expect((await complete(att, id, [{ method: 'CASH', amount: '940' }])).status).toBe(201);
    });

    it('changing the cart after approval cancels it', async () => {
      const p = await mk({ qty: '10', cost: '100', price: '1000' });
      const id = await sale();
      await lines(att, id, [{ productId: p.id, qty: '1', discount: { kind: 'PCT', value: '10' } }]);
      await att.post(`/sales/${id}/approvals`, {
        type: 'DISCOUNT',
        approver: { identifier: opsUser.email, pin: '2580' },
      });
      // deeper discount after approval: the approval no longer applies
      const after = await lines(att, id, [
        { productId: p.id, qty: '1', discount: { kind: 'PCT', value: '40' } },
      ]);
      expect(after.body.requirements).toMatchObject({
        needsDiscountApproval: true,
        discountApproved: false,
      });
      expect((await complete(att, id, [{ method: 'CASH', amount: '600' }])).status).toBe(409);
    });

    it('an attendant cannot approve a discount, not even their own, with their own PIN', async () => {
      const p = await mk({ qty: '10', cost: '100', price: '1000' });
      const id = await sale();
      await lines(att, id, [{ productId: p.id, qty: '1', discount: { kind: 'PCT', value: '20' } }]);
      const self = await att.post(`/sales/${id}/approvals`, {
        type: 'DISCOUNT',
        approver: { identifier: attUser.email, pin: '4321' },
      });
      expect(self.status).toBeGreaterThanOrEqual(400);
      expect((await att.get(`/sales/${id}`)).body.requirements.discountApproved).toBe(false);
    });

    it('remote approval goes to the inbox and the manager decides there', async () => {
      const p = await mk({ qty: '10', cost: '100', price: '1000' });
      const id = await sale();
      await lines(att, id, [{ productId: p.id, qty: '1', discount: { kind: 'PCT', value: '10' } }]);
      const asked = await att.post(`/sales/${id}/approvals`, {
        type: 'DISCOUNT',
        requestRemote: true,
      });
      expect(asked.body.approvals[0]).toMatchObject({ type: 'DISCOUNT', status: 'PENDING' });
      const approvalId = asked.body.approvals[0].id as string;
      expect((await ops.post(`/approvals/${approvalId}/approve`, {})).status).toBeLessThan(300);
      expect((await complete(att, id, [{ method: 'CASH', amount: '900' }])).status).toBe(201);
    });

    it('selling below cost needs approval even with no discount, without telling the attendant the cost', async () => {
      const p = await mk({ qty: '10', cost: '1000', price: '800' });
      const id = await sale();
      const r = await lines(att, id, [{ productId: p.id, qty: '1' }]);
      expect(r.body.requirements.needsDiscountApproval).toBe(true);
      expect(r.body.lines[0].needsManagerApproval).toBe(true);
      expect(JSON.stringify(r.body)).not.toMatch(/unitCost|lineCost|avgCost/);
      expect((await complete(att, id, [{ method: 'CASH', amount: '800' }])).status).toBe(409);
      // a manager may sell below cost without approval
      const mid = await sale(ops);
      await lines(ops, mid, [{ productId: p.id, qty: '1' }]);
      expect((await complete(ops, mid, [{ method: 'CASH', amount: '800' }])).status).toBe(201);
    });

    it('restricted products need the Admin: an Ops Manager cannot approve, the Admin can', async () => {
      const p = await mk({ qty: '10', price: '9000', restricted: true });
      const id = await sale();
      await lines(att, id, [{ productId: p.id, qty: '1' }]);
      expect((await att.get(`/sales/${id}`)).body.requirements.needsRestrictedApproval).toBe(true);
      expect((await complete(att, id, [{ method: 'CASH', amount: '9000' }])).body.error.code).toBe(
        'APPROVAL_REQUIRED',
      );
      expect(
        (
          await att.post(`/sales/${id}/approvals`, {
            type: 'RESTRICTED_PRODUCT',
            approver: { identifier: opsUser.email, pin: '2580' },
          })
        ).status,
      ).toBeGreaterThanOrEqual(400);
      const ok = await att.post(`/sales/${id}/approvals`, {
        type: 'RESTRICTED_PRODUCT',
        approver: { identifier: adminUser.email, pin: '1357' },
      });
      expect(ok.status, JSON.stringify(ok.body)).toBe(201);
      expect((await complete(att, id, [{ method: 'CASH', amount: '9000' }])).status).toBe(201);
    });
  });

  describe('credit sales (docs/05 §9)', () => {
    it('a cash-only customer cannot use credit', async () => {
      const p = await mk({ qty: '10', price: '1000' });
      const c = await customer();
      const id = await sale(att, c);
      await lines(att, id, [{ productId: p.id, qty: '1' }]);
      const res = await complete(att, id, [{ method: 'CREDIT', amount: '1000' }]);
      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({
        code: 'CREDIT_LIMIT_EXCEEDED',
        details: { reason: 'NOT_APPROVED' },
      });
      expect(await onHand(p.id)).toBe('10');
    });

    it('credit needs a customer on the sale', async () => {
      const p = await mk({ qty: '10', price: '1000' });
      const id = await sale();
      await lines(att, id, [{ productId: p.id, qty: '1' }]);
      expect((await complete(att, id, [{ method: 'CREDIT', amount: '1000' }])).status).toBe(400);
    });

    it('an approved customer within the limit gets an invoice due in 30 days; over the limit is blocked', async () => {
      const p = await mk({ qty: '50', price: '10000' });
      const c = await customer();
      expect(
        (await admin.post(`/customers/${c}/credit/approve`, { creditLimit: '200000' })).status,
      ).toBe(201);
      const id = await sale(att, c);
      await lines(att, id, [{ productId: p.id, qty: '5' }]); // 50,000
      const res = await complete(att, id, [
        { method: 'CASH', amount: '10000' },
        { method: 'CREDIT', amount: '40000' },
      ]);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body).toMatchObject({ paidNow: '10000', creditAmount: '40000' });
      const inv = await t.prisma.invoice.findFirstOrThrow({ where: { saleId: id } });
      expect(inv).toMatchObject({ source: 'STORE_CREDIT_SALE', customerId: c });
      expect(inv.amount.toString()).toBe('40000');
      expect(inv.dueDate.toISOString().slice(0, 10)).toBe(addBusinessDays(businessDate(), 30));
      expect((await att.get(`/customers/${c}`)).body).toMatchObject({
        outstanding: '40000.00',
        availableCredit: '160000.00',
      });

      // C1-style: 160,000 left, a 170,000 credit sale is blocked and says how much is available
      const big = await mk({ qty: '50', price: '170000' });
      const id2 = await sale(att, c);
      await lines(att, id2, [{ productId: big.id, qty: '1' }]);
      const blocked = await complete(att, id2, [{ method: 'CREDIT', amount: '170000' }]);
      expect(blocked.body.error).toMatchObject({
        code: 'CREDIT_LIMIT_EXCEEDED',
        details: { reason: 'OVER_LIMIT', available: '160000.00', amountOver: '10000.00' },
      });
      expect(await onHand(big.id)).toBe('50');
    });

    it('the Admin can approve a one-off exception over the limit', async () => {
      const p = await mk({ qty: '10', price: '60000' });
      const c = await customer();
      await admin.post(`/customers/${c}/credit/approve`, { creditLimit: '50000' });
      const id = await sale(att, c);
      await lines(att, id, [{ productId: p.id, qty: '1' }]);
      expect(
        (
          await att.post(`/sales/${id}/approvals`, {
            type: 'CREDIT_EXCEPTION',
            requestRemote: true,
          })
        ).status,
      ).toBe(400); // amount required
      const asked = await att.post(`/sales/${id}/approvals`, {
        type: 'CREDIT_EXCEPTION',
        creditAmount: '60000',
        approver: { identifier: adminUser.email, pin: '1357' },
      });
      expect(asked.status, JSON.stringify(asked.body)).toBe(201);
      const res = await complete(att, id, [{ method: 'CREDIT', amount: '60000' }]);
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      const ex = await t.prisma.creditException.findFirstOrThrow({ where: { saleId: id } });
      expect(ex.amountOverLimit.toString()).toBe('10000');
    });

    it('an Ops Manager cannot approve a credit exception, and paused customers get none', async () => {
      const p = await mk({ qty: '10', price: '60000' });
      const c = await customer();
      await admin.post(`/customers/${c}/credit/approve`, { creditLimit: '50000' });
      const id = await sale(att, c);
      await lines(att, id, [{ productId: p.id, qty: '1' }]);
      const byOps = await att.post(`/sales/${id}/approvals`, {
        type: 'CREDIT_EXCEPTION',
        creditAmount: '60000',
        approver: { identifier: opsUser.email, pin: '2580' },
      });
      expect(byOps.status).toBeGreaterThanOrEqual(400);
      await admin.post(`/customers/${c}/credit/pause`, { reason: 'Overdue' });
      const small = await complete(att, id, [{ method: 'CREDIT', amount: '60000' }]);
      expect(small.body.error.details.reason).toBe('PAUSED');
      const noException = await att.post(`/sales/${id}/approvals`, {
        type: 'CREDIT_EXCEPTION',
        creditAmount: '60000',
        requestRemote: true,
      });
      expect(noException.status).toBe(409);
    });
  });
});
