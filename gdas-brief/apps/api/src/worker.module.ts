import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { loggerParams } from './common/logging';
import { AppConfigModule, APP_ENV } from './config/app-config.module';
import type { Env } from './config/env';
import { ApprovalExpiryService } from './approvals/approval-expiry.service';
import { AuditModule } from './audit/audit.module';
import { CustomersModule } from './customers/customers.module';
import { IntegrityService } from './inventory/integrity.service';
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
    NotificationsModule,
    // What the PDF processor needs: Redis and file storage (via FilesModule), receivables for statements.
    RedisModule,
    FilesModule,
    ReceivablesModule,
    CustomersModule, // the credit job pauses customers
    PdfModule,
  ],
  providers: [
    SampleProcessor,
    JobsProcessor,
    PdfProcessor,
    EmailProcessor,
    SmsProcessor,
    IntegrityService,
    ApprovalExpiryService,
  ],
})
export class WorkerModule {}
