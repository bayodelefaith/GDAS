import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, addBusinessDays, businessDate } from '@gdas/shared';
import { UnpricedFarmSalesService } from '../../src/farms/unpriced-sales.service';
import { NotificationsService } from '../../src/notifications/notifications.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SettingsService } from '../../src/settings/settings.service';
import { SummaryBuilderService } from '../../src/reports/summary-builder.service';
import { startTestApp, type TestApp } from '../helpers/harness';

/**
 * docs/13 #5 (farm sales waiting for a price), #16 (voiding a pig sale) and C8 (harvest to sale, per crop cycle).
 */
describe('stage 4: farm sales waiting for a price, voiding a pig sale, harvest to sale', () => {
  let t: TestApp;
  type Client = Awaited<ReturnType<TestApp['as']>>;
  let admin: Client;
  let ops: Client;
  let akure: Client;
  let opsId: string;
  let akureFarm: string;
  const today = businessDate();
  const tag = randomBytes(3).toString('hex');

  beforeAll(async () => {
    t = await startTestApp();
    admin = await t.as(await t.createUser({ role: Role.ADMIN }));
    const o = await t.createUser({ role: Role.OPS_MANAGER });
    opsId = o.id;
    ops = await t.as(o);
    akure = await t.as(await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] }));
    const farms = (await admin.get('/farms')).body as { items: { id: string; name: string }[] };
    akureFarm = farms.items.find((f) => f.name === 'Akure farm')!.id;
  });
  afterAll(async () => {
    await t?.close();
  });

  describe('farm sales waiting for a price (docs/13 #5)', () => {
    let oldSale: string;

    beforeAll(async () => {
      // A sale recorded five days ago and never priced (Ops, with a reason, so it needs no harvest).
      const r = await ops.post('/farm-sales', {
        farmId: akureFarm,
        date: addBusinessDays(today, -5),
        qtySold: '7',
        buyerName: 'Walk-in',
        reason: 'Gate sale before the harvest was recorded',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      oldSale = r.body.number as string;
    });

    it('are an attention item on the Admin and Ops dashboards, with the oldest date', async () => {
      const d = (await ops.get('/dashboards/me')).body as {
        attention: { key: string; label: string; count: number; link: string }[];
      };
      const item = d.attention.find((a) => a.key === 'farmSalesUnpriced');
      expect(item).toMatchObject({ count: 1, link: '/farms/sales?status=RECORDED' });
      expect(item!.label).toMatch(
        /^Farm sales waiting for a price \(oldest \d{1,2} \w{3} \d{4}\)$/,
      );
      const farmView = (await akure.get('/dashboards/me')).body as { attention: { key: string }[] };
      expect(farmView.attention.some((a) => a.key === 'farmSalesUnpriced')).toBe(false);
    });

    it('a daily job reminds the Admin and Ops once a day, past the setting', async () => {
      // The job lives in the worker; built here from the same services.
      const job = new UnpricedFarmSalesService(
        t.app.get(PrismaService),
        t.app.get(NotificationsService),
        t.app.get(SettingsService),
      );
      const first = await job.run(today);
      expect(first.waiting).toBe(1);
      expect(first.sent).toBeGreaterThanOrEqual(2);
      expect((await job.run(today)).sent).toBe(0); // once a day per person
      const note = await t.prisma.inAppNotification.findFirstOrThrow({
        where: { userId: opsId, type: 'farm.sales_unpriced' },
      });
      expect(note.title).toBe('1 farm sale waiting for a price');
      expect(note.body).toContain(oldSale);
      // with the setting at 10 days, a 5-day-old sale is not yet worth a reminder
      await t.prisma.setting.updateMany({
        where: { key: 'farms.unpricedSaleAlertDays' },
        data: { value: 10 },
      });
      expect((await job.run(addBusinessDays(today, 1))).waiting).toBe(0);
    });

    it('are listed in the weekly summary', async () => {
      const s = await t.app
        .get(SummaryBuilderService)
        .weekly(addBusinessDays(today, -6), today, [today]);
      const section = s.sections.find((x) => x.title === 'Farm sales waiting for a price')!;
      expect(section.rows.map((r) => r.number)).toContain(oldSale);
    });
  });

  describe('voiding a pig sale (docs/13 #16)', () => {
    const day = today;
    const customer = async () => {
      const c = await t.prisma.customer.create({
        data: {
          name: `Pig buyer ${randomBytes(2).toString('hex')}`,
          phone: `+234805${randomBytes(4).readUInt32BE(0).toString().padStart(7, '1').slice(0, 7)}`,
          creditStatus: 'APPROVED',
          creditLimit: '1000000',
        },
      });
      return c.id;
    };

    it('the Admin voids a sale with a reason; its invoice is cancelled and it counts nowhere', async () => {
      const month = day.slice(0, 7);
      const revenue = async () =>
        Number((await admin.get(`/piggery/summary?month=${month}`)).body.sales?.amount ?? 0);
      const before = await revenue();
      const s = await ops.post('/piggery/sales', {
        date: day,
        customerId: await customer(),
        pigsCount: 3,
        amount: '90000.00',
        amountPaidNow: '0.00',
      });
      expect(s.status, JSON.stringify(s.body)).toBe(201);
      expect(s.body.invoice).toBeTruthy();
      expect(await revenue()).toBe(before + 90000);

      expect(
        (await ops.post(`/piggery/sales/${s.body.id}/void`, { reason: 'Wrong buyer' })).status,
      ).toBe(403);
      expect((await admin.post(`/piggery/sales/${s.body.id}/void`, { reason: 'x' })).status).toBe(
        400,
      );
      const v = await admin.post(`/piggery/sales/${s.body.id}/void`, {
        reason: 'Entered against the wrong buyer',
      });
      expect(v.status, JSON.stringify(v.body)).toBe(200);
      expect(v.body.status).toBe('VOIDED');
      const inv = await t.prisma.invoice.findFirstOrThrow({ where: { pigSaleId: s.body.id } });
      expect(inv.status).toBe('CANCELLED');
      expect(await revenue()).toBe(before);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'PIG_SALE_VOIDED', entityId: s.body.id },
        }),
      ).toBe(1);
      expect(
        (await admin.post(`/piggery/sales/${s.body.id}/void`, { reason: 'Again, by mistake' }))
          .status,
      ).toBe(409);
    });

    it('is refused once money has been paid on its invoice', async () => {
      const cust = await customer();
      const s = await ops.post('/piggery/sales', {
        date: day,
        customerId: cust,
        pigsCount: 2,
        amount: '60000.00',
        amountPaidNow: '0.00',
      });
      const pay = await admin.post('/customer-payments', {
        customerId: cust,
        amount: '10000',
        method: 'TRANSFER',
        reference: `PIG-${tag}`,
      });
      expect(pay.status, JSON.stringify(pay.body)).toBe(201);
      const v = await admin.post(`/piggery/sales/${s.body.id}/void`, {
        reason: 'Wrong amount entered',
      });
      expect(v.status).toBe(409);
      expect(JSON.stringify(v.body)).toMatch(/Money has been recorded/);
    });
  });

  describe('harvest to sale, by crop cycle (docs/13 C8)', () => {
    it('shows harvested, shared out and not accounted for per cycle, and sales with no harvest', async () => {
      const plot = await ops.post(`/farms/${akureFarm}/plots`, {
        code: `P-${tag}`,
        areaM2: '5000',
      });
      const crop = (await admin.post('/advisory/crops', { name: `Okra ${tag}` })).body.id as string;
      const c = await akure.post('/crop-cycles', {
        plotId: plot.body.id,
        cropId: crop,
        startDate: addBusinessDays(today, -20),
      });
      await akure.post(`/crop-cycles/${c.body.id}/status`, { version: 1, status: 'GROWING' });
      const h = await akure.post(`/crop-cycles/${c.body.id}/harvests`, {
        date: today,
        marketableQty: '100',
      });
      await akure.post(`/harvests/${h.body.id}/allocations`, { destination: 'SUPPLY', qty: '40' });
      await akure.post(`/harvests/${h.body.id}/allocations`, { destination: 'WASTE', qty: '5' });
      await akure.post('/farm-sales', {
        farmId: akureFarm,
        harvestId: h.body.id,
        date: today,
        qtySold: '30',
        buyerName: 'Market',
      });
      const r = await ops.get(`/reports/farm.harvest-reconciliation?from=${today}&to=${today}`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const row = r.body.rows.find((x: { cycle: string }) => x.cycle === c.body.number);
      expect(row).toMatchObject({
        harvested: '100.000',
        supply: '40.000',
        directSale: '30.000',
        waste: '5.000',
        unallocated: '25.000',
      });
      expect(JSON.stringify(r.body)).not.toMatch(/unitPrice|total"|net"/);
      expect(
        (await akure.get(`/reports/farm.harvest-reconciliation?from=${today}&to=${today}`)).status,
      ).toBe(200);
    });
  });
});
