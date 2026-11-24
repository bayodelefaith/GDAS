import { InjectQueue } from '@nestjs/bullmq';
import { Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { QUEUE_NAMES, QueueName, Role, jobRunListQuerySchema } from '@gdas/shared';
import type { Queue } from 'bullmq';
import type { AuthedRequest } from '../../auth/auth.guard';
import { Roles, RolesGuard } from '../../common/roles.guard';
import { createZodDto } from '../../common/zod';
import { IntegrityService } from '../../inventory/integrity.service';
import { JobRunsService } from '../../jobs/job-runs.service';

class RunListDto extends createZodDto(jobRunListQuerySchema) {}

interface QueueStatus {
  name: string;
  counts: Record<string, number>;
}

/**
 * The Jobs screen (ADMIN only): every scheduled job with its last and next run, the history of runs, and Run now.
 * Queues are injected by name so the status list always matches `QUEUE_NAMES`.
 */
@Controller('jobs')
@UseGuards(RolesGuard)
@Roles(Role.ADMIN)
export class JobsController {
  private readonly queues: Queue[];

  constructor(
    @InjectQueue(QueueName.EMAIL) email: Queue,
    @InjectQueue(QueueName.SMS) sms: Queue,
    @InjectQueue(QueueName.PDF) pdf: Queue,
    @InjectQueue(QueueName.ALERTS) alerts: Queue,
    @InjectQueue(QueueName.REPORTS) reports: Queue,
    @InjectQueue(QueueName.SUMMARIES) summaries: Queue,
    @InjectQueue(QueueName.IMPORTS) imports: Queue,
    @InjectQueue(QueueName.PAYROLL) payroll: Queue,
    @InjectQueue(QueueName.SYSTEM) system: Queue,
    private readonly integrity: IntegrityService,
    private readonly runs: JobRunsService,
  ) {
    this.queues = [email, sms, pdf, alerts, reports, summaries, imports, payroll, system];
  }

  /** Runs the stock integrity check now instead of waiting for 02:00 (docs/modules/inventory section 12). */
  @Post('integrity-check/run')
  @HttpCode(200)
  runIntegrity(@Req() req: AuthedRequest) {
    return this.integrity.runAndReport('MANUAL', req.user!.id);
  }

  @Get('integrity-check/last')
  lastIntegrity() {
    return this.integrity.lastRun();
  }

  /** Every scheduled job: when it runs, its last run, its next run, and how many runs failed this week. */
  @Get()
  list() {
    return this.runs.list();
  }

  @Get(':name/runs')
  history(@Param('name') name: string, @Query() q: RunListDto) {
    return this.runs.runs(name, q);
  }

  /** Starts a job now, on the worker. It cannot be started twice at once. */
  @Post(':name/run')
  @HttpCode(202)
  runNow(@Param('name') name: string, @Req() req: AuthedRequest) {
    return this.runs.runNow(req.user!, name);
  }

  @Get('status')
  async status(): Promise<{ queues: QueueStatus[] }> {
    const queues = await Promise.all(
      this.queues.map(async (q) => ({
        name: q.name,
        counts: await q.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed'),
      })),
    );
    return { queues: queues.filter((q) => (QUEUE_NAMES as string[]).includes(q.name)) };
  }
}
