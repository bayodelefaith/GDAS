import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, businessDate } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { SupplyDigestService } from '../../src/supply/supply-digest.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
type Row = Record<string, string | number | null>;
interface Report {
  columns: { key: string }[];
  rows: Row[];
  totals?: Row;
}
const addDays = (bd: string, n: number) => {
  const d = new Date(`${bd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const MONEY = /cost|price|amount|profit|income|revenue|fee/i;

/** Phase 5, slice 6c: traceability, the farm and supply reports, the farm and supply dashboards and the supply digest. */
describe('farm and supply reports, dashboards and digest', () => {
  let t: TestApp;
  let admin: Client;
  let ops: Client;
  let opsId: string;
  let akure: Client;
  let ibadan: Client;
  let officer: Client;
  let officerId: string;
  let attendant: Client;
  let adminId: string;
  const tag = randomBytes(2).toString('hex');
  const today = businessDate();
  let seq = 0;
  const code = () => `R${tag}-${(seq += 1)}`.toUpperCase();
  let akureFarm: string;
  let akureStore: string;
  let cathedral: string;
  let maize: string;
  let cycleId: string;
  let harvestId: string;
  let tomatoes: { id: string };
  let produce: { id: string };

  const id = (r: { body: unknown }) => (r.body as { id: string }).id;
  const report = async (c: Client, key: string, qs = `from=${addDays(today, -60)}&to=${today}`) => {
    const r = await c.get(`/reports/${key}?${qs}`);
    expect(r.status, `${key}: ${JSON.stringify(r.body)}`).toBe(200);
    return r.body as Report;
  };

  beforeAll(async () => {
    t = await startTestApp();
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    const o = await t.createUser({ role: Role.OPS_MANAGER });
    opsId = o.id;
    ops = await t.as(o);
    akure = await t.as(await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] }));
    ibadan = await t.as(
      await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-IBD'] }),
    );
    const of = await t.createUser({ role: Role.SUPPLY_OFFICER, locationCodes: ['LOC-SUP-HOLD'] });
    officerId = of.id;
    officer = await t.as(of);
    attendant = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    const farms = (await admin.get('/farms')).body as {
      items: { id: string; name: string; locationId: string }[];
    };
    const f = farms.items.find((x) => x.name === 'Akure farm')!;
    akureFarm = f.id;
    akureStore = f.locationId;
    cathedral = (await t.prisma.location.findUniqueOrThrow({ where: { code: 'LOC-CAT' } })).id;
    maize = id(await admin.post('/advisory/crops', { name: `Maize ${tag}` }));
    tomatoes = await mkProduct(t, {
      name: `Tomatoes ${tag}`,
      type: 'PRODUCE',
      baseUom: 'KG',
      allowDecimalQty: true,
    });
    produce = await mkProduct(t, {
      name: `Store tomatoes ${tag}`,
      type: 'PRODUCE',
      baseUom: 'KG',
      allowDecimalQty: true,
    });

    // a crop cycle with treatments 3 and 20 days ago, a nursery sowing, a harvest and its allocations
    const spray = await mkProduct(t, {
      name: `Spray ${tag}`,
      kind: 'AGROCHEMICAL',
      baseUom: 'L',
      allowDecimalQty: true,
    });
    const plain = await mkProduct(t, {
      name: `Plain ${tag}`,
      kind: 'FERTILIZER',
      baseUom: 'KG',
      allowDecimalQty: true,
    });
    for (const p of [spray, plain])
      await t.prisma.$transaction((tx) =>
        t.app.get(InventoryService).post(tx, {
          type: 'OPENING',
          productId: p.id,
          locationId: akureStore,
          qty: '100',
          unitCost: '10',
          refType: 'OpeningStock',
          refId: 'test',
          createdById: adminId,
        }),
      );
    const problem = await t.prisma.problem.create({
      data: { name: `Aphids ${tag}`, kind: 'PEST', subject: 'CROP' },
    });
    await t.prisma.protocol.create({
      data: {
        problemId: problem.id,
        subject: 'CROP',
        cropId: maize,
        productId: spray.id,
        efficacyRating: 4,
        dosePerKnapsack: '30',
        dosePerKnapsackUom: 'ML',
        phiDays: 7,
        stageIds: [],
        animalClassIds: [],
        isDemo: true,
      },
    });
    const plot = id(await ops.post(`/farms/${akureFarm}/plots`, { code: code(), areaM2: '10000' }));
    cycleId = id(
      await akure.post('/crop-cycles', {
        plotId: plot,
        cropId: maize,
        startDate: addDays(today, -40),
      }),
    );
    await akure.post(`/crop-cycles/${cycleId}/status`, { version: 1, status: 'GROWING' });
    const dose = (productId: string, days: number) => ({
      kind: 'INSECTICIDE',
      productId,
      qtyUsedBase: '2',
      appliedDate: addDays(today, days),
    });
    for (const [pid, days] of [
      [spray.id, -3],
      [spray.id, -20],
      [plain.id, -10],
    ] as const) {
      const r = await akure.post(`/crop-cycles/${cycleId}/treatments`, {
        ...dose(pid, days),
        acknowledgements: ['ROTATION_SAME_MOA', 'MAX_APPLICATIONS'],
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
    }
    const nursery = id(
      await akure.post('/nursery-batches', {
        farmId: akureFarm,
        cropId: maize,
        cropCycleId: cycleId,
        sowDate: addDays(today, -35),
        qtySown: 200,
      }),
    );
    expect(
      (await akure.patch(`/nursery-batches/${nursery}`, { numberGerminated: 170 })).status,
    ).toBe(200);
    harvestId = id(
      await akure.post(`/crop-cycles/${cycleId}/harvests`, {
        date: today,
        marketableQty: '100',
        wasteQty: '8',
      }),
    );
    for (const b of [
      { destination: 'SUPPLY', qty: '40' },
      { destination: 'STORE', qty: '30', locationId: cathedral, productId: produce.id },
      { destination: 'DIRECT_SALE', qty: '10', buyerName: 'Mama Tolu' },
      { destination: 'WASTE', qty: '5' },
    ])
      expect((await akure.post(`/harvests/${harvestId}/allocations`, b)).status).toBe(201);
    await t.prisma.farmTask.create({
      data: {
        farmId: akureFarm,
        title: `Late job ${tag}`,
        type: 'WEED',
        dueDate: new Date(`${addDays(today, -4)}T00:00:00Z`),
        createdById: adminId,
      },
    });
  });
  afterAll(async () => {
    await t?.close();
  });

  describe('traceability', () => {
    it('shows the plot, crop cycle, seed, every treatment and whether each waiting period had passed, with no money', async () => {
      const r = await akure.get(`/harvests/${harvestId}/traceability`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const tr = r.body as {
        harvest: { number: string };
        farmName: string;
        plot: { areaM2: string };
        cycle: { number: string; crop: string };
        seedLots: { nursery: string }[];
        treatments: {
          date: string;
          product: string;
          daysBeforeHarvest: number;
          waitingPeriodDays: number | null;
          waitingPeriod: string;
        }[];
        destinations: { destination: string; qty: string }[];
      };
      expect(tr).toMatchObject({
        farmName: 'Akure farm',
        plot: { areaM2: '10000' },
        cycle: { crop: `Maize ${tag}` },
      });
      expect(tr.seedLots).toHaveLength(1); // the nursery sowing
      expect(tr.treatments).toHaveLength(3);
      const by = (days: number) => tr.treatments.find((x) => x.daysBeforeHarvest === days)!;
      expect(by(3)).toMatchObject({ waitingPeriodDays: 7, waitingPeriod: 'TOO_SOON' });
      expect(by(20)).toMatchObject({ waitingPeriodDays: 7, waitingPeriod: 'OK' });
      expect(by(10)).toMatchObject({ waitingPeriodDays: null, waitingPeriod: 'UNKNOWN' });
      expect(tr.destinations.map((d) => d.destination).sort()).toEqual([
        'DIRECT_SALE',
        'STORE',
        'SUPPLY',
        'WASTE',
      ]);
      expect(Object.keys(JSON.parse(JSON.stringify(tr))).some((k) => MONEY.test(k))).toBe(false);
      expect(JSON.stringify(tr)).not.toMatch(/unitCost|price|amount/i);
      expect((await ibadan.get(`/harvests/${harvestId}/traceability`)).status).toBe(404);
      expect((await officer.get(`/harvests/${harvestId}/traceability`)).status).toBe(403);
      expect((await ops.get(`/harvests/${harvestId}/traceability`)).status).toBe(200);
    });
  });

  describe('farm reports', () => {
    it('are listed for the farm manager without the money one, and the money one for the Admin and Operations Manager', async () => {
      const keys = async (c: Client) =>
        ((await c.get('/reports')).body.items as { key: string }[]).map((i) => i.key);
      const mine = await keys(akure);
      expect(mine).toEqual(
        expect.arrayContaining([
          'farm.cycle-summary',
          'farm.yield',
          'farm.treatments',
          'farm.harvest-destinations',
          'farm.germination',
          'farm.tasks',
        ]),
      );
      expect(mine).not.toContain('farm.cycle-money');
      expect(await keys(ops)).toContain('farm.cycle-money');
      expect((await akure.get('/reports/farm.cycle-money')).status).toBe(404);
      expect((await attendant.get('/reports/farm.yield')).status).toBe(404);
    });

    it('the cycle summary and yield are in kilograms and per hectare', async () => {
      const s = await report(akure, 'farm.cycle-summary');
      const row = s.rows.find((r) => r.plot !== undefined && r.crop === `Maize ${tag}`)!;
      expect(row).toMatchObject({
        marketableKg: '100.000',
        wasteKg: '8.000',
        kgPerHectare: '100.000',
        status: 'HARVESTING',
      });
      expect(row.wastePct).toBe('7.4'); // 8 of 108
      const y = await report(akure, 'farm.yield');
      expect(y.rows.find((r) => r.crop === `Maize ${tag}`)).toMatchObject({
        cycles: 1,
        hectares: '1.000',
        marketableKg: '100.000',
        kgPerHectare: '100.000',
      });
    });

    it('the treatments, harvest destinations, germination and tasks reports add up', async () => {
      const tr = await report(akure, 'farm.treatments');
      expect(tr.rows.filter((r) => r.crop === `Maize ${tag}`)).toHaveLength(3);
      const d = await report(akure, 'farm.harvest-destinations');
      expect(d.rows.find((r) => r.crop === `Maize ${tag}`)).toMatchObject({
        marketableKg: '100.000',
        store: '30.000',
        supply: '40.000',
        directSale: '10.000',
        waste: '5.000',
        remaining: '15.000',
      });
      const g = await report(akure, 'farm.germination');
      expect(g.rows.find((r) => r.crop === `Maize ${tag}`)).toMatchObject({
        sown: 200,
        germinated: 170,
        germinationPct: '85.0000',
      });
      const k = await report(akure, 'farm.tasks');
      const late = k.rows.find((r) => r.title === `Late job ${tag}`)!;
      expect(late).toMatchObject({ late: 'Yes', farm: 'Akure farm' });
    });

    it('a farm manager sees their own farm only, and no report column is money', async () => {
      const own = await report(ibadan, 'farm.cycle-summary');
      expect(own.rows.some((r) => r.crop === `Maize ${tag}`)).toBe(false);
      for (const key of [
        'farm.cycle-summary',
        'farm.yield',
        'farm.treatments',
        'farm.harvest-destinations',
        'farm.germination',
        'farm.tasks',
      ]) {
        const rep = await report(akure, key);
        expect(
          rep.columns.filter((c) => MONEY.test(c.key)).map((c) => c.key),
          key,
        ).toEqual([]);
      }
      const x = await akure.get('/reports/farm.yield/export.xlsx?from=2026-01-01&to=2026-12-31');
      expect(x.status).toBe(200);
    });

    it('the cycle money report shows cost, income and profit to the Admin and Operations Manager', async () => {
      const m = await report(ops, 'farm.cycle-money');
      const row = m.rows.find((r) => r.crop === `Maize ${tag}`)!;
      expect(row).toBeTruthy();
      // 3 treatments of 2 units at 10.00 each
      expect(row).toMatchObject({ cost: '60.00', status: 'HARVESTING' });
      expect(Number(row.income)).toBeGreaterThanOrEqual(0);
      expect(m.totals).toBeTruthy();
    });
  });

  describe('supply reports and dashboards', () => {
    let delivered: string;

    beforeAll(async () => {
      const buyer = (
        await t.prisma.customer.create({
          data: {
            name: `Hotel ${tag}`,
            isSupplyBuyer: true,
            creditStatus: 'APPROVED',
            creditLimit: '100000000',
          } as never,
        })
      ).id;
      const mk = async (kg: string, over: Record<string, unknown> = {}) => {
        const r = await officer.post('/supply-orders', {
          destinationType: 'EXTERNAL_BUYER',
          customerId: buyer,
          lines: [{ productId: tomatoes.id, qtyRequestedKg: kg }],
          ...over,
        });
        expect(r.status, JSON.stringify(r.body)).toBe(201);
        return r.body as { id: string; lines: { id: string }[] };
      };
      const o = await mk('50', { requiredDate: today });
      delivered = o.id;
      const src = id(await officer.post('/supply-sources', { name: `Mile 12 ${tag}` }));
      const c = await officer.post(`/supply-orders/${o.id}/lines/${o.lines[0]!.id}/sourcings`, {
        sourceId: src,
        collectedAt: today,
        qtyCollectedKg: '52',
        wasteAtPickupKg: '2',
      });
      const sid = (c.body as { lines: { sourcings: { id: string }[] }[] }).lines[0]!.sourcings[0]!
        .id;
      await ops.patch(`/supply-sourcings/${sid}/price`, { purchasePricePerKg: '100' });
      const trip = await officer.post('/delivery-trips', {
        tripDate: today,
        orders: [{ supplyOrderId: o.id, lines: [{ lineId: o.lines[0]!.id, kg: '50' }] }],
      });
      await ops.post(`/delivery-trips/${id(trip)}/cost`, {
        cost: '500.00',
        allocationBasis: 'WEIGHT',
      });
      expect(
        (
          await officer.post(`/supply-orders/${o.id}/delivery`, {
            receivedByName: 'Chef',
            lines: [{ lineId: o.lines[0]!.id, qtyDeliveredKg: '50', qtyRejectedKg: '5' }],
          })
        ).status,
      ).toBe(201);
      await ops.post(`/supply-orders/${o.id}/prices`, {
        lines: [{ lineId: o.lines[0]!.id, pricePerKg: '300.00' }],
      });
      // one more due today and not sourced, and a collection with no price
      await mk('10', { requiredDate: today });
      const o3 = await mk('20');
      await officer.post(`/supply-orders/${o3.id}/lines/${o3.lines[0]!.id}/sourcings`, {
        sourceId: src,
        collectedAt: today,
        qtyCollectedKg: '20',
      });
    });

    it('the weekly sheet has a row per collection; only the Admin and Operations Manager get the price columns', async () => {
      const mine = await report(officer, 'supply.weekly-tracker');
      expect(mine.columns.map((c) => c.key)).not.toContain('purchasePricePerKg');
      expect(mine.columns.filter((c) => MONEY.test(c.key))).toEqual([]);
      const row = mine.rows.find(
        (r) => r.order !== undefined && r.source === `Mile 12 ${tag}` && r.collectedKg === '52',
      )!;
      expect(row).toMatchObject({
        vegetable: `Tomatoes ${tag}`,
        goodKg: '50.000',
        destination: `Hotel ${tag}`,
      });
      expect(JSON.stringify(mine.rows)).not.toMatch(/purchase/i);
      const boss = await report(ops, 'supply.weekly-tracker');
      expect(boss.columns.map((c) => c.key)).toEqual(
        expect.arrayContaining(['purchasePricePerKg', 'totalPurchaseCost']),
      );
      expect(boss.rows.find((r) => r.collectedKg === '52')).toMatchObject({
        purchasePricePerKg: '100',
        totalPurchaseCost: '5200',
      });
    });

    it('waste and deliveries are in kilograms; the order profit report is for the Admin and Operations Manager', async () => {
      const w = await report(officer, 'supply.waste');
      expect(w.rows.find((r) => r.stage === 'Turned away by the buyer')).toMatchObject({
        kg: '5.000',
      });
      expect(w.rows.find((r) => r.stage === 'Sorted out at pickup')!.kg).not.toBe('0.000');
      const d = await report(officer, 'supply.deliveries');
      expect(d.rows.find((r) => r.acceptedKg === '45.000')).toMatchObject({
        onTime: 'Yes',
        rejectedKg: '5.000',
      });
      expect((await officer.get('/reports/supply.order-profit')).status).toBe(404);
      const p = await report(admin, 'supply.order-profit');
      // 52 kg bought at 100.00, 500.00 of trip, 45 kg accepted at 300.00
      expect(p.rows.find((r) => r.acceptedKg === '45.000')).toMatchObject({
        totalCost: '5700.00',
        revenue: '13500.00',
        profit: '7800.00',
      });
      expect((await akure.get('/reports/supply.waste')).status).toBe(404);
    });

    it('the farm dashboard has quantities and counts; the supply dashboard has what is due and, for managers, what is waiting', async () => {
      const f = (await akure.get('/dashboards/me')).body;
      expect(f).toMatchObject({ placeholder: false });
      expect(f.sections.farm.activeCycles).toBeGreaterThanOrEqual(1);
      expect(f.sections.farm.tasksOverdue).toBeGreaterThanOrEqual(1);
      expect(Number(f.sections.farm.toShareOutKg)).toBeGreaterThanOrEqual(15);
      expect(f.sections.farm.expenseReportsToConfirm).toBeUndefined();
      expect(f.attention.map((a: { key: string }) => a.key)).toContain('farmTasksOverdue');
      expect(JSON.stringify(f.sections)).not.toMatch(/cost|price|profit|revenue/i);

      const s = (await officer.get('/dashboards/me')).body;
      expect(s.sections.supply.deliveriesDueTodayOrTomorrow).toBeGreaterThanOrEqual(1);
      expect(s.sections.supply.collectionsMissingPrice).toBeUndefined();
      expect(s.sections.supply.suppliedKg).toBe('45.000');
      expect(JSON.stringify(s.sections)).not.toMatch(/cost|price|profit|revenue/i);

      const m = (await ops.get('/dashboards/me')).body;
      expect(m.sections.farm.expenseReportsToConfirm).toBeDefined();
      expect(m.sections.supply.collectionsMissingPrice).toBeGreaterThanOrEqual(1);
      expect(m.sections.supply.deliveredNotInvoiced).toBeGreaterThanOrEqual(1);
      expect(m.attention.map((a: { key: string }) => a.key)).toEqual(
        expect.arrayContaining(['supplyUnpriced', 'supplyNotInvoiced']),
      );
    });

    it('the morning digest tells the supply officer and the managers once a day', async () => {
      const svc = t.app.get(SupplyDigestService);
      const count = (userId: string, type: string) =>
        t.prisma.inAppNotification.count({ where: { userId, type } });
      const beforeO = await count(officerId, 'supply.deliveries_due');
      const beforeM = await count(opsId, 'supply.to_do');
      const first = await svc.run(today);
      expect(first.told).toBeGreaterThanOrEqual(2);
      expect(first.dueToday).toBeGreaterThanOrEqual(1);
      expect(await count(officerId, 'supply.deliveries_due')).toBe(beforeO + 1);
      expect(await count(opsId, 'supply.to_do')).toBe(beforeM + 1);
      const note = await t.prisma.inAppNotification.findFirstOrThrow({
        where: { userId: officerId, type: 'supply.deliveries_due' },
        orderBy: { createdAt: 'desc' },
      });
      expect(note.body).toMatch(/due today/);
      expect(note.body).not.toMatch(/₦|price|cost/i);
      expect((await svc.run(today)).told).toBe(0);
      expect(await count(officerId, 'supply.deliveries_due')).toBe(beforeO + 1);
      expect((await svc.run(addDays(today, 1))).told).toBeGreaterThanOrEqual(2);
      void delivered;
    });
  });
});
