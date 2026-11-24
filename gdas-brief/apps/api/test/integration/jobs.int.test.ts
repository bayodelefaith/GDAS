import { getQueueToken } from '@nestjs/bullmq';
import { NestFactory } from '@nestjs/core';
import type { INestApplicationContext } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { QueueName, Role } from '@gdas/shared';
import { JOB_DEFINITIONS } from '../../src/jobs/job-definitions';
import { JobsProcessor, SCHEDULES } from '../../src/jobs/jobs.processor';
import { StockAlertsService } from '../../src/inventory/stock-alerts.service';
import { NotificationsService } from '../../src/notifications/notifications.service';
import { startTestApp, type TestApp } from '../helpers/harness';
import { locationId, mkProduct } from '../helpers/fixtures';

type Client = Awaited<ReturnType<TestApp['as']>>;

/** Phase 3, slice 6: the Jobs screen's API: every job, its history, Run now; and the processor that records the runs. */
describe('jobs: schedule, history and run now', () => {
  let t: TestApp;
  let worker: INestApplicationContext;
  let processor: JobsProcessor;
  let queue: Queue;
  let admin: Client;
  let adminId: string;
  let ops: Client;
  let att: Client;

  const until = async <T>(
    what: string,
    fn: () => Promise<T | null | undefined | false>,
    ms = 60_000,
  ): Promise<T> => {
    const deadline = Date.now() + ms;
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
      await new Promise((r) => setTimeout(r, 300));
    }
  };

  beforeAll(async () => {
    t = await startTestApp();
    queue = t.app.get<Queue>(getQueueToken(QueueName.ALERTS));
    await queue.obliterate({ force: true });
    const a = await t.createUser({ role: Role.ADMIN });
    adminId = a.id;
    admin = await t.as(a);
    ops = await t.as(await t.createUser({ role: Role.OPS_MANAGER }));
    att = await t.as(
      await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] }),
    );
    const { WorkerModule } = await import('../../src/worker.module');
    worker = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
    processor = worker.get(JobsProcessor);
  }, 180_000);
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await worker?.close();
    await queue?.obliterate({ force: true }).catch(() => undefined);
    await t?.close();
  });

  const runs = (name: string) =>
    t.prisma.jobRun.findMany({ where: { name }, orderBy: { queuedAt: 'desc' } });
  const finished = (id: string) =>
    until(`run ${id}`, async () => {
      const r = await t.prisma.jobRun.findUniqueOrThrow({ where: { id } });
      return r.status === 'SUCCEEDED' || r.status === 'FAILED' ? r : null;
    });

  // ============================================================================== schedules
  describe('the schedules', () => {
    it('every defined job is registered on the queue, in Africa/Lagos, with its own cron pattern', async () => {
      const schedulers = await queue.getJobSchedulers();
      expect(schedulers.map((s) => s.key).sort()).toEqual(SCHEDULES.map((s) => s.id).sort());
      for (const def of JOB_DEFINITIONS)
        expect(
          schedulers.find((s) => s.key === def.name),
          def.name,
        ).toMatchObject({
          pattern: def.pattern,
          tz: 'Africa/Lagos',
        });
      const at = (name: string) => schedulers.find((s) => s.key === name)!.pattern;
      expect([
        at('alerts-low-stock-scan'),
        at('alerts-expiry-scan'),
        at('purchasing-late-scan'),
      ]).toEqual(['0 6 * * *', '5 6 * * *', '15 6 * * *']);
      expect([at('purchasing-vendor-due-scan'), at('notifications-sms-balance')]).toEqual([
        '20 6 * * *',
        '0 8 * * *',
      ]);
    });

    it('a schedule that is no longer defined is removed when a worker starts', async () => {
      await queue.upsertJobScheduler(
        'retired-job',
        { pattern: '0 1 * * *', tz: 'Africa/Lagos' },
        { name: 'retired-job', data: {} },
      );
      expect((await queue.getJobSchedulers()).some((s) => s.key === 'retired-job')).toBe(true);
      const { WorkerModule } = await import('../../src/worker.module');
      const second = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
      try {
        expect((await queue.getJobSchedulers()).some((s) => s.key === 'retired-job')).toBe(false);
      } finally {
        await second.close();
      }
    }, 120_000);
  });

  // ============================================================================== who may see it
  describe('who can use it', () => {
    it('Admin only: every other role is refused', async () => {
      for (const [role, c] of [
        ['ops', ops],
        ['attendant', att],
      ] as const) {
        expect((await c.get('/jobs')).status, role).toBe(403);
        expect((await c.get('/jobs/alerts-expiry-scan/runs')).status, role).toBe(403);
        expect((await c.post('/jobs/alerts-expiry-scan/run')).status, role).toBe(403);
      }
      expect((await admin.get('/jobs')).status).toBe(200);
    });
  });

  // ============================================================================== the list
  describe('the list', () => {
    it('shows every job with what it does, when it runs, when it runs next, and whether it can be run by hand', async () => {
      const r = await admin.get('/jobs');
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.items.map((i: { name: string }) => i.name)).toEqual(
        JOB_DEFINITIONS.map((j) => j.name),
      );
      const low = r.body.items.find((i: { name: string }) => i.name === 'alerts-low-stock-scan');
      expect(low).toMatchObject({
        label: 'Low stock scan',
        when: 'Every morning at 06:00',
        pattern: '0 6 * * *',
        canRunNow: true,
        failuresLast7Days: 0,
      });
      expect(low.description).toMatch(/reorder level/);
      expect(new Date(low.nextRunAt).getTime()).toBeGreaterThan(Date.now());
      const flags = Object.fromEntries(
        r.body.items.map((i: { name: string; canRunNow: boolean }) => [i.name, i.canRunNow]),
      );
      expect([flags['alerts-dispatch'], flags['messages-sweep'], flags['integrity-check']]).toEqual(
        [false, false, true],
      );
    });
  });

  // ============================================================================== run now
  describe('run now', () => {
    it('queues the job, the worker runs it, and the history shows who asked, when, and what it did', async () => {
      const r = await admin.post('/jobs/purchasing-vendor-due-scan/run');
      expect(r.status, JSON.stringify(r.body)).toBe(202);
      expect(r.body).toMatchObject({
        name: 'purchasing-vendor-due-scan',
        trigger: 'MANUAL',
        status: 'QUEUED',
        triggeredById: adminId,
      });
      const done = await finished(r.body.id);
      expect(done.status).toBe('SUCCEEDED');
      expect(done.result).toMatchObject({
        markedOverdue: expect.any(Number),
        announced: expect.any(Number),
      });
      expect(done.startedAt).not.toBeNull();
      expect(done.finishedAt!.getTime()).toBeGreaterThanOrEqual(done.startedAt!.getTime());
      expect(
        await t.prisma.auditLog.count({
          where: { action: 'JOB_RUN_REQUESTED', entityId: 'purchasing-vendor-due-scan' },
        }),
      ).toBe(1);

      const list = (await admin.get('/jobs')).body.items.find(
        (i: { name: string }) => i.name === 'purchasing-vendor-due-scan',
      );
      expect(list.lastRun).toMatchObject({ id: r.body.id, status: 'SUCCEEDED', trigger: 'MANUAL' });
      const history = (await admin.get('/jobs/purchasing-vendor-due-scan/runs')).body;
      expect(history.total).toBe(1);
      expect(history.items[0].id).toBe(r.body.id);
    }, 90_000);

    it('a job that fails is recorded as failed with the reason, and counted on the list', async () => {
      vi.spyOn(worker.get(StockAlertsService), 'expiryScan').mockRejectedValueOnce(
        new Error('the batch table is locked'),
      );
      const r = await admin.post('/jobs/alerts-expiry-scan/run');
      expect(r.status).toBe(202);
      const done = await finished(r.body.id);
      expect(done.status).toBe('FAILED');
      expect(done.error).toBe('the batch table is locked');
      const item = (await admin.get('/jobs')).body.items.find(
        (i: { name: string }) => i.name === 'alerts-expiry-scan',
      );
      expect(item.failuresLast7Days).toBe(1);
      expect(item.lastRun.status).toBe('FAILED');
    }, 90_000);

    it('cannot be started again while it is still queued or running', async () => {
      const busy = await t.prisma.jobRun.create({
        data: {
          name: 'alerts-low-stock-scan',
          trigger: 'MANUAL',
          status: 'RUNNING',
          startedAt: new Date(),
          triggeredById: adminId,
        },
      });
      const r = await admin.post('/jobs/alerts-low-stock-scan/run');
      expect(r.status).toBe(409);
      expect(r.body.error.message).toMatch(/already running/);
      expect(await runs('alerts-low-stock-scan')).toHaveLength(1);
      // A run that has been "running" for over ten minutes is a crashed one; it must not block the job for ever.
      await t.prisma.jobRun.update({
        where: { id: busy.id },
        data: { queuedAt: new Date(Date.now() - 11 * 60_000) },
      });
      const again = await admin.post('/jobs/alerts-low-stock-scan/run');
      expect(again.status, JSON.stringify(again.body)).toBe(202);
      await finished(again.body.id);
    }, 90_000);

    it('refuses jobs that run by themselves, and jobs that do not exist', async () => {
      for (const name of ['alerts-dispatch', 'messages-sweep']) {
        const r = await admin.post(`/jobs/${name}/run`);
        expect(r.status, name).toBe(409);
      }
      expect((await admin.post('/jobs/no-such-job/run')).status).toBe(404);
      expect((await admin.get('/jobs/no-such-job/runs')).status).toBe(404);
      expect(
        await t.prisma.jobRun.count({
          where: { name: { in: ['alerts-dispatch', 'messages-sweep', 'no-such-job'] } },
        }),
      ).toBe(0);
    });

    it('the history pages, newest first', async () => {
      for (let i = 0; i < 3; i++)
        await t.prisma.jobRun.create({
          data: {
            name: 'approvals-expire',
            trigger: 'SCHEDULE',
            status: 'SUCCEEDED',
            queuedAt: new Date(Date.UTC(2026, 0, 1 + i)),
            startedAt: new Date(Date.UTC(2026, 0, 1 + i)),
            finishedAt: new Date(Date.UTC(2026, 0, 1 + i, 0, 0, 5)),
          },
        });
      const p1 = (await admin.get('/jobs/approvals-expire/runs').query({ pageSize: 2, page: 1 }))
        .body;
      const p2 = (await admin.get('/jobs/approvals-expire/runs').query({ pageSize: 2, page: 2 }))
        .body;
      expect([p1.total, p1.items.length, p2.items.length]).toEqual([3, 2, 1]);
      expect(new Date(p1.items[0].queuedAt).getTime()).toBeGreaterThan(
        new Date(p1.items[1].queuedAt).getTime(),
      );
    });
  });

  // ============================================================================== the processor
  describe('the processor records every run', () => {
    it('a scheduled run writes a SCHEDULE run with what it did', async () => {
      const loc = await locationId(t, 'LOC-CAT');
      const p = await mkProduct(t, { name: 'Processor low stock item' });
      await t.prisma.reorderSetting.create({
        data: { productId: p.id, locationId: loc, minLevel: '5' },
      });
      const out = (await processor.process({
        name: 'alerts-low-stock-scan',
        data: {},
      } as never)) as { fired: number };
      expect(out.fired).toBeGreaterThanOrEqual(1);
      const scheduled = (await runs('alerts-low-stock-scan')).find((r) => r.trigger === 'SCHEDULE');
      expect(scheduled).toMatchObject({ status: 'SUCCEEDED', triggeredById: null });
      expect(scheduled!.result).toMatchObject({
        fired: expect.any(Number),
        announced: { lowStock: expect.any(Number), expiry: expect.any(Number) },
      });
      // …and it told the Admin, in the same run.
      expect(
        await t.prisma.inAppNotification.count({
          where: { userId: adminId, type: 'alert.low_stock', entityId: p.id },
        }),
      ).toBe(1);
    }, 90_000);

    it('a scheduled run that fails is recorded as failed and the error is passed on to the queue', async () => {
      vi.spyOn(worker.get(StockAlertsService), 'lowStockScan').mockRejectedValueOnce(
        new Error('boom'),
      );
      const before = (await runs('alerts-low-stock-scan')).length;
      await expect(
        processor.process({ name: 'alerts-low-stock-scan', data: {} } as never),
      ).rejects.toThrow('boom');
      const all = await runs('alerts-low-stock-scan');
      expect(all).toHaveLength(before + 1);
      expect(all[0]).toMatchObject({ status: 'FAILED', error: 'boom', trigger: 'SCHEDULE' });
      expect(all[0]!.finishedAt).not.toBeNull();
    }, 90_000);

    it('the every-minute jobs record nothing when they work, and a failed run when they do not', async () => {
      const count = () =>
        t.prisma.jobRun.count({ where: { name: { in: ['messages-sweep', 'alerts-dispatch'] } } });
      const before = await count();
      await processor.process({ name: 'messages-sweep', data: {} } as never);
      await processor.process({ name: 'alerts-dispatch', data: {} } as never);
      expect(await count()).toBe(before);
      vi.spyOn(worker.get(NotificationsService), 'requeueStragglers').mockRejectedValueOnce(
        new Error('redis went away'),
      );
      await expect(
        processor.process({ name: 'messages-sweep', data: {} } as never),
      ).rejects.toThrow('redis went away');
      expect(await count()).toBe(before + 1);
      const failed = (await runs('messages-sweep'))[0]!;
      expect(failed).toMatchObject({
        status: 'FAILED',
        error: 'redis went away',
        trigger: 'SCHEDULE',
      });
      const item = (await admin.get('/jobs')).body.items.find(
        (i: { name: string }) => i.name === 'messages-sweep',
      );
      expect(item.failuresLast7Days).toBeGreaterThanOrEqual(1);
    });

    it('a job name nobody defined fails loudly and writes no run', async () => {
      const before = await t.prisma.jobRun.count();
      await expect(processor.process({ name: 'mystery', data: {} } as never)).rejects.toThrow(
        'Unknown alerts job: mystery',
      );
      expect(await t.prisma.jobRun.count()).toBe(before);
    });

    it('every defined job can actually run in the worker (nothing is registered that the processor cannot do)', async () => {
      for (const def of JOB_DEFINITIONS.filter((d) => d.name !== 'integrity-check')) {
        await expect(
          processor.process({ name: def.name, data: {} } as never),
          def.name,
        ).resolves.not.toBeUndefined();
      }
    }, 180_000);

    it('the database refuses a failed run with no error, and a run that finished before it started', async () => {
      await expect(
        t.prisma.jobRun.create({ data: { name: 'x', trigger: 'MANUAL', status: 'FAILED' } }),
      ).rejects.toThrow(/job_runs_failed_has_error/);
      await expect(
        t.prisma.jobRun.create({
          data: {
            name: 'x',
            trigger: 'MANUAL',
            status: 'SUCCEEDED',
            startedAt: new Date('2026-01-02T00:00:00Z'),
            finishedAt: new Date('2026-01-01T00:00:00Z'),
          },
        }),
      ).rejects.toThrow(/job_runs_finished_after_started/);
    });
  });
});
