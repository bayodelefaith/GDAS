import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, businessDate } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { ledgerSum, mkBatch, mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
const addDays = (bd: string, n: number) => {
  const d = new Date(`${bd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const MONEY = /cost|price|amount|profit|margin|revenue|income|fee|value/i;
const moneyKeys = (v: unknown, path = ''): string[] =>
  Array.isArray(v)
    ? v.flatMap((x, i) => moneyKeys(x, `${path}[${i}]`))
    : v && typeof v === 'object'
      ? Object.entries(v).flatMap(([k, x]) =>
          MONEY.test(k) && !/^priced(ById|At)$/.test(k)
            ? [`${path}.${k}`]
            : moneyKeys(x, `${path}.${k}`),
        )
      : [];

/**
 * Phase 5 acceptance (docs/09 §2, "Phase 5 — Farms and supply"), as one journey through the API.
 *
 * Covered by their own files, and named here so the checklist maps to tests in one place:
 * - "Supply S1 reproduced exactly": supply-logistics.int.test.ts, "worked example S1".
 * - "Supply to own store creates SUPPLY_RECEIPT at cost per kg accepted; no invoice; excluded from revenue":
 *   supply-logistics.int.test.ts ("delivery creates a transfer to the store at the cost per kilogram accepted") and
 *   supply-finance.int.test.ts ("is refused for an order not delivered, to our own store…").
 * - "Supply officer responses contain no money fields; weekly tracker quantities only": supply-orders.int.test.ts and
 *   farm-supply-reports.int.test.ts ("the weekly sheet has a row per collection…").
 */
describe('Phase 5 acceptance: the farm journey, the farm manager’s view, requisitions and the piggery', () => {
  let t: TestApp;
  let admin: Client;
  let ops: Client;
  let akure: Client;
  let attendant: Client;
  let adminId: string;
  const tag = randomBytes(2).toString('hex');
  const today = businessDate();
  let akureFarm: string;
  let akureStore: string;
  let cathedral: string;
  let maize: string;
  let keys = 0;
  /** Everything the farm manager was ever sent, to prove none of it carried money. */
  const seenByFarmManager: unknown[] = [];

  const id = (r: { body: unknown }) => (r.body as { id: string }).id;
  const fm = {
    get: async (url: string) => {
      const r = await akure.get(url);
      seenByFarmManager.push(r.body);
      return r;
    },
    post: async (url: string, b?: object) => {
      const r = await akure.post(url, b);
      seenByFarmManager.push(r.body);
      return r;
    },
    patch: async (url: string, b?: object) => {
      const r = await akure.patch(url, b);
      seenByFarmManager.push(r.body);
      return r;
    },
  };
  const withKey = (c: Client, url: string, b: object) =>
    t
      .http()
      .post(`/api/v1${url}`)
      .set('Cookie', c.cookie)
      .set('X-CSRF-Token', c.csrf)
      .set('Idempotency-Key', `accept-${tag}-${(keys += 1)}`)
      .send(b);
  const post = (p: { id: string }, qty: string, unitCost: string, batchId?: string) =>
    t.prisma.$transaction((tx) =>
      t.app.get(InventoryService).post(tx, {
        type: 'OPENING',
        productId: p.id,
        locationId: akureStore,
        ...(batchId ? { batchId } : {}),
        qty,
        unitCost,
        refType: 'OpeningStock',
        refId: 'acceptance',
        createdById: adminId,
      }),
    );

  beforeAll(async () => {
    t = await startTestApp();
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    akure = await t.as(await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] }));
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
  });
  afterAll(async () => {
    await t?.close();
  });

  describe('a crop cycle, from the nursery to the sale', () => {
    let cycle: string;
    let harvest: string;
    let storeTransfer: string;
    let supplyAlloc: string;
    let saleId: string;
    let seed: { id: string };
    let spray: { id: string };
    let tomatoes: { id: string };
    let storeItem: { id: string };

    it('the seed leaves the farm’s stock when it is sown, the crop is transplanted, and the cycle starts growing', async () => {
      seed = await mkProduct(t, {
        name: `Maize seed ${tag}`,
        kind: 'SEED',
        tracksBatch: true,
        baseUom: 'G',
        allowDecimalQty: true,
      });
      const lot = await mkBatch(t, seed.id, `LOT-${tag}`, { expiry: addDays(today, 300) });
      await post(seed, '1000', '5', lot.id);
      const plot = id(
        await ops.post(`/farms/${akureFarm}/plots`, {
          code: `AC-${tag}`.toUpperCase(),
          areaM2: '10000',
        }),
      );
      cycle = id(
        await fm.post('/crop-cycles', {
          plotId: plot,
          cropId: maize,
          startDate: addDays(today, -40),
          expectedHarvestDate: addDays(today, 3),
        }),
      );
      const n = await fm.post('/nursery-batches', {
        farmId: akureFarm,
        cropId: maize,
        cropCycleId: cycle,
        sowDate: addDays(today, -35),
        seedProductId: seed.id,
        seedBatchId: lot.id,
        seedQtyBase: '40',
        qtySown: 400,
      });
      expect(n.status, JSON.stringify(n.body)).toBe(201);
      expect(await ledgerSum(t, seed.id, akureStore)).toBe('960'); // FARM_USE of the seed
      expect(((await fm.get(`/crop-cycles/${cycle}`)).body as { status: string }).status).toBe(
        'NURSERY',
      );
      const tp = await fm.post(`/crop-cycles/${cycle}/transplanting`, {
        date: addDays(today, -20),
        noOfBeds: 10,
        populationPerBed: 30,
      });
      expect(tp.status, JSON.stringify(tp.body)).toBe(201);
      expect(((await fm.get(`/crop-cycles/${cycle}`)).body as { status: string }).status).toBe(
        'GROWING',
      );
    });

    it('a treatment uses farm stock and shows its warnings; the waiting period before harvest has to be acknowledged', async () => {
      spray = await mkProduct(t, {
        name: `Spray ${tag}`,
        kind: 'AGROCHEMICAL',
        baseUom: 'L',
        allowDecimalQty: true,
      });
      await post(spray, '50', '10');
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
          phiDays: 14,
          stageIds: [],
          animalClassIds: [],
          isDemo: true,
        },
      });
      const body = {
        kind: 'INSECTICIDE',
        productId: spray.id,
        qtyUsedBase: '2',
        appliedDate: today,
      };
      const chk = await fm.post(`/crop-cycles/${cycle}/treatments/check`, body);
      const warned = (chk.body as { warnings: { code: string }[] }).warnings.map((w) => w.code);
      expect(warned).toContain('PHI_CONFLICT');
      expect((await fm.post(`/crop-cycles/${cycle}/treatments`, body)).status).toBe(400);
      const ok = await fm.post(`/crop-cycles/${cycle}/treatments`, {
        ...body,
        acknowledgements: ['PHI_CONFLICT'],
      });
      expect(ok.status, JSON.stringify(ok.body)).toBe(201);
      expect(await ledgerSum(t, spray.id, akureStore)).toBe('48'); // FARM_USE of the spray
      expect(
        await t.prisma.stockMovement.count({ where: { type: 'FARM_USE', productId: spray.id } }),
      ).toBe(1);
    });

    it('an expense report has no amount; the Admin confirms it and it is approved, and it counts toward the cycle', async () => {
      const cat = await t.prisma.expenseCategory.findFirstOrThrow({
        where: { unitTypes: { has: 'FARM' } },
      });
      const rep = await fm.post('/expenses', {
        date: today,
        categoryId: cat.id,
        description: 'Labour for weeding',
        cropCycleId: cycle,
      });
      expect(rep.status, JSON.stringify(rep.body)).toBe(201);
      expect(rep.body).toMatchObject({ status: 'SUBMITTED' });
      expect((rep.body as { amount?: unknown }).amount).toBeUndefined();
      expect(
        (
          await fm.post('/expenses', {
            date: today,
            categoryId: cat.id,
            description: 'x',
            amount: '100.00',
          })
        ).status,
      ).toBe(403);
      const confirmed = await admin.post(`/expenses/${id(rep)}/confirm`, {
        version: (rep.body as { version: number }).version,
        amount: '1000.00',
      });
      expect(confirmed.body).toMatchObject({ status: 'APPROVED', amount: '1000' });
      const row = await t.prisma.expense.findUniqueOrThrow({ where: { id: id(rep) } });
      expect(row).toMatchObject({ status: 'APPROVED', cropCycleId: cycle });
      // the farm manager sees the report, never the amount
      const theirs = await fm.get(`/expenses/${id(rep)}`);
      expect(moneyKeys(theirs.body)).toEqual([]);
    });

    it('a harvest goes to a store at the production cost, to supply from our own farm, and to a direct sale', async () => {
      harvest = id(
        await fm.post(`/crop-cycles/${cycle}/harvests`, {
          date: today,
          marketableQty: '100',
          wasteQty: '4',
        }),
      );
      storeItem = await mkProduct(t, {
        name: `Store maize ${tag}`,
        type: 'PRODUCE',
        baseUom: 'KG',
        allowDecimalQty: true,
      });
      const toStore = await fm.post(`/harvests/${harvest}/allocations`, {
        destination: 'STORE',
        qty: '40',
        locationId: cathedral,
        productId: storeItem.id,
      });
      expect(toStore.status, JSON.stringify(toStore.body)).toBe(201);
      storeTransfer = (toStore.body as { allocations: { transferId: string }[] }).allocations[0]!
        .transferId;
      const toSupply = await fm.post(`/harvests/${harvest}/allocations`, {
        destination: 'SUPPLY',
        qty: '30',
      });
      supplyAlloc = (
        toSupply.body as { allocations: { id: string; destination: string }[] }
      ).allocations.find((a) => a.destination === 'SUPPLY')!.id;
      const direct = await fm.post(`/harvests/${harvest}/allocations`, {
        destination: 'DIRECT_SALE',
        qty: '20',
        buyerName: 'Mama Tolu',
        marketDestination: 'Akure market',
      });
      saleId = (
        direct.body as { allocations: { destination: string; farmSaleId: string }[] }
      ).allocations.find((a) => a.destination === 'DIRECT_SALE')!.farmSaleId;
      // 1,000.00 of expenses, 200.00 of seed (40 g at 5.00) and 20.00 of spray over 100 kg: 12.20 a kilogram
      const seen = (await admin.get(`/harvests/${harvest}`)).body as {
        allocations: { destination: string; unitCost: string | null }[];
      };
      expect(
        seen.allocations
          .filter((a) => a.destination === 'STORE' || a.destination === 'SUPPLY')
          .map((a) => a.unitCost),
      ).toEqual(['12.2', '12.2']);
    });

    it('the store receives the harvest as a HARVEST_IN at that cost; it is not a transfer out of the farm', async () => {
      const before = await ledgerSum(t, storeItem.id, cathedral);
      const r = await withKey(attendant, `/transfers/${storeTransfer}/receive`, {
        receiveAll: true,
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const mv = await t.prisma.stockMovement.findFirstOrThrow({
        where: { refType: 'Transfer', refId: storeTransfer },
      });
      expect(mv).toMatchObject({ type: 'HARVEST_IN', locationId: cathedral });
      expect(mv.unitCost.toString()).toBe('12.2');
      expect(Number(await ledgerSum(t, storeItem.id, cathedral)) - Number(before)).toBe(40);
      expect(
        await t.prisma.stockMovement.count({
          where: { type: 'TRANSFER_OUT', refId: storeTransfer },
        }),
      ).toBe(0);
    });

    it('produce set aside for supply becomes an own-farm collection at the farm’s cost on a supply order', async () => {
      tomatoes = await mkProduct(t, {
        name: `Tomatoes ${tag}`,
        type: 'PRODUCE',
        baseUom: 'KG',
        allowDecimalQty: true,
      });
      const officer = await t.as(
        await t.createUser({ role: Role.SUPPLY_OFFICER, locationCodes: ['LOC-SUP-HOLD'] }),
      );
      const buyer = (
        await t.prisma.customer.create({
          data: { name: `Hotel ${tag}`, isSupplyBuyer: true, creditStatus: 'CASH_ONLY' } as never,
        })
      ).id;
      const o = await officer.post('/supply-orders', {
        destinationType: 'EXTERNAL_BUYER',
        customerId: buyer,
        lines: [{ productId: tomatoes.id, qtyRequestedKg: '30' }],
      });
      const order = o.body as { id: string; lines: { id: string }[] };
      const c = await officer.post(
        `/supply-orders/${order.id}/lines/${order.lines[0]!.id}/sourcings`,
        { harvestAllocationId: supplyAlloc, collectedAt: today },
      );
      expect(c.status, JSON.stringify(c.body)).toBe(201);
      const seen = (await ops.get(`/supply-orders/${order.id}`)).body as {
        status: string;
        lines: { sourcings: { sourceType: string; purchasePricePerKg: string }[] }[];
      };
      expect(seen.status).toBe('SOURCED');
      expect(seen.lines[0]!.sourcings[0]).toMatchObject({
        sourceType: 'OWN_FARM',
        purchasePricePerKg: '12.2',
      });
      expect(moneyKeys(o.body)).toEqual([]);
      expect(moneyKeys(c.body)).toEqual([]);
    });

    it('a direct sale is priced by the office, never by the farm manager', async () => {
      expect((await fm.post(`/farm-sales/${saleId}/price`, { unitPrice: '300.00' })).status).toBe(
        403,
      );
      const p = await ops.post(`/farm-sales/${saleId}/price`, {
        unitPrice: '300.00',
        agentFee: '200.00',
        logisticsCost: '100.00',
      });
      expect(p.body).toMatchObject({ status: 'PRICED', total: '6000', net: '5700' });
      expect(moneyKeys((await fm.get(`/farm-sales/${saleId}`)).body)).toEqual([]);
    });

    it('the cycle’s cost, income and profit are for the Admin and Operations Manager only', async () => {
      expect((await fm.get(`/crop-cycles/${cycle}/money`)).status).toBe(403);
      const m = (await ops.get(`/crop-cycles/${cycle}/money`)).body as {
        cost: { total: string };
        income: { salesNet: string };
        result: { profit: string };
      };
      expect(m.cost.total).toBe('1220.00');
      expect(m.income.salesNet).toBe('5700.00');
    });

    it('nothing the farm manager was sent in this whole journey carried money', () => {
      expect(seenByFarmManager.length).toBeGreaterThan(15);
      expect(seenByFarmManager.flatMap((b) => moneyKeys(b))).toEqual([]);
    });
  });

  describe('a requisition, from request to receipt at the farm', () => {
    it('is approved, issued as a transfer by the store, dispatched, and received by the farm manager', async () => {
      const item = await mkProduct(t, {
        name: `Fertilizer ${tag}`,
        kind: 'FERTILIZER',
        baseUom: 'KG',
        allowDecimalQty: true,
      });
      await t.prisma.$transaction((tx) =>
        t.app.get(InventoryService).post(tx, {
          type: 'OPENING',
          productId: item.id,
          locationId: cathedral,
          qty: '100',
          unitCost: '8',
          refType: 'OpeningStock',
          refId: 'acceptance',
          createdById: adminId,
        }),
      );
      const r = await fm.post('/requisitions', {
        sourceLocationId: cathedral,
        lines: [{ productId: item.id, qtyRequested: '40' }],
      });
      const rid = id(r);
      await fm.post(`/requisitions/${rid}/submit`);
      const ap = await ops.post(`/requisitions/${rid}/approve`, {});
      expect(ap.body).toMatchObject({ status: 'APPROVED' });
      const lineId = (ap.body as { lines: { id: string }[] }).lines[0]!.id;
      const issued = await attendant.post(`/requisitions/${rid}/issue`, {
        lines: [{ lineId, qty: '40' }],
      });
      expect(issued.body).toMatchObject({ status: 'ISSUED' });
      const tr = (issued.body as { transfers: { id: string }[] }).transfers[0]!;
      expect((await withKey(attendant, `/transfers/${tr.id}/dispatch`, {})).status).toBe(200);
      const rec = await withKey(akure, `/transfers/${tr.id}/receive`, { receiveAll: true });
      expect(rec.status, JSON.stringify(rec.body)).toBe(200);
      expect(await ledgerSum(t, item.id, akureStore)).toBe('40');
      expect(await ledgerSum(t, item.id, cathedral)).toBe('60');
      expect(moneyKeys(ap.body)).toEqual([]);
    });
  });

  describe('issue to the piggery', () => {
    it('posts ISSUE_TO_PIGGERY at the store’s average cost and an approved piggery expense', async () => {
      const feed = await mkProduct(t, {
        name: `Pig feed ${tag}`,
        kind: 'FEED',
        baseUom: 'KG',
        allowDecimalQty: true,
      });
      await t.prisma.$transaction(async (tx) => {
        const inv = t.app.get(InventoryService);
        await inv.post(tx, {
          type: 'OPENING',
          productId: feed.id,
          locationId: cathedral,
          qty: '100',
          unitCost: '20',
          refType: 'OpeningStock',
          refId: 'acceptance',
          createdById: adminId,
        });
        await inv.post(tx, {
          type: 'OPENING',
          productId: feed.id,
          locationId: cathedral,
          qty: '100',
          unitCost: '30',
          refType: 'OpeningStock',
          refId: 'acceptance-2',
          createdById: adminId,
        });
      });
      const i = await attendant.post('/piggery-issues', {
        sourceLocationId: cathedral,
        lines: [{ productId: feed.id, qty: '10' }],
      });
      await attendant.post(`/piggery-issues/${id(i)}/submit`);
      const req = await t.prisma.approvalRequest.findFirstOrThrow({
        where: { type: 'ISSUE_TO_PIGGERY', entityId: id(i) },
      });
      expect((await ops.post(`/approvals/${req.id}/approve`, {})).status).toBe(200);
      const mv = await t.prisma.stockMovement.findFirstOrThrow({
        where: { refType: 'PiggeryIssue', refId: id(i) },
      });
      expect(mv.type).toBe('ISSUE_TO_PIGGERY');
      // 200 kg held at an average of 25.00: 10 kg is 250.00
      expect(mv.unitCost.toString()).toBe('25');
      const ex = await t.prisma.expense.findMany({
        where: { source: 'AUTO_PIGGERY_ISSUE', sourceRefId: id(i) },
        include: { unit: true, category: true },
      });
      expect(ex).toHaveLength(1);
      expect(ex[0]).toMatchObject({ status: 'APPROVED' });
      expect(ex[0]!.amount?.toString()).toBe('250');
      expect(ex[0]!.unit.type).toBe('PIGGERY');
      expect(ex[0]!.category.name).toBe('Feed');
    });
  });
});
