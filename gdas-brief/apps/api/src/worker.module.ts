import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { loggerParams } from './common/logging';
import { AppConfigModule, APP_ENV } from './config/app-config.module';
import type { Env } from './config/env';
import { ApprovalExpiryService } from './approvals/approval-expiry.service';
import { AuditModule } from './audit/audit.module';
import { CustomersModule } from './customers/customers.module';
import { AlertStateService } from './inventory/alert-state.service';
import { IntegrityService } from './inventory/integrity.service';
import { StockAlertsService } from './inventory/stock-alerts.service';
import { PayablesService } from './purchasing/payables.service';
import { FollowUpsService } from './advisory/follow-ups.service';
import { FarmDigestService } from './farms/farm-digest.service';
import { UnpricedFarmSalesService } from './farms/unpriced-sales.service';
import { UnusedInputsService } from './farms/unused-inputs.service';
import { SupplyDigestService } from './supply/supply-digest.service';
import { PurchasingAlertsService } from './purchasing/purchasing-alerts.service';
import { ClosedPeriodModule } from './finance/closed-period.module';
import { FinanceFiguresService } from './finance/finance-figures.service';
import { SummaryBuilderService } from './reports/summary-builder.service';
import { ReportsService } from './reports/reports.service';
import { CycleCostService } from './farms/cycle-cost.service';
import { SummaryDeliveryService } from './reports/summary-delivery.service';
import { RecurringExpensesService } from './finance/recurring-expenses.service';
import { PayrollJobsService } from './payroll/payroll-jobs.service';
import { JobRunsService } from './jobs/job-runs.service';
import { JobsProcessor } from './jobs/jobs.processor';
import { NotificationsModule } from './notifications/notifications.module';
import { EmailProcessor, SmsProcessor } from './notifications/notifications.processors';
import { SettingsModule } from './settings/settings.module';
import { PrismaModule } from './prisma/prisma.module';
import { QueuesModule } from './queues/queues.module';
import { SampleProcessor } from './queues/sample.processor';
import { FilesModule } from './files/files.module';
import { PdfModule } from './pdf/pdf.module';
import { PdfProcessor } from './pdf/pdf.processor';
import { RedisModule } from './redis/redis.module';
import { ReceivablesModule } from './receivables/receivables.module';
import { SystemCoreModule } from './system/system-core.module';
import { KpiCoreModule } from './kpi/kpi-core.module';

/** The worker process: BullMQ processors and schedules. No HTTP server. */
@Module({
  imports: [
    AppConfigModule,
    LoggerModule.forRootAsync({
      inject: [APP_ENV],
      useFactory: (env: Env) => loggerParams(env),
    }),
    PrismaModule,
    QueuesModule,
    AuditModule,
    SettingsModule,
    ClosedPeriodModule, // the closed-month check and the automatic expenses
    NotificationsModule,
    KpiCoreModule, // the daily scorecard job (D43)
    // What the PDF processor needs: Redis and file storage (via FilesModule), receivables for statements.
    RedisModule,
    FilesModule,
    ReceivablesModule,
    CustomersModule, // the credit job pauses customers
    PdfModule,
    SystemCoreModule,
  ],
  providers: [
    SampleProcessor,
    JobsProcessor,
    PdfProcessor,
    EmailProcessor,
    SmsProcessor,
    IntegrityService,
    ApprovalExpiryService,
    AlertStateService,
    StockAlertsService,
    PayablesService,
    PurchasingAlertsService,
    FollowUpsService,
    FarmDigestService,
    UnpricedFarmSalesService,
    UnusedInputsService,
    SupplyDigestService,
    FinanceFiguresService,
    SummaryBuilderService,
    // Reports as PDFs: the worker runs the report as the person who asked.
    ReportsService,
    CycleCostService,
    SummaryDeliveryService,
    RecurringExpensesService,
    PayrollJobsService,
    JobRunsService,
  ],
})
export class WorkerModule {}
