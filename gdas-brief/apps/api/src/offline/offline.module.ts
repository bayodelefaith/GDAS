import { Module } from '@nestjs/common';
import { OfflineEntriesController } from './offline-entries.controller';
import { OfflineEntriesService } from './offline-entries.service';
import { OfflineEntryInterceptor } from './offline-entry.interceptor';

/** Recording without signal (D37): the server side of the phone's "waiting to send" list. */
@Module({
  controllers: [OfflineEntriesController],
  providers: [OfflineEntriesService, OfflineEntryInterceptor],
  exports: [OfflineEntriesService, OfflineEntryInterceptor],
})
export class OfflineModule {}
