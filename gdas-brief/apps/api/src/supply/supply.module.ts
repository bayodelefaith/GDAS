import { Module } from '@nestjs/common';
import { SupplyController } from './supply.controller';
import { SupplyDigestService } from './supply-digest.service';
import { SupplyFinanceService } from './supply-finance.service';
import { SupplyLogisticsService } from './supply-logistics.service';
import { SupplyOrdersService } from './supply-orders.service';
import { SupplySourcesService } from './supply-sources.service';

@Module({
  controllers: [SupplyController],
  providers: [
    SupplySourcesService,
    SupplyOrdersService,
    SupplyLogisticsService,
    SupplyFinanceService,
    SupplyDigestService,
  ],
  exports: [
    SupplySourcesService,
    SupplyOrdersService,
    SupplyLogisticsService,
    SupplyFinanceService,
    SupplyDigestService,
  ],
})
export class SupplyModule {}
