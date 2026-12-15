import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { locationId, mkProduct } from '../helpers/fixtures';
import { startTestApp, type TestApp } from '../helpers/harness';

/** GDAS fix 7: the Admin adds a new store or farm in one step, and it works straight away. */
describe('adding a store or farm', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(async () => {
    await t?.close();
  });

  it('a new store can sell at once, with its own receipt numbers, staff and reorder levels', async () => {
    const adminUser = await t.createUser({ role: Role.ADMIN });
    const a = await t.as(adminUser);
    const attUser = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] });
    const cat = await locationId(t, 'LOC-CAT');
    const p = await mkProduct(t, { name: 'Setup test seed' });
    await t.prisma.reorderSetting.create({
      data: { productId: p.id, locationId: cat, minLevel: '4', reorderQty: '10' },
    });

    const res = await a.post('/locations/setup', {
      kind: 'STORE',
      name: 'Ikeja store',
      address: '5 Allen Avenue, Ikeja',
      phone: '08030000000',
      staffUserIds: [attUser.id],
      copyReorderFromLocationId: cat,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.unit).toMatchObject({ code: 'IKEJA_STORE', type: 'STORE' });
    expect(res.body.location).toMatchObject({
      code: 'LOC-IKE',
      type: 'STORE',
      name: 'Ikeja store',
    });
    expect(res.body).toMatchObject({ staffAssigned: 1, reorderCopied: 1, receiptPrefix: 'IKE-R' });
    const ike = res.body.location.id as string;
    expect(
      await t.prisma.reorderSetting.findUnique({
        where: { productId_locationId: { productId: p.id, locationId: ike } },
      }),
    ).toMatchObject({ minLevel: expect.anything() });
    const audit = await t.prisma.auditLog.findFirst({
      where: { action: 'STORE_CREATED', entityId: ike },
    });
    expect(audit?.actorId).toBe(adminUser.id);

    // The attendant now works at both stores and can sell at the new one.
    const att = await t.as(attUser);
    const mine = (await att.get('/locations')).body.items.map((l: { code: string }) => l.code);
    expect(mine.sort()).toEqual(['LOC-IKE', 'LOC-ODA']);
    await t.prisma.productPrice.create({
      data: {
        productId: p.id,
        sellingPrice: '1500',
        effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        setById: adminUser.id,
      },
    });
    await t.prisma.$transaction((tx) =>
      t.app.get(InventoryService).post(tx, {
        type: 'OPENING',
        productId: p.id,
        locationId: ike,
        qty: '5',
        unitCost: '1',
        refType: 'T',
        refId: 'seed',
        createdById: adminUser.id,
      }),
    );
    expect((await att.post('/shifts/open', { locationId: ike, openingFloat: '0' })).status).toBe(
      201,
    );
    const s = await att.post('/sales', { locationId: ike });
    await att.put(`/sales/${s.body.id}/lines`, { lines: [{ productId: p.id, qty: '1' }] });
    const done = await att
      .post(`/sales/${s.body.id}/complete`, { payments: [{ method: 'CASH', amount: '1500' }] })
      .set('Idempotency-Key', `idem-${randomBytes(8).toString('hex')}`);
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    const sale = await t.prisma.sale.findUniqueOrThrow({ where: { id: s.body.id } });
    expect(sale.number).toMatch(/^IKE-R/);

    // A second store with a similar name gets the next free code; the same name is refused.
    const next = await a.post('/locations/setup', { kind: 'STORE', name: 'Ikeja market' });
    expect(next.status).toBe(201);
    expect(next.body.location.code).toBe('LOC-IKE-2');
    expect((await a.post('/locations/setup', { kind: 'STORE', name: 'ikeja store' })).status).toBe(
      409,
    );
  });

  it('a new farm gets its farm record, its supply source and its manager', async () => {
    const a = await t.as(await t.createUser({ role: Role.ADMIN }));
    const mgrUser = await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] });
    const res = await a.post('/locations/setup', {
      kind: 'FARM',
      name: 'Oyo farm',
      address: 'Oyo road',
      sizeHa: '12.5',
      waterSource: 'Borehole',
      managerUserId: mgrUser.id,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.location).toMatchObject({
      code: 'LOC-OYO',
      type: 'FARM',
      name: 'Oyo farm store',
    });
    expect(res.body.farm).toMatchObject({ name: 'Oyo farm', managerUserId: mgrUser.id });
    expect(res.body.receiptPrefix).toBeNull();
    expect(await t.prisma.supplySource.findUnique({ where: { name: 'Oyo farm' } })).toMatchObject({
      type: 'OWN_FARM',
      unitId: res.body.unit.id,
    });

    const mgr = await t.as(mgrUser);
    const farms = (await mgr.get('/farms')).body.items.map((f: { name: string }) => f.name);
    expect(farms).toContain('Oyo farm');
    expect((await mgr.get(`/farms/${res.body.farm.id}`)).status).toBe(200);
    expect(
      (await a.post(`/farms/${res.body.farm.id}/plots`, { code: 'P1', areaM2: '2000' })).status,
    ).toBe(201);
  });

  it('checks who is assigned and what is filled in', async () => {
    const a = await t.as(await t.createUser({ role: Role.ADMIN }));
    const farmMgr = await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] });
    const att = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const wrongRole = await a.post('/locations/setup', {
      kind: 'STORE',
      name: 'Wrong staff store',
      staffUserIds: [farmMgr.id],
    });
    expect(wrongRole.status).toBe(400);
    expect(wrongRole.body.error.message).toMatch(/not a store attendant/);
    // nothing was half made
    expect(await t.prisma.unit.findFirst({ where: { name: 'Wrong staff store' } })).toBeNull();
    expect(
      (
        await a.post('/locations/setup', {
          kind: 'FARM',
          name: 'Wrong manager farm',
          managerUserId: att.id,
        })
      ).status,
    ).toBe(400);
    expect(
      (await a.post('/locations/setup', { kind: 'STORE', name: 'Big store', sizeHa: '3' })).status,
    ).toBe(400);
    expect(
      (await a.post('/locations/setup', { kind: 'STORE', name: 'Coded', code: 'LOC-CAT' })).status,
    ).toBe(409);
    // Akure farm's supply source name is taken
    expect((await a.post('/locations/setup', { kind: 'FARM', name: 'Akure farm' })).status).toBe(
      409,
    );
  });

  it.each([Role.OPS_MANAGER, Role.STORE_ATTENDANT, Role.FARM_MANAGER, Role.SUPPLY_OFFICER])(
    '%s cannot add a store or farm',
    async (role) => {
      const u = await t.as(
        await t.createUser({
          role,
          ...(role === Role.STORE_ATTENDANT ? { locationCodes: ['LOC-CAT'] } : {}),
          ...(role === Role.FARM_MANAGER ? { locationCodes: ['LOC-AKR'] } : {}),
          ...(role === Role.SUPPLY_OFFICER ? { locationCodes: ['LOC-SUP-HOLD'] } : {}),
        }),
      );
      expect((await u.post('/locations/setup', { kind: 'STORE', name: `No ${role}` })).status).toBe(
        403,
      );
    },
  );

  it('a store added the older way also gets receipt numbers', async () => {
    const a = await t.as(await t.createUser({ role: Role.ADMIN }));
    const unit = await t.prisma.unit.findUniqueOrThrow({ where: { code: 'ODA' } });
    const res = await a.post('/locations', {
      code: 'LOC-ODA-ANNEX',
      name: 'Oda annex',
      type: 'STORE',
      unitId: unit.id,
    });
    expect(res.status).toBe(201);
    expect(
      await t.prisma.numberSequence.findUnique({ where: { key: 'receipt.LOC-ODA-ANNEX' } }),
    ).toMatchObject({ prefix: 'ODA-ANNEX-R' });
  });
});
