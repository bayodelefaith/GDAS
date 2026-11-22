import { InjectQueue } from '@nestjs/bullmq';
import { Controller, Get, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { QUEUE_NAMES, QueueName, Role } from '@gdas/shared';
import type { Queue } from 'bullmq';
import type { AuthedRequest } from '../../auth/auth.guard';
import { Roles, RolesGuard } from '../../common/roles.guard';
import { IntegrityService } from '../../inventory/integrity.service';

interface QueueStatus {
  name: string;
  counts: Record<string, number>;
}

/**
 * Jobs screen stub (docs/10 Phase 0). ADMIN only. Run-now and the full jobs screen arrive in Phase 3.
 * Inject all queues by name so the list always matches `QUEUE_NAMES`.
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
