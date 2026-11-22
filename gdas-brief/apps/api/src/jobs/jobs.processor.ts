import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { QueueName } from '@gdas/shared';
import type { Job, Queue } from 'bullmq';
import { ApprovalExpiryService } from '../approvals/approval-expiry.service';
import { IntegrityService } from '../inventory/integrity.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreditJobsService } from '../receivables/credit-jobs.service';
import { backoffStrategy } from '../queues/backoff';

/** Approvals that nobody decided for this long are marked expired (docs/03 section 3). */
const APPROVAL_EXPIRY_DAYS = 14;

export const SCHEDULES = [
  // 02:00 Africa/Lagos every night, when the stores are shut.
  { id: 'integrity-check', name: 'integrity-check', pattern: '0 2 * * *' },
  { id: 'approvals-expire', name: 'approvals-expire', pattern: '30 2 * * *' },
  // 06:10 every morning (docs/modules/notifications §4): mark overdue, pause credit that is too late, draft the reminders.
  { id: 'receivables-overdue-scan', name: 'receivables-overdue-scan', pattern: '10 6 * * *' },
  // Every minute: queue any email or SMS whose job was lost (docs/modules/notifications §6: nothing is silently dropped).
  { id: 'messages-sweep', name: 'messages-sweep', pattern: '* * * * *' },
] as const;

/**
 * Housekeeping jobs on the alerts queue. Registered once by whichever worker starts first; `upsertJobScheduler` is
 * idempotent, so restarting or running two workers never duplicates a schedule.
 */
@Processor(QueueName.ALERTS, { settings: { backoffStrategy } })
export class JobsProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(JobsProcessor.name);

  constructor(
    @InjectQueue(QueueName.ALERTS) private readonly queue: Queue,
    private readonly integrity: IntegrityService,
    private readonly approvals: ApprovalExpiryService,
    private readonly notifications: NotificationsService,
    private readonly creditJobs: CreditJobsService,
  ) {
    super();
  }

  async onApplicationBootstrap(): Promise<void> {
    for (const s of SCHEDULES) {
      await this.queue.upsertJobScheduler(
        s.id,
        { pattern: s.pattern, tz: 'Africa/Lagos' },
        { name: s.name, data: {} },
      );
    }
  }

  async process(job: Job): Promise<unknown> {
    switch (job.name) {
      case 'integrity-check': {
        const report = await this.integrity.runAndReport('SCHEDULE');
        return { issues: report.issues.length, checked: report.checked };
      }
      case 'approvals-expire':
        return { expired: await this.approvals.expireOlderThan(APPROVAL_EXPIRY_DAYS) };
      case 'messages-sweep':
        return { requeued: await this.notifications.requeueStragglers() };
      case 'receivables-overdue-scan': {
        const r = await this.creditJobs.overdueScan();
        return {
          markedOverdue: r.markedOverdue,
          paused: r.paused.length,
          reminders: r.draft.items,
        };
      }
      default:
        throw new Error(`Unknown alerts job: ${job.name}`);
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, err: Error): void {
    this.logger.warn(
      { jobId: job?.id, name: job?.name, attemptsMade: job?.attemptsMade, err: err.message },
      'Job failed',
    );
  }
}
