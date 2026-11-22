import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { ledgerSum, locationId, mkBatch, mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
const key = () => `idem-${randomBytes(8).toString('hex')}`;

/** Returns and refunds (docs/modules/sales-pos §6). Nothing here closes a shift, so the store day stays open. */
describe('returns and refunds', () => {
  let t: TestApp;
  let inv: InventoryService;
  let admin: Client;
  let ops: Client;
  let att: Client;
  let att2: Client;
  let attNoShift: Client;
  let attOda: Client;
  let supply: Client;
  let cat: string;
  let adminId: string;
  let phoneSeq = 0;

  beforeAll(async () => {
    t = await startTestApp();
    inv = t.app.get(InventoryService);
    cat = await locationId(t, 'LOC-CAT');
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER, pin: '2580' }));
    att = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    att2 = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    attNoShift = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    attOda = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] }),
    );
    supply = await t.as(
      await t.createUser({ role: Role.SUPPLY_OFFICER, locationCodes: ['LOC-SUP-HOLD'] }),
    );
    for (const c of [att, att2, ops, admin]) {
      expect(
        (await c.post('/shifts/open', { locationId: cat, openingFloat: '10000' })).status,
      ).toBe(201);
    }
  });
  afterAll(async () => {
    await t?.close();
  });

  // ---- fixtures ----------------------------------------------------------------------------------------------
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
  const mk = async (o: { qty?: string; cost?: string; price: string; name?: string }) => {
    const p = await mkProduct(t, { name: o.name });
    await t.prisma.productPrice.create({
      data: {
        productId: p.id,
        sellingPrice: o.price,
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        setById: adminId,
      },
    });
    await stock(p.id, o.qty ?? '50', o.cost ?? '100');
    return p;
  };
  const customer = async (limit?: string) => {
    const r = await att.post('/customers', {
      name: `Buyer ${++phoneSeq}`,
      phone: `0807${String(10_000_000 + phoneSeq).slice(1)}`,
    });
    if (limit) await admin.post(`/customers/${r.body.id}/credit/approve`, { creditLimit: limit });
    return r.body.id as string;
  };
  /** Sells and completes; returns the sale with its lines. `by` is the cashier. */
  const sold = async (
    lines: { productId: string; qty: string; discount?: object }[],
    payments: object[],
    o: { by?: Client; customerId?: string } = {},
  ) => {
    const by = o.by ?? att;
    const s = await by.post('/sales', {
      locationId: cat,
      ...(o.customerId ? { customerId: o.customerId } : {}),
    });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    const put = await by.put(`/sales/${s.body.id}/lines`, { lines });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    const done = await by
      .post(`/sales/${s.body.id}/complete`, { payments })
      .set('Idempotency-Key', key());
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    return done.body as { id: string; number: string; lines: { id: string; productId: string }[] };
  };
  const startReturn = (
    c: Client,
    saleId: string,
    lines: object[],
    refundMethod = 'CASH',
    reason = 'Customer changed mind',
  ) => c.post('/sale-returns', { saleId, reason, refundMethod, lines });
  const doReturn = async (c: Client, saleId: string, lines: object[], refundMethod = 'CASH') => {
    const r = await startReturn(c, saleId, lines, refundMethod);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const s = await c.post(`/sale-returns/${r.body.id}/submit`);
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    return s.body as Record<string, unknown> & { id: string; status: string };
  };
  const movements = (returnId: string) =>
    t.prisma.stockMovement.findMany({
      where: { refType: 'SaleReturn', refId: returnId },
      orderBy: { at: 'asc' },
    });

  describe('refunding and stock', () => {
    it('refunds the unit price paid, puts the goods back at their original cost and takes the cash from the shift', async () => {
      const p = await mk({ qty: '20', cost: '600', price: '1075' });
      const sale = await sold(
        [{ productId: p.id, qty: '4' }],
        [{ method: 'CASH', amount: '5000' }],
      );
      expect(await onHand(p.id)).toBe('16');
      const ret = await doReturn(att, sale.id, [
        { saleLineId: sale.lines[0]!.id, qty: '1', restock: true },
      ]);
      expect(ret).toMatchObject({
        status: 'COMPLETED',
        refundAmount: '1075',
        refundMoney: '1075',
        creditNoteAmount: '0',
        refundMethod: 'CASH',
      });
      expect(ret.number).toMatch(/^RTN-\d{4}-\d{6}$/);
      expect(await onHand(p.id)).toBe('17');
      const m = await movements(ret.id);
      expect(m).toHaveLength(1);
      expect(m[0]).toMatchObject({ type: 'SALE_RETURN' });
      expect(m[0]!.unitCost.toString()).toBe('600'); // the cost it left at, not today's average
      // cash handed back reduces what the till should hold
      const shift = (await att.get('/shifts/current')).body.items[0];
      expect(shift.totals.cashRefunds).toBe('1075.00');
    });

    it('not restocked: the goods come back and are written off as damaged in the same step', async () => {
      const p = await mk({ qty: '10', cost: '200', price: '500' });
      const sale = await sold(
        [{ productId: p.id, qty: '2' }],
        [{ method: 'CASH', amount: '1000' }],
      );
      const ret = await doReturn(att, sale.id, [
        { saleLineId: sale.lines[0]!.id, qty: '1', restock: false },
      ]);
      const m = await movements(ret.id);
      expect(m.map((x) => [x.type, x.qty.toString()])).toEqual([
        ['SALE_RETURN', '1'],
        ['DAMAGE_WRITE_OFF', '-1'],
      ]);
      expect(await onHand(p.id)).toBe('8'); // still short by the one that was sold: nothing went back on the shelf
      expect(await ledgerSum(t, p.id, cat)).toBe('8'); // the ledger agrees with the balance
    });

    it('refunds what was actually paid after a discount, not the list price', async () => {
      const p = await mk({ qty: '20', cost: '100', price: '1000' });
      // a manager sells 3 for a 150 discount: the line is worth 2,850
      const sale = await sold(
        [{ productId: p.id, qty: '3', discount: { kind: 'AMOUNT', value: '150' } }],
        [{ method: 'CASH', amount: '2850' }],
        { by: ops },
      );
      const ret = await doReturn(ops, sale.id, [
        { saleLineId: sale.lines[0]!.id, qty: '1', restock: true },
      ]);
      expect(ret.refundAmount).toBe('950');
    });

    it('partial returns add up to exactly what was paid, with the remainder on the last one', async () => {
      const p = await mk({ qty: '20', cost: '10', price: '100' });
      const sale = await sold(
        [{ productId: p.id, qty: '3', discount: { kind: 'AMOUNT', value: '200' } }],
        [{ method: 'CASH', amount: '100' }],
        { by: ops },
      );
      const amounts: string[] = [];
      for (let i = 0; i < 3; i++) {
        const r = await doReturn(ops, sale.id, [
          { saleLineId: sale.lines[0]!.id, qty: '1', restock: true },
        ]);
        amounts.push(r.refundAmount as string);
      }
      expect(amounts).toEqual(['33.33', '33.33', '33.34']);
    });

    it('cannot return more than was sold, nor the same units twice', async () => {
      const p = await mk({ price: '100' });
      const sale = await sold([{ productId: p.id, qty: '2' }], [{ method: 'CASH', amount: '200' }]);
      const lineId = sale.lines[0]!.id;
      expect(
        (await startReturn(att, sale.id, [{ saleLineId: lineId, qty: '3', restock: true }])).status,
      ).toBe(400);
      await doReturn(att, sale.id, [{ saleLineId: lineId, qty: '2', restock: true }]);
      const again = await startReturn(att, sale.id, [
        { saleLineId: lineId, qty: '1', restock: true },
      ]);
      expect(again.status).toBe(400);
      expect(again.body.error.message).toMatch(/already been returned/);
    });

    it('returns produce by weight', async () => {
      const p = await mkProduct(t, {
        type: 'PRODUCE',
        allowDecimalQty: true,
        baseUom: 'KG',
        name: 'Peppers',
      });
      await t.prisma.productPrice.create({
        data: {
          productId: p.id,
          sellingPrice: '850',
          effectiveFrom: new Date('2026-01-01T00:00:00Z'),
          setById: adminId,
        },
      });
      await stock(p.id, '40', '500');
      const sale = await sold(
        [{ productId: p.id, qty: '2.345' }],
        [{ method: 'CASH', amount: '2000' }],
      );
      const ret = await doReturn(att, sale.id, [
        { saleLineId: sale.lines[0]!.id, qty: '1', restock: true },
      ]);
      expect(ret.refundAmount).toBe('850');
      expect(await onHand(p.id)).toBe('38.655');
    });

    it('puts batch stock back in the batches it came from, across several returns', async () => {
      const p = await mkProduct(t, { kind: 'FEED', tracksBatch: true, name: 'Layer feed' });
      await t.prisma.productPrice.create({
        data: {
          productId: p.id,
          sellingPrice: '300',
          effectiveFrom: new Date('2026-01-01T00:00:00Z'),
          setById: adminId,
        },
      });
      const early = await mkBatch(t, p.id, 'EARLY', { expiry: '2030-01-01' });
      const late = await mkBatch(t, p.id, 'LATE', { expiry: '2031-01-01' });
      await stock(p.id, '4', '100', early.id);
      await stock(p.id, '6', '100', late.id);
      const sale = await sold(
        [{ productId: p.id, qty: '5' }],
        [{ method: 'CASH', amount: '1500' }],
      ); // 4 from EARLY, 1 from LATE
      const lineId = sale.lines[0]!.id;
      await doReturn(att, sale.id, [{ saleLineId: lineId, qty: '2', restock: true }]);
      await doReturn(att, sale.id, [{ saleLineId: lineId, qty: '3', restock: true }]);
      const bal = async (b: string) =>
        (
          await t.prisma.batchBalance.findFirstOrThrow({ where: { batchId: b, locationId: cat } })
        ).qty.toString();
      expect(await bal(early.id)).toBe('4'); // all four are back where they came from
      expect(await bal(late.id)).toBe('6');
    });

    it('a service can be refunded; there is no stock to put back', async () => {
      const svc = await mkProduct(t, { type: 'SERVICE', name: 'Soil test' });
      await t.prisma.productPrice.create({
        data: {
          productId: svc.id,
          sellingPrice: '5000',
          effectiveFrom: new Date('2026-01-01T00:00:00Z'),
          setById: adminId,
        },
      });
      const sale = await sold(
        [{ productId: svc.id, qty: '1' }],
        [{ method: 'CASH', amount: '5000' }],
      );
      const ret = await doReturn(att, sale.id, [
        { saleLineId: sale.lines[0]!.id, qty: '1', restock: true },
      ]);
      expect(ret.refundAmount).toBe('5000');
      expect(await movements(ret.id)).toHaveLength(0);
    });

    it('a sale from an earlier day can be returned: the return is dated today and the old sale is untouched', async () => {
      const p = await mk({ price: '100' });
      const sale = await sold([{ productId: p.id, qty: '1' }], [{ method: 'CASH', amount: '100' }]);
      await t.prisma.sale.update({
        where: { id: sale.id },
        data: { businessDate: new Date('2026-01-10T00:00:00Z') },
      });
      const ret = await doReturn(att, sale.id, [
        { saleLineId: sale.lines[0]!.id, qty: '1', restock: true },
      ]);
      expect(new Date(ret.businessDate as string).toISOString().slice(0, 10)).not.toBe(
        '2026-01-10',
      );
      expect(
        (await t.prisma.sale.findUniqueOrThrow({ where: { id: sale.id } }))
          .businessDate!.toISOString()
          .slice(0, 10),
      ).toBe('2026-01-10');
    });
  });

  describe('refund method and approval', () => {
    it('goes back the way the customer paid, or as a credit note', async () => {
      const p = await mk({ price: '1000' });
      const sale = await sold(
        [{ productId: p.id, qty: '1' }],
        [{ method: 'CASH', amount: '1000' }],
      );
      const line = [{ saleLineId: sale.lines[0]!.id, qty: '1', restock: true }];
      expect((await startReturn(att, sale.id, line, 'TRANSFER')).status).toBe(400);
      expect((await startReturn(att, sale.id, line, 'CARD')).status).toBe(400);
      expect((await startReturn(att, sale.id, line, 'CREDIT_NOTE')).status).toBe(400); // no customer on the sale
      expect((await startReturn(att, sale.id, line, 'CASH')).status).toBe(201);
    });

    it('exactly ₦20,000 completes at once; above it a manager must approve, then the cashier completes', async () => {
      const p = await mk({ price: '20000' });
      const exact = await sold(
        [{ productId: p.id, qty: '1' }],
        [{ method: 'CASH', amount: '20000' }],
      );
      expect(
        (
          await doReturn(att, exact.id, [
            { saleLineId: exact.lines[0]!.id, qty: '1', restock: true },
          ])
        ).status,
      ).toBe('COMPLETED');

      const big = await mk({ price: '25000' });
      const sale = await sold(
        [{ productId: big.id, qty: '1' }],
        [{ method: 'CASH', amount: '25000' }],
      );
      const ret = await doReturn(att, sale.id, [
        { saleLineId: sale.lines[0]!.id, qty: '1', restock: true },
      ]);
      expect(ret.status).toBe('PENDING_APPROVAL');
      expect(await onHand(big.id)).toBe('49'); // nothing moved yet

      const early = await att.post(`/sale-returns/${ret.id}/complete`);
      expect(early.status).toBe(409);
      expect(early.body.error.code).toBe('APPROVAL_REQUIRED');
      expect((await att.post(`/sale-returns/${ret.id}/approve`, { note: 'ok' })).status).toBe(403); // attendants cannot approve

      expect(
        (await ops.post(`/sale-returns/${ret.id}/approve`, { note: 'Checked the goods' })).status,
      ).toBe(201);
      const done = await att.post(`/sale-returns/${ret.id}/complete`);
      expect(done.status, JSON.stringify(done.body)).toBe(201);
      expect(done.body).toMatchObject({ status: 'COMPLETED', refundMoney: '25000' });
      expect(await onHand(big.id)).toBe('50');
    });

    it('a rejected refund changes nothing', async () => {
      const p = await mk({ price: '30000' });
      const sale = await sold(
        [{ productId: p.id, qty: '1' }],
        [{ method: 'CASH', amount: '30000' }],
      );
      const ret = await doReturn(att, sale.id, [
        { saleLineId: sale.lines[0]!.id, qty: '1', restock: true },
      ]);
      const rej = await ops.post(`/sale-returns/${ret.id}/reject`, { note: 'Goods were used' });
      expect(rej.status).toBeLessThan(300);
      expect((await att.get(`/sale-returns/${ret.id}`)).body.status).toBe('REJECTED');
      expect(await onHand(p.id)).toBe('49');
      expect((await att.post(`/sale-returns/${ret.id}/complete`)).status).toBe(409);
    });

    it('a manager refunds any amount without approval', async () => {
      const p = await mk({ price: '90000' });
      const sale = await sold(
        [{ productId: p.id, qty: '1' }],
        [{ method: 'CASH', amount: '90000' }],
        { by: ops },
      );
      expect(
        (await doReturn(ops, sale.id, [{ saleLineId: sale.lines[0]!.id, qty: '1', restock: true }]))
          .status,
      ).toBe('COMPLETED');
    });

    it("paying out cash needs the cashier's own open shift", async () => {
      const p = await mk({ price: '500' });
      const sale = await sold([{ productId: p.id, qty: '1' }], [{ method: 'CASH', amount: '500' }]);
      const draft = await startReturn(attNoShift, sale.id, [
        { saleLineId: sale.lines[0]!.id, qty: '1', restock: true },
      ]);
      expect(draft.status).toBe(201);
      const submit = await attNoShift.post(`/sale-returns/${draft.body.id}/submit`);
      expect(submit.status).toBe(409);
      expect(submit.body.error.details.needsShift).toBe(true);
      expect(await onHand(p.id)).toBe('49'); // nothing was changed
    });
  });

  describe('returns from credit sales and credit notes', () => {
    it('only what was paid comes back as cash; the rest comes off what the customer owes', async () => {
      const p = await mk({ price: '10000' });
      const c = await customer('200000');
      const sale = await sold(
        [{ productId: p.id, qty: '1' }],
        [
          { method: 'CASH', amount: '3000' },
          { method: 'CREDIT', amount: '7000' },
        ],
        { customerId: c },
      );
      expect((await att.get(`/customers/${c}`)).body.outstanding).toBe('7000.00');

      const ret = await doReturn(att, sale.id, [
        { saleLineId: sale.lines[0]!.id, qty: '1', restock: true },
      ]);
      expect(ret).toMatchObject({
        refundAmount: '10000',
        refundMoney: '3000',
        creditNoteAmount: '7000',
      });
      expect((await att.get(`/customers/${c}`)).body.outstanding).toBe('0.00'); // the invoice is cleared
      const inv = await t.prisma.invoice.findFirstOrThrow({ where: { saleId: sale.id } });
      expect(inv.status).toBe('PAID');
      const note = await t.prisma.customerPayment.findFirstOrThrow({
        where: { customerId: c, method: 'CREDIT' },
      });
      expect(note).toMatchObject({ reference: expect.stringMatching(/^Credit note RTN-/) });
    });

    it('a partial return of a credit sale pays the paid part first and credits the rest', async () => {
      const p = await mk({ price: '5000' });
      const c = await customer('200000');
      const sale = await sold(
        [{ productId: p.id, qty: '2' }],
        [
          { method: 'CASH', amount: '3000' },
          { method: 'CREDIT', amount: '7000' },
        ],
        { customerId: c },
      );
      const ret = await doReturn(att, sale.id, [
        { saleLineId: sale.lines[0]!.id, qty: '1', restock: true },
      ]);
      expect(ret).toMatchObject({
        refundAmount: '5000',
        refundMoney: '3000',
        creditNoteAmount: '2000',
      });
      expect((await att.get(`/customers/${c}`)).body.outstanding).toBe('5000.00');
      // the second unit: the paid money is already back, so all of it comes off the debt
      const second = await doReturn(att, sale.id, [
        { saleLineId: sale.lines[0]!.id, qty: '1', restock: true },
      ]);
      expect(second).toMatchObject({ refundMoney: '0', creditNoteAmount: '5000' });
      expect((await att.get(`/customers/${c}`)).body.outstanding).toBe('0.00');
    });

    it('a credit note refunds no cash and is kept on account when nothing is owed', async () => {
      const p = await mk({ price: '4000' });
      const c = await customer();
      const sale = await sold(
        [{ productId: p.id, qty: '1' }],
        [{ method: 'CASH', amount: '4000' }],
        { customerId: c },
      );
      const ret = await doReturn(
        att,
        sale.id,
        [{ saleLineId: sale.lines[0]!.id, qty: '1', restock: true }],
        'CREDIT_NOTE',
      );
      expect(ret).toMatchObject({ refundMoney: '0', creditNoteAmount: '4000' });
      const note = await t.prisma.customerPayment.findFirstOrThrow({
        where: { customerId: c, method: 'CREDIT' },
      });
      expect(note.unallocated.toString()).toBe('4000'); // customer credit, to allocate to a later invoice
    });
  });

  describe('safety', () => {
    it('two returns racing for the last unit: exactly one completes and stock is put back once', async () => {
      const p = await mk({ qty: '10', price: '100' });
      const sale = await sold([{ productId: p.id, qty: '1' }], [{ method: 'CASH', amount: '100' }]);
      const lines = [{ saleLineId: sale.lines[0]!.id, qty: '1', restock: true }];
      const a = await startReturn(att, sale.id, lines);
      const b = await startReturn(att2, sale.id, lines);
      expect([a.status, b.status]).toEqual([201, 201]); // drafts reserve nothing
      const [ra, rb] = await Promise.all([
        att.post(`/sale-returns/${a.body.id}/submit`),
        att2.post(`/sale-returns/${b.body.id}/submit`),
      ]);
      expect([ra.status, rb.status].sort()).toEqual([201, 400]);
      expect(await onHand(p.id)).toBe('10'); // 9 after the sale, 10 after the one return
    });

    it('only the cashier who started a return submits it; another store cannot see it', async () => {
      const p = await mk({ price: '100' });
      const sale = await sold([{ productId: p.id, qty: '1' }], [{ method: 'CASH', amount: '100' }]);
      const draft = await startReturn(att, sale.id, [
        { saleLineId: sale.lines[0]!.id, qty: '1', restock: true },
      ]);
      expect((await att2.post(`/sale-returns/${draft.body.id}/submit`)).status).toBe(403);
      expect((await attOda.get(`/sale-returns/${draft.body.id}`)).status).toBe(403);
      expect(
        (
          await attOda.post('/sale-returns', {
            saleId: sale.id,
            reason: 'x',
            refundMethod: 'CASH',
            lines: [{ saleLineId: sale.lines[0]!.id, qty: '1', restock: true }],
          })
        ).status,
      ).toBe(403);
      expect((await supply.get('/sale-returns')).status).toBe(403);
    });

    it('only a completed sale can be returned', async () => {
      const p = await mk({ price: '100' });
      const held = await att.post('/sales', { locationId: cat });
      await att.put(`/sales/${held.body.id}/lines`, { lines: [{ productId: p.id, qty: '1' }] });
      const r = await att.post('/sale-returns', {
        saleId: held.body.id,
        reason: 'x',
        refundMethod: 'CASH',
        lines: [{ saleLineId: 'nope', qty: '1', restock: true }],
      });
      expect(r.status).toBe(409);
    });

    it('the sale shows what has come back, and the audit trail records each step', async () => {
      const p = await mk({ price: '100' });
      const sale = await sold([{ productId: p.id, qty: '3' }], [{ method: 'CASH', amount: '300' }]);
      const ret = await doReturn(att, sale.id, [
        { saleLineId: sale.lines[0]!.id, qty: '2', restock: true },
      ]);
      const view = (await att.get(`/sales/${sale.id}`)).body;
      expect(view.lines[0].returnedQty).toBe('2');
      expect(view.returns).toEqual([
        expect.objectContaining({ id: ret.id, status: 'COMPLETED', refundAmount: '200' }),
      ]);
      const actions = (
        await t.prisma.auditLog.findMany({
          where: { entityType: 'SaleReturn', entityId: ret.id },
          orderBy: { at: 'asc' },
        })
      ).map((r) => r.action);
      expect(actions).toEqual(['RETURN_CREATED', 'RETURN_COMPLETED']);
    });

    it('never shows cost to attendants in a return', async () => {
      const p = await mk({ cost: '777', price: '1000' });
      const sale = await sold(
        [{ productId: p.id, qty: '1' }],
        [{ method: 'CASH', amount: '1000' }],
      );
      const ret = await doReturn(att, sale.id, [
        { saleLineId: sale.lines[0]!.id, qty: '1', restock: true },
      ]);
      expect(JSON.stringify((await att.get(`/sale-returns/${ret.id}`)).body)).not.toMatch(
        /unitCost|lineCost|777/,
      );
    });
  });
});
