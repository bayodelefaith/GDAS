import { Module } from '@nestjs/common';
import { AdvancesService } from './advances.service';
import { EmployeesService } from './employees.service';
import { PayrollController } from './payroll.controller';
import { PayrollRunsService } from './payroll-runs.service';
import { TaxRulesService } from './tax-rules.service';

@Module({
  controllers: [PayrollController],
  providers: [EmployeesService, TaxRulesService, PayrollRunsService, AdvancesService],
  exports: [EmployeesService, TaxRulesService, PayrollRunsService, AdvancesService],
})
export class PayrollModule {}
