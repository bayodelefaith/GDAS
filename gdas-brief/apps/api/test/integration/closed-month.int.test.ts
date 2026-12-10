import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, businessDate } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { ReceivablesService } from '../../src/receivables/receivables.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkProduct } from '../helpers/fixtures';

/**
 * docs/13 #13: a closed month stops every document that feeds revenue, cost, expenses or payroll, not only expenses. The
 * Operations Manager is refused; the Admin may go on with a reason (sent in the X-Closed-Month-Reason header), and that
 * override is audited. The error names the month so the screen can ask the Admin for the reason.
 */
describe('a closed month stops every money document', () => {
  let t: TestApp;
  let admin: Awaited<ReturnType<TestApp['as']>>;
  let ops: Awaited<ReturnType<TestApp['as']>>;
  let adminId: string;
  let cat: string;
  let akureFarm: string;
  const PAST = '2026-10';
  const thisMonth = businessDate().slice(0, 7);
  const REASON = 'Late receipt found in the October file';

  const close = async (month: string) =>
    expect((await admin.post('/finance/closed-months', { month })).status).toBe(200);
  const reopen = async (month: string) =>
    expect(
      (await admin.post('/finance/closed-months/reopen', { month, reason: 'Test is finished' }))
        .status,
    ).toBe(200);
  const overrides = () => t.prisma.auditLog.count({ where: { action: 'CLOSED_MONTH_OVERRIDDEN' } });
  const expectClosed = (
    res: { status: number; body: { error?: { details?: unknown; message?: string } } },
    month: string,
    canOverride: boolean,
  ) => {
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(res.body.error?.details).toEqual({ closedMonth: month, canOverride });
    expect(res.body.error?.message).toMatch(/is closed/);
  };

  beforeAll(async () => {
    t = await startTestApp();
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    cat = await locationId(t, 'LOC-CAT');
    const farms = (await admin.get('/farms')).body as { items: { id: string; name: string }[] };
    akureFarm = farms.items.find((f) => f.name === 'Akure farm')!.id;
  });
  afterAll(async () => {
    await t?.close();
  });

  describe('documents dated in a past closed month', () => {
    let pricedLater: string;
    let invoiceId: string;

    beforeAll(async () => {
      const sale = await ops.post('/farm-sales', {
        farmId: akureFarm,
        date: `${PAST}-15`,
        qtySold: '10',
        buyerName: 'Chief Bola',
        reason: 'Sold before the harvest was recorded',
      });
      expect(sale.status, JSON.stringify(sale.body)).toBe(201);
      pricedLater = sale.body.id as string;

      const customer = await ops.post('/customers', {
        name: 'Closed Month Buyer',
        phone: '08031230000',
      });
      const unitId = (await t.prisma.unit.findFirstOrThrow({ where: { code: 'CATHEDRAL' } })).id;
      const inv = await t.prisma.$transaction((tx) =>
        t.app.get(ReceivablesService).issueInvoice(tx, {
          source: 'STORE_CREDIT_SALE',
          customerId: customer.body.id as string,
          unitId,
          locationId: cat,
          amount: '700',
          issueDate: `${PAST}-05`,
          dueDate: `${PAST}-30`,
        }),
      );
      invoiceId = inv.id;
      await close(PAST);
    });

    it('refuses a new farm sale dated in it, naming the month for the screen', async () => {
      const res = await ops.post('/farm-sales', {
        farmId: akureFarm,
        date: `${PAST}-20`,
        qtySold: '5',
        buyerName: 'Iya Sade',
        reason: 'Sold before the harvest was recorded',
      });
      expectClosed(res, PAST, false);
      expect(res.body.error.message).toBe(
        'October 2026 is closed. Ask the Admin to change anything dated in it.',
      );
    });

    it('refuses pricing a farm sale from that month, until the Admin gives a reason', async () => {
      const body = { unitPrice: '400.00' };
      expectClosed(await ops.post(`/farm-sales/${pricedLater}/price`, body), PAST, false);
      // The Admin without a reason is told it can be done, with one.
      const bare = await admin.post(`/farm-sales/${pricedLater}/price`, body);
      expectClosed(bare, PAST, true);
      expect(bare.body.error.message).toBe(
        'October 2026 is closed. Only the Admin can change it, with a reason.',
      );
      // A reason under five characters is not enough.
      expectClosed(
        await admin
          .post(`/farm-sales/${pricedLater}/price`, body)
          .set('X-Closed-Month-Reason', 'ok'),
        PAST,
        true,
      );
      const before = await overrides();
      const res = await admin
        .post(`/farm-sales/${pricedLater}/price`, body)
        .set('X-Closed-Month-Reason', encodeURIComponent(`${REASON} (₦4,000)`));
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(await overrides()).toBe(before + 1);
      const row = await t.prisma.auditLog.findFirstOrThrow({
        where: { action: 'CLOSED_MONTH_OVERRIDDEN', actorId: adminId },
        orderBy: { at: 'desc' },
      });
      expect(row.reason).toBe(`${REASON} (₦4,000)`);
      expect(row.after).toMatchObject({ month: PAST, date: `${PAST}-15`, what: 'Farm sale price' });
    });

    it('refuses cancelling an invoice issued in it', async () => {
      expectClosed(
        await ops.post(`/invoices/${invoiceId}/cancel`, { reason: 'Entered twice' }),
        PAST,
        false,
      );
    });

    it('refuses a payroll run paid in it', async () => {
      expectClosed(
        await ops.post('/payroll/runs', {
          frequency: 'MONTHLY',
          periodStart: `${PAST}-01`,
          periodEnd: `${PAST}-31`,
          payDate: `${PAST}-31`,
        }),
        PAST,
        false,
      );
    });

    it('lets everything through again once the month is reopened', async () => {
      await reopen(PAST);
      const res = await ops.post(`/invoices/${invoiceId}/cancel`, { reason: 'Entered twice' });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      expect(res.body.status).toBe('CANCELLED');
    });
  });

  describe('documents dated today, when this month is closed', () => {
    let productId: string;
    let adjustmentId: string;

    beforeAll(async () => {
      const p = await mkProduct(t, { baseUom: 'EACH' });
      productId = p.id;
      await t.prisma.$transaction((tx) =>
        t.app.get(InventoryService).post(tx, {
          type: 'OPENING',
          productId,
          locationId: cat,
          qty: '10',
          unitCost: '100',
          refType: 'Test',
          refId: 'seed',
          createdById: adminId,
        }),
      );
      const adj = await ops.post('/stock-adjustments', {
        locationId: cat,
        kind: 'DAMAGE_WRITE_OFF',
        reason: 'Dropped from the shelf',
        lines: [{ productId, qtyChange: '-2' }],
        submit: true,
      });
      expect(adj.status, JSON.stringify(adj.body)).toBe(201);
      adjustmentId = adj.body.id as string;
      await close(thisMonth);
    });
    afterAll(async () => {
      await reopen(thisMonth);
    });

    it('stops a stock write-off being approved, and moves no stock', async () => {
      const admin2 = await t.as(await t.createUser({ role: Role.ADMIN }));
      expectClosed(
        await admin2.post(`/stock-adjustments/${adjustmentId}/approve`, { note: 'ok' }),
        thisMonth,
        true,
      );
      const bal = await t.prisma.stockBalance.findUniqueOrThrow({
        where: { productId_locationId: { productId, locationId: cat } },
      });
      expect(bal.qtyOnHand.toFixed(0)).toBe('10');
      const ok = await admin2
        .post(`/stock-adjustments/${adjustmentId}/approve`, { note: 'ok' })
        .set('X-Closed-Month-Reason', encodeURIComponent(REASON));
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      expect(ok.body.status).toBe('APPROVED');
    });

    it('stops writing off an invoice', async () => {
      const customer = await ops.post('/customers', {
        name: 'Write Off Buyer',
        phone: '08031230001',
      });
      const unitId = (await t.prisma.unit.findFirstOrThrow({ where: { code: 'CATHEDRAL' } })).id;
      const inv = await t.prisma.$transaction((tx) =>
        t.app.get(ReceivablesService).issueInvoice(tx, {
          source: 'STORE_CREDIT_SALE',
          customerId: customer.body.id as string,
          unitId,
          locationId: cat,
          amount: '500',
          issueDate: `${PAST}-02`,
          dueDate: `${PAST}-20`,
        }),
      );
      expectClosed(
        await admin.post(`/invoices/${inv.id}/write-off`, { reason: 'Customer has left' }),
        thisMonth,
        true,
      );
    });
  });
});
