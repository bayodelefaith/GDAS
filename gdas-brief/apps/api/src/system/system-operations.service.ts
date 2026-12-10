import { Injectable, Logger } from '@nestjs/common';
import { ErrorCode, type ScheduleSystemOperationInput } from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { Prisma, type SystemOperation } from '../generated/prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { type Actor, BackupsService, LONG_TX } from './backups.service';
import { SystemResetService } from './system-reset.service';

/** A reset or restore still "running" after this long was cut short and is marked failed (its transaction rolled back). */
const STALE_MS = 3 * 60 * 60_000;
const LINK = '/settings/backups';

const fmt = (d: Date) =>
  d.toLocaleString('en-GB', {
    timeZone: 'Africa/Lagos',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

/**
 * Whole-system resets and restores (GDAS, 4 Dec 2026). The Admin asks; it waits `system.resetDelayHours` (24) so any
 * Admin can cancel it, and the Admins and Operations Managers are told by email and in the app when it is asked for,
 * cancelled and done. When it runs, a restore point is made first, then everything happens in one transaction.
 */
@Injectable()
export class SystemOperationsService {
  private readonly logger = new Logger(SystemOperationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly backups: BackupsService,
    private readonly reset: SystemResetService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
  ) {}

  private async delayHours(): Promise<number> {
    try {
      return Math.max(0, await this.settings.getNumber('system.resetDelayHours'));
    } catch {
      return 24;
    }
  }

  private what(op: Pick<SystemOperation, 'kind'>) {
    return op.kind === 'RESET_ALL' ? 'reset of all data' : 'restore';
  }

  async list() {
    const items = await this.prisma.systemOperation.findMany({
      orderBy: { createdAt: 'desc' },
      take: 30,
      include: { backupPoint: { select: { id: true, label: true, kind: true, createdAt: true } } },
    });
    return { items };
  }

  async schedule(actor: Actor, input: ScheduleSystemOperationInput): Promise<SystemOperation> {
    let point: { createdAt: Date; label: string | null } | null = null;
    if (input.kind === 'RESTORE') point = await this.backups.assertRestorable(input.backupId!);
    const runAt = new Date(Date.now() + (await this.delayHours()) * 3_600_000);
    let op: SystemOperation;
    try {
      op = await this.prisma.systemOperation.create({
        data: {
          kind: input.kind,
          reason: input.reason,
          runAt,
          backupPointId: input.backupId ?? null,
          requestedById: actor.id,
          requestedByName: actor.name,
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new AppError(
          ErrorCode.DUPLICATE,
          'Another reset or restore is already waiting. Cancel it first.',
        );
      throw e;
    }
    await this.audit.record({
      action: input.kind === 'RESET_ALL' ? 'SYSTEM_RESET_SCHEDULED' : 'SYSTEM_RESTORE_SCHEDULED',
      entityType: 'SystemOperation',
      entityId: op.id,
      actorId: actor.id,
      after: { runAt, backupId: input.backupId ?? null },
      reason: input.reason,
    });
    const target = point
      ? ` to the restore point of ${fmt(point.createdAt)}${point.label ? ` (${point.label})` : ''}`
      : '';
    await this.tell(
      op.kind === 'RESET_ALL' ? 'All GDAS data will be reset' : 'GDAS data will be restored',
      `${actor.name} asked for a ${this.what(op)}${target}. It will run at ${fmt(runAt)} unless an Admin cancels it before then.\n\nReason: ${input.reason}\n\n` +
        (op.kind === 'RESET_ALL'
          ? 'Every sale, stock movement, purchase, supply order, farm record, payroll run, expense and the audit history will be deleted. Users, places, products, prices, customers, vendors and settings stay.'
          : 'Everything entered after that point will be lost.'),
      'WARNING',
      op.id,
    );
    return op;
  }

  async cancel(actor: Actor, id: string, reason?: string): Promise<SystemOperation> {
    const done = await this.prisma.systemOperation.updateMany({
      where: { id, status: 'SCHEDULED' },
      data: {
        status: 'CANCELLED',
        cancelledById: actor.id,
        cancelledByName: actor.name,
        cancelledAt: new Date(),
      },
    });
    const op = await this.prisma.systemOperation.findUnique({ where: { id } });
    if (!op) throw new AppError(ErrorCode.NOT_FOUND, 'Not found.');
    if (done.count === 0)
      throw new AppError(ErrorCode.INVALID_STATE, 'This can no longer be cancelled.');
    await this.audit.record({
      action: op.kind === 'RESET_ALL' ? 'SYSTEM_RESET_CANCELLED' : 'SYSTEM_RESTORE_CANCELLED',
      entityType: 'SystemOperation',
      entityId: id,
      actorId: actor.id,
      reason: reason ?? null,
    });
    await this.tell(
      op.kind === 'RESET_ALL' ? 'The reset of all data was cancelled' : 'The restore was cancelled',
      `${actor.name} cancelled the ${this.what(op)} that ${op.requestedByName} asked for. Nothing was changed.`,
      'INFO',
      op.id,
    );
    return op;
  }

  /** Runs whatever is due. Called every minute by the worker. */
  async runDue(now = new Date()): Promise<number> {
    await this.prisma.systemOperation.updateMany({
      where: { status: 'RUNNING', startedAt: { lt: new Date(now.getTime() - STALE_MS) } },
      data: { status: 'FAILED', error: 'Stopped before it finished. Nothing was changed.' },
    });
    const due = await this.prisma.systemOperation.findMany({
      where: { status: 'SCHEDULED', runAt: { lte: now } },
      orderBy: { runAt: 'asc' },
    });
    for (const op of due) await this.run(op.id);
    return due.length;
  }

  private async run(id: string): Promise<void> {
    const claimed = await this.prisma.systemOperation.updateMany({
      where: { id, status: 'SCHEDULED' },
      data: { status: 'RUNNING', startedAt: new Date() },
    });
    if (claimed.count === 0) return;
    const op = await this.prisma.systemOperation.findUniqueOrThrow({ where: { id } });
    const actor = { id: op.requestedById, name: op.requestedByName };
    try {
      const safety = await this.backups.makeNow(
        op.kind === 'RESET_ALL' ? 'BEFORE_RESET' : 'BEFORE_RESTORE',
        actor,
        op.kind === 'RESET_ALL' ? 'Before the reset of all data' : 'Before the restore',
      );
      await this.prisma.systemOperation.update({
        where: { id },
        data: { safetyBackupId: safety.id },
      });
      if (safety.status !== 'READY')
        throw new Error(`The restore point made first failed (${safety.error ?? 'unknown'}).`);

      const backup = op.kind === 'RESTORE' ? await this.backups.load(op.backupPointId!) : null;
      const result = await this.prisma.$transaction(async (tx) => {
        const out = backup
          ? await this.backups.restoreInTx(tx, backup)
          : await this.reset.resetAllInTx(tx);
        // Written after the data changed, so it is the first line of the new history.
        await this.audit.record(
          {
            action: op.kind === 'RESET_ALL' ? 'SYSTEM_RESET_DONE' : 'SYSTEM_RESTORE_DONE',
            entityType: 'SystemOperation',
            entityId: op.id,
            actorId: op.requestedById,
            after: { ...out, safetyBackupId: safety.id, backupId: op.backupPointId },
            reason: op.reason,
          },
          tx,
        );
        return out;
      }, LONG_TX);
      await this.prisma.systemOperation.update({
        where: { id },
        data: { status: 'DONE', finishedAt: new Date(), result: result as Prisma.InputJsonValue },
      });
      await this.tell(
        op.kind === 'RESET_ALL' ? 'All GDAS data was reset' : 'GDAS data was restored',
        `The ${this.what(op)} that ${op.requestedByName} asked for has finished. A restore point of the data as it was just before is kept under Backups and reset.`,
        'WARNING',
        op.id,
      );
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.logger.error({ id, err: message }, 'System operation failed');
      await this.prisma.systemOperation.update({
        where: { id },
        data: { status: 'FAILED', finishedAt: new Date(), error: message.slice(0, 500) },
      });
      await this.tell(
        op.kind === 'RESET_ALL' ? 'The reset of all data failed' : 'The restore failed',
        `The ${this.what(op)} that ${op.requestedByName} asked for did not run, and nothing was changed: ${message}`,
        'CRITICAL',
        op.id,
      );
    }
  }

  /** Every active Admin and Operations Manager, by email and in the app. */
  private async tell(
    title: string,
    details: string,
    severity: 'INFO' | 'WARNING' | 'CRITICAL',
    opId: string,
  ): Promise<void> {
    const people = await this.prisma.user.findMany({
      where: { role: { in: ['ADMIN', 'OPS_MANAGER'] }, status: 'ACTIVE' },
      select: { id: true },
    });
    for (const p of people) {
      try {
        await this.notifications.notify(p.id, 'alert.system_operation', {
          title,
          body: details,
          link: LINK,
          severity,
          entityType: 'SystemOperation',
          entityId: opId,
          emailTemplate: 'alert.system_operation',
          emailVars: { title, details },
        });
      } catch (e) {
        this.logger.warn({ userId: p.id, err: (e as Error).message }, 'Could not send a notice');
      }
    }
  }
}
