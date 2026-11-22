import { Processor, WorkerHost } from '@nestjs/bullmq';
import { QueueName } from '@gdas/shared';
import { DelayedError, type Job } from 'bullmq';
import { backoffStrategy } from '../queues/backoff';
import { MessageDeliveryService } from './message-delivery.service';

type DeliveryJob = Job<{ messageId: string }>;

/**
 * Runs one delivery. A message that has to wait (quiet hours, the hourly SMS limit, a scheduled time) is moved back to
 * the delayed set and the job ends with DelayedError, which is how BullMQ expects a job to say "not yet".
 */
async function run(
  delivery: MessageDeliveryService,
  job: DeliveryJob,
  token: string | undefined,
): Promise<string> {
  const out = await delivery.deliver(job.data.messageId);
  if (out.kind === 'DEFERRED') {
    await job.moveToDelayed(out.until.getTime(), token);
    throw new DelayedError();
  }
  return out.kind;
}

@Processor(QueueName.EMAIL, { concurrency: 5, settings: { backoffStrategy } })
export class EmailProcessor extends WorkerHost {
  constructor(private readonly delivery: MessageDeliveryService) {
    super();
  }
  process(job: DeliveryJob, token?: string): Promise<string> {
    return run(this.delivery, job, token);
  }
}

@Processor(QueueName.SMS, { concurrency: 2, settings: { backoffStrategy } })
export class SmsProcessor extends WorkerHost {
  constructor(private readonly delivery: MessageDeliveryService) {
    super();
  }
  process(job: DeliveryJob, token?: string): Promise<string> {
    return run(this.delivery, job, token);
  }
}
