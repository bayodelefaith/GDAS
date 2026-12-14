import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { ApprovalsService } from '../../src/approvals/approvals.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;

/**
 * D42: the Sales Manager works at Cathedral and Oda: sales with cost and margin, stock, the catalogue and store prices,
 * purchasing up to the PO threshold, advisory, and the store approvals. Nothing at the farms, supply or piggery, and no
 * finance, payroll, vendor bills, credit control, settings or users.
 */
describe('Sales Manager (D42)', () => {
  let t: TestApp;
  let approvals: ApprovalsService;
  let admin: Client;
  let sm: Client;
  let smId: string;
  let att: { id: string; name: string };
  let cat: string;
  let oda: string;
  let akr: string;
  let n = 0;

  beforeAll(async () => {
    t = await startTestApp();
    approvals = t.app.get(ApprovalsService);
    approvals.register('TRANSFER', { onApproved: async () => undefined });
    approvals.register('DISCOUNT', { onApproved: async () => undefined });
    cat = await locationId(t, 'LOC-CAT');
    oda = await locationId(t, 'LOC-ODA');
    akr = await locationId(t, 'LOC-AKR');
    admin = await t.as(await t.createUser({ role: Role.ADMIN }));
    const s = await t.createUser({
      role: Role.SALES_MANAGER,
      locationCodes: ['LOC-CAT', 'LOC-ODA'],
    });
    smId = s.id;
    sm = await t.as(s);
    att = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
  });
  afterAll(async () => {
    await t?.close();
  });

  const ask = (over: Partial<Parameters<ApprovalsService['request']>[0]>) =>
    t.prisma.$transaction((tx) =>
      approvals.request(
        {
          type: 'TRANSFER',
          entityType: 'Transfer',
          entityId: `T-${++n}`,
          summary: 'Move 10 bags',
          ...over,
        },
        att,
        tx,
      ),
    );

  const vendorWith = async (price: string) => {
    const v = await admin.post('/vendors', { name: `SM vendor ${++n}` });
    expect(v.status, JSON.stringify(v.body)).toBe(201);
    const p = await mkProduct(t, { name: `SM item ${n}` });
    const pack = await t.prisma.productPack.create({
      data: {
        productId: p.id,
        name: 'carton',
        uom: 'EACH',
        unitsPerPack: '12',
        isPurchasable: true,
      },
    });
    const l = await admin.post(`/vendors/${v.body.id}/products`, {
      productId: p.id,
      packId: pack.id,
      price,
      isPreferred: true,
    });
    expect(l.status, JSON.stringify(l.body)).toBe(201);
    return { vendorId: v.body.id as string, productId: p.id, packId: pack.id };
  };

  describe('approvals inbox', () => {
    it('sees and decides requests at their stores only', async () => {
      const mine = await ask({ locationId: cat, toLocationId: oda });
      const farm = await ask({ locationId: akr, toLocationId: cat });
      const ids = (await sm.get('/approvals?status=PENDING')).body.items.map(
        (i: { id: string }) => i.id,
      );
      expect(ids).toContain(mine.id);
      expect(ids).not.toContain(farm.id);
      expect((await sm.get(`/approvals/${farm.id}`)).status).toBe(403);
      expect((await sm.post(`/approvals/${farm.id}/approve`, {})).status).toBe(403);
      expect((await sm.post(`/approvals/${mine.id}/approve`, {})).status).toBe(200);
    });

    it('is told about requests at their stores', async () => {
      const r = await ask({ type: 'DISCOUNT', entityType: 'Sale', locationId: oda });
      expect(
        await t.prisma.inAppNotification.count({
          where: { userId: smId, entityId: r.id, type: 'approval.requested' },
        }),
      ).toBe(1);
    });
  });

  describe('purchasing', () => {
    it('prices, approves and previews the send of an order up to ₦200,000 for their store', async () => {
      const it1 = await vendorWith('10000');
      const o = await sm.post('/purchase-orders', {
        vendorId: it1.vendorId,
        deliveryLocationId: oda,
        lines: [
          { productId: it1.productId, packId: it1.packId, qtyPacks: '20', unitPrice: '10000' },
        ],
      });
      expect(o.status, JSON.stringify(o.body)).toBe(201);
      expect(o.body.total).toBe('200000.00');
      const a = await sm.post(`/purchase-orders/${o.body.id}/approve`, {});
      expect(a.status, JSON.stringify(a.body)).toBe(201);
      expect(a.body.status).toBe('APPROVED');
      expect(a.body).not.toHaveProperty('lpos');
      expect(a.body).not.toHaveProperty('payment');
      expect((await sm.get(`/purchase-orders/${o.body.id}/send-preview?mode=send`)).status).toBe(
        200,
      );
    });

    it('may not approve above ₦200,000', async () => {
      const it2 = await vendorWith('10000');
      const o = await sm.post('/purchase-orders', {
        vendorId: it2.vendorId,
        deliveryLocationId: cat,
        lines: [
          { productId: it2.productId, packId: it2.packId, qtyPacks: '21', unitPrice: '10000' },
        ],
      });
      expect(o.status, JSON.stringify(o.body)).toBe(201);
      const a = await sm.post(`/purchase-orders/${o.body.id}/approve`, {});
      expect(a.status).toBe(403);
      expect(a.body.error.code).toBe('THRESHOLD_EXCEEDED');
    });

    it("cannot see or act on another place's order", async () => {
      const it3 = await vendorWith('500');
      const o = await admin.post('/purchase-orders', {
        vendorId: it3.vendorId,
        deliveryLocationId: akr,
        lines: [{ productId: it3.productId, packId: it3.packId, qtyPacks: '1', unitPrice: '500' }],
      });
      expect(o.status, JSON.stringify(o.body)).toBe(201);
      expect((await sm.get(`/purchase-orders/${o.body.id}`)).status).toBe(404);
      expect((await sm.post(`/purchase-orders/${o.body.id}/approve`, {})).status).toBe(404);
      expect((await sm.get(`/purchase-orders/${o.body.id}/messages`)).status).toBe(404);
      const list = (await sm.get('/purchase-orders?pageSize=100')).body.items.map(
        (i: { id: string }) => i.id,
      );
      expect(list).not.toContain(o.body.id);
    });

    it('sees the order figures without vendor bills, and never the payables', async () => {
      const s = await sm.get('/purchase-orders/summary');
      expect(s.status).toBe(200);
      expect(s.body).not.toHaveProperty('payablesDue');
      expect((await admin.get('/purchase-orders/summary')).body).toHaveProperty('payablesDue');
      for (const path of [
        '/payables/aging',
        '/vendor-invoices',
        '/vendor-payments',
        '/vendor-returns',
      ])
        expect((await sm.get(path)).status, path).toBe(403);
    });
  });

  describe('stock, catalogue and prices', () => {
    it('sees stock and its value at their stores, not elsewhere', async () => {
      expect((await sm.get(`/stock?locationId=${cat}`)).status).toBe(200);
      expect((await sm.get(`/stock?locationId=${akr}`)).status).toBe(403);
      const v = await sm.get('/inventory/valuation');
      expect(v.status, JSON.stringify(v.body)).toBe(200);
    });

    it('sets store prices, but not farm produce prices or the restricted flag', async () => {
      const input = await mkProduct(t, { name: `SM price ${++n}` });
      const ok = await sm.post(`/products/${input.id}/prices`, { sellingPrice: '1500' });
      expect(ok.status, JSON.stringify(ok.body)).toBe(201);
      const produce = await mkProduct(t, {
        name: `SM produce ${n}`,
        type: 'PRODUCE',
        baseUom: 'KG',
      });
      expect(
        (await sm.post(`/products/${produce.id}/prices`, { sellingPrice: '900' })).status,
      ).toBe(403);
      const row = await t.prisma.product.findUniqueOrThrow({ where: { id: input.id } });
      expect(
        (
          await sm.patch(`/products/${input.id}`, {
            version: row.version,
            isRestricted: true,
          })
        ).status,
      ).toBe(403);
    });
  });

  describe('what stays with the Admin and Operations Manager', () => {
    it('no finance, payroll, expenses or their reports', async () => {
      expect((await sm.get('/payroll/employees')).status).toBe(403);
      expect((await sm.get('/expenses')).status).toBe(403);
      expect((await sm.get('/reports/finance.revenue')).status).toBe(404);
      expect((await sm.get('/reports/payroll.summary')).status).toBe(404);
      expect((await sm.get('/reports/sales.profit')).status).toBe(200);
    });

    it('sees customers and balances but not credit limits', async () => {
      const c = await admin.post('/customers', {
        name: `SM customer ${++n}`,
        phone: '08031234567',
      });
      expect(c.status, JSON.stringify(c.body)).toBe(201);
      const r = await sm.get(`/customers/${c.body.id}`);
      expect(r.status).toBe(200);
      expect(r.body).not.toHaveProperty('creditLimit');
      expect(
        (await sm.post(`/customers/${c.body.id}/credit/approve`, { creditLimit: '1000' })).status,
      ).toBe(403);
    });
  });

  it('gets the Sales dashboard with margin and stock value for their stores', async () => {
    const d = await sm.get('/dashboards/me?period=today');
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    expect(d.body.title).toBe('Sales dashboard');
    expect(d.body.sections.sales).toHaveProperty('grossProfit');
    expect(d.body.sections.sales).toHaveProperty('stockValue');
    expect(d.body.sections).not.toHaveProperty('receivables');
    expect(d.body.sections).not.toHaveProperty('finance');
    expect(d.body.sections).not.toHaveProperty('payroll');
    expect(d.body.sections).not.toHaveProperty('farm');
    expect(d.body.sections).not.toHaveProperty('supply');
  });
});
