import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { QueueName } from '@gdas/shared';
import type { Job } from 'bullmq';
import { backoffStrategy } from './backoff';

export interface PingResult {
  pong: true;
  at: string;
}

/**
 * Phase 0 sample processor proving the worker, Redis and retry/backoff wiring.
 * Real processors follow the same shape: idempotent (use a job key), custom backoff, and on final failure
 * mark the related record FAILED and raise an Admin in-app alert (added with the notifications module).
 */
@Processor(QueueName.SYSTEM, { settings: { backoffStrategy } })
export class SampleProcessor extends WorkerHost {
  private readonly logger = new Logger(SampleProcessor.name);

  async process(job: Job<{ note?: string }>): Promise<PingResult> {
    if (job.name !== 'ping') throw new Error(`Unknown system job: ${job.name}`);
    return { pong: true, at: new Date().toISOString() };
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.logger.warn(
      { jobId: job?.id, attemptsMade: job?.attemptsMade, err: err.message },
      'Job failed',
    );
  }
}
