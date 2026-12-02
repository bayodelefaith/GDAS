import { Module } from '@nestjs/common';
import { ExpensesController } from './expenses.controller';
import { ExpensesService } from './expenses.service';
import { FinanceController } from './finance.controller';
import { FinanceFiguresService } from './finance-figures.service';
import { RecurringExpensesService } from './recurring-expenses.service';

@Module({
  controllers: [ExpensesController, FinanceController],
  providers: [ExpensesService, FinanceFiguresService, RecurringExpensesService],
  exports: [ExpensesService, FinanceFiguresService, RecurringExpensesService],
})
export class FinanceModule {}
