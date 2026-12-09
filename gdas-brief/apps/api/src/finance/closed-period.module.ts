import { Global, Module } from '@nestjs/common';
import { ClosedPeriodService } from './closed-period.service';

/**
 * The closed-month check is used by every module that writes a dated document (sales, stock, farms, supply, payroll,
 * receivables), so it is global rather than reached through the finance module.
 */
@Global()
@Module({
  providers: [ClosedPeriodService],
  exports: [ClosedPeriodService],
})
export class ClosedPeriodModule {}
