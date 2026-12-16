import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { FinanceFiguresService } from '../finance/finance-figures.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { SettingsModule } from '../settings/settings.module';
import { KpiMeasuresService } from './kpi-measures.service';
import { KpiRulesService } from './kpi-rules.service';
import { KpiService } from './kpi.service';

/** The KPI services without routes, so the worker can run the daily scorecard job (D43). */
@Module({
  imports: [AuditModule, SettingsModule, NotificationsModule],
  providers: [KpiService, KpiRulesService, KpiMeasuresService, FinanceFiguresService],
  exports: [KpiService, KpiRulesService],
})
export class KpiCoreModule {}
