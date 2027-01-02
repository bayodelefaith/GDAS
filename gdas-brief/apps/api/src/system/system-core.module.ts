import { Module } from '@nestjs/common';
import { BackupsService } from './backups.service';
import { SystemExportService } from './system-export.service';
import { SystemOperationsService } from './system-operations.service';
import { SystemResetService } from './system-reset.service';

/** Restore points and whole-system resets and restores: used by the api (to ask) and the worker (to do). */
@Module({
  providers: [BackupsService, SystemResetService, SystemOperationsService, SystemExportService],
  exports: [BackupsService, SystemOperationsService, SystemExportService],
})
export class SystemCoreModule {}
