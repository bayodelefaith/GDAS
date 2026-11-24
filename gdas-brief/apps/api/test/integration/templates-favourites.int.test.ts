import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;

describe('message templates (Admin edits, every edit is a new version)', () => {
  let t: TestApp;
  let admin: Client;
  let ops: Client;
  let att: Client;

  beforeAll(async () => {
    t = await startTestApp();
    admin = await t.as(await t.createUser({ role: Role.ADMIN }));
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    att = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
  });
  afterAll(async () => {
    await t?.close();
  });

  const current = async (key: string, channel: string) => {
    const r = await admin.get('/notification-templates');
    return (r.body.items as { key: string; channel: string; version: number; body: string }[]).find(
      (x) => x.key === key && x.channel === channel,
    )!;
  };

  it('is for the Admin only', async () => {
    expect((await admin.get('/notification-templates')).status).toBe(200);
    for (const c of [ops, att]) {
      expect((await c.get('/notification-templates')).status).toBe(403);
      expect(
        (
          await c.post('/notification-templates/sale.receipt/preview', {
            channel: 'EMAIL',
            body: 'x',
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await c.put('/notification-templates/sale.receipt', {
            channel: 'EMAIL',
            body: 'x',
            basedOnVersion: 1,
            reason: 'because',
          })
        ).status,
      ).toBe(403);
    }
    expect((await t.http().get('/api/v1/notification-templates')).status).toBe(401);
  });

  it('lists the newest version of each template, with its version count', async () => {
    const r = await admin.get('/notification-templates');
    expect(r.status).toBe(200);
    const receipt = (r.body.items as { key: string; channel: string }[]).filter(
      (x) => x.key === 'sale.receipt',
    );
    expect(receipt).toHaveLength(1);
    expect(receipt[0]).toMatchObject({ channel: 'EMAIL', version: 1, versions: 1 });
  });

  it('previews a draft with sample data', async () => {
    const r = await admin.post('/notification-templates/sale.receipt/preview', {
      channel: 'EMAIL',
      subject: 'Receipt {{number}}',
      body: 'Dear {{customerName}}, you paid {{money total}}.',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.subject).toBe('Receipt RC-000123');
    expect(r.body.body).toContain('Mrs Bello');
    expect(r.body.body).toContain('₦25,000.00');
  });

  it('refuses a draft that would show a cost, and one with broken placeholders', async () => {
    const cost = await admin.post('/notification-templates/sale.receipt/preview', {
      channel: 'EMAIL',
      body: 'Margin: {{unitCost}}',
    });
    expect(cost.status).toBe(400);
    expect(cost.body.error.message).toMatch(/unitCost/);
    const broken = await admin.post('/notification-templates/sale.receipt/preview', {
      channel: 'EMAIL',
      body: 'Hello {{#if}}',
    });
    expect(broken.status).toBe(400);
    expect(broken.body.error.message).toMatch(/placeholders/);
  });

  it('a save adds a version, keeps the old one, and is audited with its reason', async () => {
    const before = await current('sale.thank_you', 'SMS');
    const r = await admin.put('/notification-templates/sale.thank_you', {
      channel: 'SMS',
      body: 'Thank you {{customerName}} for shopping with GDAS.',
      basedOnVersion: before.version,
      reason: 'Friendlier wording',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.version).toBe(before.version + 1);
    const rows = await t.prisma.notificationTemplate.findMany({
      where: { key: 'sale.thank_you', channel: 'SMS' },
      orderBy: { version: 'asc' },
    });
    expect(rows.map((x) => x.version)).toEqual([before.version, before.version + 1]);
    expect(rows[0]!.body).toBe(before.body); // the old version is untouched
    const audit = await t.prisma.auditLog.findFirst({
      where: { action: 'TEMPLATE_UPDATED', entityId: rows[1]!.id },
    });
    expect(audit?.reason).toBe('Friendlier wording');
  });

  it('refuses an edit made on top of an older version, and a save that shows a cost', async () => {
    const before = await current('sale.receipt', 'EMAIL');
    const stale = await admin.put('/notification-templates/sale.receipt', {
      channel: 'EMAIL',
      subject: 's',
      body: 'x',
      basedOnVersion: before.version - 1 || 99,
      reason: 'stale edit',
    });
    expect(stale.status).toBe(409);
    const cost = await admin.put('/notification-templates/sale.receipt', {
      channel: 'EMAIL',
      subject: 's',
      body: '{{totalCost}}',
      basedOnVersion: before.version,
      reason: 'sneaky',
    });
    expect(cost.status).toBe(400);
    expect((await current('sale.receipt', 'EMAIL')).version).toBe(before.version);
  });

  it('two admins saving at once: one wins, the other is told to reload', async () => {
    const before = await current('customer.statement', 'EMAIL');
    const save = (body: string) =>
      admin.put('/notification-templates/customer.statement', {
        channel: 'EMAIL',
        subject: 'Statement',
        body,
        basedOnVersion: before.version,
        reason: 'race test',
      });
    const [a, b] = await Promise.all([save('one {{customerName}}'), save('two {{customerName}}')]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect((await current('customer.statement', 'EMAIL')).version).toBe(before.version + 1);
  });

  it('an unknown template is not found', async () => {
    const r = await admin.put('/notification-templates/nope.nothing', {
      channel: 'EMAIL',
      body: 'x',
      basedOnVersion: 1,
      reason: 'testing',
    });
    expect(r.status).toBe(404);
  });
});

describe('till favourites (Admin sets the grid per store)', () => {
  let t: TestApp;
  let inv: InventoryService;
  let admin: Client;
  let ops: Client;
  let att: Client;
  let attOda: Client;
  let cat: string;
  let oda: string;
  let adminId: string;
  let a: { id: string };
  let b: { id: string };
  let c: { id: string };

  beforeAll(async () => {
    t = await startTestApp();
    inv = t.app.get(InventoryService);
    cat = await locationId(t, 'LOC-CAT');
    oda = await locationId(t, 'LOC-ODA');
    const adminUser = await t.createUser({ role: Role.ADMIN });
    adminId = adminUser.id;
    admin = await t.as(adminUser);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    att = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    attOda = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] }),
    );
    a = await mkProduct(t, { name: 'Fav maize' });
    b = await mkProduct(t, { name: 'Fav rice' });
    c = await mkProduct(t, { name: 'Fav beans' });
    for (const p of [a, b, c])
      await t.prisma.productPrice.create({
        data: {
          productId: p.id,
          packId: null,
          sellingPrice: '700',
          effectiveFrom: new Date('2026-01-01T00:00:00Z'),
          setById: adminId,
        },
      });
    await t.prisma.$transaction((tx) =>
      inv.post(tx, {
        type: 'OPENING',
        productId: a.id,
        locationId: cat,
        qty: '12',
        unitCost: '100',
        refType: 'T',
        refId: 'seed',
        createdById: adminId,
      }),
    );
  });
  afterAll(async () => {
    await t?.close();
  });

  it('only the Admin can set it', async () => {
    const body = { locationId: cat, productIds: [a.id] };
    for (const cl of [ops, att]) expect((await cl.put('/pos/favourites', body)).status).toBe(403);
    expect((await t.http().put('/api/v1/pos/favourites').send(body)).status).toBeGreaterThanOrEqual(
      401,
    );
  });

  it('sets the grid in the order given and the attendant sees price and stock', async () => {
    const r = await admin.put('/pos/favourites', { locationId: cat, productIds: [b.id, a.id] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.items.map((x: { name: string }) => x.name)).toEqual(['Fav rice', 'Fav maize']);
    const seen = await att.get(`/pos/favourites?locationId=${cat}`);
    expect(seen.status).toBe(200);
    expect(seen.body.items[1]).toMatchObject({
      name: 'Fav maize',
      sellingPrice: '700',
      qtyOnHand: '12',
    });
    expect(seen.body.items[1].avgCost, 'no cost for the till').toBeUndefined();
    expect(
      await t.prisma.auditLog.count({ where: { action: 'POS_FAVOURITES_SET', entityId: cat } }),
    ).toBe(1);
  });

  it('another store sees nothing of it, and an attendant cannot read a store that is not theirs', async () => {
    const mine = await attOda.get(`/pos/favourites?locationId=${oda}`);
    expect(mine.status).toBe(200);
    expect(mine.body.items).toEqual([]);
    expect((await attOda.get(`/pos/favourites?locationId=${cat}`)).status).toBe(403);
  });

  it('setting again replaces the grid, and an empty list clears it', async () => {
    await admin.put('/pos/favourites', { locationId: cat, productIds: [c.id] });
    const now = await att.get(`/pos/favourites?locationId=${cat}`);
    expect(now.body.items.map((x: { name: string }) => x.name)).toEqual(['Fav beans']);
    await admin.put('/pos/favourites', { locationId: cat, productIds: [] });
    expect((await att.get(`/pos/favourites?locationId=${cat}`)).body.items).toEqual([]);
  });

  it('refuses a duplicate, too many, a farm location, and a product that is not for sale', async () => {
    expect(
      (await admin.put('/pos/favourites', { locationId: cat, productIds: [a.id, a.id] })).status,
    ).toBe(400);
    const many = Array.from({ length: 25 }, (_, i) => `id-${i}`);
    expect((await admin.put('/pos/favourites', { locationId: cat, productIds: many })).status).toBe(
      400,
    );
    const farm = await locationId(t, 'LOC-AKR');
    expect(
      (await admin.put('/pos/favourites', { locationId: farm, productIds: [a.id] })).status,
    ).toBe(400);
    await t.prisma.product.update({ where: { id: b.id }, data: { sellAtStore: false } });
    expect(
      (await admin.put('/pos/favourites', { locationId: cat, productIds: [b.id] })).status,
    ).toBe(400);
  });
});
