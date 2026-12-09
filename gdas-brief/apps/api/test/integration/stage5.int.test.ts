import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, addBusinessDays, businessDate } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkBatch, mkProduct } from '../helpers/fixtures';

const MONEY = /cost|price|amount|value|profit|margin/i;
const moneyKeys = (v: unknown, path = ''): string[] =>
  Array.isArray(v)
    ? v.flatMap((x, i) => moneyKeys(x, `${path}[${i}]`))
    : v && typeof v === 'object'
      ? Object.entries(v).flatMap(([k, x]) =>
          MONEY.test(k) ? [`${path}.${k}`] : moneyKeys(x, `${path}.${k}`),
        )
      : [];

/** docs/13 C1 (where else is it), C2 (requests waiting on a place), C3 (referrals) and C5 (inputs unused at a farm). */
describe('stage 5: stock between places', () => {
  let t: TestApp;
  type Client = Awaited<ReturnType<TestApp['as']>>;
  let admin: Client;
  let ops: Client;
  let cat: Client; // attendant at Cathedral
  let oda: Client; // attendant at Oda
  let akure: Client; // farm manager
  let adminId: string;
  let catLoc: string;
  let odaLoc: string;
  let akrLoc: string;
  let akureFarm: string;
  const today = businessDate();
  const tag = randomBytes(3).toString('hex');

  const post = (
    productId: string,
    locId: string,
    qty: string,
    type: 'OPENING' | 'TRANSFER_IN' | 'FARM_USE' = 'OPENING',
    day?: string,
    batchId?: string,
  ) =>
    t.prisma.$transaction((tx) =>
      t.app.get(InventoryService).post(tx, {
        type,
        productId,
        locationId: locId,
        qty: type === 'FARM_USE' ? `-${qty}` : qty,
        unitCost: '100',
        batchId: batchId ?? null,
        refType: 'Test',
        refId: tag,
        createdById: adminId,
        ...(day ? { businessDate: new Date(`${day}T12:00:00Z`) } : {}),
      }),
    );

  beforeAll(async () => {
    t = await startTestApp();
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    cat = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    oda = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] }),
    );
    akure = await t.as(await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] }));
    catLoc = await locationId(t, 'LOC-CAT');
    odaLoc = await locationId(t, 'LOC-ODA');
    akrLoc = await locationId(t, 'LOC-AKR');
    const farms = (await admin.get('/farms')).body as { items: { id: string; name: string }[] };
    akureFarm = farms.items.find((f) => f.name === 'Akure farm')!.id;
  });
  afterAll(async () => {
    await t?.close();
  });

  describe('where else is it (docs/13 C1)', () => {
    it('shows every store and farm, with the nearest expiry, to any role, and never a cost', async () => {
      const p = await mkProduct(t, {
        name: `Fungicide ${tag}`,
        baseUom: 'EACH',
        tracksBatch: true,
      });
      const soon = await mkBatch(t, p.id, `B-${tag}`, { expiry: addBusinessDays(today, 40) });
      await post(p.id, odaLoc, '12', 'OPENING', undefined, soon.id);
      await post(p.id, akrLoc, '3', 'OPENING', undefined, soon.id);
      const res = await akure.get(`/stock/where?productIds=${p.id}`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const item = res.body.items[0];
      expect(item.places.map((x: { locationId: string }) => x.locationId).sort()).toEqual(
        [odaLoc, akrLoc].sort(),
      );
      expect(
        item.places.find((x: { locationId: string }) => x.locationId === odaLoc),
      ).toMatchObject({
        qtyOnHand: '12',
        nearestExpiry: addBusinessDays(today, 40),
      });
      expect(moneyKeys(res.body)).toEqual([]);
      expect((await cat.get(`/stock/where?productIds=${p.id}`)).status).toBe(200);
    });

    it('lists produce harvested at a farm and not yet shared out', async () => {
      const crop = (await admin.post('/advisory/crops', { name: `Pepper ${tag}` })).body
        .id as string;
      const plot = await ops.post(`/farms/${akureFarm}/plots`, {
        code: `W-${tag}`,
        areaM2: '4000',
      });
      const c = await akure.post('/crop-cycles', {
        plotId: plot.body.id,
        cropId: crop,
        startDate: addBusinessDays(today, -10),
      });
      await akure.post(`/crop-cycles/${c.body.id}/status`, { version: 1, status: 'GROWING' });
      const h = await akure.post(`/crop-cycles/${c.body.id}/harvests`, {
        date: today,
        marketableQty: '50',
      });
      await akure.post(`/harvests/${h.body.id}/allocations`, { destination: 'WASTE', qty: '5' });
      const produce = await mkProduct(t, {
        name: `Pepper ${tag} (fresh)`,
        type: 'PRODUCE',
        baseUom: 'KG',
        allowDecimalQty: true,
      });
      const res = await cat.get(`/stock/where?productIds=${produce.id}`);
      expect(res.body.items[0].harvests).toEqual([
        expect.objectContaining({
          farmName: 'Akure farm',
          remaining: '45.000',
          locationId: akrLoc,
        }),
      ]);
    });
  });

  describe('recent movements (templates/inventory.html)', () => {
    it('lists the newest ledger rows at the places a person sees, quantities only, and refuses another store', async () => {
      const p = await mkProduct(t, { baseUom: 'EACH' });
      await post(p.id, odaLoc, '7');
      await post(p.id, catLoc, '4');
      const mine = await cat.get('/stock/recent-movements?limit=20');
      expect(mine.status, JSON.stringify(mine.body)).toBe(200);
      const rows = mine.body.items as { productId: string; locationName: string; qty: string }[];
      const forP = rows.filter((r) => r.productId === p.id);
      expect(forP).toEqual([
        expect.objectContaining({ locationName: 'Cathedral store', qty: '4' }),
      ]);
      expect(moneyKeys(mine.body)).toEqual([]);
      const all = (await admin.get('/stock/recent-movements?limit=20')).body.items as {
        productId: string;
      }[];
      expect(all.filter((r) => r.productId === p.id)).toHaveLength(2);
      expect((await cat.get(`/stock/recent-movements?locationId=${odaLoc}`)).status).toBe(403);
    });
  });

  describe('requests waiting on a place (docs/13 C2)', () => {
    it('a store asks another for stock; it shows in the other store’s incoming queue only', async () => {
      const p = await mkProduct(t, { baseUom: 'EACH' });
      await post(p.id, odaLoc, '20');
      const req = await cat.post('/transfers', {
        fromLocationId: odaLoc,
        toLocationId: catLoc,
        lines: [{ productId: p.id, qtyRequested: '5' }],
      });
      expect(req.status, JSON.stringify(req.body)).toBe(201);
      await cat.post(`/transfers/${req.body.id}/submit`);
      const ids = async (c: Client) =>
        ((await c.get('/transfers?incoming=true')).body.items as { id: string }[]).map((x) => x.id);
      expect(await ids(oda)).toContain(req.body.id);
      expect(await ids(cat)).not.toContain(req.body.id);
    });
  });

  describe('referrals (docs/13 C3)', () => {
    it('an attendant sends a customer to another store with a hold; it shows there, and in the lookup and report', async () => {
      const p = await mkProduct(t, { name: `Sprayer ${tag}`, baseUom: 'EACH' });
      await post(p.id, odaLoc, '6');
      const r = await cat.post('/referrals', {
        fromLocationId: catLoc,
        toLocationId: odaLoc,
        productId: p.id,
        qty: '2',
        customerName: 'Mr Ade',
        hold: true,
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({
        status: 'OPEN',
        held: true,
        toLocationName: expect.any(String),
      });
      // not from someone else's store, and the farm manager cannot refer a sale
      expect(
        (
          await cat.post('/referrals', {
            fromLocationId: odaLoc,
            toLocationId: catLoc,
            productId: p.id,
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await akure.post('/referrals', {
            fromLocationId: akrLoc,
            toLocationId: catLoc,
            productId: p.id,
          })
        ).status,
      ).toBe(403);

      const incoming = (await oda.get('/referrals?direction=in&status=OPEN')).body.items as {
        id: string;
      }[];
      expect(incoming.map((x) => x.id)).toContain(r.body.id);
      const where = await cat.get(`/stock/where?productIds=${p.id}`);
      expect(where.body.items[0].places[0]).toMatchObject({
        locationId: odaLoc,
        heldForCustomers: '2',
      });

      // only the place the customer went to marks it collected
      expect((await cat.post(`/referrals/${r.body.id}/collected`)).status).toBe(403);
      const done = await oda.post(`/referrals/${r.body.id}/collected`);
      expect(done.status, JSON.stringify(done.body)).toBe(200);
      expect(done.body).toMatchObject({ status: 'COLLECTED', held: false });

      const report = await ops.get(`/reports/sales.referrals?from=${today}&to=${today}`);
      expect(report.status, JSON.stringify(report.body)).toBe(200);
      expect(report.body.rows).toEqual([
        expect.objectContaining({
          product: `Sprayer ${tag}`,
          referrals: 1,
          collected: 1,
          qty: '2.000',
        }),
      ]);
    });
  });

  describe('inputs unused at a farm (docs/13 C5)', () => {
    it('lists what came on a requisition and has not been used for a while, with what can go back', async () => {
      const p = await mkProduct(t, { name: `Herbicide ${tag}`, baseUom: 'EACH' });
      const used = await mkProduct(t, { name: `Urea ${tag}`, baseUom: 'EACH' });
      const long = addBusinessDays(today, -30);
      for (const x of [p, used]) await post(x.id, akrLoc, '10', 'TRANSFER_IN', long);
      await post(used.id, akrLoc, '1', 'FARM_USE', addBusinessDays(today, -2));
      const req = await t.prisma.requisition.create({
        data: {
          number: `REQ-${tag}`,
          requestingLocationId: akrLoc,
          sourceLocationId: catLoc,
          purpose: 'FARM',
          status: 'ISSUED',
          requestedById: adminId,
          lines: {
            create: [
              { productId: p.id, qtyRequested: '10', qtyApproved: '10', qtyIssued: '10' },
              { productId: used.id, qtyRequested: '10', qtyApproved: '10', qtyIssued: '10' },
            ],
          },
        },
        include: { lines: true },
      });
      const res = await akure.get(`/farms/${akureFarm}/unused-inputs`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const names = (res.body.items as { productName: string }[]).map((i) => i.productName);
      expect(names).toContain(`Herbicide ${tag}`);
      expect(names).not.toContain(`Urea ${tag}`); // used two days ago
      const item = res.body.items.find(
        (i: { productName: string }) => i.productName === `Herbicide ${tag}`,
      );
      expect(item).toMatchObject({
        reasons: ['NOT_USED'],
        requisition: { id: req.id, number: `REQ-${tag}`, returnable: '10.000' },
      });
      expect(moneyKeys(res.body)).toEqual([]);
      expect((await cat.get(`/farms/${akureFarm}/unused-inputs`)).status).toBe(403);
    });
  });
});
