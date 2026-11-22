import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { QueueName, type HealthResponse } from '@gdas/shared';
import type { Queue } from 'bullmq';
import { PrismaService } from '../../prisma/prisma.service';

const CHECK_TIMEOUT_MS = 2_000;
/** Queue lag alarm: more jobs than this waiting counts as degraded. */
const MAX_WAITING_JOBS = 1_000;

function withTimeout<T>(promise: Promise<T>, ms = CHECK_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

@Injectable()
export class HealthService {
  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(QueueName.SYSTEM) private readonly systemQueue: Queue,
  ) {}

  async check(): Promise<HealthResponse> {
    const [db, redis, queues] = await Promise.all([
      this.checkDb(),
      this.checkRedis(),
      this.checkQueues(),
    ]);
    const ok = db === 'up' && redis === 'up' && queues.status === 'up';
    return {
      status: ok ? 'ok' : 'degraded',
      checks: { db, redis, queues },
      time: new Date().toISOString(),
    };
  }

  private async checkDb(): Promise<'up' | 'down'> {
    try {
      await withTimeout(this.prisma.$queryRaw`SELECT 1`);
      return 'up';
    } catch {
      return 'down';
    }
  }

  private async checkRedis(): Promise<'up' | 'down'> {
    try {
      // Any round-trip to Redis through the queue proves connectivity (BullMQ hides the raw client).
      await withTimeout(this.systemQueue.isPaused());
      return 'up';
    } catch {
      return 'down';
    }
  }

  private async checkQueues(): Promise<HealthResponse['checks']['queues']> {
    try {
      const counts = await withTimeout(this.systemQueue.getJobCounts('waiting'));
      const waiting = counts.waiting ?? 0;
      return { status: waiting > MAX_WAITING_JOBS ? 'down' : 'up', waiting };
    } catch {
      return { status: 'down', waiting: 0 };
    }
  }
}
