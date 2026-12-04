import { Module } from '@nestjs/common';
import { PlaceResetService } from './place-reset.service';
import { SystemController } from './system.controller';
import { SystemCoreModule } from './system-core.module';

@Module({
  imports: [SystemCoreModule],
  controllers: [SystemController],
  providers: [PlaceResetService],
})
export class SystemModule {}
