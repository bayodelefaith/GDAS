import { Module } from '@nestjs/common';
import { JobRunsService } from '../../jobs/job-runs.service';
import { JobsController } from './jobs.controller';

@Module({ controllers: [JobsController], providers: [JobRunsService] })
export class JobsModule {}
