import { InjectQueue } from '@nestjs/bullmq';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  QueueName,
  Role,
  cancelSystemOperationSchema,
  createBackupSchema,
  placeResetSchema,
  scheduleSystemOperationSchema,
} from '@gdas/shared';
import type { Queue } from 'bullmq';
import type { AuthedRequest } from '../auth/auth.guard';
import { Roles, RolesGuard } from '../common/roles.guard';
import { createZodDto } from '../common/zod';
import { BackupsService } from './backups.service';
import { PlaceResetService } from './place-reset.service';
import { SystemExportService } from './system-export.service';
import { SystemOperationsService } from './system-operations.service';

class CreateBackupDto extends createZodDto(createBackupSchema) {}
class ScheduleDto extends createZodDto(scheduleSystemOperationSchema) {}
class CancelDto extends createZodDto(cancelSystemOperationSchema) {}
class PlaceResetDto extends createZodDto(placeResetSchema) {}

/** Backups and reset (GDAS, 4 Dec 2026). The Admin only: restore points, resetting a place, resetting or restoring everything. */
@Controller('system')
@UseGuards(RolesGuard)
@Roles(Role.ADMIN)
export class SystemController {
  constructor(
    private readonly backups: BackupsService,
    private readonly ops: SystemOperationsService,
    private readonly places: PlaceResetService,
    private readonly exports: SystemExportService,
    @InjectQueue(QueueName.SYSTEM) private readonly queue: Queue,
  ) {}

  @Get('backups')
  list() {
    return this.backups.list();
  }

  /** Asks the worker to make a restore point now. It shows as "being made" until it is ready, usually within a minute. */
  @Post('backups')
  async create(@Body() b: CreateBackupDto, @Req() req: AuthedRequest) {
    const row = await this.backups.request('MANUAL', req.user!, b.label);
    await this.queue.add(
      'system-work',
      {},
      { jobId: `system-work-${row.id}`, removeOnComplete: true },
    );
    return row;
  }

  @Delete('backups/:id')
  @HttpCode(204)
  async remove(@Param('id') id: string, @Req() req: AuthedRequest) {
    await this.backups.remove(req.user!, id);
  }

  /** "Download everything" (D46): the last few asked for, and whether the newest can still be fetched. */
  @Get('exports')
  listExports() {
    return this.exports.list();
  }

  @Post('exports')
  async createExport(@Req() req: AuthedRequest) {
    const row = await this.exports.request(req.user!);
    await this.queue.add(
      'system-work',
      {},
      { jobId: `system-work-${row.id}`, removeOnComplete: true },
    );
    return row;
  }

  /** A link to the Zip that works for five minutes. */
  @Post('exports/:id/download')
  @HttpCode(200)
  downloadExport(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.exports.download(req.user!, id);
  }

  @Get('operations')
  operations() {
    return this.ops.list();
  }

  @Post('operations')
  schedule(@Body() b: ScheduleDto, @Req() req: AuthedRequest) {
    return this.ops.schedule(req.user!, b);
  }

  @Post('operations/:id/cancel')
  @HttpCode(200)
  cancel(@Param('id') id: string, @Body() b: CancelDto, @Req() req: AuthedRequest) {
    return this.ops.cancel(req.user!, id, b.reason);
  }

  @Get('places/:unitId/reset')
  preview(@Param('unitId') unitId: string) {
    return this.places.preview(unitId);
  }

  @Post('places/:unitId/reset')
  @HttpCode(200)
  resetPlace(@Param('unitId') unitId: string, @Body() b: PlaceResetDto, @Req() req: AuthedRequest) {
    return this.places.reset(req.user!, unitId, b.reason);
  }
}
