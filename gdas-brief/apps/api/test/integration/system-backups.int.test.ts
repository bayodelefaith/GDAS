import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { MemoryFileStorage } from '../../src/files/file-storage';
import { InventoryService } from '../../src/inventory/inventory.service';
import { BackupsService } from '../../src/system/backups.service';
import { SystemOperationsService } from '../../src/system/system-operations.service';
import { CLEARED_ON_RESET, KEPT_ON_RESET, SYSTEM_TABLES } from '../../src/system/table-classes';
import { inDays, ledgerSum, locationId, mkBatch, mkProduct } from '../helpers/fixtures';
import { startTestApp, type TestApp } from '../helpers/harness';

/** Opening stock, straight through the ledger. */
async function opening(
  t: TestApp,
  productId: string,
  locId: string,
  qty: string,
  by: string,
  batchId?: string,
) {
  await t.prisma.$transaction((tx) =>
    t.app.get(InventoryService).post(tx, {
      type: 'OPENING',
      productId,
      locationId: locId,
      batchId: batchId ?? null,
      qty,
      unitCost: '1234.5678',
      refType: 'Test',
      refId: 'opening',
      createdById: by,
    }),
  );
}

/** Brings a scheduled reset or restore forward and lets the worker run it. */
async function runNow(t: TestApp, opId: string) {
  await t.prisma.systemOperation.update({
    where: { id: opId },
    data: { runAt: new Date(Date.now() - 1000) },
  });
  await t.app.get(SystemOperationsService).runDue();
  return t.prisma.systemOperation.findUniqueOrThrow({ where: { id: opId } });
}

/** The append-only guards are switched back on and every foreign key is checked at once again. */
async function guardsAreOn(t: TestApp) {
  await expect(t.prisma.$executeRawUnsafe('TRUNCATE "stock_movements"')).rejects.toThrow(
    /append-only/,
  );
  await expect(t.prisma.$executeRawUnsafe('TRUNCATE "audit_logs"')).rejects.toThrow(/append-only/);
  const off = await t.prisma.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM pg_trigger WHERE NOT tgisinternal AND tgenabled <> 'O'`;
  expect(Number(off[0]!.n)).toBe(0);
  const loose = await t.prisma.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM pg_constraint
    WHERE contype = 'f' AND condeferrable AND connamespace = 'public'::regnamespace`;
  expect(Number(loose[0]!.n)).toBe(0);
}

describe('backups and reset: what each table is', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startTestApp({ fileStorage: new MemoryFileStorage() });
  });
  afterAll(async () => {
    await t?.close();
  });

  it('every table is either system, kept by a reset or cleared by it, and only one of them', async () => {
    const rows = await t.prisma.$queryRaw<{ name: string }[]>`
      SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'`;
    // The test databases are built from the migration files directly, so they have no _prisma_migrations table.
    const all = [...rows.map((r) => r.name), '_prisma_migrations']
      .filter((n, i, a) => a.indexOf(n) === i)
      .sort();
    const classified = [
      ...SYSTEM_TABLES,
      ...Object.keys(KEPT_ON_RESET),
      ...CLEARED_ON_RESET,
    ].sort();
    expect(classified).toEqual(all);
    expect(new Set(classified).size).toBe(classified.length);
  });

  it('no kept table is linked to a cleared table, so a reset never has to touch setup', async () => {
    const links = await t.prisma.$queryRaw<{ child: string; parent: string }[]>`
      SELECT c.relname AS child, p.relname AS parent FROM pg_constraint con
      JOIN pg_class c ON c.oid = con.conrelid JOIN pg_class p ON p.oid = con.confrelid
      WHERE con.contype = 'f' AND con.connamespace = 'public'::regnamespace`;
    const cleared = new Set<string>(CLEARED_ON_RESET);
    const bad = links.filter((l) => l.child in KEPT_ON_RESET && cleared.has(l.parent));
    expect(bad).toEqual([]);
  });

  it('only the Admin may see or use any of it', async () => {
    const ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    const att = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] }),
    );
    const oda = await t.prisma.unit.findUniqueOrThrow({ where: { code: 'ODA' } });
    for (const who of [ops, att]) {
      expect((await who.get('/system/backups')).status).toBe(403);
      expect((await who.post('/system/backups', {})).status).toBe(403);
      expect(
        (await who.post('/system/operations', { kind: 'RESET_ALL', reason: 'Start again' })).status,
      ).toBe(403);
      expect(
        (await who.post(`/system/places/${oda.id}/reset`, { reason: 'Start again' })).status,
      ).toBe(403);
    }
  });
});

