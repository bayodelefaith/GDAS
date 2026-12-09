import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import {
  Action,
  Subject,
  cancelFarmTaskSchema,
  createCropSchema,
  cancelTreatmentSchema,
  checkTreatmentSchema,
  completeTreatmentSchema,
  createCycleSchema,
  createEquipmentLogSchema,
  createEquipmentSchema,
  createFarmTaskSchema,
  createTreatmentSchema,
  equipmentListQuerySchema,
  farmCalendarQuerySchema,
  farmTaskListQuerySchema,
  treatmentListQuerySchema,
  updateEquipmentSchema,
  updateFarmTaskSchema,
  createNurseryBatchSchema,
  createPlotSchema,
  createSoilRecordSchema,
  createTransplantingSchema,
  cycleListQuerySchema,
  cycleStatusSchema,
  nurseryListQuerySchema,
  plotListQuerySchema,
  seedAttributesSchema,
  soilListQuerySchema,
  updateCycleSchema,
  updateFarmSchema,
  updateNurseryBatchSchema,
  updatePlotSchema,
  createWaterPumpingSchema,
  voidWaterPumpingSchema,
  waterPumpingListQuerySchema,
  waterSummaryQuerySchema,
} from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { CyclesService } from './cycles.service';
import { EquipmentService } from './equipment.service';
import { FarmsService } from './farms.service';
import { TasksService } from './tasks.service';
import { TreatmentsService } from './treatments.service';
import { WaterService } from './water.service';
import { UnusedInputsService } from './unused-inputs.service';
import { FarmAttendanceService } from './farm-attendance.service';
import { farmAttendanceQuerySchema, farmAttendanceSchema } from '@gdas/shared';
import { OfflineCapable } from '../offline/offline-capable';

class UpdateFarmDto extends createZodDto(updateFarmSchema) {}
class WaterListDto extends createZodDto(waterPumpingListQuerySchema) {}
class CreateWaterDto extends createZodDto(createWaterPumpingSchema) {}
class VoidWaterDto extends createZodDto(voidWaterPumpingSchema) {}
class WaterSummaryDto extends createZodDto(waterSummaryQuerySchema) {}
class PlotListDto extends createZodDto(plotListQuerySchema) {}
class CreatePlotDto extends createZodDto(createPlotSchema) {}
class CreateFarmCropDto extends createZodDto(createCropSchema) {}
class UpdatePlotDto extends createZodDto(updatePlotSchema) {}
class CycleListDto extends createZodDto(cycleListQuerySchema) {}
class CreateCycleDto extends createZodDto(createCycleSchema) {}
class UpdateCycleDto extends createZodDto(updateCycleSchema) {}
class CycleStatusDto extends createZodDto(cycleStatusSchema) {}
class SoilListDto extends createZodDto(soilListQuerySchema) {}
class CreateSoilDto extends createZodDto(createSoilRecordSchema) {}
class NurseryListDto extends createZodDto(nurseryListQuerySchema) {}
class CreateNurseryDto extends createZodDto(createNurseryBatchSchema) {}
class UpdateNurseryDto extends createZodDto(updateNurseryBatchSchema) {}
class TransplantDto extends createZodDto(createTransplantingSchema) {}
class SeedDto extends createZodDto(seedAttributesSchema) {}
class CreateTreatmentDto extends createZodDto(createTreatmentSchema) {}
class CheckTreatmentDto extends createZodDto(checkTreatmentSchema) {}
class CompleteTreatmentDto extends createZodDto(completeTreatmentSchema) {}
class CancelTreatmentDto extends createZodDto(cancelTreatmentSchema) {}
class TreatmentListDto extends createZodDto(treatmentListQuerySchema) {}
class EquipmentListDto extends createZodDto(equipmentListQuerySchema) {}
class CreateEquipmentDto extends createZodDto(createEquipmentSchema) {}
class UpdateEquipmentDto extends createZodDto(updateEquipmentSchema) {}
class EquipmentLogDto extends createZodDto(createEquipmentLogSchema) {}
class TaskListDto extends createZodDto(farmTaskListQuerySchema) {}
class CreateTaskDto extends createZodDto(createFarmTaskSchema) {}
class UpdateTaskDto extends createZodDto(updateFarmTaskSchema) {}
class CancelTaskDto extends createZodDto(cancelFarmTaskSchema) {}
class CalendarDto extends createZodDto(farmCalendarQuerySchema) {}

const F = Subject.Farm;

