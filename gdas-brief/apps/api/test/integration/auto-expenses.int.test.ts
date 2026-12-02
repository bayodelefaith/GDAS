import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, businessDate } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { ReceivablesService } from '../../src/receivables/receivables.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkProduct } from '../helpers/fixtures';

/**
 * docs/13 #3, #4, #11, #12: what the system books by itself as an expense (stock losses, bad debt, till shortages), exactly
 * once per document, and expenses marked paid reaching the cash position.
 */
describe('expenses the system books by itself, and expenses marked paid', () => {
  let t: TestApp;
  type Client = Awaited<ReturnType<TestApp['as']>>;
  let admin: Client;
  let ops: Client;
  let att: Client;
  let oda: Client;
  let adminId: string;
  let cat: string;
  let odaLoc: string;
  let unit: Record<string, string>;
  const today = businessDate();
  const month = today.slice(0, 7);
  const tag = randomBytes(3).toString('hex');
  let keys = 0;

  const stock = (productId: string, locId: string, qty: string, cost: string) =>
    t.prisma.$transaction((tx) =>
      t.app.get(InventoryService).post(tx, {
        type: 'OPENING',
        productId,
        locationId: locId,
        qty,
        unitCost: cost,
        refType: 'Test',
        refId: 'seed',
        createdById: adminId,
      }),
    );
  /** Stock actions need an idempotency key. */
  const withKey = (c: Client, url: string, body: object) =>
    t
      .http()
      .post(`/api/v1${url}`)
      .set('Cookie', c.cookie)
      .set('X-CSRF-Token', c.csrf)
      .set('Idempotency-Key', `auto-exp-${tag}-${(keys += 1)}`)
      .send(body);
  const autoFor = (refType: string, refId: string) =>
    t.prisma.expense.findMany({
      where: { sourceRefType: refType, sourceRefId: refId },
      include: { category: true },
    });

  beforeAll(async () => {
    t = await startTestApp();
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    att = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    oda = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] }),
    );
    cat = await locationId(t, 'LOC-CAT');
    odaLoc = await locationId(t, 'LOC-ODA');
    unit = Object.fromEntries((await t.prisma.unit.findMany()).map((u) => [u.code, u.id]));
  });
  afterAll(async () => {
    await t?.close();
  });

  describe('stock losses (docs/13 #3)', () => {
    it('a waste entry, once approved, is an expense at cost in the store’s unit, booked once', async () => {
      const p = await mkProduct(t, { baseUom: 'EACH' });
      await stock(p.id, cat, '10', '250');
      const adj = await att.post('/stock-adjustments', {
        locationId: cat,
        kind: 'WASTE',
        reason: 'Rats got into the sacks',
        lines: [{ productId: p.id, qtyChange: '-3' }],
        submit: true,
      });
      expect(adj.status, JSON.stringify(adj.body)).toBe(201);
      expect(await autoFor('StockAdjustment', adj.body.id)).toHaveLength(0); // nothing until approved
      expect(
        (await ops.post(`/stock-adjustments/${adj.body.id}/approve`, { note: 'ok' })).status,
      ).toBe(200);
      const rows = await autoFor('StockAdjustment', adj.body.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        status: 'APPROVED',
        source: 'AUTO_STOCK',
        unitId: unit.CATHEDRAL,
        locationId: cat,
      });
      expect(rows[0]!.amount!.toFixed(2)).toBe('750.00');
      expect(rows[0]!.category.name).toBe('Stock loss: waste (auto)');
      // approving again is refused and books nothing more
      await ops.post(`/stock-adjustments/${adj.body.id}/approve`, { note: 'again' });
      expect(await autoFor('StockAdjustment', adj.body.id)).toHaveLength(1);

      // it shows in the store's P&L under its own name
      const pnl = await ops.get(`/finance/pnl/units?month=${month}`);
      const store = pnl.body.units.find((u: { unitId: string }) => u.unitId === unit.CATHEDRAL);
      expect(store.expenses).toEqual(
        expect.arrayContaining([{ category: 'Stock loss: waste (auto)', amount: '750.00' }]),
      );
    });

    it('a stock count books the shortfall, not the surplus (decision D-4 pending)', async () => {
      const short = await mkProduct(t, { name: `Short ${tag}`, baseUom: 'EACH' });
      const over = await mkProduct(t, { name: `Over ${tag}`, baseUom: 'EACH' });
      await stock(short.id, cat, '10', '100');
      await stock(over.id, cat, '10', '40');
      const c = await att.post('/stock-counts', {
        locationId: cat,
        scope: 'SELECTED',
        productIds: [short.id, over.id],
      });
      expect(c.status, JSON.stringify(c.body)).toBe(201);
      const line = (id: string) =>
        c.body.lines.find((l: { productId: string }) => l.productId === id).id as string;
      await att.put(`/stock-counts/${c.body.id}/lines`, {
        lines: [
          { lineId: line(short.id), countedQty: '7' },
          { lineId: line(over.id), countedQty: '12' },
        ],
      });
      await att.post(`/stock-counts/${c.body.id}/submit`);
      expect((await ops.post(`/stock-counts/${c.body.id}/approve`)).body.status).toBe('APPROVED');
      const rows = await autoFor('StockCount', c.body.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.amount!.toFixed(2)).toBe('300.00'); // 3 short x 100; the 2 found are not booked
      expect(rows[0]!.category.name).toBe('Stock loss: count shortfall (auto)');
    });

    it('goods lost on the way are a loss for the store that received the transfer', async () => {
      const p = await mkProduct(t, { baseUom: 'EACH' });
      await stock(p.id, cat, '20', '500');
      const tr = await ops.post('/transfers', {
        fromLocationId: cat,
        toLocationId: odaLoc,
        lines: [{ productId: p.id, qtyRequested: '10' }],
      });
      await ops.post(`/transfers/${tr.body.id}/submit`);
      const d = await withKey(ops, `/transfers/${tr.body.id}/dispatch`, {});
      const r = await withKey(oda, `/transfers/${tr.body.id}/receive`, {
        lines: [{ lineId: d.body.lines[0].id, qtyReceived: '8', discrepancyNote: '2 torn' }],
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(await autoFor('Transfer', tr.body.id)).toHaveLength(0); // only once Ops agree
      expect((await ops.post(`/approvals/${r.body.pendingApprovalId}/approve`)).status).toBe(200);
      const rows = await autoFor('Transfer', tr.body.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ unitId: unit.ODA, locationId: odaLoc });
      expect(rows[0]!.amount!.toFixed(2)).toBe('1000.00');
    });
  });

  describe('bad debt (docs/13 #4)', () => {
    it('writing off an invoice books the unpaid part only, as bad debt in the invoice’s unit', async () => {
      const customer = await ops.post('/customers', {
        name: `Debtor ${tag}`,
        phone: '08031239999',
      });
      const inv = await t.prisma.$transaction((tx) =>
        t.app.get(ReceivablesService).issueInvoice(tx, {
          source: 'STORE_CREDIT_SALE',
          customerId: customer.body.id,
          unitId: unit.CATHEDRAL!,
          locationId: cat,
          amount: '1000',
          issueDate: today,
          dueDate: today,
        }),
      );
      const paid = await admin.post('/customer-payments', {
        customerId: customer.body.id,
        amount: '300',
        method: 'TRANSFER',
        reference: `T-${tag}`,
      });
      expect(paid.status, JSON.stringify(paid.body)).toBe(201);
      const w = await admin.post(`/invoices/${inv.id}/write-off`, {
        reason: 'Customer has moved away',
      });
      expect(w.status, JSON.stringify(w.body)).toBe(201);
      const rows = await autoFor('Invoice', inv.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ source: 'AUTO_BAD_DEBT', unitId: unit.CATHEDRAL });
      expect(rows[0]!.amount!.toFixed(2)).toBe('700.00');
      expect(rows[0]!.category.name).toBe('Bad debt (auto)');
    });
  });

  describe('till shortages (docs/13 #12)', () => {
    it('a shortage approved at close is an expense, and cash collected follows what was counted', async () => {
      const cash = async () =>
        (await admin.get(`/finance/revenue?month=${month}`)).body.cashCollected.byUnit[
          unit.CATHEDRAL!
        ] ?? '0.00';
      const before = Number(await cash());
      const opened = await att.post('/shifts/open', { locationId: cat, openingFloat: '1000' });
      expect(opened.status, JSON.stringify(opened.body)).toBe(201);
      const closed = await att.post(`/shifts/${opened.body.id}/close`, {
        countedCash: '400',
        note: 'Gave too much change',
      });
      expect(closed.body.status).toBe('PENDING_VARIANCE');
      expect(await autoFor('Shift', opened.body.id)).toHaveLength(0);
      expect(
        (await ops.post(`/shifts/${opened.body.id}/approve-variance`, { note: 'Checked' })).status,
      ).toBe(201);
      const rows = await autoFor('Shift', opened.body.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ source: 'AUTO_CASH', unitId: unit.CATHEDRAL });
      expect(rows[0]!.amount!.toFixed(2)).toBe('600.00');
      expect(Number(await cash())).toBe(before - 600);

      // The till differences report shows it against the cashier; attendants are not offered it (it is not found).
      const report = await ops.get(
        `/reports/sales.cash-variance-by-cashier?from=${today}&to=${today}`,
      );
      expect(report.status, JSON.stringify(report.body)).toBe(200);
      expect(report.body.rows).toEqual([
        expect.objectContaining({ shifts: 1, shortShifts: 1, short: '600.00', net: '-600.00' }),
      ]);
      expect(
        (await att.get(`/reports/sales.cash-variance-by-cashier?from=${today}&to=${today}`)).status,
      ).toBe(404);
    });
  });

  describe('marking an expense paid (docs/13 #11)', () => {
    it('counts in the cash position once marked paid; automatic ones cannot be', async () => {
      const cat0 = await t.prisma.expenseCategory.findFirstOrThrow({
        where: { name: 'Utilities' },
      });
      const e = await ops.post('/expenses', {
        date: today,
        unitId: unit.CATHEDRAL,
        categoryId: cat0.id,
        description: `Generator diesel ${tag}`,
        amount: '4500.00',
        allowDuplicate: true,
      });
      expect(e.status, JSON.stringify(e.body)).toBe(201);
      const id = e.body.id as string;
      if (e.body.status !== 'APPROVED') await admin.post(`/expenses/${id}/approve`, {});
      const position = async () =>
        Number(
          (await admin.get(`/finance/cash-position?month=${month}`)).body.cashOut.expensesPaid,
        );
      const before = await position();

      expect(
        (await att.post(`/expenses/${id}/mark-paid`, { paidAt: today, method: 'CASH' })).status,
      ).toBe(403);
      const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000)
        .toISOString()
        .slice(0, 10);
      expect(
        (await ops.post(`/expenses/${id}/mark-paid`, { paidAt: tomorrow, method: 'CASH' })).status,
      ).toBe(400);
      const ok = await ops.post(`/expenses/${id}/mark-paid`, {
        paidAt: today,
        method: 'TRANSFER',
        reference: `BANK-${tag}`,
      });
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      expect(ok.body).toMatchObject({ paidMethod: 'TRANSFER', paidReference: `BANK-${tag}` });
      expect(await position()).toBe(before + 4500);
      expect(
        (await ops.post(`/expenses/${id}/mark-paid`, { paidAt: today, method: 'CASH' })).status,
      ).toBe(409);
      expect(
        await t.prisma.auditLog.count({ where: { action: 'EXPENSE_MARKED_PAID', entityId: id } }),
      ).toBe(1);

      const unpaid = await ops.get('/expenses?paid=false&pageSize=200');
      expect(unpaid.body.items.some((x: { id: string }) => x.id === id)).toBe(false);
      const auto = await t.prisma.expense.findFirstOrThrow({ where: { source: 'AUTO_STOCK' } });
      expect(unpaid.body.items.some((x: { id: string }) => x.id === auto.id)).toBe(false);
      expect(
        (await ops.post(`/expenses/${auto.id}/mark-paid`, { paidAt: today, method: 'CASH' }))
          .status,
      ).toBe(409);
    });
  });
});
