import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { FieldFilterInterceptor } from './common/field-filter';
import { OfflineModule } from './offline/offline.module';
import { OfflineEntryInterceptor } from './offline/offline-entry.interceptor';
import { LoggerModule } from 'nestjs-pino';
import { loggerParams } from './common/logging';
import { AppConfigModule, APP_ENV } from './config/app-config.module';
import type { Env } from './config/env';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { NotificationsModule } from './notifications/notifications.module';
import { UsersModule } from './users/users.module';
import { ApprovalsModule } from './approvals/approvals.module';
import { FilesModule } from './files/files.module';
import { CatalogueModule } from './catalogue/catalogue.module';
import { InventoryModule } from './inventory/inventory.module';
import { ImportsModule } from './imports/imports.module';
import { CustomersModule } from './customers/customers.module';
import { PurchasingModule } from './purchasing/purchasing.module';
import { AdvisoryModule } from './advisory/advisory.module';
import { FarmsModule } from './farms/farms.module';
import { ClosedPeriodModule } from './finance/closed-period.module';
import { FinanceModule } from './finance/finance.module';
import { PayrollModule } from './payroll/payroll.module';
import { PiggeryModule } from './piggery/piggery.module';
import { KpiModule } from './kpi/kpi.module';
import { SupplyModule } from './supply/supply.module';
import { ReceivablesModule } from './receivables/receivables.module';
import { SalesModule } from './sales/sales.module';
import { PdfModule } from './pdf/pdf.module';
import { DashboardsModule } from './dashboards/dashboards.module';
import { ReportsModule } from './reports/reports.module';
import { RedisModule } from './redis/redis.module';
import { SettingsModule } from './settings/settings.module';
import { HealthModule } from './modules/health/health.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { SecurityModule } from './modules/security/security.module';
import { PrismaModule } from './prisma/prisma.module';
import { QueuesModule } from './queues/queues.module';
import { SystemModule } from './system/system.module';
import { SearchModule } from './search/search.module';

@Module({
  providers: [
    // Outermost first: an entry sent from a phone is recorded around everything else, including the money filter.
    { provide: APP_INTERCEPTOR, useExisting: OfflineEntryInterceptor },
    { provide: APP_INTERCEPTOR, useClass: FieldFilterInterceptor },
  ],
  imports: [
    AppConfigModule,
    LoggerModule.forRootAsync({
      inject: [APP_ENV],
      useFactory: (env: Env) => loggerParams(env),
    }),
    PrismaModule,
    RedisModule,
    AuditModule,
    ClosedPeriodModule,
    SettingsModule,
    NotificationsModule,
    AuthModule,
    UsersModule,
    ApprovalsModule,
    FilesModule,
    CatalogueModule,
    InventoryModule,
    ReceivablesModule,
    PurchasingModule,
    AdvisoryModule,
    FarmsModule,
    FinanceModule,
    PayrollModule,
    PiggeryModule,
    KpiModule, // D43 staff KPI scorecards
    SupplyModule,
    CustomersModule,
    SalesModule,
    PdfModule,
    ImportsModule,
    DashboardsModule,
    ReportsModule,
    QueuesModule,
    SecurityModule,
    HealthModule,
    JobsModule,
    SystemModule,
    SearchModule,
    OfflineModule,
  ],
})
export class AppModule {}
