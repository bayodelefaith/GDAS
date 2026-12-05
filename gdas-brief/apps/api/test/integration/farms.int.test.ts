import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, businessDate } from '@gdas/shared';
import { MemoryFileStorage } from '../../src/files/file-storage';
import { InventoryService } from '../../src/inventory/inventory.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { ledgerSum, mkBatch, mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;
type Body = Record<string, unknown>;
const addDays = (bd: string, n: number) => {
  const d = new Date(`${bd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** Keys that must never reach a farm manager: any money. */
const MONEY = /cost|price|amount|profit|margin|revenue|income|fee/i;
const moneyKeys = (v: unknown, path = ''): string[] =>
  Array.isArray(v)
    ? v.flatMap((x, i) => moneyKeys(x, `${path}[${i}]`))
    : v && typeof v === 'object'
      ? Object.entries(v).flatMap(([k, x]) =>
          MONEY.test(k) ? [`${path}.${k}`] : moneyKeys(x, `${path}.${k}`),
        )
      : [];

/** Phase 5, slice 2: farms, plots, crop cycles, soil records, the nursery, transplanting and seed lots. Made-up content. */
describe('farm structure and records', () => {
  let t: TestApp;
  const storage = new MemoryFileStorage();
  let admin: Client;
  let ops: Client;
  let akure: Client; // farm manager at Akure
  let ibadan: Client; // farm manager at Ibadan
  let attendant: Client;
  let supply: Client;
  let akureFarm: string;
  let ibadanFarm: string;
  let akureStore: string;
  let adminId: string;
  const tag = randomBytes(2).toString('hex');
  const today = businessDate();
  let seq = 0;
  const code = () => `T${tag}-${(seq += 1)}`.toUpperCase();
  let maize: string;
  let tomato: string;

  const id = (r: { body: unknown }) => (r.body as { id: string }).id;
  const plot = async (farm: string, over: Body = {}) => {
    const r = await ops.post(`/farms/${farm}/plots`, { code: code(), areaM2: '5000', ...over });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return id(r);
  };
  const stock = (productId: string, qty: string, batchId?: string) =>
    t.prisma.$transaction((tx) =>
      t.app.get(InventoryService).post(tx, {
        type: 'OPENING',
        productId,
        locationId: akureStore,
        ...(batchId ? { batchId } : {}),
        qty,
        unitCost: '10',
        refType: 'OpeningStock',
        refId: 'test',
        createdById: adminId,
      }),
    );

  beforeAll(async () => {
    t = await startTestApp({ fileStorage: storage });
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    akure = await t.as(await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] }));
    ibadan = await t.as(
      await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-IBD'] }),
    );
    attendant = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    supply = await t.as(
      await t.createUser({ role: Role.SUPPLY_OFFICER, locationCodes: ['LOC-SUP-HOLD'] }),
    );
    const farms = (await admin.get('/farms')).body as {
      items: { id: string; name: string; locationId: string }[];
    };
    akureFarm = farms.items.find((f) => f.name === 'Akure farm')!.id;
    ibadanFarm = farms.items.find((f) => f.name === 'Ibadan farm')!.id;
    akureStore = farms.items.find((f) => f.name === 'Akure farm')!.locationId;
    maize = id(await admin.post('/advisory/crops', { name: `Maize ${tag}` }));
    tomato = id(await admin.post('/advisory/crops', { name: `Tomato ${tag}` }));
  });
  afterAll(async () => {
    await t?.close();
  });

  describe('who can see and change what', () => {
    it('Admin and Operations Manager see both farms; a farm manager only their own; the others none', async () => {
      for (const c of [admin, ops])
        expect(((await c.get('/farms')).body as { items: unknown[] }).items).toHaveLength(2);
      expect(
        ((await akure.get('/farms')).body as { items: { name: string }[] }).items.map(
          (f) => f.name,
        ),
      ).toEqual(['Akure farm']);
      expect(
        ((await ibadan.get('/farms')).body as { items: { name: string }[] }).items.map(
          (f) => f.name,
        ),
      ).toEqual(['Ibadan farm']);
      expect((await akure.get(`/farms/${ibadanFarm}`)).status).toBe(404);
      expect((await akure.get(`/farms/${akureFarm}`)).status).toBe(200);
      for (const c of [attendant, supply]) {
        expect((await c.get('/farms')).status).toBe(403);
        expect((await c.get('/crop-cycles')).status).toBe(403);
      }
      expect((await t.http().get('/api/v1/farms')).status).toBe(401);
    });

    it('a farm manager can list crops by name for their forms, without opening Advisory', async () => {
      const notAdvisor = await t.as(
        await t.createUser({
          role: Role.FARM_MANAGER,
          locationCodes: ['LOC-AKR'],
          isAdvisor: false,
        }),
      );
      expect((await notAdvisor.get('/advisory/crops')).status).toBe(403);
      const r = await notAdvisor.get('/farm-crops');
      expect(r.status).toBe(200);
      const items = (r.body as { items: Record<string, unknown>[] }).items;
      expect(items.map((c) => c.name)).toEqual(
        expect.arrayContaining([`Maize ${tag}`, `Tomato ${tag}`]),
      );
      for (const c of items) expect(Object.keys(c).sort()).toEqual(['id', 'name']);
      for (const c of [attendant, supply]) expect((await c.get('/farm-crops')).status).toBe(403);
    });
    it('the Admin or Operations Manager adds a crop from the farm forms; a farm manager cannot', async () => {
      const name = `Okra ${randomBytes(3).toString('hex')}`;
      expect((await akure.post('/farm-crops', { name })).status).toBe(403);
      for (const c of [attendant, supply])
        expect((await c.post('/farm-crops', { name })).status).toBe(403);
      const made = await admin.post('/farm-crops', { name });
      expect(made.status).toBe(201);
      expect(Object.keys(made.body as object).sort()).toEqual(['id', 'name']);
      const id = (made.body as { id: string }).id;
      // Farm managers then see it in their list, and it is the same record Advisory uses.
      const list = (await akure.get('/farm-crops')).body as { items: { id: string }[] };
      expect(list.items.map((c) => c.id)).toContain(id);
      expect(await t.prisma.crop.findUnique({ where: { id } })).toMatchObject({
        name,
        isActive: true,
      });
      // The same name again (any case) is refused; a switched-off crop comes back on instead.
      expect((await ops.post('/farm-crops', { name: name.toUpperCase() })).status).toBe(409);
      await t.prisma.crop.update({ where: { id }, data: { isActive: false } });
      const again = await ops.post('/farm-crops', { name });
      expect(again.status).toBe(201);
      expect((again.body as { id: string }).id).toBe(id);
      const audit = await t.prisma.auditLog.findMany({
        where: { entityType: 'Crop', entityId: id },
      });
      expect(audit.map((r) => r.action).sort()).toEqual(['CROP_CREATED', 'CROP_REACTIVATED']);
    });

    it('setting up a farm is for the Admin and Operations Manager, and is audited', async () => {
      expect((await akure.patch(`/farms/${akureFarm}`, { waterSource: 'Borehole' })).status).toBe(
        403,
      );
      const ok = await ops.patch(`/farms/${akureFarm}`, {
        waterSource: 'Borehole',
        sizeHa: '12.5',
      });
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      expect(ok.body).toMatchObject({
        waterSource: 'Borehole',
        sizeHa: '12.5',
        locationCode: 'LOC-AKR',
      });
      expect((await ops.patch(`/farms/${akureFarm}`, { sizeHa: '0' })).status).toBe(400);
      expect(
        await t.prisma.auditLog.count({ where: { action: 'FARM_UPDATED', entityId: akureFarm } }),
      ).toBe(1);
    });
  });

  describe('plots', () => {
    it('are added by the Admin or Operations Manager, with an upper-case code that is unique on the farm', async () => {
      const c = code();
      const r = await ops.post(`/farms/${akureFarm}/plots`, {
        code: c.toLowerCase(),
        areaM2: '5000',
        type: 'GREENHOUSE',
        beds: 12,
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({
        code: c,
        areaM2: '5000',
        type: 'GREENHOUSE',
        beds: 12,
        status: 'ACTIVE',
        allowMultipleCycles: false,
      });
      expect((await ops.post(`/farms/${akureFarm}/plots`, { code: c, areaM2: '10' })).status).toBe(
        409,
      );
      expect(
        (await ibadan.post(`/farms/${ibadanFarm}/plots`, { code: code(), areaM2: '10' })).status,
      ).toBe(403);
      expect(
        (await ops.post(`/farms/${akureFarm}/plots`, { code: code(), areaM2: '0' })).status,
      ).toBe(400);
      expect(
        (await ops.post(`/farms/${akureFarm}/plots`, { code: code(), areaM2: '10', money: 1 }))
          .status,
      ).toBe(400);
      expect(
        await t.prisma.auditLog.count({ where: { action: 'PLOT_CREATED', entityId: id(r) } }),
      ).toBe(1);
    });
    it('a farm manager sees their own farm’s plots only', async () => {
      const mine = await plot(akureFarm);
      const theirs = await plot(ibadanFarm);
      expect((await akure.get(`/plots/${mine}`)).status).toBe(200);
      expect((await akure.get(`/plots/${theirs}`)).status).toBe(404);
      expect((await akure.get(`/farms/${ibadanFarm}/plots`)).status).toBe(404);
      const list = (await akure.get(`/farms/${akureFarm}/plots`)).body as {
        items: { id: string; activeCycles: number }[];
      };
      expect(list.items.map((p) => p.id)).toContain(mine);
    });
    it('cannot be retired while a crop grows on it', async () => {
      const p = await plot(akureFarm);
      const cy = await akure.post('/crop-cycles', { plotId: p, cropId: maize, startDate: today });
      expect((await ops.patch(`/plots/${p}`, { status: 'RETIRED' })).status).toBe(409);
      await ops.post(`/crop-cycles/${id(cy)}/status`, {
        version: 1,
        status: 'ABANDONED',
        reason: 'Flooded',
      });
      expect((await ops.patch(`/plots/${p}`, { status: 'RETIRED' })).status).toBe(200);
      expect(
        (await akure.post('/crop-cycles', { plotId: p, cropId: maize, startDate: today })).status,
      ).toBe(409); // retired
    });
  });

  describe('crop cycles', () => {
    it('start numbered, one crop at a time on a plot unless it is set up for more', async () => {
      const p = await plot(akureFarm);
      const r = await akure.post('/crop-cycles', {
        plotId: p,
        cropId: maize,
        varietyText: 'Local',
        startDate: today,
        expectedHarvestDate: addDays(today, 90),
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({
        status: 'PLANNED',
        version: 1,
        cropName: `Maize ${tag}`,
        farmName: 'Akure farm',
        startDate: today,
      });
      expect((r.body as { number: string }).number).toMatch(
        new RegExp(`^CC-${today.slice(0, 4)}-\\d{6}$`),
      );
      const second = await akure.post('/crop-cycles', {
        plotId: p,
        cropId: tomato,
        startDate: today,
      });
      expect(second.status).toBe(409);
      expect((second.body as { error: { message: string } }).error.message).toMatch(
        /already has a crop cycle going/,
      );
      await ops.patch(`/plots/${p}`, { allowMultipleCycles: true });
      expect(
        (await akure.post('/crop-cycles', { plotId: p, cropId: tomato, startDate: today })).status,
      ).toBe(201);
      expect(
        await t.prisma.auditLog.count({ where: { action: 'CROP_CYCLE_CREATED', entityId: id(r) } }),
      ).toBe(1);
    });
    it('are refused for another farm’s plot, an inactive crop, or an end before the start', async () => {
      const theirs = await plot(ibadanFarm);
      expect(
        (await akure.post('/crop-cycles', { plotId: theirs, cropId: maize, startDate: today }))
          .status,
      ).toBe(404);
      const mine = await plot(akureFarm);
      expect(
        (await akure.post('/crop-cycles', { plotId: mine, cropId: 'nope', startDate: today }))
          .status,
      ).toBe(404);
      expect(
        (
          await akure.post('/crop-cycles', {
            plotId: mine,
            cropId: maize,
            startDate: today,
            expectedHarvestDate: addDays(today, -1),
          })
        ).status,
      ).toBe(400);
    });
    it('are edited against a version, and a stale edit is refused', async () => {
      const p = await plot(akureFarm);
      const c = id(
        await akure.post('/crop-cycles', { plotId: p, cropId: maize, startDate: today }),
      );
      const ok = await akure.patch(`/crop-cycles/${c}`, {
        version: 1,
        varietyText: 'Hybrid',
        expectedHarvestDate: addDays(today, 100),
      });
      expect(ok.body).toMatchObject({
        version: 2,
        varietyText: 'Hybrid',
        expectedHarvestDate: addDays(today, 100),
      });
      const stale = await akure.patch(`/crop-cycles/${c}`, { version: 1, notes: 'x' });
      expect(stale.status).toBe(409);
      expect((stale.body as { error: { code: string } }).error.code).toBe('VERSION_CONFLICT');
      expect(
        (
          await akure.patch(`/crop-cycles/${c}`, {
            version: 2,
            expectedHarvestDate: addDays(today, -5),
          })
        ).status,
      ).toBe(400);
    });
    it('move forward only; abandoning needs a reason; a finished one is frozen', async () => {
      const p = await plot(akureFarm);
      const c = id(
        await akure.post('/crop-cycles', { plotId: p, cropId: maize, startDate: today }),
      );
      const go = (version: number, status: string, reason?: string) =>
        akure.post(`/crop-cycles/${c}/status`, { version, status, ...(reason ? { reason } : {}) });
      expect((await go(1, 'HARVESTING')).status).toBe(409); // not from planned
      expect((await go(1, 'ABANDONED')).status).toBe(400); // a reason is needed
      expect((await go(1, 'GROWING')).body).toMatchObject({ status: 'GROWING', version: 2 });
      expect((await go(1, 'HARVESTING')).status).toBe(409); // stale
      expect((await go(2, 'NURSERY')).status).toBe(409); // not back
      expect((await go(2, 'HARVESTING')).status).toBe(200);
      const closed = await go(3, 'CLOSED');
      expect(closed.body).toMatchObject({ status: 'CLOSED' });
      expect((closed.body as { closedAt: string }).closedAt).toBeTruthy();
      expect((await go(4, 'GROWING')).status).toBe(409);
      expect((await akure.patch(`/crop-cycles/${c}`, { version: 4, notes: 'x' })).status).toBe(409);
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'CROP_CYCLE_STATUS_CHANGED', entityId: c },
        }),
      ).toBe(3);
      // the plot is free again
      expect(
        (await akure.post('/crop-cycles', { plotId: p, cropId: maize, startDate: today })).status,
      ).toBe(201);
    });
    it('a farm manager asks to abandon a cycle; it ends only when the Admin or Ops approves', async () => {
      const p = await plot(akureFarm);
      const c = id(
        await akure.post('/crop-cycles', { plotId: p, cropId: maize, startDate: today }),
      );
      const asked = await akure.post(`/crop-cycles/${c}/status`, {
        version: 1,
        status: 'ABANDONED',
        reason: 'Flooded by the river',
      });
      expect(asked.status).toBe(200);
      expect(asked.body).toMatchObject({
        status: 'PLANNED',
        version: 1,
        pendingAbandonment: { reason: 'Flooded by the river' },
      });
      const reqId = (asked.body as { pendingAbandonment: { id: string } }).pendingAbandonment.id;
      // Nothing changed yet; asking twice keeps one request.
      expect((await akure.get(`/crop-cycles/${c}`)).body).toMatchObject({
        status: 'PLANNED',
        pendingAbandonment: { id: reqId },
      });
      const again = await akure.post(`/crop-cycles/${c}/status`, {
        version: 1,
        status: 'ABANDONED',
        reason: 'Still flooded',
      });
      expect((again.body as { pendingAbandonment: { id: string } }).pendingAbandonment.id).toBe(
        reqId,
      );
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'CROP_CYCLE_STATUS_CHANGED', entityId: c },
        }),
      ).toBe(0);
      // The farm manager cannot approve their own request; the Operations Manager can.
      expect((await akure.post(`/approvals/${reqId}/approve`, {})).status).toBe(403);
      expect((await ops.post(`/approvals/${reqId}/approve`, {})).status).toBe(200);
      const after = (await akure.get(`/crop-cycles/${c}`)).body as {
        status: string;
        closedAt: string | null;
        notes: string | null;
        pendingAbandonment: unknown;
      };
      expect(after).toMatchObject({ status: 'ABANDONED', pendingAbandonment: null });
      expect(after.closedAt).toBeTruthy();
      expect(after.notes).toContain('Abandoned: Flooded by the river');
    });
    it('a rejected request leaves the cycle running; the Admin or Ops abandon directly', async () => {
      const p = await plot(akureFarm);
      const c = id(
        await akure.post('/crop-cycles', { plotId: p, cropId: maize, startDate: today }),
      );
      const reqId = (
        (
          await akure.post(`/crop-cycles/${c}/status`, {
            version: 1,
            status: 'ABANDONED',
            reason: 'Pests',
          })
        ).body as { pendingAbandonment: { id: string } }
      ).pendingAbandonment.id;
      expect((await admin.post(`/approvals/${reqId}/reject`, { note: 'Spray first' })).status).toBe(
        200,
      );
      expect((await akure.get(`/crop-cycles/${c}`)).body).toMatchObject({
        status: 'PLANNED',
        pendingAbandonment: null,
      });
      // A new request, then the Operations Manager abandons it themselves: the open request is withdrawn.
      const second = (
        (
          await akure.post(`/crop-cycles/${c}/status`, {
            version: 1,
            status: 'ABANDONED',
            reason: 'Pests again',
          })
        ).body as { pendingAbandonment: { id: string } }
      ).pendingAbandonment.id;
      const direct = await ops.post(`/crop-cycles/${c}/status`, {
        version: 1,
        status: 'ABANDONED',
        reason: 'Agreed on the phone',
      });
      expect(direct.body).toMatchObject({ status: 'ABANDONED' });
      expect(await t.prisma.approvalRequest.findUnique({ where: { id: second } })).toMatchObject({
        status: 'CANCELLED',
      });
    });
    it('the list can be narrowed, a manager sees only their farm’s, and nothing in it is money', async () => {
      const p = await plot(ibadanFarm);
      await ibadan.post('/crop-cycles', { plotId: p, cropId: tomato, startDate: today });
      const mine = (await akure.get('/crop-cycles?active=true')).body as {
        items: { farmName: string; status: string }[];
      };
      expect(mine.items.length).toBeGreaterThan(0);
      expect(mine.items.every((c) => c.farmName === 'Akure farm')).toBe(true);
      expect(
        ((await admin.get(`/crop-cycles?farmId=${ibadanFarm}`)).body as { total: number }).total,
      ).toBeGreaterThan(0);
      expect(
        (
          (await admin.get('/crop-cycles?status=CLOSED')).body as { items: { status: string }[] }
        ).items.every((c) => c.status === 'CLOSED'),
      ).toBe(true);
      const one = (
        await akure.get(`/crop-cycles/${(mine.items[0] as unknown as { id: string }).id}`)
      ).body;
      expect(moneyKeys(one), 'a cycle for a farm manager').toEqual([]);
      expect(one).toMatchObject({
        counts: { nurseries: 0, transplantings: 0, treatments: 0, harvests: 0 },
        yield: { totalMarketable: '0.000', perHectare: '0.000' },
      });
    });
  });

  describe('soil records', () => {
    it('take the fertilizer out of the farm’s stock, in the same step', async () => {
      const p = await plot(akureFarm);
      const npk = await mkProduct(t, { name: `NPK ${tag}`, kind: 'FERTILIZER', baseUom: 'KG' });
      await stock(npk.id, '100');
      const r = await akure.post('/soil-records', {
        plotId: p,
        date: today,
        observation: 'Sandy, low in nitrogen',
        operatorName: 'Segun',
        applications: [{ productId: npk.id, qtyBase: '25', method: 'Broadcast' }],
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(await ledgerSum(t, npk.id, akureStore)).toBe('75');
      const move = await t.prisma.stockMovement.findFirstOrThrow({
        where: { productId: npk.id, type: 'FARM_USE' },
      });
      expect(move).toMatchObject({ refType: 'SoilRecord', refId: id(r), locationId: akureStore });
      expect(move.qty.toString()).toBe('-25');
      const list = (await akure.get(`/soil-records?plotId=${p}`)).body as {
        items: { operatorName: string; applications: { productName: string; qtyBase: string }[] }[];
      };
      expect(list.items[0]).toMatchObject({
        operatorName: 'Segun',
        applications: [{ productName: `NPK ${tag}`, qtyBase: '25' }],
      });
      expect(moneyKeys(list)).toEqual([]);
    });
    it('are refused whole when there is not enough stock, leaving no record and no movement', async () => {
      const p = await plot(akureFarm);
      const lime = await mkProduct(t, { name: `Lime ${tag}`, kind: 'FERTILIZER', baseUom: 'KG' });
      await stock(lime.id, '10');
      const r = await akure.post('/soil-records', {
        plotId: p,
        date: today,
        observation: 'Acidic',
        applications: [{ productId: lime.id, qtyBase: '50' }],
      });
      expect(r.status).toBe(409);
      expect((r.body as { error: { code: string } }).error.code).toBe('INSUFFICIENT_STOCK');
      expect(await t.prisma.soilRecord.count({ where: { plotId: p } })).toBe(0);
      expect(await ledgerSum(t, lime.id, akureStore)).toBe('10');
    });
    it('need a plot of the manager’s own farm, a past date, an input in use, and files that exist', async () => {
      const mine = await plot(akureFarm);
      const theirs = await plot(ibadanFarm);
      expect(
        (await akure.post('/soil-records', { plotId: theirs, date: today, observation: 'x' }))
          .status,
      ).toBe(404);
      expect(
        (
          await akure.post('/soil-records', {
            plotId: mine,
            date: addDays(today, 1),
            observation: 'x',
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await akure.post('/soil-records', {
            plotId: mine,
            date: today,
            observation: 'x',
            testResultFileIds: ['missing'],
          })
        ).status,
      ).toBe(400);
      const produce = await mkProduct(t, {
        name: `Produce ${tag}`,
        type: 'PRODUCE',
        baseUom: 'KG',
      });
      expect(
        (
          await akure.post('/soil-records', {
            plotId: mine,
            date: today,
            observation: 'x',
            applications: [{ productId: produce.id, qtyBase: '1' }],
          })
        ).status,
      ).toBe(400);
    });
  });

  describe('nursery and transplanting', () => {
    let seed: { id: string };
    let lot: { id: string };
    beforeAll(async () => {
      seed = await mkProduct(t, {
        name: `Tomato seed ${tag}`,
        kind: 'SEED',
        tracksBatch: true,
        baseUom: 'G',
      });
      lot = await mkBatch(t, seed.id, `LOT-${tag}`, { expiry: addDays(today, 300) });
      await stock(seed.id, '500', lot.id);
    });

    it('a sowing takes its seed out of stock, and starts a planned cycle’s nursery stage', async () => {
      const p = await plot(akureFarm);
      const c = id(
        await akure.post('/crop-cycles', { plotId: p, cropId: tomato, startDate: today }),
      );
      const r = await akure.post('/nursery-batches', {
        farmId: akureFarm,
        cropId: tomato,
        cropCycleId: c,
        varietyText: 'Roma',
        sowDate: today,
        seedProductId: seed.id,
        seedBatchId: lot.id,
        seedQtyBase: '40',
        qtySown: 2000,
        expectedTransplantDate: addDays(today, 21),
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({
        qtySown: 2000,
        numberGerminated: null,
        germinationPct: null,
        seedBatchId: lot.id,
        cropName: `Tomato ${tag}`,
      });
      expect((r.body as { number: string }).number).toMatch(
        new RegExp(`^NUR-${today.slice(0, 4)}-\\d{6}$`),
      );
      expect(await ledgerSum(t, seed.id, akureStore)).toBe('460');
      expect(((await akure.get(`/crop-cycles/${c}`)).body as { status: string }).status).toBe(
        'NURSERY',
      );
    });

    it('germination is worked out from the count, and cannot be more than was sown', async () => {
      const n = id(
        await akure.post('/nursery-batches', {
          farmId: akureFarm,
          cropId: tomato,
          sowDate: today,
          qtySown: 200,
        }),
      );
      const done = await akure.patch(`/nursery-batches/${n}`, { numberGerminated: 170 });
      expect(done.body).toMatchObject({ numberGerminated: 170, germinationPct: '85' });
      expect((await akure.patch(`/nursery-batches/${n}`, { numberGerminated: 201 })).status).toBe(
        400,
      );
      expect((await akure.patch(`/nursery-batches/${n}`, { germinationPct: '99' })).status).toBe(
        400,
      ); // never typed
      expect(
        (
          (await akure.get(`/nursery-batches?farmId=${akureFarm}`)).body as {
            items: { id: string }[];
          }
        ).items.map((x) => x.id),
      ).toContain(n);
      expect((await ibadan.get(`/nursery-batches/${n}`)).status).toBe(404);
    });

    it('a sowing is refused whole when the seed is short, and for the wrong seed, crop or cycle', async () => {
      const before = await ledgerSum(t, seed.id, akureStore);
      const short = await akure.post('/nursery-batches', {
        farmId: akureFarm,
        cropId: tomato,
        sowDate: today,
        qtySown: 10,
        seedProductId: seed.id,
        seedBatchId: lot.id,
        seedQtyBase: '9999',
      });
      expect(short.status).toBe(409);
      expect(await ledgerSum(t, seed.id, akureStore)).toBe(before);
      const notSeed = await mkProduct(t, {
        name: `Spray ${tag}`,
        kind: 'AGROCHEMICAL',
        baseUom: 'ML',
      });
      expect(
        (
          await akure.post('/nursery-batches', {
            farmId: akureFarm,
            cropId: tomato,
            sowDate: today,
            qtySown: 10,
            seedProductId: notSeed.id,
            seedQtyBase: '1',
          })
        ).status,
      ).toBe(400);
      const p = await plot(akureFarm);
      const maizeCycle = id(
        await akure.post('/crop-cycles', { plotId: p, cropId: maize, startDate: today }),
      );
      expect(
        (
          await akure.post('/nursery-batches', {
            farmId: akureFarm,
            cropId: tomato,
            cropCycleId: maizeCycle,
            sowDate: today,
            qtySown: 10,
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await akure.post('/nursery-batches', {
            farmId: ibadanFarm,
            cropId: tomato,
            sowDate: today,
            qtySown: 10,
          })
        ).status,
      ).toBe(404);
      expect(
        (
          await akure.post('/nursery-batches', {
            farmId: akureFarm,
            cropId: tomato,
            sowDate: addDays(today, 1),
            qtySown: 10,
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await akure.post('/nursery-batches', {
            farmId: akureFarm,
            cropId: tomato,
            sowDate: today,
            qtySown: 10,
            seedProductId: seed.id,
          })
        ).status,
      ).toBe(400);
    });

    it('transplanting works out the plants in all, and starts the cycle growing', async () => {
      const p = await plot(akureFarm);
      const c = id(
        await akure.post('/crop-cycles', { plotId: p, cropId: tomato, startDate: today }),
      );
      const n = id(
        await akure.post('/nursery-batches', {
          farmId: akureFarm,
          cropId: tomato,
          cropCycleId: c,
          sowDate: today,
          qtySown: 3000,
        }),
      );
      const r = await akure.post(`/crop-cycles/${c}/transplanting`, {
        nurseryBatchId: n,
        date: today,
        noOfBeds: 12,
        populationPerBed: 250,
        bedSpacing: '60 cm',
        observations: 'Healthy',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({ totalPopulation: 3000, noOfBeds: 12, date: today });
      expect(
        (await akure.get(`/crop-cycles/${c}`)).body as {
          status: string;
          counts: { transplantings: number };
        },
      ).toMatchObject({ status: 'GROWING', counts: { transplantings: 1 } });
      const list = (await akure.get(`/crop-cycles/${c}/transplanting`)).body as {
        items: { totalPopulation: number; nurseryNumber: string }[];
      };
      expect(list.items[0]).toMatchObject({ totalPopulation: 3000 });
      expect(
        (await akure.post(`/crop-cycles/${c}/transplanting`, { date: today, noOfBeds: 4 })).status,
      ).toBe(400);
      expect(
        (await akure.post(`/crop-cycles/${c}/transplanting`, { date: addDays(today, 1) })).status,
      ).toBe(400);
      expect((await ibadan.post(`/crop-cycles/${c}/transplanting`, { date: today })).status).toBe(
        404,
      );
      await akure.post(`/crop-cycles/${c}/status`, { version: 3, status: 'CLOSED' }); // growing -> closed
      expect((await akure.post(`/crop-cycles/${c}/transplanting`, { date: today })).status).toBe(
        409,
      );
    });
  });

  describe('seed lots', () => {
    it('are listed where the manager works, with what is known about them; only a lot of seed can have details', async () => {
      const seed = await mkProduct(t, {
        name: `Pepper seed ${tag}`,
        kind: 'SEED',
        tracksBatch: true,
        baseUom: 'G',
      });
      const lot = await mkBatch(t, seed.id, `PEP-${tag}`, { expiry: addDays(today, 200) });
      await stock(seed.id, '100', lot.id);
      const set = await akure.patch(`/batches/${lot.id}/seed-attributes`, {
        purityPct: '98.5',
        germinationRatePct: '92',
        testDate: addDays(today, -30),
        seedSource: 'Made-up seed company',
        botanicalName: 'Capsicum annuum',
      });
      expect(set.status, JSON.stringify(set.body)).toBe(200);
      expect(set.body).toMatchObject({
        purityPct: '98.5',
        germinationRatePct: '92',
        botanicalName: 'Capsicum annuum',
      });
      const lots = (await akure.get('/seed-lots')).body as { items: Body[] };
      expect(lots.items.find((l) => l.batchId === lot.id)).toMatchObject({
        batchNo: `PEP-${tag}`,
        productName: `Pepper seed ${tag}`,
        purityPct: '98.5',
        qty: '100',
        locationName: 'Akure farm store',
      });
      expect(
        ((await ibadan.get('/seed-lots')).body as { items: Body[] }).items.find(
          (l) => l.batchId === lot.id,
        ),
      ).toBeUndefined();
      // a lot not held at their own farm is not theirs to describe
      expect(
        (await ibadan.patch(`/batches/${lot.id}/seed-attributes`, { purityPct: '90' })).status,
      ).toBe(404);
      expect(
        (await akure.patch(`/batches/${lot.id}/seed-attributes`, { purityPct: '101' })).status,
      ).toBe(400);
      const spray = await mkProduct(t, {
        name: `Spray2 ${tag}`,
        kind: 'AGROCHEMICAL',
        baseUom: 'ML',
      });
      const sprayLot = await mkBatch(t, spray.id, `SPR-${tag}`);
      expect(
        (await admin.patch(`/batches/${sprayLot.id}/seed-attributes`, { purityPct: '90' })).status,
      ).toBe(400);
      expect(
        await t.prisma.auditLog.count({ where: { action: 'SEED_LOT_UPDATED', entityId: lot.id } }),
      ).toBe(1);
    });
  });

  describe('importing plots', () => {
    const csv = (rows: string[][]) =>
      Buffer.from(
        [['farmCode', 'plotCode', 'name', 'areaM2', 'type', 'beds'], ...rows]
          .map((r) => r.join(','))
          .join('\n'),
      );
    async function upload(c: Client, bytes: Buffer) {
      const presign = await c.post('/files/presign', {
        purpose: 'import-file',
        mimeType: 'text/csv',
        sizeBytes: bytes.length,
        originalName: 'plots.csv',
      });
      await storage.put(presign.body.key, bytes, 'text/csv');
      return (await c.post('/files/confirm', { key: presign.body.key })).body.id as string;
    }
    const validate = async (rows: string[][], c: Client = ops) =>
      c.post('/imports', { type: 'plots', fileId: await upload(c, csv(rows)) });

    it('creates, skips what is unchanged, updates what changed, and reports bad rows; managers cannot import', async () => {
      const a = `IMP${tag}-1`.toUpperCase();
      const b = `IMP${tag}-2`.toUpperCase();
      const rows = [
        ['AKURE_FARM', a, 'Lower field', '4000', 'OPEN_FIELD', ''],
        ['IBADAN_FARM', b, '', '2500.5', 'greenhouse', '8'],
      ];
      const job = await validate(rows);
      expect(job.body.status, JSON.stringify(job.body.errors)).toBe('VALID');
      expect((await ops.post(`/imports/${job.body.id}/commit`)).status).toBe(200);
      expect(await t.prisma.plot.findFirstOrThrow({ where: { code: b } })).toMatchObject({
        type: 'GREENHOUSE',
        beds: 8,
      });
      expect((await validate(rows)).body.summary).toMatchObject({ create: 0, update: 0, skip: 2 });
      const changed = await validate([['LOC-AKR', a, 'Lower field', '4500', 'OPEN_FIELD', '']]);
      expect(changed.body.summary).toMatchObject({ update: 1 });

      const bad = await validate([
        ['NOWHERE', a, '', '100', 'OPEN_FIELD', ''],
        ['AKURE_FARM', a, '', '0', 'OPEN_FIELD', ''],
        ['AKURE_FARM', a, '', '100', 'ROOFTOP', ''],
        ['AKURE_FARM', `Z${tag}`.toUpperCase(), '', '100', 'GARDEN', ''],
      ]);
      expect(bad.body.status).not.toBe('VALID');
      expect(
        bad.body.errors.map((e: { row: number; column: string }) => [e.row, e.column]),
      ).toEqual([
        [2, 'farmCode'],
        [3, 'areaM2'],
        [4, 'type'],
      ]);
      expect((await validate(rows, akure)).status).toBe(403);
      expect((await akure.get('/imports/templates/plots.xlsx')).status).toBe(403);
      expect((await ops.get('/imports/templates/plots.xlsx')).status).toBe(200);
    });
  });
});
