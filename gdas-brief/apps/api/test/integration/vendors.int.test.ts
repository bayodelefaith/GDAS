import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role, businessDate, addBusinessDays } from '@gdas/shared';
import { MemoryFileStorage } from '../../src/files/file-storage';
import { startTestApp, type TestApp } from '../helpers/harness';
import { mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;

/** Phase 3, slice 1: vendors, what they sell, what they charge. */
describe('vendors and vendor products', () => {
  let t: TestApp;
  const storage = new MemoryFileStorage();
  let admin: Client;
  let ops: Client;
  let adminId: string;
  let outsiders: Client[];
  let product: { id: string };
  let carton: { id: string };
  let bottle: { id: string };
  const today = businessDate();

  beforeAll(async () => {
    t = await startTestApp({ fileStorage: storage });
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    outsiders = await Promise.all([
      t.as(await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] })),
      t.as(await t.createUser({ role: Role.SUPPLY_OFFICER, locationCodes: ['LOC-SUP-HOLD'] })),
      t.as(await t.createUser({ role: Role.FARM_MANAGER, locationCodes: ['LOC-AKR'] })),
    ]);
    product = await mkProduct(t, { name: 'Insecticide X 250ml', baseUom: 'ML' });
    carton = await t.prisma.productPack.create({
      data: {
        productId: product.id,
        name: 'carton',
        uom: 'EACH',
        unitsPerPack: '6000',
        isPurchasable: true,
      },
    });
    bottle = await t.prisma.productPack.create({
      data: {
        productId: product.id,
        name: 'bottle',
        uom: 'EACH',
        unitsPerPack: '250',
        isPurchasable: false,
      },
    });
  });
  afterAll(async () => {
    await t?.close();
  });

  const mkVendor = async (name: string, over: Record<string, unknown> = {}) => {
    const r = await admin.post('/vendors', { name, ...over });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as { id: string; version: number };
  };
  const list = (v: string, body: Record<string, unknown>) =>
    admin.post(`/vendors/${v}/products`, body);

  describe('who can see them', () => {
    it('Admin and Operations Manager only; everyone else is refused, and signed-out people are turned away', async () => {
      for (const c of [admin, ops]) expect((await c.get('/vendors')).status).toBe(200);
      for (const c of outsiders) {
        expect((await c.get('/vendors')).status).toBe(403);
        expect((await c.post('/vendors', { name: 'Sneaky Ltd' })).status).toBe(403);
        expect((await c.get('/vendor-products')).status).toBe(403);
      }
      expect((await t.http().get('/api/v1/vendors')).status).toBe(401);
    });
  });

  describe('vendor records', () => {
    it('stores phones as E.164, emails in lower case, and encrypts the bank account number', async () => {
      const v = await mkVendor('Agro Supplies Ltd', {
        contactPerson: 'Mr Okoro',
        phones: ['0803 123 4567', '08051234567'],
        emails: ['Orders@AgroSupplies.example'],
        categoryKinds: ['AGROCHEMICAL'],
        paymentTermsDays: 30,
        bankName: 'First Bank',
        bankAccountNo: '0123456789',
        bankAccountName: 'Agro Supplies Ltd',
      });
      const got = await admin.get(`/vendors/${v.id}`);
      expect(got.body).toMatchObject({
        phones: ['+2348031234567', '+2348051234567'],
        emails: ['orders@agrosupplies.example'],
        accountNumber: '0123456789',
        paymentTermsDays: 30,
        version: 1,
      });
      expect(got.body.bankAccountNoEnc, 'the stored form never leaves the server').toBeUndefined();
      const raw = await t.prisma.vendor.findUniqueOrThrow({ where: { id: v.id } });
      expect(raw.bankAccountNoEnc).toMatch(/^v1\./);
      expect(raw.bankAccountNoEnc).not.toContain('0123456789');
    });

    it('refuses a duplicate name, whatever the capitals, and bad phone, email or account numbers', async () => {
      await mkVendor('Duplicate Test Co');
      const dup = await admin.post('/vendors', { name: 'duplicate test co' });
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('DUPLICATE');
      expect(
        (await admin.post('/vendors', { name: 'Bad Phone Co', phones: ['12345'] })).status,
      ).toBe(400);
      expect((await admin.post('/vendors', { name: 'Bad Mail Co', emails: ['nope'] })).status).toBe(
        400,
      );
      expect(
        (await admin.post('/vendors', { name: 'Bad Acct Co', bankAccountNo: '12ab' })).status,
      ).toBe(400);
    });

    it('writes the audit log without the account number', async () => {
      const v = await mkVendor('Audit Check Ltd', { bankAccountNo: '9988776655' });
      const row = await t.prisma.auditLog.findFirst({
        where: { action: 'VENDOR_CREATED', entityId: v.id },
      });
      expect(JSON.stringify(row?.after)).not.toContain('9988776655');
      expect(row?.after).toMatchObject({ hasBankAccountNumber: true });
    });

    it('an edit made on an out-of-date version is refused', async () => {
      const v = await mkVendor('Version Check Ltd');
      const first = await admin.patch(`/vendors/${v.id}`, { version: 1, notes: 'one' });
      expect(first.status).toBe(200);
      expect(first.body.version).toBe(2);
      const stale = await ops.patch(`/vendors/${v.id}`, { version: 1, notes: 'two' });
      expect(stale.status).toBe(409);
      expect(stale.body.error.code).toBe('VERSION_CONFLICT');
    });

    it('an Ops Manager changing bank details is audited and every Admin is told; an Admin changing them is not an alert', async () => {
      const v = await mkVendor('Bank Change Ltd', { bankAccountNo: '1111111111' });
      const before = await t.prisma.inAppNotification.count({
        where: { userId: adminId, type: 'alert.bank_detail_changed' },
      });
      const r = await ops.patch(`/vendors/${v.id}`, {
        version: 1,
        bankAccountNo: '2222222222',
        reason: 'New account',
      });
      expect(r.status).toBe(200);
      expect(r.body.accountNumber).toBe('2222222222');
      expect(
        await t.prisma.inAppNotification.count({
          where: { userId: adminId, type: 'alert.bank_detail_changed' },
        }),
      ).toBe(before + 1);
      const audit = await t.prisma.auditLog.findFirst({
        where: { action: 'VENDOR_BANK_DETAILS_CHANGED', entityId: v.id },
      });
      expect(audit?.reason).toBe('New account');
      expect(JSON.stringify([audit?.before, audit?.after])).not.toMatch(/1111111111|2222222222/);

      await admin.patch(`/vendors/${v.id}`, { version: 2, bankAccountNo: '3333333333' });
      expect(
        await t.prisma.inAppNotification.count({
          where: { userId: adminId, type: 'alert.bank_detail_changed' },
        }),
      ).toBe(before + 1);
    });

    it('lists and searches, with a count of active products', async () => {
      await mkVendor('Searchable Seeds Co');
      const r = await admin.get('/vendors?q=searchable');
      expect(r.body.items.map((x: { name: string }) => x.name)).toEqual(['Searchable Seeds Co']);
      expect(r.body.items[0].productCount).toBe(0);
    });
  });

  describe('what a vendor sells and charges', () => {
    it('adds a product in a purchase pack with its first price, and shows the current price', async () => {
      const v = await mkVendor('Pricing Co');
      const r = await list(v.id, {
        productId: product.id,
        packId: carton.id,
        price: '108000',
        leadTimeDays: 7,
        minOrderQty: '2',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body).toMatchObject({
        price: '108000',
        leadTimeDays: 7,
        minOrderQty: '2',
        isPreferred: false,
        isActive: true,
        pack: { name: 'carton' },
        product: { name: 'Insecticide X 250ml' },
      });
      expect(r.body.history).toHaveLength(1);
    });

    it('refuses a pack of another product, a pack you cannot buy, a duplicate, and a zero price', async () => {
      const v = await mkVendor('Refusals Co');
      const other = await mkProduct(t, { name: 'Other product' });
      expect(
        (await list(v.id, { productId: other.id, packId: carton.id, price: '1' })).status,
      ).toBe(400);
      const notBuyable = await list(v.id, {
        productId: product.id,
        packId: bottle.id,
        price: '1000',
      });
      expect(notBuyable.status).toBe(400);
      expect(notBuyable.body.error.message).toMatch(/not a pack you can buy/);
      expect(
        (await list(v.id, { productId: product.id, packId: carton.id, price: '0' })).status,
      ).toBe(400);
      expect(
        (await list(v.id, { productId: product.id, packId: carton.id, price: '100' })).status,
      ).toBe(201);
      const dup = await list(v.id, { productId: product.id, packId: carton.id, price: '100' });
      expect(dup.status).toBe(409);
    });

    it('exactly one preferred vendor per product: choosing another clears the first, and the product mirrors it', async () => {
      const p = await mkProduct(t, { name: 'Preferred test product' });
      const pk = await t.prisma.productPack.create({
        data: { productId: p.id, name: 'box', uom: 'EACH', unitsPerPack: '10' },
      });
      const a = await mkVendor('Preferred A');
      const b = await mkVendor('Preferred B');
      const la = (
        await list(a.id, { productId: p.id, packId: pk.id, price: '100', isPreferred: true })
      ).body;
      const lb = (await list(b.id, { productId: p.id, packId: pk.id, price: '90' })).body;
      expect(
        (await t.prisma.product.findUniqueOrThrow({ where: { id: p.id } })).preferredVendorId,
      ).toBe(a.id);

      const switched = await admin.patch(`/vendors/${b.id}/products/${lb.id}`, {
        isPreferred: true,
      });
      expect(switched.status).toBe(200);
      expect(switched.body.isPreferred).toBe(true);
      const rows = await t.prisma.vendorProduct.findMany({ where: { productId: p.id } });
      expect(rows.filter((r) => r.isPreferred).map((r) => r.vendorId)).toEqual([b.id]);
      expect(
        (await t.prisma.product.findUniqueOrThrow({ where: { id: p.id } })).preferredVendorId,
      ).toBe(b.id);
      expect(rows.find((r) => r.id === la.id)?.isPreferred).toBe(false);

      // the database itself refuses two preferred rows, even if the code were wrong
      await expect(
        t.prisma.vendorProduct.update({ where: { id: la.id }, data: { isPreferred: true } }),
      ).rejects.toThrow();

      const cleared = await admin.patch(`/vendors/${b.id}/products/${lb.id}`, {
        isPreferred: false,
      });
      expect(cleared.body.isPreferred).toBe(false);
      expect(
        (await t.prisma.product.findUniqueOrThrow({ where: { id: p.id } })).preferredVendorId,
      ).toBeNull();
    });

    it('deactivating a vendor takes away its preferred status; reactivating does not give it back', async () => {
      const p = await mkProduct(t, { name: 'Deactivate test product' });
      const pk = await t.prisma.productPack.create({
        data: { productId: p.id, name: 'sack', uom: 'EACH', unitsPerPack: '25' },
      });
      const v = await mkVendor('Soon Deactivated');
      await list(v.id, { productId: p.id, packId: pk.id, price: '5000', isPreferred: true });
      const off = await admin.post(`/vendors/${v.id}/deactivate`, { reason: 'No longer trading' });
      expect(off.status).toBe(201);
      expect(off.body).toMatchObject({ isActive: false, productsThatLostPreferredVendor: 1 });
      expect(
        (await t.prisma.product.findUniqueOrThrow({ where: { id: p.id } })).preferredVendorId,
      ).toBeNull();
      expect((await list(v.id, { productId: p.id, packId: pk.id, price: '1' })).status).toBe(409); // already listed
      const again = await admin.post(`/vendors/${v.id}/deactivate`, { reason: 'twice' });
      expect(again.status).toBe(409);
      const on = await admin.post(`/vendors/${v.id}/reactivate`, { reason: 'Back in business' });
      expect(on.body.isActive).toBe(true);
      expect(
        (await t.prisma.product.findUniqueOrThrow({ where: { id: p.id } })).preferredVendorId,
      ).toBeNull();
      expect(
        await t.prisma.auditLog.count({ where: { action: 'VENDOR_DEACTIVATED', entityId: v.id } }),
      ).toBe(1);
    });

    it('a deactivated vendor takes no new products', async () => {
      const v = await mkVendor('Closed Co');
      await admin.post(`/vendors/${v.id}/deactivate`, { reason: 'Closed' });
      const p = await mkProduct(t, { name: 'Closed co product' });
      const pk = await t.prisma.productPack.create({
        data: { productId: p.id, name: 'box', uom: 'EACH', unitsPerPack: '5' },
      });
      const r = await list(v.id, { productId: p.id, packId: pk.id, price: '10' });
      expect(r.status).toBe(409);
    });
  });

  describe('prices over time', () => {
    it('a new price starts today or later, and the old one stays in the history', async () => {
      const v = await mkVendor('History Co');
      const vp = (await list(v.id, { productId: product.id, packId: carton.id, price: '100000' }))
        .body;
      const next = addBusinessDays(today, 10);
      const r = await admin.post(`/vendors/${v.id}/products/${vp.id}/prices`, {
        price: '110000',
        effectiveFrom: next,
        reason: 'Supplier increase',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      // not started yet: the current price is still the old one
      expect(r.body.price).toBe('100000');
      expect(r.body.upcomingPrice).toEqual({ price: '110000', effectiveFrom: next });
      expect(r.body.history.map((h: { price: string }) => h.price)).toEqual(['110000', '100000']);
      const audit = await t.prisma.auditLog.findFirst({
        where: { action: 'VENDOR_PRICE_CHANGED', entityId: vp.id },
      });
      expect(audit).toMatchObject({ reason: 'Supplier increase' });
    });

    it('a price starting today takes effect now; the same date again replaces it', async () => {
      const v = await mkVendor('Today Co');
      const vp = (await list(v.id, { productId: product.id, packId: carton.id, price: '100' }))
        .body;
      const a = await admin.post(`/vendors/${v.id}/products/${vp.id}/prices`, { price: '120' });
      expect(a.body.price).toBe('120');
      const b = await admin.post(`/vendors/${v.id}/products/${vp.id}/prices`, { price: '125' });
      expect(b.body.price).toBe('125');
      expect(b.body.history).toHaveLength(1);
    });

    it('a price cannot start in the past, and cannot be zero', async () => {
      const v = await mkVendor('Past Co');
      const vp = (await list(v.id, { productId: product.id, packId: carton.id, price: '100' }))
        .body;
      const past = await admin.post(`/vendors/${v.id}/products/${vp.id}/prices`, {
        price: '90',
        effectiveFrom: addBusinessDays(today, -3),
      });
      expect(past.status).toBe(400);
      expect(
        (await admin.post(`/vendors/${v.id}/products/${vp.id}/prices`, { price: '0' })).status,
      ).toBe(400);
    });

    it('the database refuses a non-positive price even if the code were bypassed', async () => {
      const v = await mkVendor('Constraint Co');
      const vp = (await list(v.id, { productId: product.id, packId: carton.id, price: '100' }))
        .body;
      await expect(
        t.prisma.vendorProductPrice.create({
          data: {
            vendorProductId: vp.id,
            price: '0',
            effectiveFrom: new Date('2031-01-01'),
            setById: adminId,
          },
        }),
      ).rejects.toThrow();
    });

    it('the vendor-products list can be narrowed to one product, across vendors', async () => {
      const r = await admin.get(`/vendor-products?productId=${product.id}`);
      expect(r.status).toBe(200);
      expect(r.body.items.length).toBeGreaterThan(2);
      for (const i of r.body.items) expect(i.product.id).toBe(product.id);
    });
  });

  describe('imports', () => {
    const csv = (headers: string[], rows: string[][]) =>
      Buffer.from(
        [
          headers.join(','),
          ...rows.map((r) => r.map((c) => (c.includes(',') ? `"${c}"` : c)).join(',')),
        ].join('\n'),
      );
    async function importFile(c: Client, type: string, bytes: Buffer) {
      const presign = await c.post('/files/presign', {
        purpose: 'import-file',
        mimeType: 'text/csv',
        sizeBytes: bytes.length,
        originalName: 'data.csv',
      });
      await storage.put(presign.body.key, bytes, 'text/csv');
      const confirm = await c.post('/files/confirm', { key: presign.body.key });
      return c.post('/imports', { type, fileId: confirm.body.id });
    }

    it('imports vendors, updates one by name on a second run, and refuses bad phones and kinds', async () => {
      const headers = ['name', 'phones', 'emails', 'categoryKinds', 'paymentTermsDays'];
      const bad = await importFile(
        admin,
        'vendors',
        csv(headers, [['Imported Co', '123', 'x', 'GADGETS', '30']]),
      );
      expect(bad.body.status).toBe('INVALID');
      expect(bad.body.errors.map((e: { column: string }) => e.column).sort()).toEqual([
        'categoryKinds',
        'emails',
        'phones',
      ]);

      const good = await importFile(
        admin,
        'vendors',
        csv(headers, [
          ['Imported Co', '08031234567; 08051234567', 'a@b.example', 'AGROCHEMICAL; SEED', '30'],
        ]),
      );
      expect(good.body.status, JSON.stringify(good.body.errors)).toBe('VALID');
      expect((await admin.post(`/imports/${good.body.id}/commit`)).status).toBe(200);
      const v = await t.prisma.vendor.findFirstOrThrow({ where: { name: 'Imported Co' } });
      expect(v.phones).toEqual(['+2348031234567', '+2348051234567']);
      expect(v.categoryKinds).toEqual(['AGROCHEMICAL', 'SEED']);
      expect(v.bankAccountNoEnc).toBeNull();

      const again = await importFile(
        admin,
        'vendors',
        csv(headers, [['imported co', '', '', '', '45']]),
      );
      expect(again.body.summary).toMatchObject({ create: 0, update: 1 });
      await admin.post(`/imports/${again.body.id}/commit`);
      expect(
        (await t.prisma.vendor.findUniqueOrThrow({ where: { id: v.id } })).paymentTermsDays,
      ).toBe(45);
    });

    it('imports vendor products with prices and a preferred flag, and refuses an unknown vendor or an unbuyable pack', async () => {
      const p = await mkProduct(t, { name: 'Import product', sku: 'IMP-VP-1' });
      await t.prisma.productPack.create({
        data: {
          productId: p.id,
          name: 'drum',
          uom: 'EACH',
          unitsPerPack: '20',
          isPurchasable: true,
        },
      });
      await t.prisma.productPack.create({
        data: {
          productId: p.id,
          name: 'cup',
          uom: 'EACH',
          unitsPerPack: '1',
          isPurchasable: false,
        },
      });
      const headers = [
        'vendorName',
        'sku',
        'packName',
        'price',
        'effectiveFrom',
        'leadTimeDays',
        'minOrderQty',
        'isPreferred',
        'rank',
      ];
      const bad = await importFile(
        admin,
        'vendor-products',
        csv(headers, [
          ['Nobody Ltd', 'IMP-VP-1', 'drum', '1000', '2026-01-01', '', '', '', ''],
          ['Imported Co', 'IMP-VP-1', 'cup', '1000', '2026-01-01', '', '', '', ''],
        ]),
      );
      expect(bad.body.status).toBe('INVALID');
      expect(bad.body.errors.map((e: { column: string }) => e.column).sort()).toEqual([
        'packName',
        'vendorName',
      ]);

      const good = await importFile(
        admin,
        'vendor-products',
        csv(headers, [
          ['Imported Co', 'IMP-VP-1', 'drum', '25000', '2026-01-01', '5', '2', 'yes', '1'],
        ]),
      );
      expect(good.body.status, JSON.stringify(good.body.errors)).toBe('VALID');
      expect((await admin.post(`/imports/${good.body.id}/commit`)).status).toBe(200);
      const v = await t.prisma.vendor.findFirstOrThrow({ where: { name: 'Imported Co' } });
      const listings = await admin.get(`/vendors/${v.id}/products`);
      expect(listings.body.items[0]).toMatchObject({
        price: '25000',
        leadTimeDays: 5,
        minOrderQty: '2',
        isPreferred: true,
      });
      expect(
        (await t.prisma.product.findUniqueOrThrow({ where: { id: p.id } })).preferredVendorId,
      ).toBe(v.id);
    });

    it('is for Admin and Ops only', async () => {
      const r = await importFile(outsiders[0]!, 'vendors', csv(['name'], [['X']]));
      expect(r.status).toBe(403);
    });
  });
});
