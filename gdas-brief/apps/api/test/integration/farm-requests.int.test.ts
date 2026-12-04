import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, addBusinessDays, businessDate } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkProduct } from '../helpers/fixtures';

/** D31 (docs/13 D-3): a store may ask a farm for stock or produce; the Admin approves, not Ops or the farm manager. */
describe('a store asks a farm', () => {
  let t: TestApp;
  type Client = Awaited<ReturnType<TestApp['as']>>;
  let admin: Client;
  let ops: Client;
  let cat: Client;
  let akure: Client;
  let adminId: string;
  let catLoc: string;
  let akrLoc: string;
  let akureFarm: string;
  const today = businessDate();
  const tag = randomBytes(3).toString('hex');

  beforeAll(async () => {
    t = await startTestApp();
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    cat = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    akure = await t.as(await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] }));
    catLoc = await locationId(t, 'LOC-CAT');
    akrLoc = await locationId(t, 'LOC-AKR');
    const farms = (await admin.get('/farms')).body as { items: { id: string; name: string }[] };
    akureFarm = farms.items.find((f) => f.name === 'Akure farm')!.id;
  });
  afterAll(async () => {
    await t?.close();
  });

  it('stock the farm holds: the store’s request waits for the Admin; Ops cannot approve it', async () => {
    const p = await mkProduct(t, { baseUom: 'EACH' });
    await t.prisma.$transaction((tx) =>
      t.app.get(InventoryService).post(tx, {
        type: 'OPENING',
        productId: p.id,
        locationId: akrLoc,
        qty: '10',
        unitCost: '100',
        refType: 'Test',
        refId: tag,
        createdById: adminId,
      }),
    );
    const tr = await cat.post('/transfers', {
      fromLocationId: akrLoc,
      toLocationId: catLoc,
      lines: [{ productId: p.id, qtyRequested: '4' }],
    });
    const sub = await cat.post(`/transfers/${tr.body.id}/submit`);
    expect(sub.status, JSON.stringify(sub.body)).toBe(200);
    expect(sub.body.status).toBe('PENDING_APPROVAL');
    const req = await t.prisma.approvalRequest.findFirstOrThrow({
      where: { entityType: 'Transfer', entityId: tr.body.id, status: 'PENDING' },
    });
    expect(req.type).toBe('FARM_STOCK_REQUEST');
    expect((await ops.post(`/approvals/${req.id}/approve`)).status).toBe(403);
    expect((await akure.post(`/approvals/${req.id}/approve`)).status).toBe(403);
    expect((await admin.post(`/approvals/${req.id}/approve`)).status).toBe(200);
    expect((await cat.get(`/transfers/${tr.body.id}`)).body.status).toBe('APPROVED');

    // the farm sending its own stock out is not a request
    const own = await akure.post('/transfers', {
      fromLocationId: akrLoc,
      toLocationId: catLoc,
      lines: [{ productId: p.id, qtyRequested: '1' }],
    });
    await akure.post(`/transfers/${own.body.id}/submit`);
    const ownReq = await t.prisma.approvalRequest.findFirst({
      where: { entityType: 'Transfer', entityId: own.body.id },
    });
    expect(ownReq?.type ?? 'none').not.toBe('FARM_STOCK_REQUEST');
  });

  it('produce not yet shared out: the request becomes a share-out to the store once the Admin approves', async () => {
    const crop = (await admin.post('/advisory/crops', { name: `Okra ${tag}` })).body.id as string;
    const plot = await ops.post(`/farms/${akureFarm}/plots`, { code: `R-${tag}`, areaM2: '3000' });
    const c = await akure.post('/crop-cycles', {
      plotId: plot.body.id,
      cropId: crop,
      startDate: addBusinessDays(today, -15),
    });
    await akure.post(`/crop-cycles/${c.body.id}/status`, { version: 1, status: 'GROWING' });
    const h = await akure.post(`/crop-cycles/${c.body.id}/harvests`, {
      date: today,
      marketableQty: '40',
    });
    const produce = await mkProduct(t, {
      name: `Okra ${tag}`,
      type: 'PRODUCE',
      baseUom: 'KG',
      allowDecimalQty: true,
    });
    const ask = (who: Client, qty: string) =>
      who.post(`/harvests/${h.body.id}/requests`, {
        locationId: catLoc,
        productId: produce.id,
        qty,
      });
    expect((await ask(cat, '41')).status).toBe(400); // more than is left
    const r = await ask(cat, '15');
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect((await ops.post(`/approvals/${r.body.approvalId}/approve`)).status).toBe(403);
    expect((await admin.post(`/approvals/${r.body.approvalId}/approve`)).status).toBe(200);
    const alloc = await t.prisma.harvestAllocation.findFirstOrThrow({
      where: { harvestId: h.body.id, destination: 'STORE' },
    });
    expect(alloc.qty.toString()).toBe('15');
    expect(alloc.locationId).toBe(catLoc);
    expect(alloc.transferId).toBeTruthy();
    // a store cannot ask for another store
    const other = await locationId(t, 'LOC-ODA');
    expect(
      (
        await cat.post(`/harvests/${h.body.id}/requests`, {
          locationId: other,
          productId: produce.id,
          qty: '1',
        })
      ).status,
    ).toBe(403);
  });
});
