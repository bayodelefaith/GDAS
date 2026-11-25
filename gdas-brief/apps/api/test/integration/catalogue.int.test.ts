import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId } from '../helpers/fixtures';

describe('catalogue', () => {
  let t: TestApp;
  let inv: InventoryService;
  let ops: Awaited<ReturnType<TestApp['as']>>;
  let admin: Awaited<ReturnType<TestApp['as']>>;
  let att: Awaited<ReturnType<TestApp['as']>>;
  let cat: string;
  let catByKind: Record<string, string>;
  let n = 0;

  beforeAll(async () => {
    t = await startTestApp();
    inv = t.app.get(InventoryService);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    admin = await t.as(await t.createUser({ role: Role.ADMIN }));
    att = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    cat = await locationId(t, 'LOC-CAT');
    catByKind = Object.fromEntries((await t.prisma.category.findMany()).map((c) => [c.kind, c.id]));
  });
  afterAll(async () => {
    await t?.close();
  });

  const product = (over: Record<string, unknown> = {}) => ({
    name: `Item ${++n}`,
    categoryId: catByKind.OTHER,
    type: 'INPUT',
    baseUom: 'EACH',
    ...over,
  });

  describe('products', () => {
    it('creates with auto SKU, a default pack and a price in one step', async () => {
      const res = await ops.post(
        '/products',
        product({
          name: 'Insecticide X 250ml',
          categoryId: catByKind.AGROCHEMICAL,
          baseUom: 'ML',
          defaultPack: { name: 'bottle', uom: 'BOTTLE', unitsPerPack: '250' },
          sellingPrice: '4500.00',
        }),
      );
      expect(res.status).toBe(201);
      expect(res.body.sku).toMatch(/^AGR-\d{6}$/);
      expect(res.body.tracksBatch).toBe(true); // required for agrochemicals
      expect(res.body.tracksExpiry).toBe(true);
      expect(res.body.packs).toHaveLength(1);
      expect(res.body.packs[0]).toMatchObject({
        name: 'bottle',
        isDefaultSale: true,
        sellingPrice: '4500',
      });
      const second = await ops.post('/products', product({ categoryId: catByKind.AGROCHEMICAL }));
      expect(Number(second.body.sku.slice(-6))).toBe(Number(res.body.sku.slice(-6)) + 1);
      expect(
        await t.prisma.auditLog.count({
          where: { entityId: res.body.id, action: 'PRODUCT_CREATED' },
        }),
      ).toBe(1);
    });

    it('enforces category and type rules', async () => {
      expect(
        (
          await ops.post(
            '/products',
            product({ categoryId: catByKind.VET_DRUG, tracksBatch: false }),
          )
        ).status,
      ).toBe(400);
      expect(
        (
          await ops.post(
            '/products',
            product({ type: 'PRODUCE', baseUom: 'BAG', categoryId: catByKind.PRODUCE }),
          )
        ).status,
      ).toBe(400);
      const produce = await ops.post(
        '/products',
        product({ type: 'PRODUCE', baseUom: 'KG', categoryId: catByKind.PRODUCE }),
      );
      expect(produce.status).toBe(201);
      expect(produce.body.allowDecimalQty).toBe(true);
      expect(
        (await ops.post('/products', product({ type: 'SERVICE', tracksBatch: true }))).status,
      ).toBe(400);
      expect((await ops.post('/products', product({ categoryId: 'nope' }))).status).toBe(400);
      expect((await ops.post('/products', { ...product(), unknownField: 1 })).status).toBe(400);
    });

    it('SKU and barcode are unique across products and packs', async () => {
      const a = await ops.post('/products', product({ sku: 'DUP-1', barcode: '6001234567890' }));
      expect(a.status).toBe(201);
      expect((await ops.post('/products', product({ sku: 'DUP-1' }))).status).toBe(409);
      expect((await ops.post('/products', product({ barcode: '6001234567890' }))).status).toBe(409);
      expect(
        (
          await ops.post(`/products/${a.body.id}/packs`, {
            name: 'box',
            uom: 'PACK',
            unitsPerPack: '12',
            barcode: '6001234567890',
          })
        ).status,
      ).toBe(409);
      const packOk = await ops.post(`/products/${a.body.id}/packs`, {
        name: 'box',
        uom: 'PACK',
        unitsPerPack: '12',
        barcode: '6009999999991',
      });
      expect(packOk.status).toBe(201);
      expect((await ops.post('/products', product({ barcode: '6009999999991' }))).status).toBe(409);
    });

    it('only Admin and Ops can create or edit; everyone signed in can read', async () => {
      expect((await att.post('/products', product())).status).toBe(403);
      const p = await ops.post('/products', product());
      expect(
        (await att.patch(`/products/${p.body.id}`, { version: 1, name: 'Hacked' })).status,
      ).toBe(403);
      expect((await att.get(`/products/${p.body.id}`)).status).toBe(200);
      const farm = await t.as(
        await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] }),
      );
      expect((await farm.get('/products')).status).toBe(200);
      expect((await t.http().get('/api/v1/products')).status).toBe(401);
    });

    it('edits with optimistic concurrency; SKU, unit and batch tracking freeze once stock has moved', async () => {
      const p = await ops.post('/products', product({ sku: 'EDIT-1' }));
      const ok = await ops.patch(`/products/${p.body.id}`, {
        version: p.body.version,
        name: 'Renamed',
        brand: 'Acme',
      });
      expect(ok.status).toBe(200);
      expect(ok.body.version).toBe(p.body.version + 1);
      expect(
        (await ops.patch(`/products/${p.body.id}`, { version: p.body.version, name: 'Stale' }))
          .status,
      ).toBe(409);

      const renamedSku = await ops.patch(`/products/${p.body.id}`, {
        version: ok.body.version,
        sku: 'EDIT-2',
      });
      expect(renamedSku.status).toBe(200); // allowed before any movement
      expect(renamedSku.body.sku).toBe('EDIT-2');

      const adminUser = await t.createUser({ role: Role.ADMIN });
      await t.prisma.$transaction((tx) =>
        inv.post(tx, {
          type: 'OPENING',
          productId: p.body.id,
          locationId: cat,
          qty: '3',
          unitCost: '10',
          refType: 'T',
          refId: 'x',
          createdById: adminUser.id,
        }),
      );
      const v = renamedSku.body.version;
      expect(
        (await ops.patch(`/products/${p.body.id}`, { version: v, sku: 'EDIT-3' })).status,
      ).toBe(409);
      expect(
        (await ops.patch(`/products/${p.body.id}`, { version: v, baseUom: 'KG' })).status,
      ).toBe(409);
      expect(
        (await ops.patch(`/products/${p.body.id}`, { version: v, tracksBatch: true })).status,
      ).toBe(409);
      const stillFine = await ops.patch(`/products/${p.body.id}`, {
        version: v,
        brand: 'Still editable',
      });
      expect(stillFine.status).toBe(200);
      expect(stillFine.body.sku).toBe('EDIT-2');
    });

    it('lists with search, category filter, pagination and sorting', async () => {
      await ops.post('/products', product({ name: 'Zebra Special Mix', brand: 'Stripes' }));
      await ops.post('/products', product({ name: 'Alpha Special Mix', brand: 'Stripes' }));
      const res = await att.get('/products?q=Special%20Mix&sort=name');
      expect(res.body.items.map((i: { name: string }) => i.name)).toEqual([
        'Alpha Special Mix',
        'Zebra Special Mix',
      ]);
      expect((await att.get('/products?q=stripes&pageSize=1&page=2')).body.items).toHaveLength(1);
      expect(
        (await att.get(`/products?categoryId=${catByKind.FEED}`)).body.items.every(
          (i: { category: { kind: string } }) => i.category.kind === 'FEED',
        ),
      ).toBe(true);
      expect((await att.get('/products?pageSize=500')).status).toBe(400);
    });

    it('deactivation is blocked while stock exists, unless an Admin confirms', async () => {
      const p = await ops.post('/products', product({ name: 'Has stock' }));
      const adminUser = await t.createUser({ role: Role.ADMIN });
      await t.prisma.$transaction((tx) =>
        inv.post(tx, {
          type: 'OPENING',
          productId: p.body.id,
          locationId: cat,
          qty: '3',
          unitCost: '10',
          refType: 'T',
          refId: 'x',
          createdById: adminUser.id,
        }),
      );
      const blocked = await ops.post(`/products/${p.body.id}/deactivate`, {
        reason: 'Discontinued',
        confirmStockWrittenOff: true,
      });
      expect(blocked.status).toBe(409); // Ops cannot override
      expect(
        (await admin.post(`/products/${p.body.id}/deactivate`, { reason: 'Discontinued' })).status,
      ).toBe(409);
      const forced = await admin.post(`/products/${p.body.id}/deactivate`, {
        reason: 'Discontinued, stock written off on paper',
        confirmStockWrittenOff: true,
      });
      expect(forced.status).toBe(200);
      expect(forced.body.isActive).toBe(false);
      expect((await att.get('/products?q=Has%20stock')).body.items).toHaveLength(0); // hidden by default
      expect((await att.get('/products?q=Has%20stock&active=all')).body.items).toHaveLength(1);
      expect(
        (await ops.post(`/products/${p.body.id}/activate`, { reason: 'Back on sale' })).body
          .isActive,
      ).toBe(true);
      expect(
        await t.prisma.auditLog.count({
          where: {
            entityId: p.body.id,
            action: { in: ['PRODUCT_DEACTIVATED', 'PRODUCT_ACTIVATED'] },
          },
        }),
      ).toBe(2);
    });
  });

  describe('packs', () => {
    it('exactly one default sale pack; pack size freezes after stock moves', async () => {
      const p = await ops.post('/products', product({ baseUom: 'ML' }));
      const bottle = await ops.post(`/products/${p.body.id}/packs`, {
        name: 'bottle',
        uom: 'BOTTLE',
        unitsPerPack: '250',
      });
      expect(bottle.body.isDefaultSale).toBe(true); // the first sellable pack becomes the default
      const carton = await ops.post(`/products/${p.body.id}/packs`, {
        name: 'carton',
        uom: 'CARTON',
        unitsPerPack: '6000',
        isDefaultSale: true,
      });
      expect(carton.body.isDefaultSale).toBe(true);
      const packs = (await ops.get(`/products/${p.body.id}/packs`)).body.items;
      expect(packs.filter((k: { isDefaultSale: boolean }) => k.isDefaultSale)).toHaveLength(1);
      expect(
        (
          await ops.post(`/products/${p.body.id}/packs`, {
            name: 'zero',
            uom: 'PACK',
            unitsPerPack: '0',
          })
        ).status,
      ).toBe(400);

      expect(
        (await ops.patch(`/products/${p.body.id}/packs/${bottle.body.id}`, { unitsPerPack: '500' }))
          .status,
      ).toBe(200); // no stock yet
      const adminUser = await t.createUser({ role: Role.ADMIN });
      await t.prisma.$transaction((tx) =>
        inv.post(tx, {
          type: 'OPENING',
          productId: p.body.id,
          locationId: cat,
          qty: '1000',
          unitCost: '1',
          refType: 'T',
          refId: 'x',
          createdById: adminUser.id,
        }),
      );
      const frozen = await ops.patch(`/products/${p.body.id}/packs/${bottle.body.id}`, {
        unitsPerPack: '250',
      });
      expect(frozen.status).toBe(409);
      expect(
        (await ops.patch(`/products/${p.body.id}/packs/${bottle.body.id}`, { name: 'btl' })).status,
      ).toBe(200); // other fields still fine
    });
  });

  describe('prices and money visibility', () => {
    it('attendants see selling prices but never cost; farm managers and supply officers see no price at all', async () => {
      const p = await ops.post(
        '/products',
        product({
          name: 'Priced thing',
          defaultPack: { name: 'each', uom: 'EACH', unitsPerPack: '1' },
          sellingPrice: '1500.00',
        }),
      );
      const adminUser = await t.createUser({ role: Role.ADMIN });
      await t.prisma.$transaction((tx) =>
        inv.post(tx, {
          type: 'OPENING',
          productId: p.body.id,
          locationId: cat,
          qty: '5',
          unitCost: '900',
          refType: 'T',
          refId: 'x',
          createdById: adminUser.id,
        }),
      );

      const asAtt = await att.get(`/products/${p.body.id}`);
      expect(asAtt.body.packs[0].sellingPrice).toBe('1500');
      expect(JSON.stringify(asAtt.body)).not.toMatch(/avgCost|unitCost|costPrice/);

      const farm = await t.as(
        await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] }),
      );
      const supply = await t.as(
        await t.createUser({ role: Role.SUPPLY_OFFICER, locationCodes: ['LOC-SUP-HOLD'] }),
      );
      for (const c of [farm, supply]) {
        const r = await c.get(`/products/${p.body.id}`);
        expect(r.status).toBe(200);
        expect(JSON.stringify(r.body)).not.toMatch(/sellingPrice/);
        expect(r.body.name).toBe('Priced thing');
      }
      const list = await farm.get('/products?q=Priced');
      expect(JSON.stringify(list.body)).not.toMatch(/sellingPrice/);
      expect((await farm.get(`/products/${p.body.id}/prices`)).status).toBe(403);
    });

    it('price history is kept; a future price applies automatically; past dates are refused', async () => {
      const p = await ops.post(
        '/products',
        product({
          defaultPack: { name: 'each', uom: 'EACH', unitsPerPack: '1' },
          sellingPrice: '100.00',
        }),
      );
      const packId = p.body.packs[0].id;
      const future = new Date(Date.now() + 5 * 86_400_000).toISOString();
      expect(
        (
          await ops.post(`/products/${p.body.id}/prices`, {
            packId,
            sellingPrice: '120.00',
            effectiveFrom: future,
          })
        ).status,
      ).toBe(201);
      expect((await att.get(`/products/${p.body.id}`)).body.packs[0].sellingPrice).toBe('100'); // not yet
      expect(
        (
          await ops.post(`/products/${p.body.id}/prices`, {
            packId,
            sellingPrice: '90.00',
            effectiveFrom: '2020-01-01T00:00:00Z',
          })
        ).status,
      ).toBe(400);
      expect(
        (await ops.post(`/products/${p.body.id}/prices`, { packId, sellingPrice: '-5' })).status,
      ).toBe(400);
      expect(
        (
          await ops.post(`/products/${p.body.id}/prices`, {
            packId: 'other-pack',
            sellingPrice: '5',
          })
        ).status,
      ).toBe(400);
      expect(
        (await att.post(`/products/${p.body.id}/prices`, { packId, sellingPrice: '1' })).status,
      ).toBe(403);

      expect(
        (await ops.post(`/products/${p.body.id}/prices`, { packId, sellingPrice: '110.00' }))
          .status,
      ).toBe(201);
      expect((await att.get(`/products/${p.body.id}`)).body.packs[0].sellingPrice).toBe('110'); // latest effective now
      const hist = await ops.get(`/products/${p.body.id}/prices`);
      expect(
        hist.body.items.map((x: { sellingPrice: string; isFuture: boolean }) => [
          x.sellingPrice,
          x.isFuture,
        ]),
      ).toEqual([
        ['120', true],
        ['110', false],
        ['100', false],
      ]);
      expect(
        await t.prisma.auditLog.count({ where: { entityId: p.body.id, action: 'PRICE_CHANGED' } }),
      ).toBe(2);
    });

    it('daily produce prices save in one go, ignore unchanged rows, and refuse non-produce items', async () => {
      const tomato = await ops.post(
        '/products',
        product({ name: 'Tomato', type: 'PRODUCE', baseUom: 'KG', categoryId: catByKind.PRODUCE }),
      );
      const pepper = await ops.post(
        '/products',
        product({ name: 'Pepper', type: 'PRODUCE', baseUom: 'KG', categoryId: catByKind.PRODUCE }),
      );
      const plain = await ops.post('/products', product());
      const first = await ops.post('/prices/produce-daily', {
        items: [
          { productId: tomato.body.id, pricePerKg: '800.00' },
          { productId: pepper.body.id, pricePerKg: '1200.00' },
        ],
      });
      expect(first.body).toEqual({ saved: 2, changed: 2 });
      const second = await ops.post('/prices/produce-daily', {
        items: [
          { productId: tomato.body.id, pricePerKg: '800.00' },
          { productId: pepper.body.id, pricePerKg: '1300.00' },
        ],
      });
      expect(second.body).toEqual({ saved: 2, changed: 1 });
      const sheet = await ops.get('/prices/produce-daily');
      expect(sheet.body.items.find((i: { name: string }) => i.name === 'Pepper').pricePerKg).toBe(
        '1300',
      );
      expect(
        (
          await ops.post('/prices/produce-daily', {
            items: [{ productId: plain.body.id, pricePerKg: '5' }],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await att.post('/prices/produce-daily', {
            items: [{ productId: tomato.body.id, pricePerKg: '5' }],
          })
        ).status,
      ).toBe(403);
      // all-or-nothing: a bad row rolls back the good one
      const bad = await ops.post('/prices/produce-daily', {
        items: [
          { productId: tomato.body.id, pricePerKg: '999.00' },
          { productId: plain.body.id, pricePerKg: '5' },
        ],
      });
      expect(bad.status).toBe(400);
      expect(
        (await ops.get('/prices/produce-daily')).body.items.find(
          (i: { name: string }) => i.name === 'Tomato',
        ).pricePerKg,
      ).toBe('800');
    });
  });

  describe('reorder settings, ingredients, categories', () => {
    it('stores reorder settings per location and replaces them as a set', async () => {
      const p = await ops.post('/products', product());
      const oda = await locationId(t, 'LOC-ODA');
      const put = await ops.put(`/products/${p.body.id}/reorder-settings`, {
        settings: [
          { locationId: cat, minLevel: '10', reorderQty: '50', coverDays: 14 },
          { locationId: oda, minLevel: '5' },
        ],
      });
      expect(put.status).toBe(200);
      expect(put.body.items).toHaveLength(2);
      await ops.put(`/products/${p.body.id}/reorder-settings`, {
        settings: [{ locationId: cat, minLevel: '12' }],
      });
      const got = await att.get(`/products/${p.body.id}/reorder-settings`);
      expect(got.body.items).toHaveLength(1);
      expect(got.body.items[0].minLevel).toBe('12');
      expect(
        (
          await ops.put(`/products/${p.body.id}/reorder-settings`, {
            settings: [
              { locationId: cat, minLevel: '1' },
              { locationId: cat, minLevel: '2' },
            ],
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await ops.put(`/products/${p.body.id}/reorder-settings`, {
            settings: [{ locationId: await locationId(t, 'LOC-PIG-RECV'), minLevel: '1' }],
          })
        ).status,
      ).toBe(400);
      expect(
        (await att.put(`/products/${p.body.id}/reorder-settings`, { settings: [] })).status,
      ).toBe(403);
      expect(
        await t.prisma.auditLog.count({
          where: { entityId: p.body.id, action: 'REORDER_SETTINGS_CHANGED' },
        }),
      ).toBe(2);
    });

    it('links active ingredients to a product (table only), without duplicates', async () => {
      const p = await ops.post('/products', product({ categoryId: catByKind.AGROCHEMICAL }));
      const a = await ops.post(`/products/${p.body.id}/ingredients`, {
        name: 'Cypermethrin',
        concentration: '10% EC',
      });
      expect(a.status).toBe(201);
      expect(
        (await ops.post(`/products/${p.body.id}/ingredients`, { name: 'Cypermethrin' })).status,
      ).toBe(409);
      expect((await att.get(`/products/${p.body.id}/ingredients`)).body.items).toHaveLength(1);
      expect((await ops.delete(`/products/${p.body.id}/ingredients/${a.body.id}`)).status).toBe(
        200,
      );
      expect((await ops.get(`/products/${p.body.id}/ingredients`)).body.items).toHaveLength(0);
    });

    it('categories: Ops create and rename; names are unique; attendants cannot', async () => {
      const c = await ops.post('/categories', { name: 'Test category', kind: 'OTHER' });
      expect(c.status).toBe(201);
      expect((await ops.post('/categories', { name: 'Test category', kind: 'OTHER' })).status).toBe(
        409,
      );
      expect(
        (await ops.patch(`/categories/${c.body.id}`, { name: 'Renamed category' })).body.name,
      ).toBe('Renamed category');
      expect((await att.post('/categories', { name: 'Nope', kind: 'OTHER' })).status).toBe(403);
      expect((await att.get('/categories')).body.items.length).toBeGreaterThan(5);
    });
  });

  describe('POS lookup', () => {
    it('finds by barcode (product or pack), SKU or name, with price and stock at the caller location', async () => {
      const p = await ops.post(
        '/products',
        product({
          name: 'Scanner Test Seed',
          sku: 'SCAN-1',
          barcode: '5000000000017',
          defaultPack: {
            name: 'sachet',
            uom: 'SACHET',
            unitsPerPack: '10',
            barcode: '5000000000024',
          },
          sellingPrice: '700.00',
        }),
      );
      const adminUser = await t.createUser({ role: Role.ADMIN });
      await t.prisma.$transaction((tx) =>
        inv.post(tx, {
          type: 'OPENING',
          productId: p.body.id,
          locationId: cat,
          qty: '40',
          unitCost: '30',
          refType: 'T',
          refId: 'x',
          createdById: adminUser.id,
        }),
      );

      const byProductBarcode = await att.get('/products/lookup?barcode=5000000000017');
      expect(byProductBarcode.body.items[0]).toMatchObject({
        sku: 'SCAN-1',
        qtyOnHand: '40',
        locationId: cat,
        matchedPackId: null,
      });
      const byPackBarcode = await att.get('/products/lookup?barcode=5000000000024');
      expect(byPackBarcode.body.items[0].matchedPackId).toBe(p.body.packs[0].id);
      expect(byPackBarcode.body.items[0].packs[0].sellingPrice).toBe('700');
      expect((await att.get('/products/lookup?q=scanner')).body.items).toHaveLength(1);
      expect((await att.get('/products/lookup?barcode=SCAN-1')).body.items).toHaveLength(1); // SKU typed into a wedge scanner
      expect((await att.get('/products/lookup?barcode=0000')).body.items).toHaveLength(0);
      expect((await att.get('/products/lookup')).status).toBe(400);
      expect(JSON.stringify(byProductBarcode.body)).not.toMatch(/avgCost|unitCost/);
    });

    it('says how low the stock here is, and where else there is some when there is none here (quantities only)', async () => {
      const oda = await locationId(t, 'LOC-ODA');
      const adminUser = await t.createUser({ role: Role.ADMIN });
      const mk = async (name: string, hereQty: string, odaQty: string, min?: string) => {
        const p = await ops.post('/products', product({ name, sellingPrice: '1000.00' }));
        for (const [loc, qty] of [
          [cat, hereQty],
          [oda, odaQty],
        ] as const)
          if (qty !== '0')
            await t.prisma.$transaction((tx) =>
              inv.post(tx, {
                type: 'OPENING',
                productId: p.body.id,
                locationId: loc,
                qty,
                unitCost: '30',
                refType: 'T',
                refId: 'x',
                createdById: adminUser.id,
              }),
            );
        if (min)
          await t.prisma.reorderSetting.create({
            data: { productId: p.body.id, locationId: cat, minLevel: min },
          });
        return p.body.id as string;
      };
      await mk('Tile Plenty', '50', '0', '10'); // well above its reorder level
      await mk('Tile Low', '8', '0', '10'); // at or below it, above half
      await mk('Tile Out Soon', '4', '0', '10'); // at or below half of it
      await mk('Tile No Level', '3', '0'); // no reorder level set: nothing to compare with
      await mk('Tile Gone Here', '0', '3', '10'); // none here, 3 at Oda
      await mk('Tile Gone Everywhere', '0', '0', '10');

      const get = async (q: string) =>
        (await att.get(`/products/lookup?q=${encodeURIComponent(q)}`)).body.items[0];
      expect(await get('Tile Plenty')).toMatchObject({
        qtyOnHand: '50',
        stockLevel: null,
        otherStores: [],
      });
      expect(await get('Tile Low')).toMatchObject({ qtyOnHand: '8', stockLevel: 'LOW' });
      expect(await get('Tile Out Soon')).toMatchObject({ qtyOnHand: '4', stockLevel: 'OUT_SOON' });
      expect(await get('Tile No Level')).toMatchObject({ qtyOnHand: '3', stockLevel: null });
      expect(await get('Tile Gone Here')).toMatchObject({
        qtyOnHand: '0',
        stockLevel: 'OUT',
        otherStores: [{ locationName: 'Oda store', qtyOnHand: '3' }],
      });
      expect(await get('Tile Gone Everywhere')).toMatchObject({
        qtyOnHand: '0',
        stockLevel: 'OUT',
        otherStores: [],
      });
      // The cashier sees quantities and names, never cost.
      const all = await att.get('/products/lookup?q=Tile');
      expect(JSON.stringify(all.body)).not.toMatch(/avgCost|unitCost|stockValue/);
    });

    it('scoped roles cannot ask about other locations; inactive and non-store products are hidden', async () => {
      expect(
        (await att.get(`/products/lookup?q=x&locationId=${await locationId(t, 'LOC-ODA')}`)).status,
      ).toBe(403);
      const hidden = await ops.post(
        '/products',
        product({ name: 'Farm only widget', sellAtStore: false }),
      );
      expect((await att.get('/products/lookup?q=Farm%20only%20widget')).body.items).toHaveLength(0);
      expect(hidden.status).toBe(201);
    });
  });
});
