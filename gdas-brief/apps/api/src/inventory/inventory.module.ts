import { Global, Module } from '@nestjs/common';
import { AlertStateService } from './alert-state.service';
import { InventoryService } from './inventory.service';
import { TransfersController } from './transfers.controller';
import { TransfersService } from './transfers.service';
import { AdjustmentsController, CountsController } from './counts.controller';
import { AdjustmentsService } from './adjustments.service';
import { CountsService } from './counts.service';
import { IntegrityService } from './integrity.service';
import { PiggeryIssuesController } from './piggery-issues.controller';
import { PiggeryIssuesService } from './piggery-issues.service';
import { RequisitionsController } from './requisitions.controller';
import { RequisitionsService } from './requisitions.service';
import { ReferralsController } from './referrals.controller';
import { ReferralsService } from './referrals.service';
import { StockController } from './stock.controller';
import { StockService } from './stock.service';

@Global()
@Module({
  controllers: [
    StockController,
    ReferralsController,
    TransfersController,
    CountsController,
    AdjustmentsController,
    RequisitionsController,
    PiggeryIssuesController,
  ],
  providers: [
    AlertStateService,
    InventoryService,
    StockService,
    ReferralsService,
    TransfersService,
    CountsService,
    AdjustmentsService,
    IntegrityService,
    RequisitionsService,
    PiggeryIssuesService,
  ],
  exports: [
    AdjustmentsService,
    PiggeryIssuesService,
    InventoryService,
    StockService,
    IntegrityService,
    AlertStateService,
  ],
})
export class InventoryModule {}