describe('resetting one place: zero stock, history kept', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startTestApp({ fileStorage: new MemoryFileStorage() });
  });
  afterAll(async () => {
    await t?.close();
  });

  it('cancels its open stock documents and brings every product to zero, without deleting anything', async () => {
    const adminUser = await t.createUser({ role: Role.ADMIN });
    const a = await t.as(adminUser);
    const oda = await locationId(t, 'LOC-ODA');
    const cat = await locationId(t, 'LOC-CAT');
    const unit = await t.prisma.unit.findUniqueOrThrow({ where: { code: 'ODA' } });
    const plain = await mkProduct(t, { name: 'Reset plain' });
    const batched = await mkProduct(t, { name: 'Reset batched', tracksBatch: true });
    const b1 = await mkBatch(t, batched.id, 'B1', { expiry: inDays(150) });
    const b2 = await mkBatch(t, batched.id, 'B2', { expiry: inDays(240) });
    await opening(t, plain.id, oda, '10', adminUser.id);
    await opening(t, batched.id, oda, '4', adminUser.id, b1.id);
    await opening(t, batched.id, oda, '6', adminUser.id, b2.id);
    await opening(t, plain.id, cat, '7', adminUser.id);
    const movesBefore = await t.prisma.stockMovement.count();

    const draft = await t.prisma.transfer.create({
      data: {
        number: 'TRF-RESET-1',
        fromLocationId: oda,
        toLocationId: cat,
        requestedById: adminUser.id,
        lines: { create: [{ productId: plain.id, qtyRequested: '2' }] },
      },
    });
    const count = await t.prisma.stockCount.create({
      data: { number: 'CNT-RESET-1', locationId: oda, scope: 'FULL', startedById: adminUser.id },
    });

    const preview = await a.get(`/system/places/${unit.id}/reset`);
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    expect(preview.body.locations[0]).toMatchObject({ products: 2 });
    expect(preview.body.willCancel).toEqual({ transfers: 1, counts: 1, adjustments: 0 });

    // Stock on its way stops it.
    const moving = await t.prisma.transfer.create({
      data: {
        number: 'TRF-RESET-2',
        fromLocationId: cat,
        toLocationId: oda,
        status: 'DISPATCHED',
        requestedById: adminUser.id,
      },
    });
    const blocked = await a.post(`/system/places/${unit.id}/reset`, {
      reason: 'Start the store again',
    });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.message).toContain('TRF-RESET-2');
    await t.prisma.transfer.update({ where: { id: moving.id }, data: { status: 'RECEIVED' } });

    const res = await a.post(`/system/places/${unit.id}/reset`, {
      reason: 'Start the store again',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.cancelled).toEqual({ transfers: 1, counts: 1, adjustments: 0 });
    expect(res.body.adjustments).toHaveLength(1);
    expect(res.body.adjustments[0].lines).toBe(3);

    expect(await ledgerSum(t, plain.id, oda)).toBe('0');
    expect(await ledgerSum(t, batched.id, oda)).toBe('0');
    expect(await ledgerSum(t, plain.id, cat)).toBe('7'); // other places are untouched
    const bb = await t.prisma.batchBalance.findMany({ where: { locationId: oda } });
    expect(bb.every((x) => x.qty.isZero())).toBe(true);
    // Nothing deleted: the opening movements are still there, with the reset ones after them.
    expect(await t.prisma.stockMovement.count()).toBe(movesBefore + 3);
    expect((await t.prisma.transfer.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe(
      'CANCELLED',
    );
    expect((await t.prisma.stockCount.findUniqueOrThrow({ where: { id: count.id } })).status).toBe(
      'CANCELLED',
    );
    const adj = await t.prisma.stockAdjustment.findFirstOrThrow({
      where: { number: res.body.adjustments[0].number },
    });
    expect(adj).toMatchObject({ status: 'APPROVED', approvedById: adminUser.id });
    expect(adj.reason).toContain('Reset of Oda store');
    expect(
      await t.prisma.auditLog.findFirst({ where: { action: 'PLACE_RESET', entityId: unit.id } }),
    ).toMatchObject({ actorId: adminUser.id, reason: 'Start the store again' });
    // The stock value written off is a loss in the store's books, like any adjustment.
    expect(
      await t.prisma.expense.count({
        where: { sourceRefType: 'StockAdjustment', sourceRefId: adj.id },
      }),
    ).toBe(1);
  });
});

