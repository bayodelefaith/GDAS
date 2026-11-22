import { NestFactory } from '@nestjs/core';
import type { INestApplicationContext } from '@nestjs/common';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QueueName, Role } from '@gdas/shared';
import { InventoryService } from '../../src/inventory/inventory.service';
import { JobsProcessor, SCHEDULES } from '../../src/jobs/jobs.processor';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkBatch, mkProduct } from '../helpers/fixtures';

describe('integrity check, scheduled jobs, dashboards', () => {
  let t: TestApp;
  let inv: InventoryService;
  let cat: string;
  let adminId: string;
  let worker: INestApplicationContext | undefined;

  beforeAll(async () => {
    t = await startTestApp();
    inv = t.app.get(InventoryService);
    cat = await locationId(t, 'LOC-CAT');
    adminId = (await t.createUser({ role: Role.ADMIN })).id;
  });
  afterAll(async () => {
    await worker?.close();
    await t?.close();
  });

  const seed = (productId: string, qty: string, batchId?: string) =>
    t.prisma.$transaction((tx) =>
      inv.post(tx, {
        type: 'OPENING',
        productId,
        locationId: cat,
        batchId,
        qty,
        unitCost: '10',
        refType: 'T',
        refId: 'seed',
        createdById: adminId,
      }),
    );
  const runCheck = async () =>
    (await (await t.as(await t.createUser({ role: Role.ADMIN }))).post('/jobs/integrity-check/run'))
      .body as {
      issues: { check: string; productId: string; batchId?: string }[];
      checked: { balances: number };
    };

  describe('integrity check', () => {
    it('reports zero issues on clean data and records the run', async () => {
      const p = await mkProduct(t);
      await seed(p.id, '10');
      const b = await mkProduct(t, { kind: 'FEED', tracksBatch: true });
      const batch = await mkBatch(t, b.id, 'IC1', { expiry: '2030-01-01' });
      await seed(b.id, '5', batch.id);
      await t.prisma.$transaction((tx) =>
        inv.issue(tx, {
          type: 'SALE',
          productId: p.id,
          locationId: cat,
          qty: '3',
          refType: 'T',
          refId: 's',
          createdById: adminId,
        }),
      );
      const report = await runCheck();
      expect(report.issues).toEqual([]);
      expect(report.checked.balances).toBeGreaterThanOrEqual(2);
      expect(await t.prisma.auditLog.count({ where: { action: 'INTEGRITY_CHECK_OK' } })).toBe(1);
      const last = await (
        await t.as(await t.createUser({ role: Role.ADMIN }))
      ).get('/jobs/integrity-check/last');
      expect(last.body.ok).toBe(true);
    });

    it('is Admin only', async () => {
      for (const role of [Role.OPS_MANAGER, Role.STORE_ATTENDANT, Role.FARM_MANAGER]) {
        const c = await t.as(
          await t.createUser({
            role,
            locationCodes: role === Role.OPS_MANAGER ? undefined : ['LOC-CAT'],
          }),
        );
        expect((await c.post('/jobs/integrity-check/run')).status, role).toBe(403);
      }
      expect(
        (await t.http().post('/api/v1/jobs/integrity-check/run')).status,
      ).toBeGreaterThanOrEqual(401);
    });

    it('detects a balance that was edited behind the ledger, and alerts every Admin', async () => {
      const p = await mkProduct(t, { name: 'Tampered balance' });
      await seed(p.id, '10');
      await t.prisma.stockBalance.update({
        where: { productId_locationId: { productId: p.id, locationId: cat } },
        data: { qtyOnHand: '99' },
      });
      const report = await runCheck();
      const hit = report.issues.filter((i) => i.productId === p.id).map((i) => i.check);
      expect(hit).toContain('BALANCE_VS_LEDGER');
      expect(hit).toContain('LAST_MOVEMENT_VS_BALANCE');
      expect(
        await t.prisma.auditLog.count({ where: { action: 'INTEGRITY_CHECK_MISMATCH' } }),
      ).toBeGreaterThanOrEqual(1);
      const admins = await t.prisma.user.findMany({ where: { role: 'ADMIN', status: 'ACTIVE' } });
      for (const a of admins) {
        expect(
          await t.prisma.inAppNotification.count({
            where: { userId: a.id, type: 'inventory.integrity_mismatch', severity: 'CRITICAL' },
          }),
        ).toBeGreaterThanOrEqual(1);
      }
      // fix it so later tests start clean
      await t.prisma.stockBalance.update({
        where: { productId_locationId: { productId: p.id, locationId: cat } },
        data: { qtyOnHand: '10' },
      });
    });

    it('detects a deleted balance row, a batch that does not add up, and illegal negative stock', async () => {
      const gone = await mkProduct(t, { name: 'Row deleted' });
      await seed(gone.id, '4');
      await t.prisma.stockBalance.delete({
        where: { productId_locationId: { productId: gone.id, locationId: cat } },
      });

      const bp = await mkProduct(t, { kind: 'VACCINE', tracksBatch: true });
      const batch = await mkBatch(t, bp.id, 'IC2', { expiry: '2030-01-01' });
      await seed(bp.id, '6', batch.id);
      await t.prisma.batchBalance.update({
        where: { batchId_locationId: { batchId: batch.id, locationId: cat } },
        data: { qty: '2' },
      });

      const neg = await mkProduct(t, { name: 'Gone negative' });
      await t.prisma.stockBalance.create({
        data: { productId: neg.id, locationId: cat, qtyOnHand: '-3' },
      });

      const report = await runCheck();
      const checksFor = (id: string) =>
        report.issues.filter((i) => i.productId === id).map((i) => i.check);
      expect(checksFor(gone.id)).toContain('BALANCE_VS_LEDGER');
      expect(checksFor(bp.id)).toEqual(
        expect.arrayContaining(['BATCH_VS_LEDGER', 'BATCH_SUM_VS_BALANCE']),
      );
      expect(checksFor(neg.id)).toContain('NEGATIVE_BALANCE');

      // repair, then the check is clean again
      await t.prisma.stockBalance.create({
        data: { productId: gone.id, locationId: cat, qtyOnHand: '4' },
      });
      await t.prisma.batchBalance.update({
        where: { batchId_locationId: { batchId: batch.id, locationId: cat } },
        data: { qty: '6' },
      });
      await t.prisma.stockBalance.delete({
        where: { productId_locationId: { productId: neg.id, locationId: cat } },
      });
      const clean = await runCheck();
      expect(clean.issues.filter((i) => [gone.id, bp.id, neg.id].includes(i.productId))).toEqual(
        [],
      );
    });
  });

  describe('worker schedules', () => {
    it('registers the nightly jobs once, even if two workers start', async () => {
      const { WorkerModule } = await import('../../src/worker.module');
      worker = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
      const second = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
      const queue = worker.get<Queue>(getQueueToken(QueueName.ALERTS));
      const schedulers = await queue.getJobSchedulers();
      expect(schedulers.map((s) => s.key).sort()).toEqual(SCHEDULES.map((s) => s.id).sort());
      expect(schedulers.find((s) => s.key === 'integrity-check')).toMatchObject({
        pattern: '0 2 * * *',
        tz: 'Africa/Lagos',
      });
      await second.close();
    });

    it('the processor runs the integrity check and the approval expiry', async () => {
      const processor = worker!.get(JobsProcessor);
      const before = await t.prisma.auditLog.count({ where: { action: 'INTEGRITY_CHECK_OK' } });
      const res = (await processor.process({ name: 'integrity-check' } as never)) as {
        issues: number;
      };
      expect(res.issues).toBe(0);
      expect(await t.prisma.auditLog.count({ where: { action: 'INTEGRITY_CHECK_OK' } })).toBe(
        before + 1,
      );

      const att = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
      const old = await t.prisma.approvalRequest.create({
        data: {
          type: 'TRANSFER',
          entityType: 'Transfer',
          entityId: 'old-1',
          requestedById: att.id,
          payload: {},
          createdAt: new Date(Date.now() - 30 * 86_400_000),
        },
      });
      const fresh = await t.prisma.approvalRequest.create({
        data: {
          type: 'TRANSFER',
          entityType: 'Transfer',
          entityId: 'fresh-1',
          requestedById: att.id,
          payload: {},
        },
      });
      const expired = (await processor.process({ name: 'approvals-expire' } as never)) as {
        expired: number;
      };
      expect(expired.expired).toBeGreaterThanOrEqual(1);
      expect(
        (await t.prisma.approvalRequest.findUniqueOrThrow({ where: { id: old.id } })).status,
      ).toBe('EXPIRED');
      expect(
        (await t.prisma.approvalRequest.findUniqueOrThrow({ where: { id: fresh.id } })).status,
      ).toBe('PENDING');
      await expect(processor.process({ name: 'nonsense' } as never)).rejects.toThrow(
        /Unknown alerts job/,
      );
    });
  });

  describe('dashboards', () => {
    it('every role has its own dashboard with the tiles that exist today', async () => {
      // Roles that sell have real sales cards since Phase 2; supply and farm are still placeholders until their modules.
      const expectations: [Role, string, boolean][] = [
        [Role.ADMIN, 'Admin dashboard', false],
        [Role.OPS_MANAGER, 'Operations dashboard', false],
        [Role.STORE_ATTENDANT, 'Store dashboard', false],
        [Role.SUPPLY_OFFICER, 'Supply dashboard', true],
        [Role.FARM_MANAGER, 'Farm dashboard', true],
      ];
      const loc: Record<string, string[] | undefined> = {
        STORE_ATTENDANT: ['LOC-CAT'],
        SUPPLY_OFFICER: ['LOC-SUP-HOLD'],
        FARM_MANAGER: ['LOC-AKR'],
      };
      for (const [role, title, placeholder] of expectations) {
        const c = await t.as(await t.createUser({ role, locationCodes: loc[role] }));
        const res = await c.get('/dashboards/me');
        expect(res.status, role).toBe(200);
        expect(res.body).toMatchObject({ role, title, placeholder });
        expect(res.body.tiles.map((x: { key: string }) => x.key)).toEqual([
          'pendingApprovals',
          'lowStock',
          'expiredBatches',
        ]);
      }
      expect((await t.http().get('/api/v1/dashboards/me')).status).toBe(401);
    });

    it('tile counts reflect the caller scope', async () => {
      const low = await mkProduct(t, { name: 'Dash low' });
      await t.prisma.reorderSetting.create({
        data: { productId: low.id, locationId: cat, minLevel: '10' },
      });
      await seed(low.id, '2');
      const att = await t.as(
        await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
      );
      const otherStore = await t.as(
        await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-ODA'] }),
      );
      const tile = (r: { body: { tiles: { key: string; value: number }[] } }, key: string) =>
        r.body.tiles.find((x) => x.key === key)!.value;
      expect(tile(await att.get('/dashboards/me'), 'lowStock')).toBeGreaterThanOrEqual(1);
      expect(tile(await otherStore.get('/dashboards/me'), 'lowStock')).toBe(0);
    });
  });
});
