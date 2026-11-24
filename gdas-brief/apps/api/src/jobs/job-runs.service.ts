import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { ErrorCode, QueueName } from '@gdas/shared';
import type { Queue } from 'bullmq';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import type { AuthUser } from '../common/request-context';
import type { JobRun, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { JOB_DEFINITIONS, jobDefinition } from './job-definitions';

const FAILURE_WINDOW_DAYS = 7;

/**
 * The history of the scheduled jobs, and "Run now". A run is a `JobRun` row: queued, running, then succeeded or failed with
 * the reason. The worker writes the rows as it works; the API writes one when an Admin presses Run now, then puts the job
 * on the queue, so the screen shows it straight away.
 */
@Injectable()
export class JobRunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @InjectQueue(QueueName.ALERTS) private readonly queue: Queue,
  ) {}

  private view(r: JobRun) {
    return {
      id: r.id,
      name: r.name,
      trigger: r.trigger,
      status: r.status,
      queuedAt: r.queuedAt,
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
      result: r.result,
      error: r.error,
      triggeredById: r.triggeredById,
    };
  }

  /** Every job with its schedule, its last run, its next run and how many runs failed this week. */
  async list() {
    const since = new Date(Date.now() - FAILURE_WINDOW_DAYS * 86_400_000);
    const [failures, schedulers] = await Promise.all([
      this.prisma.jobRun.groupBy({
        by: ['name'],
        where: { status: 'FAILED', queuedAt: { gte: since } },
        _count: { _all: true },
      }),
      this.queue.getJobSchedulers().catch(() => []),
    ]);
    const next = new Map(schedulers.map((s) => [s.key, s.next ? new Date(s.next) : null]));
    const failed = new Map(failures.map((f) => [f.name, f._count._all]));
    const items = await Promise.all(
      JOB_DEFINITIONS.map(async (d) => {
        const last = await this.prisma.jobRun.findFirst({
          where: { name: d.name },
          orderBy: { queuedAt: 'desc' },
        });
        return {
          name: d.name,
          label: d.label,
          description: d.description,
          when: d.when,
          pattern: d.pattern,
          canRunNow: d.runNow,
          nextRunAt: next.get(d.name) ?? null,
          failuresLast7Days: failed.get(d.name) ?? 0,
          lastRun: last ? this.view(last) : null,
        };
      }),
    );
    return { items };
  }

  async runs(name: string, q: { page: number; pageSize: number }) {
    if (!jobDefinition(name)) throw new AppError(ErrorCode.NOT_FOUND, 'There is no such job.');
    const where: Prisma.JobRunWhereInput = { name };
    const [total, rows] = await Promise.all([
      this.prisma.jobRun.count({ where }),
      this.prisma.jobRun.findMany({
        where,
        orderBy: { queuedAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return { items: rows.map((r) => this.view(r)), page: q.page, pageSize: q.pageSize, total };
  }

  /** Admin presses Run now. Not allowed while the same job is already queued or running. */
  async runNow(user: AuthUser, name: string) {
    const def = jobDefinition(name);
    if (!def) throw new AppError(ErrorCode.NOT_FOUND, 'There is no such job.');
    if (!def.runNow)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        `${def.label} runs by itself and cannot be started by hand.`,
      );
    const busy = await this.prisma.jobRun.findFirst({
      where: {
        name,
        status: { in: ['QUEUED', 'RUNNING'] },
        queuedAt: { gt: new Date(Date.now() - 600_000) },
      },
    });
    if (busy) throw new AppError(ErrorCode.INVALID_STATE, `${def.label} is already running.`);
    const run = await this.prisma.jobRun.create({
      data: { name, trigger: 'MANUAL', status: 'QUEUED', triggeredById: user.id },
    });
    await this.audit.record({
      action: 'JOB_RUN_REQUESTED',
      entityType: 'Job',
      entityId: name,
      after: { runId: run.id },
    });
    try {
      await this.queue.add(name, { runId: run.id }, { jobId: `manual-${run.id}` });
    } catch (e) {
      await this.fail(run.id, `Could not be queued: ${(e as Error).message}`);
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'The job could not be queued. Try again in a moment.',
      );
    }
    return this.view(run);
  }

  // ------------------------------------------------------------------------------------------------ worker side

  /** A run is starting: reuse the one Run now made, or write a new one for a scheduled run. */
  async start(name: string, runId?: string): Promise<string> {
    const startedAt = new Date();
    if (runId) {
      const r = await this.prisma.jobRun.updateMany({
        where: { id: runId },
        data: { status: 'RUNNING', startedAt },
      });
      if (r.count > 0) return runId;
    }
    const run = await this.prisma.jobRun.create({
      data: { name, trigger: 'SCHEDULE', status: 'RUNNING', startedAt },
    });
    return run.id;
  }

  async succeed(runId: string, result: unknown): Promise<void> {
    await this.prisma.jobRun.update({
      where: { id: runId },
      data: {
        status: 'SUCCEEDED',
        finishedAt: new Date(),
        result: (result ?? null) as Prisma.InputJsonValue,
      },
    });
  }

  async fail(runId: string, message: string): Promise<void> {
    await this.prisma.jobRun.update({
      where: { id: runId },
      data: { status: 'FAILED', finishedAt: new Date(), error: message.slice(0, 1000) },
    });
  }

  /** A failure of a job that does not record its successes: write the run now, as failed. */
  async recordFailure(name: string, message: string): Promise<void> {
    const now = new Date();
    await this.prisma.jobRun.create({
      data: {
        name,
        trigger: 'SCHEDULE',
        status: 'FAILED',
        startedAt: now,
        finishedAt: now,
        error: message.slice(0, 1000),
      },
    });
  }
}
