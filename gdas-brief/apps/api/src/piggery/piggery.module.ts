import { Module } from '@nestjs/common';
import { FinanceModule } from '../finance/finance.module';
import { PiggeryController } from './piggery.controller';
import { PiggeryService } from './piggery.service';

@Module({
  imports: [FinanceModule],
  controllers: [PiggeryController],
  providers: [PiggeryService],
  exports: [PiggeryService],
})
export class PiggeryModule {}
