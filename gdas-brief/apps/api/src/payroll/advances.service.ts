import { Injectable } from '@nestjs/common';
import { type CreateAdvanceInput, ErrorCode, Role, dec, round2, toMoneyString } from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import type { AuthUser } from '../common/request-context';
import { PrismaService } from '../prisma/prisma.service';
import { SequencesService } from '../settings/sequences.service';

/**
 * Salary advances (docs/modules/payroll.md §5). Raised for an employee, approved by the Admin or Operations Manager, and recovered
 * automatically in each run until the balance is gone. A second advance while one is active needs the Admin. Recovery never makes a
 * net pay negative; what the pay cannot cover stays on the balance.
 */
@Injectable()
export class AdvancesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: SequencesService,
  ) {}

  async list(q: { employeeId?: string; status?: string }) {
    const rows = await this.prisma.advance.findMany({
      where: {
        ...(q.employeeId ? { employeeId: q.employeeId } : {}),
        ...(q.status ? { status: q.status as never } : {}),
      },
      include: { employee: { select: { fullName: true, staffCode: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(({ employee, ...a }) => ({
      ...a,
      employeeName: employee.fullName,
      staffCode: employee.staffCode,
    }));
  }

  async get(id: string) {
    const a = await this.prisma.advance.findUnique({
      where: { id },
      include: {
        employee: { select: { fullName: true, staffCode: true } },
        repayments: { orderBy: { at: 'asc' } },
      },
    });
    if (!a) throw new AppError(ErrorCode.NOT_FOUND, 'Advance not found.');
    const { employee, ...rest } = a;
    return { ...rest, employeeName: employee.fullName, staffCode: employee.staffCode };
  }

  async create(input: CreateAdvanceInput, user: AuthUser) {
    const emp = await this.prisma.employee.findUnique({ where: { id: input.employeeId } });
    if (!emp || emp.status === 'EXITED')
      throw new AppError(ErrorCode.NOT_FOUND, 'Employee not found.');
    const amount = round2(dec(input.amount));
    let instalment: string | null = null;
    if (input.plan === 'INSTALMENTS') {
      const each = input.instalmentAmount
        ? round2(dec(input.instalmentAmount))
        : round2(amount.div(input.instalments!));
      if (each.lte(0) || each.gt(amount))
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'The instalment must be above zero and no more than the advance.',
        );
      instalment = toMoneyString(each);
    }
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.advance.create({
        data: {
          number: await this.sequences.next(tx, 'advance'),
          employeeId: input.employeeId,
          amount: toMoneyString(amount),
          balance: toMoneyString(amount),
          reason: input.reason,
          plan: input.plan,
          instalmentAmount: instalment,
          instalments: input.instalments ?? null,
          requestedById: user.id,
        },
      });
      await this.audit.record(
        {
          action: 'ADVANCE_REQUESTED',
          entityType: 'Advance',
          entityId: row.id,
          actorId: user.id,
          before: null,
          after: {
            number: row.number,
            employee: emp.staffCode,
            amount: toMoneyString(amount),
            plan: input.plan,
            instalment,
          },
        },
        tx,
      );
      return { id: row.id, number: row.number, status: row.status };
    });
  }

  async approve(id: string, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const a = await tx.advance.findUnique({ where: { id } });
      if (!a) throw new AppError(ErrorCode.NOT_FOUND, 'Advance not found.');
      if (a.status !== 'PENDING')
        throw new AppError(ErrorCode.INVALID_STATE, 'Only a pending advance can be approved.');
      const active = await tx.advance.count({
        where: { employeeId: a.employeeId, status: 'ACTIVE' },
      });
      if (active > 0 && user.role !== Role.ADMIN)
        throw new AppError(
          ErrorCode.THRESHOLD_EXCEEDED,
          'This employee already has an advance running. A second one needs the Admin.',
        );
      await tx.advance.update({
        where: { id },
        data: { status: 'ACTIVE', approvedById: user.id, approvedAt: new Date() },
      });
      await this.audit.record(
        {
          action: 'ADVANCE_APPROVED',
          entityType: 'Advance',
          entityId: id,
          actorId: user.id,
          before: { status: 'PENDING' },
          after: { status: 'ACTIVE', secondAdvance: active > 0 },
        },
        tx,
      );
      return { id, status: 'ACTIVE' as const };
    });
  }

  async cancel(id: string, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const a = await tx.advance.findUnique({
        where: { id },
        include: { _count: { select: { repayments: true } } },
      });
      if (!a) throw new AppError(ErrorCode.NOT_FOUND, 'Advance not found.');
      if (a.status !== 'PENDING' && !(a.status === 'ACTIVE' && a._count.repayments === 0))
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'An advance that has been repaid in part cannot be cancelled.',
        );
      await tx.advance.update({ where: { id }, data: { status: 'CANCELLED' } });
      await this.audit.record(
        {
          action: 'ADVANCE_CANCELLED',
          entityType: 'Advance',
          entityId: id,
          actorId: user.id,
          before: { status: a.status },
          after: { status: 'CANCELLED' },
        },
        tx,
      );
      return { id, status: 'CANCELLED' as const };
    });
  }

  /** A cash repayment taken outside payroll. */
  async repay(id: string, input: { amount: string; note?: string }, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const a = await tx.advance.findUnique({ where: { id } });
      if (!a) throw new AppError(ErrorCode.NOT_FOUND, 'Advance not found.');
      if (a.status !== 'ACTIVE')
        throw new AppError(ErrorCode.INVALID_STATE, 'Only a running advance can be repaid.');
      const amount = round2(dec(input.amount));
      if (amount.gt(dec(a.balance.toString())))
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'That is more than is still owed.');
      const balance = dec(a.balance.toString()).minus(amount);
      await tx.advanceRepayment.create({
        data: {
          advanceId: id,
          amount: toMoneyString(amount),
          note: input.note ?? 'Repaid in cash',
        },
      });
      await tx.advance.update({
        where: { id },
        data: { balance: toMoneyString(balance), status: balance.isZero() ? 'SETTLED' : 'ACTIVE' },
      });
      await this.audit.record(
        {
          action: 'ADVANCE_REPAID',
          entityType: 'Advance',
          entityId: id,
          actorId: user.id,
          before: { balance: a.balance.toString() },
          after: { balance: toMoneyString(balance), repaid: toMoneyString(amount) },
        },
        tx,
      );
      return {
        id,
        balance: toMoneyString(balance),
        status: balance.isZero() ? ('SETTLED' as const) : ('ACTIVE' as const),
      };
    });
  }
}
