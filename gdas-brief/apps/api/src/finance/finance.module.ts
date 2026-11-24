import { Module } from '@nestjs/common';
import { ClosedPeriodService } from './closed-period.service';
import { ExpensesController } from './expenses.controller';
import { ExpensesService } from './expenses.service';
import { FinanceController } from './finance.controller';
import { FinanceFiguresService } from './finance-figures.service';
import { RecurringExpensesService } from './recurring-expenses.service';

@Module({
  controllers: [ExpensesController, FinanceController],
  providers: [
    ExpensesService,
    FinanceFiguresService,
    RecurringExpensesService,
    ClosedPeriodService,
  ],
  exports: [ExpensesService, FinanceFiguresService, RecurringExpensesService, ClosedPeriodService],
})
export class FinanceModule {}
