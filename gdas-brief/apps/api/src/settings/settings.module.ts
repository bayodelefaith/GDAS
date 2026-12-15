import { Global, Module } from '@nestjs/common';
import { LocationsController } from './locations.controller';
import { PlaceSetupService } from './place-setup.service';
import { SequencesService } from './sequences.service';
import { SettingsController } from './settings.controller';
import { SettingsService } from './settings.service';

@Global()
@Module({
  controllers: [SettingsController, LocationsController],
  providers: [SettingsService, SequencesService, PlaceSetupService],
  exports: [SettingsService, SequencesService],
})
export class SettingsModule {}
