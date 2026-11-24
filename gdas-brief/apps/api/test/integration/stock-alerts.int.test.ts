import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Role, businessDate } from '@gdas/shared';
import { AlertStateService } from '../../src/inventory/alert-state.service';
import { InventoryService } from '../../src/inventory/inventory.service';
import { StockAlertsService } from '../../src/inventory/stock-alerts.service';
import { NotificationsService } from '../../src/notifications/notifications.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { SettingsService } from '../../src/settings/settings.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkBatch, mkProduct } from '../helpers/fixtures';

const addDays = (bd: string, n: number) => {
  const d = new Date(`${bd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Phase 3, slice 6: low-stock and expiry alerts (docs/05 §6 and §7). */
describe('low stock and expiry alerts', () => {
  let t: TestApp;
  let inv: InventoryService;
  let alerts: StockAlertsService;
  let notifications: NotificationsService;
  let cat: string;
  let oda: string;
  let adminId: string;
  let opsId: string;
  let attCatId: string;
  let attOdaId: string;
  let supplyId: string;

  beforeAll(async () => {
    t = await startTestApp();
    inv = t.app.get(InventoryService);
    notifications = t.app.get(NotificationsService);
    // The alert services live in the worker's module; built here from the app's own parts so no worker is running.
    alerts = new StockAlertsService(
      t.app.get(PrismaService),
      notifications,
      t.app.get(SettingsService),
      t.app.get(AlertStateService),
    );
    cat = await locationId(t, 'LOC-CAT');
    oda = await locationId(t, 'LOC-ODA');
    adminId = (await t.createUser({ role: Role.ADMIN })).id;
    opsId = (await t.createUser({ role: Role.OPS_MANAGER })).id;
    attCatId = (await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] })).id;
    attOdaId = (await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] })).id;
    supplyId = (await t.createUser({ role: Role.SUPPLY_OFFICER, locationCodes: ['LOC-SUP-HOLD'] }))
      .id;
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await t?.close();
  });

  // ---- fixtures ------------------------------------------------------------------------------------------------
  const post = (
    productId: string,
    qty: string,
    o: { location?: string; batchId?: string; type?: 'OPENING' | 'SALE' } = {},
  ) =>
    t.prisma.$transaction((tx) =>
      inv.post(tx, {
        type: o.type ?? (qty.startsWith('-') ? 'SALE' : 'OPENING'),
        productId,
        locationId: o.location ?? cat,
        ...(o.batchId ? { batchId: o.batchId } : {}),
        qty,
        unitCost: '100',
        refType: 'T',
        refId: 's',
        createdById: adminId,
      }),
    );
  const reorder = (productId: string, min: string, location = cat) =>
    t.prisma.reorderSetting.create({ data: { productId, locationId: location, minLevel: min } });
  const lowStock = (productId: string, location = cat) =>
    t.prisma.alertState.findMany({
      where: { type: 'LOW_STOCK', productId, locationId: location },
      orderBy: { firedAt: 'asc' },
    });
  const open = async (productId: string, location = cat) =>
    (await lowStock(productId, location)).filter((a) => !a.resolvedAt);
  const bell = (userId: string, type: string, entityId?: string) =>
    t.prisma.inAppNotification.findMany({
      where: { userId, type, ...(entityId ? { entityId } : {}) },
    });

  // ============================================================================== the event
  describe('low stock, when a stock write crosses the minimum', () => {
    it('fires once when stock falls to the minimum, however many more sales follow, and not before', async () => {
      const p = await mkProduct(t);
      await reorder(p.id, '10');
      await post(p.id, '20');
      expect(await lowStock(p.id)).toHaveLength(0);
      await post(p.id, '-9'); // 11: still above
      expect(await lowStock(p.id)).toHaveLength(0);
      await post(p.id, '-1'); // 10: at the minimum counts
      expect(await open(p.id)).toHaveLength(1);
      await post(p.id, '-3');
      await post(p.id, '-2');
      expect(await lowStock(p.id)).toHaveLength(1);
    });

    it('resolves when stock rises above the minimum, and a later fall fires a new alert', async () => {
      const p = await mkProduct(t);
      await reorder(p.id, '10');
      await post(p.id, '5');
      expect(await open(p.id)).toHaveLength(1);
      await post(p.id, '5'); // 10: still at the minimum, still low
      expect(await open(p.id)).toHaveLength(1);
      await post(p.id, '1'); // 11
      expect(await open(p.id)).toHaveLength(0);
      expect((await lowStock(p.id))[0]!.resolvedAt).not.toBeNull();
      await post(p.id, '-5');
      expect(await lowStock(p.id)).toHaveLength(2);
      expect(await open(p.id)).toHaveLength(1);
    });

    it('is per place: low at one store is not low at the other', async () => {
      const p = await mkProduct(t);
      await reorder(p.id, '5', cat);
      await reorder(p.id, '5', oda);
      await post(p.id, '50', { location: oda });
      await post(p.id, '3', { location: cat });
      expect(await open(p.id, cat)).toHaveLength(1);
      expect(await open(p.id, oda)).toHaveLength(0);
    });

    it('a product with no reorder level has no alert, even at zero', async () => {
      const p = await mkProduct(t);
      await post(p.id, '2');
      await post(p.id, '-2');
      expect(await lowStock(p.id)).toHaveLength(0);
    });

    it('a stock write that is rolled back leaves no alert behind', async () => {
      const p = await mkProduct(t);
      await reorder(p.id, '10');
      await post(p.id, '20');
      await expect(
        t.prisma.$transaction(async (tx) => {
          await inv.post(tx, {
            type: 'SALE',
            productId: p.id,
            locationId: cat,
            qty: '-15',
            unitCost: '100',
            refType: 'T',
            refId: 's',
            createdById: adminId,
          });
          throw new Error('the sale failed afterwards');
        }),
      ).rejects.toThrow('the sale failed afterwards');
      expect(await lowStock(p.id)).toHaveLength(0);
    });

    it('two sales at once that both cross the minimum fire one alert', async () => {
      const p = await mkProduct(t);
      await reorder(p.id, '10');
      await post(p.id, '30');
      await Promise.all([post(p.id, '-12'), post(p.id, '-12')]);
      expect(await lowStock(p.id)).toHaveLength(1);
    });

    it('the database allows only one open alert for a product and place, and a new one once it is resolved', async () => {
      const p = await mkProduct(t);
      const a = await t.prisma.alertState.create({
        data: { type: 'LOW_STOCK', productId: p.id, locationId: cat },
      });
      await expect(
        t.prisma.alertState.create({
          data: { type: 'LOW_STOCK', productId: p.id, locationId: cat },
        }),
      ).rejects.toThrow(/alert_states_one_open_key/);
      await t.prisma.alertState.update({ where: { id: a.id }, data: { resolvedAt: new Date() } });
      await t.prisma.alertState.create({
        data: { type: 'LOW_STOCK', productId: p.id, locationId: cat },
      });
    });
  });

  // ============================================================================== telling people
  describe('telling people about low stock', () => {
    it('tells Admin, Operations Manager and the staff of that store, in the bell and by email, and nobody else', async () => {
      const p = await mkProduct(t, { name: 'Dispatch Test Drench', baseUom: 'ML' });
      await reorder(p.id, '10');
      await post(p.id, '4');
      await alerts.dispatchPending();
      for (const id of [adminId, opsId, attCatId]) {
        const rows = await bell(id, 'alert.low_stock', p.id);
        expect(rows, id).toHaveLength(1);
        expect(rows[0]!.title).toBe('Low stock: Dispatch Test Drench');
        expect(rows[0]!.body).toContain('4 ml');
        expect(rows[0]!.body).toContain('minimum 10');
        expect(rows[0]!.link).toBe(`/inventory/products/${p.id}`);
        const mail = await t.prisma.outboundMessage.findMany({
          where: { userId: id, templateKey: 'alert.low_stock', entityId: p.id },
        });
        expect(mail, id).toHaveLength(1);
        expect(mail[0]!.subject).toBe('Low stock: Dispatch Test Drench at Cathedral store');
      }
      for (const id of [attOdaId, supplyId]) {
        expect(await bell(id, 'alert.low_stock', p.id), id).toHaveLength(0);
      }
    });

    it('says quantities only: nothing about cost or price', async () => {
      const p = await mkProduct(t);
      await reorder(p.id, '10');
      await post(p.id, '2');
      await alerts.dispatchPending();
      const mail = await t.prisma.outboundMessage.findFirstOrThrow({
        where: { userId: attCatId, templateKey: 'alert.low_stock', entityId: p.id },
      });
      const text = `${mail.subject}\n${mail.body}`;
      expect(text).not.toMatch(/₦|cost|price|value|margin/i);
      const row = (await bell(attCatId, 'alert.low_stock', p.id))[0]!;
      expect(`${row.title} ${row.body}`).not.toMatch(/₦|cost|price|value|margin/i);
    });

    it('announces each alert once: a second run says nothing, and a fresh alert is announced when it fires', async () => {
      const p = await mkProduct(t);
      await reorder(p.id, '10');
      await post(p.id, '3');
      await alerts.dispatchPending();
      await alerts.dispatchPending();
      expect(await bell(adminId, 'alert.low_stock', p.id)).toHaveLength(1);
      expect((await open(p.id))[0]!.notifiedAt).not.toBeNull();
      await post(p.id, '20');
      await post(p.id, '-18');
      await alerts.dispatchPending();
      expect(await bell(adminId, 'alert.low_stock', p.id)).toHaveLength(2);
    });

    it('does not announce an alert that was resolved before anyone was told', async () => {
      const p = await mkProduct(t);
      await reorder(p.id, '10');
      await post(p.id, '3');
      await post(p.id, '30'); // restocked within the minute
      await alerts.dispatchPending();
      expect(await bell(adminId, 'alert.low_stock', p.id)).toHaveLength(0);
    });

    it('two dispatchers at once tell everyone exactly once', async () => {
      const p = await mkProduct(t);
      await reorder(p.id, '10');
      await post(p.id, '3');
      await Promise.all([alerts.dispatchPending(), alerts.dispatchPending()]);
      expect(await bell(adminId, 'alert.low_stock', p.id)).toHaveLength(1);
      expect(await bell(attCatId, 'alert.low_stock', p.id)).toHaveLength(1);
    });

    it('if telling fails, the alert is not lost: the next run tells them', async () => {
      const p = await mkProduct(t);
      await reorder(p.id, '10');
      await post(p.id, '3');
      vi.spyOn(notifications, 'notify').mockRejectedValueOnce(new Error('the mail system is down'));
      await alerts.dispatchPending();
      expect((await open(p.id))[0]!.notifiedAt).toBeNull();
      vi.restoreAllMocks();
      await alerts.dispatchPending();
      expect((await open(p.id))[0]!.notifiedAt).not.toBeNull();
      expect(await bell(adminId, 'alert.low_stock', p.id)).toHaveLength(1);
    });
  });

  // ============================================================================== the 06:00 scan
  describe('the low stock scan', () => {
    it('raises an alert that was missed (stock was already low when the level was set), and never repeats it', async () => {
      const p = await mkProduct(t);
      await post(p.id, '3'); // no reorder level yet, so no event
      await reorder(p.id, '10');
      expect(await lowStock(p.id)).toHaveLength(0);
      const first = await alerts.lowStockScan();
      expect(first.fired).toBeGreaterThanOrEqual(1);
      expect(await open(p.id)).toHaveLength(1);
      const again = await alerts.lowStockScan();
      expect(again.fired).toBe(0);
      expect(await lowStock(p.id)).toHaveLength(1);
    });

    it('treats a product with no stock row at all as zero on hand', async () => {
      const p = await mkProduct(t);
      await reorder(p.id, '1');
      await alerts.lowStockScan();
      expect(await open(p.id)).toHaveLength(1);
    });

    it('resolves alerts that no longer hold: level lowered, level removed, product switched off', async () => {
      const a = await mkProduct(t);
      const b = await mkProduct(t);
      const c = await mkProduct(t);
      for (const p of [a, b, c]) {
        await reorder(p.id, '10');
        await post(p.id, '3');
        expect(await open(p.id)).toHaveLength(1);
      }
      await t.prisma.reorderSetting.update({
        where: { productId_locationId: { productId: a.id, locationId: cat } },
        data: { minLevel: '2' },
      });
      await t.prisma.reorderSetting.delete({
        where: { productId_locationId: { productId: b.id, locationId: cat } },
      });
      await t.prisma.product.update({ where: { id: c.id }, data: { isActive: false } });
      const r = await alerts.lowStockScan();
      expect(r.resolved).toBeGreaterThanOrEqual(3);
      for (const p of [a, b, c]) expect(await open(p.id), p.name).toHaveLength(0);
    });

    it('does not raise an alert for a product that is switched off', async () => {
      const p = await mkProduct(t);
      await reorder(p.id, '10');
      await t.prisma.product.update({ where: { id: p.id }, data: { isActive: false } });
      await alerts.lowStockScan();
      expect(await lowStock(p.id)).toHaveLength(0);
    });
  });

  // ============================================================================== expiry
  describe('expiry alerts', () => {
    const today = businessDate();
    const batchOf = async (expiryInDays: number | null, qty = '5', location = cat) => {
      const p = await mkProduct(t, { kind: 'VACCINE', tracksBatch: true });
      const b = await mkBatch(t, p.id, `B-${Math.random().toString(36).slice(2, 7)}`, {
        expiry: expiryInDays === null ? null : addDays(today, expiryInDays),
      });
      if (qty !== '0') await post(p.id, qty, { batchId: b.id, location });
      return { p, b };
    };
    const expiryAlerts = (batchId: string) =>
      t.prisma.alertState.findMany({
        where: { batchId, type: { in: ['NEAR_EXPIRY_90', 'NEAR_EXPIRY_30', 'EXPIRED'] } },
      });

    it('raises the 90-day alert from 90 days out, the 30-day alert from 30 days out, and EXPIRED after the date', async () => {
      const far = await batchOf(91);
      const edge90 = await batchOf(90);
      const mid = await batchOf(60);
      const edge30 = await batchOf(30);
      const near = await batchOf(10);
      const today0 = await batchOf(0);
      const gone = await batchOf(-1);
      await alerts.expiryScan();
      const types = async (x: { b: { id: string } }) =>
        (await expiryAlerts(x.b.id)).map((a) => a.type);
      expect(await types(far)).toEqual([]);
      expect(await types(edge90)).toEqual(['NEAR_EXPIRY_90']);
      expect(await types(mid)).toEqual(['NEAR_EXPIRY_90']);
      expect(await types(edge30)).toEqual(['NEAR_EXPIRY_30']);
      expect(await types(near)).toEqual(['NEAR_EXPIRY_30']);
      expect(await types(today0)).toEqual(['NEAR_EXPIRY_30']); // expires today: still sellable today
      expect(await types(gone)).toEqual(['EXPIRED']);
    });

    it('ignores batches with no expiry date and batches with nothing left', async () => {
      const noDate = await batchOf(null);
      const empty = await batchOf(10, '0');
      await alerts.expiryScan();
      expect(await expiryAlerts(noDate.b.id)).toHaveLength(0);
      expect(await expiryAlerts(empty.b.id)).toHaveLength(0);
    });

    it('raises each threshold once per batch and place, however often the scan runs', async () => {
      const x = await batchOf(20);
      await alerts.expiryScan();
      await alerts.expiryScan();
      expect(await expiryAlerts(x.b.id)).toHaveLength(1);
    });

    it('a batch that passes 90 days and later 30 days has both alerts over time; once expired, the warnings close', async () => {
      const x = await batchOf(80);
      await alerts.expiryScan();
      expect((await expiryAlerts(x.b.id)).map((a) => a.type)).toEqual(['NEAR_EXPIRY_90']);
      // Time passes: the expiry date comes closer.
      await t.prisma.batch.update({
        where: { id: x.b.id },
        data: { expiryDate: new Date(`${addDays(today, 25)}T00:00:00Z`) },
      });
      await alerts.expiryScan();
      const both = await expiryAlerts(x.b.id);
      expect(both.map((a) => a.type).sort()).toEqual(['NEAR_EXPIRY_30', 'NEAR_EXPIRY_90']);
      await t.prisma.batch.update({
        where: { id: x.b.id },
        data: { expiryDate: new Date(`${addDays(today, -2)}T00:00:00Z`) },
      });
      await alerts.expiryScan();
      const all = await expiryAlerts(x.b.id);
      expect(all.find((a) => a.type === 'EXPIRED')!.resolvedAt).toBeNull();
      expect(all.filter((a) => a.type !== 'EXPIRED').every((a) => a.resolvedAt)).toBe(true);
    });

    it('closes the alert when the batch is used up', async () => {
      const x = await batchOf(10, '5');
      await alerts.expiryScan();
      expect((await expiryAlerts(x.b.id))[0]!.resolvedAt).toBeNull();
      await post(x.p.id, '-5', { batchId: x.b.id, type: 'EXPIRY_WRITE_OFF' as never });
      await alerts.expiryScan();
      expect((await expiryAlerts(x.b.id))[0]!.resolvedAt).not.toBeNull();
    });

    it('is per place: the same batch at two stores has an alert at each', async () => {
      const x = await batchOf(10, '5', cat);
      await post(x.p.id, '4', { batchId: x.b.id, location: oda });
      await alerts.expiryScan();
      const rows = await expiryAlerts(x.b.id);
      expect(rows.map((r) => r.locationId).sort()).toEqual([cat, oda].sort());
    });

    it('tells people in one message per kind and place, listing the batches, and a second run says nothing', async () => {
      // A place of its own so other tests' batches do not mix in: Oda, with its own attendant.
      const a = await batchOf(10, '5', oda);
      const b = await batchOf(25, '3', oda);
      await t.prisma.alertState.deleteMany({ where: { locationId: oda, batchId: { not: null } } });
      await alerts.expiryScan();
      await alerts.dispatchPending();
      const mine = await bell(attOdaId, 'alert.expiry');
      const list = mine.filter((n) => n.body.includes(a.p.name) && n.body.includes(b.p.name));
      expect(list).toHaveLength(1);
      expect(list[0]!.title).toMatch(/batches will expire within 30 days at /);
      expect(list[0]!.body).toContain('batch ');
      expect(list[0]!.severity).toBe('WARNING');
      await alerts.dispatchPending();
      expect((await bell(attOdaId, 'alert.expiry')).length).toBe(mine.length);
      const forCathedral = await bell(attCatId, 'alert.expiry');
      // Cathedral staff are not told about Oda stock
      expect(forCathedral.filter((n) => n.body.includes(a.p.name))).toHaveLength(0);
      const mail = await t.prisma.outboundMessage.findMany({
        where: { userId: attOdaId, templateKey: 'alert.expiry' },
      });
      expect(mail.length).toBeGreaterThanOrEqual(1);
      expect(mail[0]!.body).toContain(a.p.name);
    });

    it('an expired batch is announced as critical, under its own type', async () => {
      const x = await batchOf(-3, '2', cat);
      await alerts.expiryScan();
      await alerts.dispatchPending();
      const rows = (await bell(adminId, 'alert.expired')).filter((n) => n.body.includes(x.p.name));
      expect(rows).toHaveLength(1);
      expect(rows[0]!.severity).toBe('CRITICAL');
      expect(rows[0]!.body).toMatch(/expired/);
    });
  });
});