/**
 * Farm structure and records (docs/modules/farms.md). Farm managers work at their own farm; setting up a farm and its plots is
 * for the Admin and Operations Manager, which the service enforces whoever is allowed to reach the route.
 */
class FarmAttendanceDto extends createZodDto(farmAttendanceSchema) {}
class FarmAttendanceQueryDto extends createZodDto(farmAttendanceQuerySchema) {}

@Controller()
export class FarmsController {
  constructor(
    private readonly farms: FarmsService,
    private readonly cycles: CyclesService,
    private readonly treatments: TreatmentsService,
    private readonly equipment: EquipmentService,
    private readonly tasks: TasksService,
    private readonly unusedInputs: UnusedInputsService,
    private readonly attendance: FarmAttendanceService,
    private readonly water: WaterService,
  ) {}

  @Get('farms')
  @CheckAbility(Action.Read, F)
  list(@Req() req: AuthedRequest) {
    return this.farms.list(req.user!);
  }
  /**
   * The crops a farm can grow, by name only, for the cycle and nursery forms. The full crop records belong to Advisory,
   * which farm managers cannot open; this gives them the names without any advisory content.
   */
  @Get('farm-crops')
  @CheckAbility(Action.Read, F)
  crops() {
    return this.farms.crops();
  }
  /** The Admin or Operations Manager adds a crop by name while setting up a farm, as they add a plot. */
  @Post('farm-crops')
  @CheckAbility(Action.Update, F)
  addCrop(@Body() b: CreateFarmCropDto, @Req() req: AuthedRequest) {
    return this.farms.addCrop(b, req.user!);
  }
  @Get('farms/:id')
  @CheckAbility(Action.Read, F)
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.farms.get(id, req.user!);
  }
  @Patch('farms/:id')
  @CheckAbility(Action.Update, F)
  update(@Param('id') id: string, @Body() b: UpdateFarmDto, @Req() req: AuthedRequest) {
    return this.farms.update(id, b, req.user!);
  }

  /** Inputs sitting unused or close to expiry at the farm, each with what can go back (docs/13 C5). Quantities only. */
  @Get('farms/:id/unused-inputs')
  @CheckAbility(Action.Read, F)
  unused(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.unusedInputs.forFarm(id, req.user!);
  }

  /** The farm's weekly-paid workers and their week (docs/13 #15). Days and hours only; never pay. */
  @Get('farms/:id/attendance')
  @CheckAbility(Action.Read, F)
  attendanceWeek(
    @Param('id') id: string,
    @Query() q: FarmAttendanceQueryDto,
    @Req() req: AuthedRequest,
  ) {
    return this.attendance.week(id, q.periodStart, req.user!);
  }
  @OfflineCapable()
  @Put('farms/:id/attendance')
  @CheckAbility(Action.Update, F)
  enterAttendance(
    @Param('id') id: string,
    @Body() b: FarmAttendanceDto,
    @Req() req: AuthedRequest,
  ) {
    return this.attendance.enter(id, b, req.user!);
  }

  @Get('farms/:id/plots')
  @CheckAbility(Action.Read, F)
  plots(@Param('id') id: string, @Query() q: PlotListDto, @Req() req: AuthedRequest) {
    return this.farms.plots(id, q, req.user!);
  }
  @Post('farms/:id/plots')
  @CheckAbility(Action.Update, F)
  createPlot(@Param('id') id: string, @Body() b: CreatePlotDto, @Req() req: AuthedRequest) {
    return this.farms.createPlot(id, b, req.user!);
  }
  @Get('plots/:id')
  @CheckAbility(Action.Read, F)
  plot(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.farms.getPlot(id, req.user!);
  }
  @Patch('plots/:id')
  @CheckAbility(Action.Update, F)
  updatePlot(@Param('id') id: string, @Body() b: UpdatePlotDto, @Req() req: AuthedRequest) {
    return this.farms.updatePlot(id, b, req.user!);
  }

  @Get('crop-cycles')
  @CheckAbility(Action.Read, F)
  cycleList(@Query() q: CycleListDto, @Req() req: AuthedRequest) {
    return this.cycles.list(q, req.user!);
  }
  @Post('crop-cycles')
  @CheckAbility(Action.Create, F)
  createCycle(@Body() b: CreateCycleDto, @Req() req: AuthedRequest) {
    return this.cycles.create(b, req.user!);
  }
  @Get('crop-cycles/:id')
  @CheckAbility(Action.Read, F)
  cycle(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.cycles.get(id, req.user!);
  }
  @Patch('crop-cycles/:id')
  @CheckAbility(Action.Update, F)
  updateCycle(@Param('id') id: string, @Body() b: UpdateCycleDto, @Req() req: AuthedRequest) {
    return this.cycles.update(id, b, req.user!);
  }
  @Post('crop-cycles/:id/status')
  @HttpCode(200)
  @CheckAbility(Action.Update, F)
  cycleStatus(@Param('id') id: string, @Body() b: CycleStatusDto, @Req() req: AuthedRequest) {
    return this.cycles.setStatus(id, b, req.user!);
  }
  @Get('crop-cycles/:id/transplanting')
  @CheckAbility(Action.Read, F)
  transplantings(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.cycles.transplantings(id, req.user!);
  }
  @OfflineCapable()
  @Post('crop-cycles/:id/transplanting')
  @CheckAbility(Action.Create, F)
  transplant(@Param('id') id: string, @Body() b: TransplantDto, @Req() req: AuthedRequest) {
    return this.cycles.createTransplanting(id, b, req.user!);
  }

  @Get('soil-records')
  @CheckAbility(Action.Read, F)
  soil(@Query() q: SoilListDto, @Req() req: AuthedRequest) {
    return this.farms.soilRecords(q, req.user!);
  }
  @OfflineCapable()
  @Post('soil-records')
  @CheckAbility(Action.Create, F)
  createSoil(@Body() b: CreateSoilDto, @Req() req: AuthedRequest) {
    return this.farms.createSoilRecord(b, req.user!);
  }

  @Get('nursery-batches')
  @CheckAbility(Action.Read, F)
  nurseries(@Query() q: NurseryListDto, @Req() req: AuthedRequest) {
    return this.cycles.nurseries(q, req.user!);
  }
  @OfflineCapable()
  @Post('nursery-batches')
  @CheckAbility(Action.Create, F)
  createNursery(@Body() b: CreateNurseryDto, @Req() req: AuthedRequest) {
    return this.cycles.createNursery(b, req.user!);
  }
  @Get('nursery-batches/:id')
  @CheckAbility(Action.Read, F)
  nursery(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.cycles.getNursery(id, req.user!);
  }
  @OfflineCapable()
  @Patch('nursery-batches/:id')
  @CheckAbility(Action.Update, F)
  updateNursery(@Param('id') id: string, @Body() b: UpdateNurseryDto, @Req() req: AuthedRequest) {
    return this.cycles.updateNursery(id, b, req.user!);
  }

  @Get('seed-lots')
  @CheckAbility(Action.Read, F)
  seedLots(@Req() req: AuthedRequest) {
    return this.farms.seedLots(req.user!);
  }
  @Patch('batches/:id/seed-attributes')
  @CheckAbility(Action.Update, F)
  seedAttributes(@Param('id') id: string, @Body() b: SeedDto, @Req() req: AuthedRequest) {
    return this.farms.setSeedAttributes(id, b, req.user!);
  }

  // ---- treatments

  @Get('treatments')
  @CheckAbility(Action.Read, F)
  treatmentList(@Query() q: TreatmentListDto, @Req() req: AuthedRequest) {
    return this.treatments.list(q, req.user!);
  }
  @Get('treatments/:id')
  @CheckAbility(Action.Read, F)
  treatment(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.treatments.get(id, req.user!);
  }
  @Post('crop-cycles/:id/treatments/check')
  @HttpCode(200)
  @CheckAbility(Action.Read, F)
  checkTreatment(@Param('id') id: string, @Body() b: CheckTreatmentDto, @Req() req: AuthedRequest) {
    return this.treatments.check(id, b, req.user!);
  }
  @Post('crop-cycles/:id/treatments')
  @CheckAbility(Action.Create, F)
  createTreatment(
    @Param('id') id: string,
    @Body() b: CreateTreatmentDto,
    @Req() req: AuthedRequest,
  ) {
    return this.treatments.create(id, b, req.user!);
  }
  @Post('crop-cycles/:id/advice')
  @CheckAbility(Action.Create, Subject.Consultation)
  startAdvice(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.treatments.startAdvice(id, req.user!);
  }
  @Post('treatments/:id/complete')
  @HttpCode(200)
  @CheckAbility(Action.Update, F)
  completeTreatment(
    @Param('id') id: string,
    @Body() b: CompleteTreatmentDto,
    @Req() req: AuthedRequest,
  ) {
    return this.treatments.complete(id, b, req.user!);
  }
  @Post('treatments/:id/cancel')
  @HttpCode(200)
  @CheckAbility(Action.Update, F)
  cancelTreatment(
    @Param('id') id: string,
    @Body() b: CancelTreatmentDto,
    @Req() req: AuthedRequest,
  ) {
    return this.treatments.cancel(id, b.reason, req.user!);
  }
  @Post('treatments/:id/void')
  @HttpCode(200)
  @CheckAbility(Action.Update, F)
  voidTreatment(@Param('id') id: string, @Body() b: CancelTreatmentDto, @Req() req: AuthedRequest) {
    return this.treatments.voidTreatment(id, b.reason, req.user!);
  }

  // ---- equipment

  @Get('equipment')
  @CheckAbility(Action.Read, F)
  equipmentList(@Query() q: EquipmentListDto, @Req() req: AuthedRequest) {
    return this.equipment.list(q, req.user!);
  }
  @Post('equipment')
  @CheckAbility(Action.Create, F)
  createEquipment(@Body() b: CreateEquipmentDto, @Req() req: AuthedRequest) {
    return this.equipment.create(b, req.user!);
  }
  @Get('equipment/:id')
  @CheckAbility(Action.Read, F)
  equipmentOne(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.equipment.get(id, req.user!);
  }
  @Patch('equipment/:id')
  @CheckAbility(Action.Update, F)
  updateEquipment(
    @Param('id') id: string,
    @Body() b: UpdateEquipmentDto,
    @Req() req: AuthedRequest,
  ) {
    return this.equipment.update(id, b, req.user!);
  }
  @OfflineCapable()
  @Post('equipment/:id/logs')
  @CheckAbility(Action.Create, F)
  logEquipment(@Param('id') id: string, @Body() b: EquipmentLogDto, @Req() req: AuthedRequest) {
    return this.equipment.log(id, b, req.user!);
  }

  // ---- water pumped (D40)

  @Get('water-pumping')
  @CheckAbility(Action.Read, F)
  waterList(@Query() q: WaterListDto, @Req() req: AuthedRequest) {
    return this.water.list(q, req.user!);
  }
  @Get('water-pumping/summary')
  @CheckAbility(Action.Read, F)
  waterSummary(@Query() q: WaterSummaryDto, @Req() req: AuthedRequest) {
    return this.water.summary(q, req.user!);
  }
  @OfflineCapable()
  @Post('water-pumping')
  @CheckAbility(Action.Create, F)
  recordWater(@Body() b: CreateWaterDto, @Req() req: AuthedRequest) {
    return this.water.create(b, req.user!);
  }
  @Post('water-pumping/:id/void')
  @HttpCode(200)
  @CheckAbility(Action.Update, F)
  voidWater(@Param('id') id: string, @Body() b: VoidWaterDto, @Req() req: AuthedRequest) {
    return this.water.void(id, b.reason, req.user!);
  }

  // ---- tasks and the calendar

  @Get('farm-tasks')
  @CheckAbility(Action.Read, F)
  taskList(@Query() q: TaskListDto, @Req() req: AuthedRequest) {
    return this.tasks.list(q, req.user!);
  }
  @OfflineCapable()
  @Post('farm-tasks')
  @CheckAbility(Action.Create, F)
  createTask(@Body() b: CreateTaskDto, @Req() req: AuthedRequest) {
    return this.tasks.create(b, req.user!);
  }
  @Get('farm-tasks/:id')
  @CheckAbility(Action.Read, F)
  task(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.tasks.get(id, req.user!);
  }
  @Patch('farm-tasks/:id')
  @CheckAbility(Action.Update, F)
  updateTask(@Param('id') id: string, @Body() b: UpdateTaskDto, @Req() req: AuthedRequest) {
    return this.tasks.update(id, b, req.user!);
  }
  @OfflineCapable()
  @Post('farm-tasks/:id/complete')
  @HttpCode(200)
  @CheckAbility(Action.Update, F)
  completeTask(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.tasks.complete(id, req.user!);
  }
  @Post('farm-tasks/:id/cancel')
  @HttpCode(200)
  @CheckAbility(Action.Update, F)
  cancelTask(@Param('id') id: string, @Body() b: CancelTaskDto, @Req() req: AuthedRequest) {
    return this.tasks.cancel(id, b.reason, req.user!);
  }
  @Get('farm-calendar')
  @CheckAbility(Action.Read, F)
  calendar(@Query() q: CalendarDto, @Req() req: AuthedRequest) {
    return this.tasks.calendar(q, req.user!);
  }
}
