import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, Optional } from '@nestjs/common';
import { QueueName } from '@gdas/shared';
import type { Job } from 'bullmq';
import { BackupsService } from '../system/backups.service';
import { SystemExportService } from '../system/system-export.service';
import { SystemOperationsService } from '../system/system-operations.service';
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

  constructor(
    @Optional() private readonly backups?: BackupsService,
    @Optional() private readonly systemOps?: SystemOperationsService,
    @Optional() private readonly exports?: SystemExportService,
  ) {
    super();
  }

  async process(job: Job<{ note?: string }>): Promise<PingResult | Record<string, number>> {
    // A restore point or download asked for on the Backups screen starts at once here; the per-minute job is the safety net.
    if (job.name === 'system-work' && this.backups && this.systemOps)
      return {
        backups: await this.backups.runPending(),
        operations: await this.systemOps.runDue(),
        exports: (await this.exports?.runPending()) ?? 0,
      };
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
