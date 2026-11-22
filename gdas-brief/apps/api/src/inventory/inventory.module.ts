import { Global, Module } from '@nestjs/common';
import { InventoryService } from './inventory.service';
import { TransfersController } from './transfers.controller';
import { TransfersService } from './transfers.service';
import { AdjustmentsController, CountsController } from './counts.controller';
import { AdjustmentsService } from './adjustments.service';
import { CountsService } from './counts.service';
import { IntegrityService } from './integrity.service';
import { StockController } from './stock.controller';
import { StockService } from './stock.service';

@Global()
@Module({
  controllers: [StockController, TransfersController, CountsController, AdjustmentsController],
  providers: [
    InventoryService,
    StockService,
    TransfersService,
    CountsService,
    AdjustmentsService,
    IntegrityService,
  ],
  exports: [InventoryService, StockService, IntegrityService],
})
export class InventoryModule {}
