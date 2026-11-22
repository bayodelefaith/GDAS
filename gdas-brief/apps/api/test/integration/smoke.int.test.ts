import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { INestApplicationContext } from '@nestjs/common';
import { Queue, QueueEvents } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { QueueName, type HealthResponse } from '@gdas/shared';
import { redisConnectionFromUrl } from '../../src/queues/redis-connection';
import { startTestApp, type TestApp } from '../helpers/harness';

/**
 * Phase 0 integration smoke test: the real API and worker modules against real Postgres and Redis
 * (Testcontainers). Requires a running Docker daemon.
 */
describe('Phase 0 smoke (real Postgres + Redis)', () => {
  let t: TestApp;
  let api: NestExpressApplication;
  let worker: INestApplicationContext;

  beforeAll(async () => {
    t = await startTestApp();
    api = t.app;
    // Imported after process.env is set by the harness: modules read configuration when created.
    const { WorkerModule } = await import('../../src/worker.module');
    worker = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
  });

  afterAll(async () => {
    await worker?.close();
    await t?.close();
  });

  it('GET /api/v1/health reports db, redis and queues up', async () => {
    const res = await request(api.getHttpServer()).get('/api/v1/health');
    expect(res.status).toBe(200);
    const body = res.body as HealthResponse;
    expect(body.status).toBe('ok');
    expect(body.checks).toMatchObject({ db: 'up', redis: 'up', queues: { status: 'up' } });
  });

  it('GET /api/v1/jobs/status is closed to anonymous callers (ADMIN only)', async () => {
    const res = await request(api.getHttpServer()).get('/api/v1/jobs/status');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('the worker processes a sample job end to end', async () => {
    const connection = redisConnectionFromUrl(t.redisUrl);
    const queue = new Queue(QueueName.SYSTEM, { connection, prefix: 'gdas' });
    const events = new QueueEvents(QueueName.SYSTEM, { connection, prefix: 'gdas' });
    try {
      await events.waitUntilReady();
      const job = await queue.add('ping', { note: 'smoke' }, { jobId: 'smoke-1' });
      const result = (await job.waitUntilFinished(events, 15_000)) as { pong: boolean };
      expect(result.pong).toBe(true);
    } finally {
      await events.close();
      await queue.close();
    }
  });
});
