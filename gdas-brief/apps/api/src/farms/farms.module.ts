import { Module } from '@nestjs/common';
import { AdvisoryModule } from '../advisory/advisory.module';
import { ReceivablesModule } from '../receivables/receivables.module';
import { CyclesService } from './cycles.service';
import { EquipmentService } from './equipment.service';
import { FarmDigestService } from './farm-digest.service';
import { CycleCostService } from './cycle-cost.service';
import { FarmSalesService } from './farm-sales.service';
import { FarmsController } from './farms.controller';
import { FarmsService } from './farms.service';
import { HarvestsController } from './harvests.controller';
import { HarvestsService } from './harvests.service';
import { TasksService } from './tasks.service';
import { TreatmentsService } from './treatments.service';
import { UnusedInputsService } from './unused-inputs.service';
import { FarmAttendanceService } from './farm-attendance.service';
import { WaterService } from './water.service';

@Module({
  imports: [AdvisoryModule, ReceivablesModule],
  controllers: [FarmsController, HarvestsController],
  providers: [
    FarmsService,
    CyclesService,
    TreatmentsService,
    EquipmentService,
    TasksService,
    FarmDigestService,
    CycleCostService,
    FarmSalesService,
    HarvestsService,
    UnusedInputsService,
    FarmAttendanceService,
    WaterService,
  ],
  exports: [
    FarmsService,
    CyclesService,
    TreatmentsService,
    EquipmentService,
    TasksService,
    FarmDigestService,
    CycleCostService,
    FarmSalesService,
    HarvestsService,
  ],
})
export class FarmsModule {}
