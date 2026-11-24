import { Injectable } from '@nestjs/common';
import {
  type BusinessDate,
  ErrorCode,
  type RecurringExpenseRuleInput,
  type UpdateRecurringExpenseRuleInput,
  businessDate,
  recurringDueDates,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { PrismaService } from '../prisma/prisma.service';
import { SequencesService } from '../settings/sequences.service';
import { ClosedPeriodService } from './closed-period.service';
import { assertFinance } from './finance-figures.service';

/**
 * Recurring expense rules (docs/modules/finance.md §2): rent, a standing fee, a monthly subscription. On the scheduled day the
 * system writes an approved expense for the unit (source RECURRING), exactly once per date. The Admin and Operations Manager
 * keep the rules.
 */
@Injectable()
export class RecurringExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: SequencesService,
    private readonly closed: ClosedPeriodService,
  ) {}

  private view(r: Awaited<ReturnType<PrismaService['recurringExpenseRule']['findFirstOrThrow']>>) {
    return {
      ...r,
      startDate: dateToBd(r.startDate),
      endDate: r.endDate ? dateToBd(r.endDate) : null,
      lastRunDate: r.lastRunDate ? dateToBd(r.lastRunDate) : null,
    };
  }

  async list(user: AuthUser) {
    assertFinance(user);
    const rows = await this.prisma.recurringExpenseRule.findMany({
      orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
    });
    return rows.map((r) => this.view(r));
  }

  async create(input: RecurringExpenseRuleInput, user: AuthUser) {
    assertFinance(user);
    const [unit, category] = await Promise.all([
      this.prisma.unit.findUnique({ where: { id: input.unitId } }),
      this.prisma.expenseCategory.findUnique({ where: { id: input.categoryId } }),
    ]);
    if (!unit) throw new AppError(ErrorCode.NOT_FOUND, 'Unit not found.');
    if (!category || !category.isActive)
      throw new AppError(ErrorCode.NOT_FOUND, 'Expense category not found.');
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.recurringExpenseRule.create({
        data: {
          unitId: input.unitId,
          categoryId: input.categoryId,
          description: input.description,
          amount: input.amount,
          frequency: input.frequency,
          dayOfPeriod: input.dayOfPeriod,
          startDate: bdToDate(input.startDate),
          endDate: input.endDate ? bdToDate(input.endDate) : null,
          createdById: user.id,
        },
      });
      await this.audit.record(
        {
          action: 'RECURRING_EXPENSE_CREATED',
          entityType: 'RecurringExpenseRule',
          entityId: row.id,
          actorId: user.id,
          before: null,
          after: input,
        },
        tx,
      );
      return this.view(row);
    });
  }

  async update(id: string, input: UpdateRecurringExpenseRuleInput, user: AuthUser) {
    assertFinance(user);
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.recurringExpenseRule.findUnique({ where: { id } });
      if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Rule not found.');
      if (
        input.categoryId &&
        !(await tx.expenseCategory.findUnique({ where: { id: input.categoryId } }))
      )
        throw new AppError(ErrorCode.NOT_FOUND, 'Expense category not found.');
      const row = await tx.recurringExpenseRule.update({
        where: { id },
        data: {
          ...(input.categoryId ? { categoryId: input.categoryId } : {}),
          ...(input.description ? { description: input.description } : {}),
          ...(input.amount ? { amount: input.amount } : {}),
          ...(input.dayOfPeriod ? { dayOfPeriod: input.dayOfPeriod } : {}),
          ...(input.endDate !== undefined
            ? { endDate: input.endDate ? bdToDate(input.endDate) : null }
            : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      });
      await this.audit.record(
        {
          action: 'RECURRING_EXPENSE_UPDATED',
          entityType: 'RecurringExpenseRule',
          entityId: id,
          actorId: user.id,
          before: this.view(before),
          after: input,
        },
        tx,
      );
      return this.view(row);
    });
  }

  /**
   * Writes the expenses that have come due, up to `asOf` (default today in Lagos). Safe to run again: each rule remembers the
   * last date it generated, and a closed month is skipped (the Admin generates it by hand after reopening). Returns what was made.
   */
  async generateDue(
    asOf: BusinessDate = businessDate(),
  ): Promise<{ created: number; skippedClosed: number }> {
    const rules = await this.prisma.recurringExpenseRule.findMany({ where: { isActive: true } });
    let created = 0;
    let skippedClosed = 0;
    for (const rule of rules) {
      const dates = recurringDueDates(
        {
          frequency: rule.frequency,
          dayOfPeriod: rule.dayOfPeriod,
          startDate: dateToBd(rule.startDate),
          endDate: rule.endDate ? dateToBd(rule.endDate) : null,
          lastRunDate: rule.lastRunDate ? dateToBd(rule.lastRunDate) : null,
        },
        asOf,
      );
      for (const date of dates) {
        if (await this.closed.isClosed(date)) {
          skippedClosed += 1;
          break; // keep the order: later dates wait behind a closed one
        }
        await this.prisma.$transaction(async (tx) => {
          const fresh = await tx.recurringExpenseRule.findUnique({ where: { id: rule.id } });
          if (!fresh || (fresh.lastRunDate && dateToBd(fresh.lastRunDate) >= date)) return;
          const number = await this.sequences.next(tx, 'expense');
          const expense = await tx.expense.create({
            data: {
              number,
              unitId: rule.unitId,
              date: bdToDate(date),
              categoryId: rule.categoryId,
              description: rule.description,
              amount: rule.amount,
              receiptFileIds: [],
              status: 'APPROVED',
              source: 'RECURRING',
              sourceRefType: 'RecurringExpenseRule',
              sourceRefId: rule.id,
              recurringRuleId: rule.id,
              submittedById: rule.createdById,
              // Whoever set the rule up authorised every expense it writes.
              approvedById: rule.createdById,
              approvedAt: new Date(),
            },
          });
          await tx.recurringExpenseRule.update({
            where: { id: rule.id },
            data: { lastRunDate: bdToDate(date) },
          });
          await this.audit.record(
            {
              action: 'EXPENSE_AUTO_CREATED',
              entityType: 'Expense',
              entityId: expense.id,
              actorId: null,
              before: null,
              after: { number, date, rule: rule.id, amount: rule.amount.toString() },
            },
            tx,
          );
          created += 1;
        });
      }
    }
    return { created, skippedClosed };
  }
}
