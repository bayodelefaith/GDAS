import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { QUEUE_NAMES } from '@gdas/shared';
import { APP_ENV } from '../config/app-config.module';
import type { Env } from '../config/env';
import { MAX_ATTEMPTS } from './backoff';
import { redisConnectionFromUrl } from './redis-connection';

/**
 * Registers every queue from docs/02 §5 plus `system`. Imported by both the API (producers, health)
 * and the worker (consumers). Processors live in the worker module only.
 */
@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [APP_ENV],
      useFactory: (env: Env) => ({
        connection: redisConnectionFromUrl(env.REDIS_URL),
        prefix: 'gdas',
        defaultJobOptions: {
          attempts: MAX_ATTEMPTS,
          backoff: { type: 'custom' },
          removeOnComplete: { age: 24 * 3600, count: 1000 },
          removeOnFail: { age: 14 * 24 * 3600 },
        },
      }),
    }),
    BullModule.registerQueue(...QUEUE_NAMES.map((name) => ({ name }))),
  ],
  exports: [BullModule],
})
export class QueuesModule {}
