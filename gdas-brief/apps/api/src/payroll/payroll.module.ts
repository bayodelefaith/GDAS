import { Module } from '@nestjs/common';
import { AdvancesService } from './advances.service';
import { EmployeesService } from './employees.service';
import { PayrollController } from './payroll.controller';
import { PayrollJobsService } from './payroll-jobs.service';
import { PayrollRunsService } from './payroll-runs.service';
import { PayslipsService } from './payslips.service';
import { TaxRulesService } from './tax-rules.service';

@Module({
  controllers: [PayrollController],
  providers: [
    EmployeesService,
    TaxRulesService,
    PayrollRunsService,
    AdvancesService,
    PayslipsService,
    PayrollJobsService,
  ],
  exports: [
    EmployeesService,
    TaxRulesService,
    PayrollRunsService,
    AdvancesService,
    PayslipsService,
    PayrollJobsService,
  ],
})
export class PayrollModule {}
