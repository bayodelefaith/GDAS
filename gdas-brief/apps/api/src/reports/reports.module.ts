import { Global, Module } from '@nestjs/common';
import { FarmsModule } from '../farms/farms.module';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

@Global()
@Module({
  imports: [FarmsModule],
  controllers: [ReportsController],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
