import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FIELD_CLASS_VISIBILITY, FieldClass, type Role as RoleType, Role } from '@gdas/shared';
import { CatalogueService } from '../../src/catalogue/catalogue.service';
import { FIELD_NAME_CLASSES } from '../../src/common/field-filter';
import { InventoryService } from '../../src/inventory/inventory.service';
import { SessionService } from '../../src/auth/session.service';
import { ReceivablesService } from '../../src/receivables/receivables.service';
import { SettingsService } from '../../src/settings/settings.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkBatch, mkProduct } from '../helpers/fixtures';

/** Interactive-transaction limits for the concurrency tests (Prisma's defaults are 2 s to start, 5 s to finish). */
const POOL_PATIENT = { maxWait: 30_000, timeout: 60_000 } as const;

/** The Phase 1 acceptance items in docs/09 that are not covered by a module's own test file. */
describe('Phase 1 acceptance', () => {
  let t: TestApp;
  let inv: InventoryService;
  let cat: string;
  let oda: string;
  let adminId: string;

  beforeAll(async () => {
    t = await startTestApp();
    inv = t.app.get(InventoryService);
    cat = await locationId(t, 'LOC-CAT');
    oda = await locationId(t, 'LOC-ODA');
    adminId = (await t.createUser({ role: Role.ADMIN })).id;
  });
  afterAll(async () => {
    await t?.close();
  });

  const seed = (productId: string, locId: string, qty: string, cost: string, batchId?: string) =>
    t.prisma.$transaction((tx) =>
      inv.post(tx, {
        type: 'OPENING',
        productId,
        locationId: locId,
        batchId,
        qty,
        unitCost: cost,
        refType: 'T',
        refId: 'seed',
        createdById: adminId,
      }),
    );

  describe('idle timeouts per role', () => {
    it('Admin and Ops sessions idle out after 15 minutes, everyone else after 60', async () => {
      const sessions = t.app.get(SessionService);
      const expectations: [RoleType, number][] = [
        [Role.ADMIN, 900],
        [Role.OPS_MANAGER, 900],
        [Role.STORE_ATTENDANT, 3600],
        [Role.SUPPLY_OFFICER, 3600],
        [Role.FARM_MANAGER, 3600],
      ];
      for (const [role, seconds] of expectations) {
        const u = await t.createUser({
          role,
          locationCodes: role === Role.ADMIN || role === Role.OPS_MANAGER ? undefined : ['LOC-CAT'],
        });
        const { sid } = await t.loginAs(u.email);
        const session = await sessions.get(decodeURIComponent(sid!));
        expect(session?.idleSeconds, role).toBe(seconds);
        expect(session?.absoluteSeconds, role).toBe(12 * 3600);
      }
    });

    it('an idle session is refused, an active one is kept alive, and the absolute limit applies', async () => {
      const sessions = t.app.get(SessionService);
      const u = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
      const { sid, client } = await t.loginAs(u.email);
      expect((await client.get('/auth/me')).status).toBe(200);

      const id = decodeURIComponent(sid!);
      const live = (await sessions.get(id))!;
      live.lastSeenAt = Date.now() - 61 * 60_000; // an hour of silence
      await sessions.save(id, live);
      expect((await client.get('/auth/me')).status).toBe(401);

      const fresh = await t.loginAs(u.email);
      const fid = decodeURIComponent(fresh.sid!);
      const s2 = (await sessions.get(fid))!;
      s2.lastSeenAt = Date.now() - 59 * 60_000; // just inside the limit: still fine, and the clock restarts
      await sessions.save(fid, s2);
      expect((await fresh.client.get('/auth/me')).status).toBe(200);
      expect(Date.now() - (await sessions.get(fid))!.lastSeenAt).toBeLessThan(5_000);

      const s3 = (await sessions.get(fid))!;
      s3.createdAt = Date.now() - 13 * 3600_000; // older than the 12 hour absolute lifetime
      await sessions.save(fid, s3);
      expect((await fresh.client.get('/auth/me')).status).toBe(401);
    });

    it('Ops are forced to enrol two-step verification just like Admin', async () => {
      const ops = await t.createUser({ role: Role.OPS_MANAGER });
      const { res } = await t.loginAs(ops.email);
      expect(res.body.requires2faEnrolment).toBe(true);
    });
  });

  describe('effective dates', () => {
    it('settings resolve the right value for past, present and future dates', async () => {
      const settings = t.app.get(SettingsService);
      const base = new Date('2026-01-01T00:00:00+01:00');
      await settings.set(
        'sales.creditTermsDays',
        45,
        new Date('2026-06-01T00:00:00+01:00'),
        adminId,
        'summer terms',
      );
      await settings.set(
        'sales.creditTermsDays',
        60,
        new Date('2026-12-01T00:00:00+01:00'),
        adminId,
        'year-end terms',
      );
      expect(
        await settings
          .get('sales.creditTermsDays', new Date('2025-12-31T12:00:00+01:00'))
          .catch(() => 'none'),
      ).toBe('none'); // before the first row there is no value
      expect(await settings.get('sales.creditTermsDays', base)).toBe(30);
      expect(
        await settings.get('sales.creditTermsDays', new Date('2026-05-31T23:59:00+01:00')),
      ).toBe(30);
      expect(
        await settings.get('sales.creditTermsDays', new Date('2026-06-01T00:00:00+01:00')),
      ).toBe(45);
      expect(
        await settings.get('sales.creditTermsDays', new Date('2026-11-30T23:59:00+01:00')),
      ).toBe(45);
      expect(
        await settings.get('sales.creditTermsDays', new Date('2027-03-01T00:00:00+01:00')),
      ).toBe(60);
      expect(
        await settings.getNumber('sales.creditTermsDays', new Date('2026-07-01T00:00:00+01:00')),
      ).toBe(45);
    });

    it('a future-dated price takes over at its date and not before', async () => {
      const catalogue = t.app.get(CatalogueService);
      const p = await mkProduct(t, { name: 'Dated price' });
      const day = (iso: string) => new Date(`${iso}T00:00:00+01:00`);
      for (const [price, from] of [
        ['100', '2026-01-01'],
        ['120', '2026-09-01'],
        ['150', '2027-01-01'],
      ] as const) {
        await t.prisma.productPrice.create({
          data: {
            productId: p.id,
            sellingPrice: price,
            effectiveFrom: day(from),
            setById: adminId,
          },
        });
      }
      const at = async (iso: string) =>
        (await catalogue.currentPrices([p.id], new Date(iso)))
          .get(p.id)
          ?.get(null)
          ?.sellingPrice.toString();
      expect(await at('2025-12-31T12:00:00+01:00')).toBeUndefined();
      expect(await at('2026-08-31T23:59:00+01:00')).toBe('100');
      expect(await at('2026-09-01T00:00:00+01:00')).toBe('120');
      expect(await at('2026-12-31T23:59:00+01:00')).toBe('120');
      expect(await at('2027-01-01T00:00:00+01:00')).toBe('150');
    });
  });

  it('concurrency: 20 parallel outbound requests for 10 units, exactly 10 succeed, balance 0, never negative', async () => {
    const p = await mkProduct(t, { name: 'Ten only' });
    await seed(p.id, cat, '10', '5');
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () =>
        t.prisma.$transaction(
          (tx) =>
            inv.issue(tx, {
              type: 'SALE',
              productId: p.id,
              locationId: cat,
              qty: '1',
              refType: 'T',
              refId: 'race',
              createdById: adminId,
            }),
          // This test is about the stock locks, not connection-pool timing: allow a long wait for a connection so a
          // busy machine (P2028 "unable to start a transaction") cannot turn a queued request into a false failure.
          POOL_PATIENT,
        ),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(10);
    const failures = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(failures).toHaveLength(10);
    const codes = failures.map((f) => {
      const r = f.reason as { code?: string; message?: string };
      return `${r.code ?? 'no-code'}: ${String(r.message ?? f.reason).slice(0, 120)}`;
    });
    expect(
      failures.every((f) => (f.reason as { code?: string }).code === 'INSUFFICIENT_STOCK'),
      `every failure should be INSUFFICIENT_STOCK, got:\n${codes.join('\n')}`,
    ).toBe(true);
    const bal = await t.prisma.stockBalance.findUniqueOrThrow({
      where: { productId_locationId: { productId: p.id, locationId: cat } },
    });
    expect(bal.qtyOnHand.toFixed(3)).toBe('0.000');
    expect(await t.prisma.stockMovement.count({ where: { productId: p.id, type: 'SALE' } })).toBe(
      10,
    );
  });

  it('batch-tracked concurrency: parallel sales across batches never oversell any batch', async () => {
    const p = await mkProduct(t, { kind: 'FEED', tracksBatch: true });
    const a = await mkBatch(t, p.id, 'CA', { expiry: '2030-01-01' });
    const b = await mkBatch(t, p.id, 'CB', { expiry: '2031-01-01' });
    await seed(p.id, cat, '4', '5', a.id);
    await seed(p.id, cat, '6', '5', b.id);
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () =>
        t.prisma.$transaction(
          (tx) =>
            inv.issue(tx, {
              type: 'SALE',
              productId: p.id,
              locationId: cat,
              qty: '1',
              refType: 'T',
              refId: 'race',
              createdById: adminId,
            }),
          POOL_PATIENT,
        ),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(10);
    const balances = await t.prisma.batchBalance.findMany({
      where: { locationId: cat, batch: { productId: p.id } },
    });
    expect(balances.map((x) => x.qty.toFixed(3))).toEqual(['0.000', '0.000']);
  });

  describe('field filtering sweep (docs/09 security test)', () => {
    /** Every key anywhere in a JSON value. */
    const keysOf = (v: unknown, out = new Set<string>()): Set<string> => {
      if (Array.isArray(v)) v.forEach((x) => keysOf(x, out));
      else if (v && typeof v === 'object') {
        for (const [k, x] of Object.entries(v)) {
          out.add(k);
          keysOf(x, out);
        }
      }
      return out;
    };

    it('no role ever receives a field class it may not see, and nobody receives a secret, from any GET endpoint', async () => {
      // Fixtures: products with packs and prices, stock with cost, a batch, a transfer, a count, an adjustment, an approval.
      const cats = await t.prisma.category.findMany();
      const kindId = Object.fromEntries(cats.map((c) => [c.kind, c.id]));
      const ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
      const created = await ops.post('/products', {
        name: 'Sweep product',
        categoryId: kindId.AGROCHEMICAL,
        type: 'INPUT',
        baseUom: 'ML',
        defaultPack: { name: 'bottle', uom: 'BOTTLE', unitsPerPack: '250' },
        sellingPrice: '4500.00',
      });
      const pid = created.body.id as string;
      const batch = await mkBatch(t, pid, 'SWEEP1', { expiry: '2030-01-01' });
      await seed(pid, cat, '5000', '12.5', batch.id);
      await seed(pid, oda, '1000', '12.5', batch.id);
      await t.prisma.reorderSetting.create({
        data: { productId: pid, locationId: cat, minLevel: '9000' },
      });
      const tr = await ops.post('/transfers', {
        fromLocationId: cat,
        toLocationId: oda,
        lines: [{ productId: pid, qtyRequested: '500' }],
      });
      await ops.post(`/transfers/${tr.body.id}/submit`);
      const idem = (c: typeof ops, url: string) =>
        t
          .http()
          .post(`/api/v1${url}`)
          .set('Cookie', c.cookie)
          .set('X-CSRF-Token', c.csrf)
          .set('Idempotency-Key', `sweep-${Math.random().toString(36).slice(2, 12)}`)
          .send({});
      await idem(ops, `/transfers/${tr.body.id}/dispatch`);
      const count = await ops.post('/stock-counts', {
        locationId: cat,
        scope: 'SELECTED',
        productIds: [pid],
      });
      const adj = await ops.post('/stock-adjustments', {
        locationId: cat,
        kind: 'WASTE',
        reason: 'Sweep waste',
        lines: [{ productId: pid, batchId: batch.id, qtyChange: '-10' }],
        submit: true,
      });

      // Phase 2 fixtures: a customer with approved credit, an open invoice and a payment on account.
      const adminClient = await t.as(await t.createUser({ role: Role.ADMIN }));
      const cust = await ops.post('/customers', {
        name: 'Sweep Customer',
        phone: '08012340099',
        isSupplyBuyer: true,
      });
      await adminClient.post(`/customers/${cust.body.id}/credit/approve`, {
        creditLimit: '200000',
      });
      const unitId = (await t.prisma.location.findUniqueOrThrow({ where: { id: cat } })).unitId;
      await t.prisma.$transaction((tx) =>
        t.app.get(ReceivablesService).issueInvoice(tx, {
          source: 'STORE_CREDIT_SALE',
          customerId: cust.body.id,
          unitId,
          locationId: cat,
          amount: '50000',
          issueDate: '2026-11-01',
        }),
      );
      await ops.post('/customer-payments', {
        customerId: cust.body.id,
        amount: '10000',
        method: 'TRANSFER',
      });

      const endpoints = (id: string) => [
        '/customers',
        `/customers/${cust.body.id}`,
        '/customers/lookup?q=Sweep',
        `/customers/${cust.body.id}/payments`,
        `/customers/${cust.body.id}/statement`,
        '/invoices',
        '/receivables/aging',
        '/sales',
        '/sales/held',
        '/shifts',
        '/shifts/current',
        '/auth/me',
        '/dashboards/me',
        '/locations',
        '/units',
        '/categories',
        '/products',
        `/products/${id}`,
        `/products/${id}/packs`,
        `/products/${id}/prices`,
        `/products/${id}/reorder-settings`,
        `/products/${id}/ingredients`,
        '/products/lookup?q=Sweep',
        '/stock',
        '/stock?lowOnly=true',
        `/stock/${id}/locations`,
        `/stock/${id}/movements`,
        '/batches',
        '/transfers',
        `/transfers/${tr.body.id}`,
        '/stock-counts',
        `/stock-counts/${count.body.id}`,
        '/stock-adjustments',
        `/stock-adjustments/${adj.body.id}`,
        '/approvals',
        '/prices/produce-daily',
      ];

      const roles: [RoleType, string[] | undefined][] = [
        [Role.STORE_ATTENDANT, ['LOC-CAT']],
        [Role.SUPPLY_OFFICER, ['LOC-SUP-HOLD']],
        [Role.FARM_MANAGER, ['LOC-AKR']],
        [Role.OPS_MANAGER, undefined],
        [Role.ADMIN, undefined],
      ];
      let scanned = 0;
      for (const [role, locs] of roles) {
        const c = await t.as(await t.createUser({ role, locationCodes: locs }));
        const forbidden = new Set<string>(
          Object.entries(FIELD_NAME_CLASSES)
            .filter(([, cls]) => FIELD_CLASS_VISIBILITY[cls as FieldClass][role] === 'NONE')
            .map(([name]) => name),
        );
        for (const url of endpoints(pid)) {
          const res = await c.get(url);
          if (res.status !== 200) continue; // a 403 reveals nothing; only successful bodies can leak
          scanned += 1;
          const keys = keysOf(res.body);
          for (const k of keys) {
            expect(forbidden.has(k), `${role} received "${k}" from GET ${url}`).toBe(false);
            expect(
              /(Hash|Hashes|Enc)$/.test(k),
              `${role} received secret "${k}" from GET ${url}`,
            ).toBe(false);
          }
        }
      }
      expect(scanned).toBeGreaterThan(70); // the sweep actually reached most endpoints for most roles

      // Credit limits: Admin and Ops see them; attendants and the supply officer never do (docs/03 §4).
      for (const [who, shouldSee] of [
        [
          await t.as(
            await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
          ),
          false,
        ],
        [
          await t.as(
            await t.createUser({ role: Role.SUPPLY_OFFICER, locationCodes: ['LOC-SUP-HOLD'] }),
          ),
          false,
        ],
        [ops, true],
        [adminClient, true],
      ] as const) {
        const body = (await who.get(`/customers/${cust.body.id}`)).body;
        expect('creditLimit' in body, `creditLimit visibility ${shouldSee}`).toBe(shouldSee);
      }

      // And the sweep is meaningful: Ops really do get cost fields from the same endpoints.
      const asOps = await ops.get('/stock');
      expect(keysOf(asOps.body).has('avgCost')).toBe(true);
    });
  });
});
