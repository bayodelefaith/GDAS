import { Module } from '@nestjs/common';
import { KpiController } from './kpi.controller';
import { KpiCoreModule } from './kpi-core.module';

@Module({
  imports: [KpiCoreModule],
  controllers: [KpiController],
})
export class KpiModule {}
