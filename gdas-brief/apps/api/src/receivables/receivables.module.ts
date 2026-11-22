import { Global, Module } from '@nestjs/common';
import { CreditJobsService } from './credit-jobs.service';
import { ReceivablesController } from './receivables.controller';
import { ReceivablesService } from './receivables.service';
import { RemindersController } from './reminders.controller';
import { RemindersService } from './reminders.service';

@Global()
@Module({
  controllers: [ReceivablesController, RemindersController],
  providers: [ReceivablesService, RemindersService, CreditJobsService],
  exports: [ReceivablesService, RemindersService, CreditJobsService],
})
export class ReceivablesModule {}
