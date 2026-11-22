import { Global, Module } from '@nestjs/common';
import { ReturnsController } from './returns.controller';
import { ReturnsService } from './returns.service';
import { SalesController, ShiftsController } from './sales.controller';
import { SalesService } from './sales.service';
import { ShiftsService } from './shifts.service';

@Global()
@Module({
  controllers: [ShiftsController, SalesController, ReturnsController],
  providers: [ShiftsService, SalesService, ReturnsService],
  exports: [ShiftsService, SalesService, ReturnsService],
})
export class SalesModule {}
