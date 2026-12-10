import { Global, Module } from '@nestjs/common';
import { AutoExpensesService } from './auto-expenses.service';
import { ClosedPeriodService } from './closed-period.service';
import { SettingsModule } from '../settings/settings.module';

/**
 * The closed-month check is used by every module that writes a dated document (sales, stock, farms, supply, payroll,
 * receivables), so it is global rather than reached through the finance module. So is the writer of the
 * expenses the system books by itself (stock losses, bad debt, price variances, cash shortages).
 */
@Global()
@Module({
  imports: [SettingsModule],
  providers: [ClosedPeriodService, AutoExpensesService],
  exports: [ClosedPeriodService, AutoExpensesService],
})
export class ClosedPeriodModule {}
