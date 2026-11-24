import { Injectable } from '@nestjs/common';
import {
  type BusinessDate,
  type CloseMonthInput,
  ErrorCode,
  type ReopenMonthInput,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertAdmin } from './finance-figures.service';

type Db = Prisma.TransactionClient | PrismaService;

/**
 * Closing a month (docs/modules/finance.md §6): documents dated in a closed month cannot be created or edited, except by the
 * Admin with a reason. Store day-close locks apply on their own. Admin only.
 */
@Injectable()
export class ClosedPeriodService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list() {
    const rows = await this.prisma.closedPeriod.findMany({ orderBy: { month: 'desc' } });
    return rows.map((r) => ({
      id: r.id,
      month: dateToBd(r.month).slice(0, 7),
      closedById: r.closedById,
      closedAt: r.closedAt,
      reopenedAt: r.reopenedAt,
      reopenedById: r.reopenedById,
      reason: r.reason,
      isClosed: r.reopenedAt === null,
    }));
  }

  /** Is the month holding this date closed right now? */
  async isClosed(date: BusinessDate, db: Db = this.prisma): Promise<boolean> {
    const row = await db.closedPeriod.findUnique({
      where: { month: bdToDate(`${date.slice(0, 7)}-01`) },
    });
    return Boolean(row && row.reopenedAt === null);
  }

  /**
   * Call before creating or changing a document dated `date`. In a closed month only the Admin may go on, and only with a
   * reason; everyone else is told the month is closed.
   */
  async assertOpen(
    date: BusinessDate,
    user: Pick<AuthUser, 'role'>,
    opts: { reason?: string } = {},
    db: Db = this.prisma,
  ): Promise<void> {
    if (!(await this.isClosed(date, db))) return;
    if (user.role === 'ADMIN' && opts.reason && opts.reason.trim().length >= 5) return;
    throw new AppError(
      ErrorCode.INVALID_STATE,
      user.role === 'ADMIN'
        ? `${date.slice(0, 7)} is closed. Give a reason to change it, or reopen the month.`
        : `${date.slice(0, 7)} is closed. Ask the Admin to change anything dated in it.`,
    );
  }

  async close(input: CloseMonthInput, user: AuthUser) {
    assertAdmin(user, 'Closing a month');
    const month = bdToDate(`${input.month}-01`);
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.closedPeriod.findUnique({ where: { month } });
      if (existing && existing.reopenedAt === null)
        throw new AppError(ErrorCode.INVALID_STATE, `${input.month} is already closed.`);
      const row = existing
        ? await tx.closedPeriod.update({
            where: { id: existing.id },
            data: {
              closedById: user.id,
              closedAt: new Date(),
              reopenedAt: null,
              reopenedById: null,
              reason: null,
            },
          })
        : await tx.closedPeriod.create({ data: { month, closedById: user.id } });
      await this.audit.record(
        {
          action: 'MONTH_CLOSED',
          entityType: 'ClosedPeriod',
          entityId: row.id,
          actorId: user.id,
          before: existing ? { reopened: true } : null,
          after: { month: input.month },
        },
        tx,
      );
      return { id: row.id, month: input.month, isClosed: true };
    });
  }

  async reopen(input: ReopenMonthInput, user: AuthUser) {
    assertAdmin(user, 'Reopening a month');
    const month = bdToDate(`${input.month}-01`);
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.closedPeriod.findUnique({ where: { month } });
      if (!row || row.reopenedAt !== null)
        throw new AppError(ErrorCode.INVALID_STATE, `${input.month} is not closed.`);
      await tx.closedPeriod.update({
        where: { id: row.id },
        data: { reopenedAt: new Date(), reopenedById: user.id, reason: input.reason },
      });
      await this.audit.record(
        {
          action: 'MONTH_REOPENED',
          entityType: 'ClosedPeriod',
          entityId: row.id,
          actorId: user.id,
          before: { month: input.month, closed: true },
          after: { closed: false },
          reason: input.reason,
        },
        tx,
      );
      return { id: row.id, month: input.month, isClosed: false };
    });
  }
}
