import { randomBytes } from 'node:crypto';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addBusinessDays, businessDate, Role } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { ReceivablesService } from '../../src/receivables/receivables.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
type Row = Record<string, string | number | null>;
const key = () => `idem-${randomBytes(8).toString('hex')}`;
const NO_MONEY_INTERNALS =
  /grossProfit|totalCost|marginPct|unitCost|lineCost|avgCost|"profit"|"margin"/;

/**
 * Reports and dashboards (docs/modules/dashboards-reports). One small, fixed set of sales, returns and a void, so every
 * figure below can be checked by hand:
 *
 *   S1 attendant, Cathedral:  2 x A (1,000, cost 400) + 1 x B (500, cost 200)  = 2,500 cash
 *   S2 Ops, Cathedral:        3 x A less a 300 discount                       = 2,700 cash
 *   S3 attendant, Oda:        4 x B                                           = 2,000 (1,000 cash + 1,000 transfer), customer C1
 *   S4 attendant, Cathedral:  1 x A                                           = 1,000 (400 cash + 600 credit), customer C1
 *   R1 on S1 (attendant): 1 x A back on the shelf   refunds 1,000
 *   R2 on S2 (Ops):       1 x A written off         refunds   900
 *   one held cart voided by the attendant
 */
describe('reports and dashboards', () => {
  let t: TestApp;
  let rec: ReceivablesService;
  let admin: Client;
  let ops: Client;
  let att: Client;
  let attOda: Client;
  let supply: Client;
  let farm: Client;
  let cat: string;
  let oda: string;
  let adminId: string;
  let unitId: string;
  let c1: string;
  let s3: string;
  let attIdName: string;

  const price = (productId: string, sellingPrice: string) =>
    t.prisma.productPrice.create({
      data: {
        productId,
        sellingPrice,
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        setById: adminId,
      },
    });
  const stock = (productId: string, locationId: string, qty: string, cost: string) =>
    t.prisma.$transaction((tx) =>
      t.app.get(InventoryService).post(tx, {
        type: 'OPENING',
        productId,
        locationId,
        qty,
        unitCost: cost,
        refType: 'T',
        refId: 'seed',
        createdById: adminId,
      }),
    );
  const sell = async (
    by: Client,
    locationId: string,
    lines: object[],
    payments: object[],
    customerId?: string,
  ) => {
    const s = await by.post('/sales', { locationId, ...(customerId ? { customerId } : {}) });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    const put = await by.put(`/sales/${s.body.id}/lines`, { lines });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    const done = await by
      .post(`/sales/${s.body.id}/complete`, { payments })
      .set('Idempotency-Key', key());
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    return done.body as { id: string; lines: { id: string }[] };
  };
  const giveBack = async (
    by: Client,
    sale: { id: string; lines: { id: string }[] },
    saleLine: number,
    qty: string,
    restock: boolean,
  ) => {
    const r = await by.post('/sale-returns', {
      saleId: sale.id,
      reason: 'Test',
      refundMethod: 'CASH',
      lines: [{ saleLineId: sale.lines[saleLine]!.id, qty, restock }],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const s = await by.post(`/sale-returns/${r.body.id}/submit`);
    expect(s.status, JSON.stringify(s.body)).toBe(201);
  };
  const report = async (c: Client, k: string, query = '') => {
    const r = await c.get(`/reports/${k}${query ? `?${query}` : ''}`);
    expect(r.status, `${k}: ${JSON.stringify(r.body)}`).toBe(200);
    return r.body as { rows: Row[]; totals: Row; columns: { key: string; type: string }[] };
  };
  const rowOf = (rows: Row[], label: string) => rows.find((r) => r.label === label)!;

  beforeAll(async () => {
    t = await startTestApp();
    rec = t.app.get(ReceivablesService);
    cat = await locationId(t, 'LOC-CAT');
    oda = await locationId(t, 'LOC-ODA');
    unitId = (await t.prisma.location.findUniqueOrThrow({ where: { id: cat } })).unitId;
    const a = await t.createUser({ role: Role.ADMIN, name: 'Chief Admin' });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER, name: 'Olu Manager' }));
    const attUser = await t.createUser({
      role: Role.STORE_ATTENDANT,
      locationCodes: ['LOC-CAT'],
      name: 'Ngozi Eze',
    });
    attIdName = attUser.name;
    att = await t.as(attUser);
    attOda = await t.as(
      await t.createUser({
        role: Role.STORE_ATTENDANT,
        locationCodes: ['LOC-ODA'],
        name: 'Bola Ade',
      }),
    );
    supply = await t.as(
      await t.createUser({ role: Role.SUPPLY_OFFICER, locationCodes: ['LOC-SUP-HOLD'] }),
    );
    farm = await t.as(await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] }));
    for (const [c, loc] of [
      [att, cat],
      [ops, cat],
      [attOda, oda],
    ] as const) {
      expect((await c.post('/shifts/open', { locationId: loc, openingFloat: '0' })).status).toBe(
        201,
      );
    }

    const A = await mkProduct(t, { name: 'Product A' });
    const B = await mkProduct(t, { name: 'Product B', kind: 'FEED' }); // a different category from A
    await price(A.id, '1000');
    await price(B.id, '500');
    for (const loc of [cat, oda]) {
      await stock(A.id, loc, '50', '400');
      await stock(B.id, loc, '50', '200');
    }
    const cust = await att.post('/customers', { name: 'Customer One', phone: '08011110001' });
    c1 = cust.body.id;
    await admin.post(`/customers/${c1}/credit/approve`, { creditLimit: '100000' });

    const s1 = await sell(
      att,
      cat,
      [
        { productId: A.id, qty: '2' },
        { productId: B.id, qty: '1' },
      ],
      [{ method: 'CASH', amount: '2500' }],
    );
    const s2 = await sell(
      ops,
      cat,
      [{ productId: A.id, qty: '3', discount: { kind: 'AMOUNT', value: '300' } }],
      [{ method: 'CASH', amount: '2700' }],
    );
    const sale3 = await sell(
      attOda,
      oda,
      [{ productId: B.id, qty: '4' }],
      [
        { method: 'CASH', amount: '1000' },
        { method: 'TRANSFER', amount: '1000', reference: 'TRF-1' },
      ],
      c1,
    );
    s3 = sale3.id;
    await sell(
      att,
      cat,
      [{ productId: A.id, qty: '1' }],
      [
        { method: 'CASH', amount: '400' },
        { method: 'CREDIT', amount: '600' },
      ],
      c1,
    );
    await giveBack(att, s1, 0, '1', true);
    await giveBack(ops, s2, 0, '1', false);
    const held = await att.post('/sales', { locationId: cat });
    await att.post(`/sales/${held.body.id}/void`, { reason: 'Customer left' });
  });
  afterAll(async () => {
    await t?.close();
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('the reports', () => {
    it('sales by store: sales, discounts, returns and what is left', async () => {
      const r = await report(ops, 'sales.daily', 'groupBy=store');
      expect(rowOf(r.rows, 'Cathedral store')).toMatchObject({
        sales: 3,
        gross: '6500.00',
        discounts: '300.00',
        net: '6200.00',
        returns: '1900.00',
        netAfterReturns: '4300.00',
      });
      expect(rowOf(r.rows, 'Oda store')).toMatchObject({
        sales: 1,
        gross: '2000.00',
        discounts: '0.00',
        net: '2000.00',
        returns: '0.00',
        netAfterReturns: '2000.00',
      });
      expect(r.totals).toMatchObject({
        sales: 4,
        gross: '8500.00',
        discounts: '300.00',
        net: '8200.00',
        returns: '1900.00',
        netAfterReturns: '6300.00',
      });
    });

    it("sales by day and by week fall on today and this week's Monday", async () => {
      const day = await report(ops, 'sales.daily');
      expect(day.rows).toHaveLength(1);
      expect(day.rows[0]).toMatchObject({ label: businessDate(), net: '8200.00' });
      const week = await report(ops, 'sales.weekly');
      expect(week.rows).toHaveLength(1);
      expect(week.rows[0]!.net).toBe('8200.00');
      expect(String(week.rows[0]!.label) <= businessDate()).toBe(true);
    });

    it('sales by cashier credits a return to whoever processed it', async () => {
      const r = await report(admin, 'sales.daily', 'groupBy=cashier');
      expect(rowOf(r.rows, 'Ngozi Eze')).toMatchObject({
        sales: 2,
        net: '3500.00',
        returns: '1000.00',
      });
      expect(rowOf(r.rows, 'Olu Manager')).toMatchObject({
        sales: 1,
        net: '2700.00',
        returns: '900.00',
      });
      expect(rowOf(r.rows, 'Bola Ade')).toMatchObject({
        sales: 1,
        net: '2000.00',
        returns: '0.00',
      });
    });

    it('sales by payment method adds up to the takings, and credit is shown as credit', async () => {
      const r = await report(ops, 'sales.daily', 'groupBy=method');
      expect(Object.fromEntries(r.rows.map((x) => [x.label, x.amount]))).toEqual({
        CASH: '6600.00',
        TRANSFER: '1000.00',
        CREDIT: '600.00',
      });
      expect(r.totals.amount).toBe('8200.00');
    });

    it('sales by category', async () => {
      const r = await report(ops, 'sales.daily', 'groupBy=category');
      const amounts = r.rows.map((x) => x.amount).sort();
      expect(amounts).toEqual(['2500.00', '5700.00']); // B (feed) and A (other)
      expect(r.totals.amount).toBe('8200.00');
    });

    it('top products: quantity, sales and what came back', async () => {
      const r = await report(ops, 'sales.top-products');
      expect(rowOf(r.rows, 'Product A')).toMatchObject({
        qty: '6.000',
        revenue: '5700.00',
        returnedQty: '2.000',
        returnedAmount: '1900.00',
        netRevenue: '3800.00',
      });
      expect(rowOf(r.rows, 'Product B')).toMatchObject({
        qty: '5.000',
        revenue: '2500.00',
        returnedAmount: '0.00',
      });
      expect(r.rows[0]!.label).toBe('Product A'); // biggest first
      expect((await report(ops, 'sales.top-products', 'limit=1')).rows).toHaveLength(1);
    });

    it('product sales by week: sold each week after returns, and the stock left now', async () => {
      const r = await report(ops, 'sales.product-weekly');
      const weekCols = r.columns.filter((c) => c.key.startsWith('w'));
      expect(weekCols.length).toBeGreaterThanOrEqual(5); // the last 30 days touch five or six weeks
      const thisWeek = weekCols.at(-1)!.key;
      // A: 6 sold at Cathedral, 2 came back this week; 45 left there (one went back on the shelf) and 50 at Oda.
      expect(rowOf(r.rows, 'Product A')).toMatchObject({
        [thisWeek]: '4.000',
        total: '4.000',
        onHand: '95.000',
      });
      expect(rowOf(r.rows, 'Product B')).toMatchObject({ total: '5.000', onHand: '95.000' });
      expect(r.columns.map((c) => c.type)).not.toContain('money'); // quantities only

      // The attendant sees their own store: what it sold, and its own shelf.
      const mine = await report(att, 'sales.product-weekly');
      expect(rowOf(mine.rows, 'Product A')).toMatchObject({ total: '4.000', onHand: '45.000' });
      expect(rowOf(mine.rows, 'Product B')).toMatchObject({ total: '1.000', onHand: '49.000' });

      const long = await ops.get('/reports/sales.product-weekly?from=2026-01-01&to=2026-06-30');
      expect(long.status).toBe(400);
      expect(long.body.error.message).toMatch(/13 weeks or less/);
    });

    it('top customers', async () => {
      const r = await report(ops, 'sales.top-customers');
      expect(r.rows).toEqual([
        expect.objectContaining({
          label: 'Customer One',
          sales: 2,
          spent: '3000.00',
          returned: '0.00',
          net: '3000.00',
        }),
      ]);
    });

    it('profit and margin: sales less returns, cost less the cost of goods put back (managers only)', async () => {
      const total = await report(ops, 'sales.profit', 'groupBy=store');
      expect(total.totals).toMatchObject({
        revenue: '8200.00',
        refunds: '1900.00',
        netRevenue: '6300.00',
        totalCost: '3000.00',
        grossProfit: '3300.00',
        marginPct: '52.4',
      });
      expect(rowOf(total.rows, 'Cathedral store')).toMatchObject({
        netRevenue: '4300.00',
        totalCost: '2200.00',
        grossProfit: '2100.00',
        marginPct: '48.8',
      });
      expect(rowOf(total.rows, 'Oda store')).toMatchObject({
        netRevenue: '2000.00',
        totalCost: '800.00',
        grossProfit: '1200.00',
        marginPct: '60.0',
      });

      const byProduct = await report(admin, 'sales.profit');
      expect(rowOf(byProduct.rows, 'Product A')).toMatchObject({
        revenue: '5700.00',
        refunds: '1900.00',
        totalCost: '2000.00',
        grossProfit: '1800.00',
        marginPct: '47.4',
      });
      expect(rowOf(byProduct.rows, 'Product B')).toMatchObject({
        grossProfit: '1500.00',
        marginPct: '60.0',
      });
      expect(byProduct.rows[0]!.label).toBe('Product A'); // most profitable first
    });

    it('the goods that were written off stay in the cost: only goods put back on the shelf give their cost back', async () => {
      // R2 wrote off 1 x A (cost 400) and refunded 900, so it cost the business; R1 put 1 x A back
      const r = await report(ops, 'sales.profit', 'groupBy=product');
      const a = rowOf(r.rows, 'Product A');
      expect(a.totalCost).toBe('2000.00'); // 2,400 sold at cost, minus only the 400 that went back
    });

    it('discounts, voids and returns by cashier (managers only)', async () => {
      const r = await report(admin, 'sales.discounts-voids-returns');
      expect(rowOf(r.rows, 'Olu Manager')).toMatchObject({
        sales: 1,
        discountedSales: 1,
        discounts: '300.00',
        discountPct: '10.0',
        voids: 0,
        returns: 1,
        returned: '900.00',
      });
      expect(rowOf(r.rows, 'Ngozi Eze')).toMatchObject({
        sales: 2,
        discountedSales: 0,
        discounts: '0.00',
        voids: 1,
        returns: 1,
        returned: '1000.00',
      });
    });

    it('cash reconciliation lists shifts; an attendant sees only their own', async () => {
      const all = await report(ops, 'sales.cash-reconciliation');
      expect(all.rows.map((r) => r.cashier).sort()).toEqual([
        'Bola Ade',
        'Ngozi Eze',
        'Olu Manager',
      ]);
      expect(all.rows.every((r) => r.status === 'OPEN')).toBe(true);
      const mine = await report(att, 'sales.cash-reconciliation');
      expect(mine.rows).toHaveLength(1);
      expect(mine.rows[0]!.cashier).toBe(attIdName);
    });

    it('a closed shift shows what was expected, counted and the difference', async () => {
      const shift = (await attOda.get('/shifts/current')).body.items[0];
      const close = await attOda.post(`/shifts/${shift.id}/close`, { countedCash: '1000' }); // float 0 + 1,000 cash sale
      expect(close.status, JSON.stringify(close.body)).toBe(201);
      const r = await report(ops, 'sales.cash-reconciliation', `locationId=${oda}`);
      expect(r.rows[0]).toMatchObject({
        cashier: 'Bola Ade',
        status: 'CLOSED',
        openingFloat: '0.00',
        cashSales: '1000.00',
        expectedCash: '1000.00',
        countedCash: '1000.00',
        variance: '0.00',
      });
    });

    it('receivables aging and a customer statement (managers only)', async () => {
      const aging = await report(ops, 'receivables.aging');
      expect(rowOf(aging.rows, 'Customer One')).toMatchObject({
        CURRENT: '600.00',
        total: '600.00',
      });
      expect((await ops.get('/reports/receivables.statement')).status).toBe(400); // needs a customer
      const st = await report(ops, 'receivables.statement', `customerId=${c1}`);
      expect(st.rows.map((r) => r.kind)).toEqual(['INVOICE']);
      expect(st.rows[0]).toMatchObject({ debit: '600.00', balance: '600.00' });
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('who may run what', () => {
    it('the catalogue lists only the reports for your role', async () => {
      const keys = async (c: Client) =>
        ((await c.get('/reports')).body.items as { key: string }[]).map((i) => i.key);
      expect(await keys(admin)).toContain('sales.profit');
      expect(await keys(ops)).toContain('receivables.aging');
      const mine = await keys(att);
      expect(mine).toEqual(
        expect.arrayContaining([
          'sales.daily',
          'sales.weekly',
          'sales.top-products',
          'sales.top-customers',
          'sales.cash-reconciliation',
        ]),
      );
      for (const hidden of [
        'sales.profit',
        'sales.discounts-voids-returns',
        'receivables.aging',
        'receivables.statement',
      ])
        expect(mine).not.toContain(hidden);
      // supply and farm have their own reports (Phase 5) and none of the sales ones
      expect((await keys(supply)).sort()).toEqual([
        'supply.deliveries',
        'supply.waste',
        'supply.weekly-tracker',
      ]);
      expect(
        (await keys(farm)).every((k) => k.startsWith('farm.') && k !== 'farm.cycle-money'),
      ).toBe(true);
      expect((await keys(farm)).length).toBeGreaterThan(0);
    });

    it('a report you may not run is not found', async () => {
      for (const k of ['sales.profit', 'sales.discounts-voids-returns', 'receivables.aging'])
        expect((await att.get(`/reports/${k}`)).status, k).toBe(404);
      expect((await supply.get('/reports/sales.daily')).status).toBe(404);
      expect((await ops.get('/reports/no.such.report')).status).toBe(404);
    });

    it('an attendant sees their own store only, and never cost or profit', async () => {
      expect((await att.get(`/reports/sales.daily?locationId=${oda}`)).status).toBe(403);
      const p = await report(att, 'sales.top-products');
      expect(rowOf(p.rows, 'Product B')).toMatchObject({ qty: '1.000', revenue: '500.00' }); // Cathedral only: 1 x B, not the 4 sold at Oda
      const store = await report(att, 'sales.daily', 'groupBy=store');
      expect(store.rows.map((r) => r.label)).toEqual(['Cathedral store']);
      for (const k of [
        'sales.daily',
        'sales.weekly',
        'sales.top-products',
        'sales.top-customers',
        'sales.cash-reconciliation',
      ]) {
        expect(JSON.stringify((await att.get(`/reports/${k}`)).body), k).not.toMatch(
          NO_MONEY_INTERNALS,
        );
      }
    });

    it('checks the filters', async () => {
      expect((await ops.get('/reports/sales.daily?from=2026-12-01&to=2026-11-01')).status).toBe(
        400,
      );
      expect((await ops.get('/reports/sales.daily?from=2020-01-01&to=2026-11-01')).status).toBe(
        400,
      ); // longer than a year
      expect((await ops.get('/reports/sales.daily?from=yesterday')).status).toBe(400);
      expect((await ops.get('/reports/sales.profit?groupBy=method')).status).toBe(400); // not a way to group profit
      expect((await ops.get('/reports/sales.daily?bogus=1')).status).toBe(400);
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('Excel export', () => {
    it('is a real workbook with a header, numeric cells and a totals row, and is audited', async () => {
      const res = await ops
        .get('/reports/sales.profit/export.xlsx?groupBy=store')
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/spreadsheetml/);
      expect(res.headers['content-disposition']).toContain(`sales.profit-${businessDate()}.xlsx`);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body as unknown as ExcelJS.Buffer);
      const ws = wb.worksheets[0]!;
      expect(ws.getRow(1).values).toEqual(
        expect.arrayContaining(['Store', 'Gross profit', 'Margin %']),
      );
      const last = ws.getRow(ws.rowCount);
      const header = (ws.getRow(1).values as unknown[]).slice(1) as string[];
      const cell = (label: string) => last.getCell(header.indexOf(label) + 1).value;
      expect(cell('Store')).toBe('Total');
      expect(cell('Gross profit')).toBe(3300);
      expect(typeof cell('Gross profit')).toBe('number');
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'REPORT_EXPORTED', entityId: 'sales.profit' },
        }),
      ).toBe(1);
    });

    it('as a PDF: queued for the worker with the filters, run as the person who asked, and audited', async () => {
      const res = await ops.post('/reports/finance.unit-pnl/export.pdf', {
        from: '2026-11-01',
        to: '2026-11-30',
      });
      expect(res.status, JSON.stringify(res.body)).toBe(202);
      expect(res.body).toMatchObject({
        kind: 'REPORT',
        entityId: 'finance.unit-pnl',
        status: 'QUEUED',
      });
      const doc = await t.prisma.generatedDocument.findUniqueOrThrow({
        where: { id: res.body.id },
      });
      expect(doc.params).toMatchObject({ from: '2026-11-01', to: '2026-11-30' });
      // Polled like every other PDF, by the person who asked.
      expect((await ops.get(`/documents/${res.body.id}`)).status).toBe(200);
      expect((await att.get(`/documents/${res.body.id}`)).status).toBe(404);
      expect(
        await t.prisma.auditLog.findFirst({
          where: { action: 'REPORT_EXPORTED', entityId: 'finance.unit-pnl' },
          select: { after: true },
        }),
      ).toMatchObject({ after: expect.objectContaining({ format: 'pdf' }) });
    });

    it('as a PDF, follows the same rules as the screen', async () => {
      expect((await att.post('/reports/sales.profit/export.pdf', {})).status).toBe(404);
      expect((await att.post('/reports/finance.consolidated-pnl/export.pdf', {})).status).toBe(404);
      expect((await ops.post('/reports/finance.consolidated-pnl/export.pdf', {})).status).toBe(
        404, // the all-units P&L is the Admin's (docs/11 D20)
      );
      expect((await att.post('/reports/sales.daily/export.pdf', { locationId: oda })).status).toBe(
        403,
      );
      expect((await att.post('/reports/sales.product-weekly/export.pdf', {})).status).toBe(202);
      expect((await admin.post('/reports/finance.consolidated-pnl/export.pdf', {})).status).toBe(
        202,
      );
    });

    it('follows the same rules as the screen', async () => {
      expect((await att.get('/reports/sales.profit/export.xlsx')).status).toBe(404);
      expect((await supply.get('/reports/sales.daily/export.xlsx')).status).toBe(404);
      expect((await att.get(`/reports/sales.daily/export.xlsx?locationId=${oda}`)).status).toBe(
        403,
      );
      expect((await att.get('/reports/sales.daily/export.xlsx')).status).toBe(200);
    });

    it('lists your own recent exports, and tells only the Admin when the weekly summary goes out', async () => {
      await att.get('/reports/sales.top-products/export.xlsx');
      const mine = await att.get('/reports/home');
      expect(mine.status).toBe(200);
      expect(mine.body.recentExports[0]).toMatchObject({
        key: 'sales.top-products',
        title: expect.any(String),
        format: 'Excel',
      });
      expect(mine.body.recentExports.length).toBeLessThanOrEqual(5);
      // the attendant's exports are not the Admin's, and only the Admin hears about the weekly summary
      expect(mine.body.weeklySummary).toBeNull();
      const adm = (await admin.get('/reports/home')).body;
      expect(adm.recentExports.some((e: { key: string }) => e.key === 'sales.top-products')).toBe(
        false,
      );
      expect(adm.weeklySummary).toMatchObject({ when: 'Every Saturday at 18:00', at: '18:00' });
      expect(new Date(`${adm.weeklySummary.next}T00:00:00Z`).getUTCDay()).toBe(6);
      expect(adm.weeklySummary.next >= businessDate()).toBe(true);
      expect((await (await t.client()).get('/reports/home')).status).toBe(401);
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('dashboards', () => {
    it('a manager sees sales, returns, takings, profit and margin for today, store by store', async () => {
      const d = (await ops.get('/dashboards/me')).body;
      expect(d).toMatchObject({ role: 'OPS_MANAGER', placeholder: false, period: 'today' });
      expect(d.sections.sales).toMatchObject({
        sales: 4,
        revenue: '8200.00',
        discounts: '300.00',
        returns: '1900.00',
        netRevenue: '6300.00',
        grossProfit: '3300.00',
        marginPct: '52.4',
        previousNetRevenue: '0.00',
        changePct: null, // nothing to compare with yesterday
      });
      expect(d.sections.sales.byMethod).toEqual({
        CASH: '6600.00',
        TRANSFER: '1000.00',
        CARD: '0.00',
        CREDIT: '600.00',
      });
      expect(d.sections.byStore).toHaveLength(2);
      expect(d.sections.shifts).toEqual({ open: 2, waitingForApproval: 0 }); // Oda's shift was closed in the cash test
      expect(d.sections.receivables).toMatchObject({
        total: '600.00',
        notYetDue: '600.00',
        overdue: '0.00',
        overdueCustomers: 0,
        pausedCustomers: 0,
      });
      expect(d.tiles.map((x: { key: string }) => x.key)).toEqual([
        'pendingApprovals',
        'lowStock',
        'expiredBatches',
      ]); // what Phase 1 showed
    });

    it('the Admin also sees reminders and failed messages; the Ops Manager does not', async () => {
      const a = (await admin.get('/dashboards/me')).body;
      expect(a.sections.reminders).toEqual({ waiting: 0 });
      expect(a.sections.messages).toEqual({ failedLast24h: 0 });
      expect((await ops.get('/dashboards/me')).body.sections).not.toHaveProperty('reminders');
    });

    it('week and month cover Monday to today and the 1st to today, and compare with the period before', async () => {
      const week = (await ops.get('/dashboards/me?period=week')).body;
      expect(week.range.to).toBe(businessDate());
      expect(week.range.from <= businessDate()).toBe(true);
      expect(week.sections.sales.revenue).toBe('8200.00');
      const month = (await ops.get('/dashboards/me?period=month')).body;
      expect(month.range.from).toBe(`${businessDate().slice(0, 8)}01`);
      expect(month.sections.sales.revenue).toBe('8200.00');
      expect((await ops.get('/dashboards/me?period=year')).status).toBe(400);
    });

    it('an attendant sees their own store: takings, shift, held carts and overdue customers, but never profit, credit limits or other stores', async () => {
      const held = await att.post('/sales', { locationId: cat });
      expect(held.status).toBe(201);
      await t.prisma.$transaction((tx) =>
        rec.issueInvoice(tx, {
          source: 'STORE_CREDIT_SALE',
          customerId: c1,
          unitId,
          locationId: cat,
          amount: '750',
          issueDate: addBusinessDays(businessDate(), -40),
          dueDate: addBusinessDays(businessDate(), -10),
        }),
      );
      const d = (await att.get('/dashboards/me')).body;
      expect(d.role).toBe('STORE_ATTENDANT');
      expect(d.sections.sales).toMatchObject({
        sales: 3,
        revenue: '6200.00',
        returns: '1900.00',
        netRevenue: '4300.00',
      }); // Cathedral only
      expect(d.sections.myShift).toMatchObject({ status: 'OPEN', locationId: cat });
      expect(d.sections.heldCarts).toBe(1);
      expect(d.sections.overdueCredit).toEqual([
        expect.objectContaining({
          customerName: 'Customer One',
          amountDue: '750.00',
          daysOverdue: 10,
        }),
      ]);
      expect(d.sections).not.toHaveProperty('receivables');
      expect(d.sections).not.toHaveProperty('byStore');
      expect(JSON.stringify(d)).not.toMatch(NO_MONEY_INTERNALS);
      expect(JSON.stringify(d)).not.toMatch(/creditLimit|availableCredit/);
      expect((await att.get(`/dashboards/me?locationId=${oda}`)).status).toBe(403);
      expect(d.attention.map((x: { key: string }) => x.key)).toContain('heldCarts');
    });

    it('the manager now sees that invoice as overdue and lists it first in what needs attention', async () => {
      const d = (await admin.get('/dashboards/me')).body;
      expect(d.sections.receivables).toMatchObject({ overdue: '750.00', overdueCustomers: 1 });
      const keys = d.attention.map((x: { key: string }) => x.key);
      expect(keys).toContain('overdue');
      // "needs attention" is ordered by how urgent it is
      const sev = d.attention.map((x: { severity: string }) => x.severity);
      const rank = { critical: 0, warning: 1, info: 2 } as Record<string, number>;
      expect(sev.map((s: string) => rank[s])).toEqual(
        [...sev.map((s: string) => rank[s])].sort((a, b) => a - b),
      );
    });

    it('supply and farm roles have their own cards and no sales figures', async () => {
      const sup = (await supply.get('/dashboards/me')).body;
      expect(sup.placeholder).toBe(false);
      expect(Object.keys(sup.sections)).toEqual(['supply']);
      const fm = (await farm.get('/dashboards/me')).body;
      expect(fm.placeholder).toBe(false);
      expect(Object.keys(fm.sections)).toEqual(['farm']);
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('dashboard: your own dates, and the Excel export (Admin and Operations Manager)', () => {
    const today = () => businessDate();
    const download = (c: Client, path: string) =>
      c
        .get(path)
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (x: Buffer) => chunks.push(x));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        });

    it('a custom period covers the days chosen and is compared with as many days just before', async () => {
      const from = addBusinessDays(today(), -6);
      const res = await ops.get(`/dashboards/me?period=custom&from=${from}&to=${today()}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.period).toBe('custom');
      expect(res.body.range).toEqual({
        from,
        to: today(),
        prevFrom: addBusinessDays(today(), -13),
        prevTo: addBusinessDays(today(), -7),
      });
      // Everything in this test was sold today, so the seven days hold the same money as today.
      const day = (await ops.get('/dashboards/me')).body.sections.sales;
      expect(res.body.sections.sales).toMatchObject({
        sales: day.sales,
        netRevenue: day.netRevenue,
      });
    });

    it('refuses an end date after today, dates out of order, and anyone but a manager', async () => {
      const tomorrow = addBusinessDays(today(), 1);
      expect(
        (await ops.get(`/dashboards/me?period=custom&from=${today()}&to=${tomorrow}`)).status,
      ).toBe(400);
      expect(
        (
          await ops.get(
            `/dashboards/me?period=custom&from=${today()}&to=${addBusinessDays(today(), -1)}`,
          )
        ).status,
      ).toBe(400);
      expect((await ops.get('/dashboards/me?period=custom')).status).toBe(400);
      expect(
        (await att.get(`/dashboards/me?period=custom&from=${today()}&to=${today()}`)).status,
      ).toBe(403);
    });

    it('exports a workbook of what the screen shows, with numbers as numbers, and audits it', async () => {
      const before = await t.prisma.auditLog.count({ where: { action: 'DASHBOARD_EXPORTED' } });
      const res = await download(admin, '/dashboards/me/export.xlsx?period=today');
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/spreadsheetml/);
      expect(res.headers['content-disposition']).toContain(
        `dashboard-${today()}-to-${today()}.xlsx`,
      );
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body as unknown as ExcelJS.Buffer);
      const sum = wb.getWorksheet('Summary')!;
      const value = (label: string) => {
        let v: unknown;
        sum.eachRow((r) => {
          if (r.getCell(1).value === label) v = r.getCell(2).value;
        });
        return v;
      };
      const screen = (await admin.get('/dashboards/me')).body.sections;
      expect(value('Revenue after returns')).toBe(Number(screen.sales.netRevenue));
      expect(value('Gross profit')).toBe(Number(screen.sales.grossProfit));
      expect(typeof value('Gross profit')).toBe('number');
      expect(value('Transactions')).toBe(screen.sales.sales);
      expect(value('Tills open')).toBe(screen.shifts.open);
      expect(wb.getWorksheet('Sales by day')!.rowCount).toBe(15); // header and 14 days
      expect(await t.prisma.auditLog.count({ where: { action: 'DASHBOARD_EXPORTED' } })).toBe(
        before + 1,
      );
    });

    it('the export is for managers only', async () => {
      expect((await att.get('/dashboards/me/export.xlsx')).status).toBe(403);
      expect((await supply.get('/dashboards/me/export.xlsx')).status).toBe(403);
      expect((await farm.get('/dashboards/me/export.xlsx')).status).toBe(403);
    });
  });

  describe('dashboard tiles from the design (trend, margin target, stock value, alerts)', () => {
    it('the sales trend has 14 business days ending today, a line per store, and agrees with "money in" for the day', async () => {
      const d = (await admin.get('/dashboards/me')).body;
      const trend = d.sections.salesTrend as {
        days: string[];
        series: { locationId: string; name: string; values: string[] }[];
      };
      expect(trend.days).toHaveLength(14);
      expect(trend.days.at(-1)).toBe(businessDate());
      expect(trend.days[0]).toBe(addBusinessDays(businessDate(), -13));
      expect(trend.series.map((s) => s.name).sort()).toEqual(['Cathedral store', 'Oda store']);
      expect(trend.series.every((s) => s.values.length === 14)).toBe(true);
      // Biggest store first (Cathedral 4,300 against Oda 2,000 today); the design draws the first one solid green.
      expect(trend.series[0]!.name).toBe('Cathedral store');
      expect(trend.series[0]!.values.at(-1)).toBe('4300.00');
      expect(trend.series[1]!.values.at(-1)).toBe('2000.00');
      expect(trend.series[0]!.values[0]).toBe('0.00'); // no sales 13 days ago: zero-filled, not missing
      const sumToday = trend.series.reduce((a, s) => a + Number(s.values.at(-1)), 0);
      expect(sumToday.toFixed(2)).toBe(d.sections.sales.netRevenue);
    });

    it('an attendant gets the trend for their own store only, and nothing about profit, margin or stock value', async () => {
      const d = (await att.get('/dashboards/me')).body;
      expect(d.sections.salesTrend.series).toHaveLength(1);
      // unitCode lets the web app draw the store in its own colour.
      expect(d.sections.salesTrend.series[0]).toMatchObject({
        locationId: cat,
        unitCode: 'CATHEDRAL',
        name: 'Cathedral store',
      });
      expect(d.sections.sales).not.toHaveProperty('marginMtd');
      expect(d.sections.sales).not.toHaveProperty('stockValue');
      expect(d.sections.sales).not.toHaveProperty('grossProfit');
      expect(JSON.stringify(d)).not.toMatch(/marginMtd|stockValue|targetPct|avgCost/);
    });

    it('the average sale is the takings over the number of sales', async () => {
      const d = (await ops.get('/dashboards/me')).body;
      expect(d.sections.sales.avgBasket).toBe('2050.00'); // 8,200.00 over 4 sales
      expect((await att.get('/dashboards/me')).body.sections.sales.avgBasket).toBe('2066.67'); // 6,200.00 over 3
    });

    it('a manager gets the month-to-date margin against the target in settings, and the stock value agrees with the valuation report', async () => {
      const d = (await ops.get('/dashboards/me')).body;
      expect(d.sections.sales.marginMtd).toEqual({
        pct: '52.4',
        targetPct: '20',
        from: `${businessDate().slice(0, 8)}01`,
        to: businessDate(),
      });
      const val = (await ops.get('/inventory/valuation')).body.valuation as {
        total: string;
        byLocation: { locationName: string; value: string }[];
      };
      expect(d.sections.sales.stockValue.total).toBe(val.total);
      expect(d.sections.sales.stockValue.byLocation).toEqual(val.byLocation);
      expect((await admin.get('/dashboards/me')).body.sections.sales.marginMtd.pct).toBe('52.4');
    });

    it('the margin target is a setting, not code: a newer value changes the dashboard', async () => {
      const row = await t.prisma.setting.create({
        data: { key: 'dashboard.marginTargetPct', value: 25, effectiveFrom: new Date() },
      });
      try {
        expect((await ops.get('/dashboards/me')).body.sections.sales.marginMtd.targetPct).toBe(
          '25',
        );
      } finally {
        await t.prisma.setting.delete({ where: { id: row.id } });
      }
      expect((await ops.get('/dashboards/me')).body.sections.sales.marginMtd.targetPct).toBe('20');
    });

    it('stock alerts name the worst items first: out soon before low, quantities only', async () => {
      const A = await t.prisma.product.findFirstOrThrow({ where: { name: 'Product A' } });
      const B = await t.prisma.product.findFirstOrThrow({ where: { name: 'Product B' } });
      await t.prisma.reorderSetting.createMany({
        data: [
          { productId: A.id, locationId: cat, minLevel: '60' }, // about 45 on the shelf: low (above half of 60)
          { productId: B.id, locationId: oda, minLevel: '200' }, // 46 on the shelf: under half of 200, out soon
        ],
      });
      try {
        const res = await admin.get('/dashboards/me');
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        const d = res.body;
        expect(d.sections.stockAlerts.total).toBeGreaterThanOrEqual(2);
        const items = d.sections.stockAlerts.items as {
          name: string;
          locationName: string;
          level: string;
        }[];
        expect(items.slice(0, 2).map((i) => `${i.name} · ${i.locationName} · ${i.level}`)).toEqual([
          'Product B · Oda store · OUT_SOON',
          'Product A · Cathedral store · LOW',
        ]);
        // The attendant sees their own store's alert, never the other store's, and no cost.
        const mineRes = await att.get('/dashboards/me');
        expect(mineRes.status, JSON.stringify(mineRes.body)).toBe(200);
        const mine = mineRes.body.sections.stockAlerts.items as {
          locationName: string;
        }[];
        expect(mine.every((i) => i.locationName === 'Cathedral store')).toBe(true);
        expect(JSON.stringify(mine)).not.toMatch(/avgCost|stockValue/);
      } finally {
        await t.prisma.reorderSetting.deleteMany({
          where: { productId: { in: [A.id, B.id] } },
        });
      }
    });

    it('the location switch narrows everything to one store, and a store cannot be switched to another one', async () => {
      const d = (await admin.get(`/dashboards/me?locationId=${oda}`)).body;
      expect(d.sections.sales.netRevenue).toBe('2000.00');
      expect(d.sections.salesTrend.series.map((s: { name: string }) => s.name)).toEqual([
        'Oda store',
      ]);
      expect((await attOda.get(`/dashboards/me?locationId=${cat}`)).status).toBe(403);
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('the cashier counter screen', () => {
    it("shows the store, the person's open till, and only their own sales and takings today", async () => {
      const r = await att.get('/dashboards/counter');
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.location).toMatchObject({ id: cat, name: 'Cathedral store' });
      expect(r.body.today).toBe(businessDate());
      expect(r.body.shift).toMatchObject({ status: 'OPEN', fromEarlierDay: false });
      expect(r.body.shift.openedOn).toBe(businessDate());
      expect(typeof r.body.shift.expectedCashNow).toBe('string');
      // Ngozi made S1 (2,500) and S4 (1,000) and had 1,000 of S1 refunded: 2 sales, 2,500 taken. The Ops Manager's S2 is not hers.
      expect(r.body.mySales).toEqual({ sales: 2, takings: '2500.00' });
      expect(JSON.stringify(r.body)).not.toMatch(NO_MONEY_INTERNALS);
    });

    it('a manager names the store, and gets their own sales there; without a store they are asked to choose one', async () => {
      const r = await ops.get(`/dashboards/counter?locationId=${cat}`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.mySales).toEqual({ sales: 1, takings: '1800.00' }); // S2 2,700 less R2 900
      expect((await ops.get('/dashboards/counter')).status).toBe(400);
    });

    it('a person with no open till at their store gets no shift, and cannot look at another store', async () => {
      const r = await attOda.get('/dashboards/counter');
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.location.id).toBe(oda);
      expect(r.body.shift).toBeNull();
      expect((await attOda.get(`/dashboards/counter?locationId=${cat}`)).status).toBe(403);
    });

    it('a till left open from an earlier day is flagged, going by the Lagos day', async () => {
      const u = await t.prisma.user.findFirstOrThrow({ where: { name: 'Ngozi Eze' } });
      const open = await t.prisma.shift.findFirstOrThrow({
        where: { userId: u.id, status: 'OPEN', locationId: cat },
      });
      await t.prisma.shift.update({
        where: { id: open.id },
        data: { openedAt: new Date(Date.now() - 2 * 86_400_000) },
      });
      try {
        const r = await att.get('/dashboards/counter');
        expect(r.body.shift.fromEarlierDay).toBe(true);
        expect(r.body.shift.openedOn).toBe(addBusinessDays(businessDate(), -2));
      } finally {
        await t.prisma.shift.update({ where: { id: open.id }, data: { openedAt: open.openedAt } });
      }
      expect((await att.get('/dashboards/counter')).body.shift.fromEarlierDay).toBe(false);
    });

    it('is refused to someone who is not signed in', async () => {
      expect((await t.http().get('/api/v1/dashboards/counter')).status).toBe(401);
    });
  });

  // ------------------------------------------------------------------------------------------------------------
  describe('periods', () => {
    it('moving a sale to an earlier day moves it out of today and into the right earlier row', async () => {
      const earlier = addBusinessDays(businessDate(), -10);
      await t.prisma.sale.update({
        where: { id: s3 },
        data: { businessDate: new Date(`${earlier}T00:00:00Z`) },
      });
      const today = await report(ops, 'sales.daily', `from=${businessDate()}&to=${businessDate()}`);
      expect(today.totals.net).toBe('6200.00');
      const wide = await report(ops, 'sales.daily', `from=${earlier}&to=${businessDate()}`);
      expect(wide.rows.map((r) => r.label)).toEqual([earlier, businessDate()]);
      expect(wide.rows[0]).toMatchObject({ net: '2000.00' });
      expect((await ops.get('/dashboards/me')).body.sections.sales.revenue).toBe('6200.00');
    });
  });
});