describe('restore points', () => {
  let t: TestApp;
  const storage = new MemoryFileStorage();
  beforeAll(async () => {
    t = await startTestApp({ fileStorage: storage });
  });
  afterAll(async () => {
    await t?.close();
  });

  it('puts every table back exactly as it was, after the waiting time, and keeps a point of what it replaced', async () => {
    const adminUser = await t.createUser({ role: Role.ADMIN });
    const opsUser = await t.createUser({ role: Role.OPS_MANAGER });
    const a = await t.as(adminUser);
    const oda = await locationId(t, 'LOC-ODA');
    const kept = await mkProduct(t, { name: 'Before the point' });
    await opening(t, kept.id, oda, '12', adminUser.id);

    const asked = await a.post('/system/backups', { label: 'Before go-live' });
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    expect(asked.body.status).toBe('PENDING');
    await t.app.get(BackupsService).runPending();
    const list = await a.get('/system/backups');
    const point = list.body.items.find((b: { id: string }) => b.id === asked.body.id);
    expect(point).toMatchObject({ status: 'READY', label: 'Before go-live', restorable: true });
    expect(point.rowCount).toBeGreaterThan(0);
    // Encrypted at rest: the product name is not readable in storage.
    const stored = [...storage.objects.entries()].find(([k]) => k.startsWith('backups/'));
    expect(stored![1].body.toString('latin1')).not.toContain('Before the point');

    const snapshot = {
      moves: await t.prisma.stockMovement.count(),
      products: await t.prisma.product.count(),
      cost: (
        await t.prisma.stockMovement.findFirstOrThrow({ where: { productId: kept.id } })
      ).unitCost.toString(),
    };

    // Work done after the point, which the restore takes away.
    const later = await mkProduct(t, { name: 'After the point' });
    await opening(t, later.id, oda, '3', adminUser.id);

    const op = await a.post('/system/operations', {
      kind: 'RESTORE',
      backupId: point.id,
      reason: 'Go back to before go-live',
    });
    expect(op.status, JSON.stringify(op.body)).toBe(201);
    const hours = (new Date(op.body.runAt).getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(23.9);
    // Both the Admin and the Operations Manager are told.
    for (const u of [adminUser, opsUser])
      expect(
        await t.prisma.inAppNotification.count({
          where: { userId: u.id, type: 'alert.system_operation' },
        }),
      ).toBe(1);
    // Nothing runs before its time, and the point it uses cannot be deleted meanwhile.
    expect(await t.app.get(SystemOperationsService).runDue()).toBe(0);
    expect((await a.delete(`/system/backups/${point.id}`)).status).toBe(409);
    expect(
      (await a.post('/system/operations', { kind: 'RESET_ALL', reason: 'Another one' })).status,
    ).toBe(409);

    const done = await runNow(t, op.body.id);
    expect(done.status, done.error ?? '').toBe('DONE');
    expect(await t.prisma.stockMovement.count()).toBe(snapshot.moves);
    expect(await t.prisma.product.count()).toBe(snapshot.products);
    expect(await t.prisma.product.findUnique({ where: { id: later.id } })).toBeNull();
    expect(
      (
        await t.prisma.stockMovement.findFirstOrThrow({ where: { productId: kept.id } })
      ).unitCost.toString(),
    ).toBe(snapshot.cost);
    expect(await ledgerSum(t, kept.id, oda)).toBe('12');
    // A point of what was replaced is kept, and the restore is the newest line of the history.
    const safety = await t.prisma.backupPoint.findUniqueOrThrow({
      where: { id: done.safetyBackupId! },
    });
    expect(safety).toMatchObject({ kind: 'BEFORE_RESTORE', status: 'READY' });
    expect(
      await t.prisma.auditLog.findFirst({
        where: { action: 'SYSTEM_RESTORE_DONE', entityId: done.id },
      }),
    ).not.toBeNull();
    await guardsAreOn(t);
  });

  it('keeps only the newest nightly points, and never removes one made by hand', async () => {
    const backups = t.app.get(BackupsService);
    await t.prisma.setting.updateMany({
      where: { key: 'backups.keepNightly' },
      data: { value: 2 },
    });
    const made = [];
    for (let i = 0; i < 3; i++) made.push(await backups.makeNow('NIGHTLY', null, 'Nightly'));
    const manual = await t.prisma.backupPoint.count({ where: { kind: 'MANUAL' } });
    expect(await backups.pruneNightly()).toBe(1);
    const left = await t.prisma.backupPoint.findMany({ where: { kind: 'NIGHTLY' } });
    expect(left.map((l) => l.id).sort()).toEqual([made[1]!.id, made[2]!.id].sort());
    expect(await t.prisma.backupPoint.count({ where: { kind: 'MANUAL' } })).toBe(manual);
    expect(storage.objects.has(made[0]!.storageKey!)).toBe(false);
  });

  it('a restore that fails changes nothing', async () => {
    const adminUser = await t.createUser({ role: Role.ADMIN });
    const a = await t.as(adminUser);
    await t.app.get(BackupsService).makeNow('MANUAL', adminUser, 'Will be spoilt');
    const point = await t.prisma.backupPoint.findFirstOrThrow({
      where: { label: 'Will be spoilt' },
    });
    // Spoil the stored file.
    const obj = storage.objects.get(point.storageKey!)!;
    obj.body = Buffer.concat([obj.body.subarray(0, obj.body.length - 1), Buffer.from([0])]);
    const users = await t.prisma.user.count();
    const op = await a.post('/system/operations', {
      kind: 'RESTORE',
      backupId: point.id,
      reason: 'Try a spoilt point',
    });
    const done = await runNow(t, op.body.id);
    expect(done.status).toBe('FAILED');
    expect(done.error).toMatch(/damaged/);
    expect(await t.prisma.user.count()).toBe(users);
    await guardsAreOn(t);
  });
});

describe('resetting all data', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startTestApp({ fileStorage: new MemoryFileStorage() });
  });
  afterAll(async () => {
    await t?.close();
  });

  it('can be cancelled while it waits', async () => {
    const a = await t.as(await t.createUser({ role: Role.ADMIN }));
    const op = await a.post('/system/operations', {
      kind: 'RESET_ALL',
      reason: 'Clear the test data',
    });
    expect(op.status).toBe(201);
    const c = await a.post(`/system/operations/${op.body.id}/cancel`, {});
    expect(c.status).toBe(200);
    expect(c.body.status).toBe('CANCELLED');
    expect(
      await t.app.get(SystemOperationsService).runDue(new Date(Date.now() + 48 * 3_600_000)),
    ).toBe(0);
    expect((await a.post(`/system/operations/${op.body.id}/cancel`, {})).status).toBe(409);
  });

  it('clears every transaction and the history, and keeps users and setup', async () => {
    const adminUser = await t.createUser({ role: Role.ADMIN });
    const a = await t.as(adminUser);
    const oda = await locationId(t, 'LOC-ODA');
    const p = await mkProduct(t, { name: 'Kept product' });
    await opening(t, p.id, oda, '5', adminUser.id);
    const customer = await t.prisma.customer.create({
      data: {
        name: 'Paused buyer',
        phone: '+2348030000001',
        creditStatus: 'PAUSED',
        pausedAt: new Date(),
        pausedReason: 'Overdue',
      },
    });
    await t.prisma.numberSequence.updateMany({
      where: { key: 'adjustment' },
      data: { nextValue: 41 },
    });
    const keepFile = await t.prisma.fileObject.create({
      data: {
        key: 'k1',
        bucket: 'b',
        mimeType: 'image/jpeg',
        sizeBytes: 1,
        purpose: 'PRODUCT_PHOTO',
        entityType: 'Product',
        entityId: p.id,
      },
    });
    const dropFile = await t.prisma.fileObject.create({
      data: {
        key: 'k2',
        bucket: 'b',
        mimeType: 'image/jpeg',
        sizeBytes: 1,
        purpose: 'ADJUSTMENT_PHOTO',
        entityType: 'StockAdjustment',
        entityId: 'x',
      },
    });
    const users = await t.prisma.user.count();
    expect(await t.prisma.auditLog.count()).toBeGreaterThan(0);

    const op = await a.post('/system/operations', {
      kind: 'RESET_ALL',
      reason: 'Clear the test data',
    });
    expect(op.status, JSON.stringify(op.body)).toBe(201);
    const done = await runNow(t, op.body.id);
    expect(done.status, done.error ?? '').toBe('DONE');

    for (const table of [
      'stock_movements',
      'stock_balances',
      'transfers',
      'sales',
      'expenses',
      'approval_requests',
    ])
      expect(
        Number(
          (
            await t.prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "${table}"`)
          )[0]!.n,
        ),
        table,
      ).toBe(0);
    // The history starts again with the reset itself.
    const audit = await t.prisma.auditLog.findMany();
    expect(audit.map((x) => x.action)).toEqual(['SYSTEM_RESET_DONE']);
    expect(audit[0]).toMatchObject({ actorId: adminUser.id, reason: 'Clear the test data' });

    expect(await t.prisma.user.count()).toBe(users);
    expect(await t.prisma.product.findUnique({ where: { id: p.id } })).not.toBeNull();
    expect(await t.prisma.location.findUnique({ where: { id: oda } })).not.toBeNull();
    expect(await t.prisma.customer.findUniqueOrThrow({ where: { id: customer.id } })).toMatchObject(
      {
        creditStatus: 'APPROVED',
        pausedAt: null,
      },
    );
    expect(
      (await t.prisma.numberSequence.findFirstOrThrow({ where: { key: 'adjustment' } })).nextValue,
    ).toBe(1);
    expect(await t.prisma.fileObject.findUnique({ where: { id: keepFile.id } })).not.toBeNull();
    expect(await t.prisma.fileObject.findUnique({ where: { id: dropFile.id } })).toBeNull();

    const safety = await t.prisma.backupPoint.findUniqueOrThrow({
      where: { id: done.safetyBackupId! },
    });
    expect(safety).toMatchObject({ kind: 'BEFORE_RESET', status: 'READY' });
    // The record of the reset itself outlives it.
    expect(await t.prisma.systemOperation.count({ where: { kind: 'RESET_ALL' } })).toBe(2);
    await guardsAreOn(t);
  });
});
