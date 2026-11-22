import { Global, Module } from '@nestjs/common';
import { APP_ENV } from '../config/app-config.module';
import type { Env } from '../config/env';
import { FILE_STORAGE, S3FileStorage } from './file-storage';
import { FilesController } from './files.controller';
import { FilesService } from './files.service';

@Global()
@Module({
  controllers: [FilesController],
  providers: [
    { provide: FILE_STORAGE, inject: [APP_ENV], useFactory: (env: Env) => new S3FileStorage(env) },
    FilesService,
  ],
  exports: [FilesService, FILE_STORAGE],
})
export class FilesModule {}
