import { Global, Module } from '@nestjs/common';
import { LocationsController } from './locations.controller';
import { SequencesService } from './sequences.service';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

@Global()
@Module({
  controllers: [SettingsController, LocationsController],
  providers: [SettingsService, SequencesService],
  exports: [SettingsService, SequencesService],
})
export class SettingsModule {}
