import { Global, Module } from '@nestjs/common';
import { FarmsModule } from '../farms/farms.module';
import { FinanceModule } from '../finance/finance.module';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { SummariesController } from './summaries.controller';
import { SummaryBuilderService } from './summary-builder.service';
import { SummaryDeliveryService } from './summary-delivery.service';

@Global()
@Module({
  imports: [FarmsModule, FinanceModule],
  controllers: [ReportsController, SummariesController],
  providers: [ReportsService, SummaryBuilderService, SummaryDeliveryService],
  exports: [ReportsService, SummaryBuilderService, SummaryDeliveryService],
})
export class ReportsModule {}
