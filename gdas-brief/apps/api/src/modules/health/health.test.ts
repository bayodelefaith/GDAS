import type { Queue } from 'bullmq';
import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';

function build(opts: { db?: boolean; redis?: boolean; waiting?: number } = {}) {
  const { db = true, redis = true, waiting = 0 } = opts;
  const prisma = {
    $queryRaw: vi.fn(() =>
      db ? Promise.resolve([{ '?column?': 1 }]) : Promise.reject(new Error('db down')),
    ),
  } as unknown as PrismaService;
  const queue = {
    isPaused: vi.fn(() =>
      redis ? Promise.resolve(false) : Promise.reject(new Error('redis down')),
    ),
    getJobCounts: vi.fn(() =>
      redis ? Promise.resolve({ waiting }) : Promise.reject(new Error('redis down')),
    ),
  } as unknown as Queue;
  return new HealthService(prisma, queue);
}

describe('HealthService', () => {
  it('reports ok when db, redis and queues are healthy', async () => {
    const result = await build().check();
    expect(result.status).toBe('ok');
    expect(result.checks).toEqual({ db: 'up', redis: 'up', queues: { status: 'up', waiting: 0 } });
  });

  it('reports degraded when the database is down', async () => {
    const result = await build({ db: false }).check();
    expect(result.status).toBe('degraded');
    expect(result.checks.db).toBe('down');
    expect(result.checks.redis).toBe('up');
  });

  it('reports degraded when redis is down', async () => {
    const result = await build({ redis: false }).check();
    expect(result.status).toBe('degraded');
    expect(result.checks.redis).toBe('down');
    expect(result.checks.queues.status).toBe('down');
  });

  it('reports degraded when queue lag is high', async () => {
    const result = await build({ waiting: 5_000 }).check();
    expect(result.status).toBe('degraded');
    expect(result.checks.queues).toEqual({ status: 'down', waiting: 5_000 });
  });
});

const fromOutside = { socket: { remoteAddress: '10.0.0.7' }, headers: {} } as unknown as Request;
const onTheMachine = { socket: { remoteAddress: '127.0.0.1' }, headers: {} } as unknown as Request;

describe('HealthController', () => {
  it('answers 503 when degraded so uptime monitors alert', async () => {
    const controller = new HealthController(build({ db: false }));
    const status = vi.fn();
    const body = await controller.get(fromOutside, { status } as unknown as Response);
    expect(status).toHaveBeenCalledWith(503);
    expect(body.status).toBe('degraded');
  });

  it('keeps 200 when ok', async () => {
    const controller = new HealthController(build());
    const status = vi.fn();
    await controller.get(fromOutside, { status } as unknown as Response);
    expect(status).not.toHaveBeenCalled();
  });

  it('tells the outside world only ok or degraded, and the machine itself the details', async () => {
    const controller = new HealthController(build());
    const res = { status: vi.fn() } as unknown as Response;
    expect(Object.keys(await controller.get(fromOutside, res)).sort()).toEqual(['status', 'time']);
    expect(await controller.get(onTheMachine, res)).toHaveProperty('checks');
  });
});
