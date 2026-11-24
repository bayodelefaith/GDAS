import { Global, Module } from '@nestjs/common';
import { FavouritesService } from './favourites.service';
import { ReturnsController } from './returns.controller';
import { ReturnsService } from './returns.service';
import { FavouritesController, SalesController, ShiftsController } from './sales.controller';
import { SalesService } from './sales.service';
import { ShiftsService } from './shifts.service';

@Global()
@Module({
  controllers: [ShiftsController, SalesController, ReturnsController, FavouritesController],
  providers: [ShiftsService, SalesService, ReturnsService, FavouritesService],
  exports: [ShiftsService, SalesService, ReturnsService],
})
export class SalesModule {}
