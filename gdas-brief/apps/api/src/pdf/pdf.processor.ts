import { Processor, WorkerHost } from '@nestjs/bullmq';
import { QueueName } from '@gdas/shared';
import type { Job } from 'bullmq';
import { backoffStrategy } from '../queues/backoff';
import { PdfService } from './pdf.service';

/**
 * Renders queued documents to PDF in the worker (docs/02 §5). Two at a time: each one holds a Chromium page, which is
 * the heaviest thing the worker does. A failed job is retried with the standard backoff by BullMQ.
 */
@Processor(QueueName.PDF, { concurrency: 2, settings: { backoffStrategy } })
export class PdfProcessor extends WorkerHost {
  constructor(private readonly pdf: PdfService) {
    super();
  }

  async process(job: Job<{ documentId: string }>): Promise<void> {
    await this.pdf.generate(job.data.documentId);
  }
}
