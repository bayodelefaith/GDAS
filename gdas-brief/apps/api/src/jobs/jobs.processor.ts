import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { QueueName } from '@gdas/shared';
import type { Job, Queue } from 'bullmq';
import { FollowUpsService } from '../advisory/follow-ups.service';
import { FarmDigestService } from '../farms/farm-digest.service';
import { UnpricedFarmSalesService } from '../farms/unpriced-sales.service';
import { UnusedInputsService } from '../farms/unused-inputs.service';
import { RecurringExpensesService } from '../finance/recurring-expenses.service';
import { PayrollJobsService } from '../payroll/payroll-jobs.service';
import { SummaryDeliveryService } from '../reports/summary-delivery.service';
import { SupplyDigestService } from '../supply/supply-digest.service';
import { ApprovalExpiryService } from '../approvals/approval-expiry.service';
import { IntegrityService } from '../inventory/integrity.service';
import { StockAlertsService } from '../inventory/stock-alerts.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SmsBalanceService } from '../notifications/sms-balance.service';
import { PurchasingAlertsService } from '../purchasing/purchasing-alerts.service';
import { CreditJobsService } from '../receivables/credit-jobs.service';
import { BackupsService } from '../system/backups.service';
import { SystemExportService } from '../system/system-export.service';
import { SystemOperationsService } from '../system/system-operations.service';
import { backoffStrategy } from '../queues/backoff';
import { JOB_DEFINITIONS, jobDefinition } from './job-definitions';
import { KpiService } from '../kpi/kpi.service';
import { JobRunsService } from './job-runs.service';

/** Approvals that nobody decided for this long are marked expired (docs/03 section 3). */
const APPROVAL_EXPIRY_DAYS = 14;

/** The schedules the worker registers, one per job definition (see `job-definitions.ts` for what each does). */
export const SCHEDULES = JOB_DEFINITIONS.map((d) => ({
  id: d.name,
  name: d.name,
  pattern: d.pattern,
}));

/**
 * Scheduled jobs on the alerts queue. Registered once by whichever worker starts first; `upsertJobScheduler` is
 * idempotent, so restarting or running two workers never duplicates a schedule. Every run is written to the run history
 * (`JobRun`) for the Jobs screen, except that the per-minute jobs write a row only when they fail.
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
    private readonly stockAlerts: StockAlertsService,
    private readonly purchasingAlerts: PurchasingAlertsService,
    private readonly smsBalance: SmsBalanceService,
    private readonly followUps: FollowUpsService,
    private readonly farmDigest: FarmDigestService,
    private readonly unpricedFarmSales: UnpricedFarmSalesService,
    private readonly unusedInputs: UnusedInputsService,
    private readonly supplyDigest: SupplyDigestService,
    private readonly recurring: RecurringExpensesService,
    private readonly payrollJobs: PayrollJobsService,
    private readonly summaries: SummaryDeliveryService,
    private readonly runs: JobRunsService,
    private readonly backups: BackupsService,
    private readonly systemOps: SystemOperationsService,
    private readonly systemExports: SystemExportService,
    private readonly kpi: KpiService,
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
    // A schedule that no longer exists (a job that was renamed or removed) must not keep firing.
    const wanted = new Set(SCHEDULES.map((s) => s.id));
    for (const old of await this.queue.getJobSchedulers()) {
      if (old.key && !wanted.has(old.key)) await this.queue.removeJobScheduler(old.key);
    }
  }

  async process(job: Job): Promise<unknown> {
    const def = jobDefinition(job.name);
    // A job name with no definition is a bug: fail loudly rather than run something that the Jobs screen cannot show.
    if (!def) throw new Error(`Unknown alerts job: ${job.name}`);
    const runId = def.recordSuccess
      ? await this.runs.start(job.name, (job.data as { runId?: string } | undefined)?.runId)
      : null;
    try {
      const result = await this.run(job.name);
      if (runId) await this.runs.succeed(runId, result);
      return result;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (runId) await this.runs.fail(runId, message);
      else await this.runs.recordFailure(job.name, message);
      throw e;
    }
  }

  private async run(name: string): Promise<unknown> {
    switch (name) {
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
      case 'alerts-low-stock-scan': {
        const scan = await this.stockAlerts.lowStockScan();
        return { ...scan, announced: await this.stockAlerts.dispatchPending() };
      }
      case 'alerts-expiry-scan': {
        const scan = await this.stockAlerts.expiryScan();
        return { ...scan, announced: await this.stockAlerts.dispatchPending() };
      }
      case 'alerts-dispatch':
        return this.stockAlerts.dispatchPending();
      case 'purchasing-late-scan':
        return this.purchasingAlerts.lateScan();
      case 'purchasing-vendor-due-scan':
        return this.purchasingAlerts.vendorDueScan();
      case 'advisory-follow-up-scan':
        return this.followUps.dueScan();
      case 'farms-task-digest':
        return this.farmDigest.run();
      case 'farms-unpriced-sales':
        return this.unpricedFarmSales.run();
      case 'farms-unused-inputs':
        return this.unusedInputs.runWeekly();
      case 'supply-digest':
        return this.supplyDigest.run();
      case 'finance-recurring-expenses':
        return this.recurring.generateDue();
      case 'payroll-unpaid-scan':
        return this.payrollJobs.unpaidApprovedScan();
      case 'payroll-attendance-reminder':
        return this.payrollJobs.attendanceReminder();
      case 'reports-weekly-summary':
        return this.summaries.runWeekly();
      case 'reports-month-end-pack':
        return this.summaries.runMonthEnd();
      case 'kpi-scorecards':
        return this.kpi.runScheduled();
      case 'reports-end-of-day':
        return this.summaries.endOfDay();
      case 'notifications-sms-balance':
        return this.smsBalance.check();
      case 'system-backup-nightly': {
        const point = await this.backups.makeNow('NIGHTLY', null, 'Nightly');
        if (point.status !== 'READY') throw new Error(point.error ?? 'The restore point failed.');
        return {
          backupId: point.id,
          rows: point.rowCount,
          removed: await this.backups.pruneNightly(),
        };
      }
      case 'system-work':
        return {
          backups: await this.backups.runPending(),
          operations: await this.systemOps.runDue(),
          exports: await this.systemExports.runPending(),
        };
      default:
        throw new Error(`Unknown alerts job: ${name}`);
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
