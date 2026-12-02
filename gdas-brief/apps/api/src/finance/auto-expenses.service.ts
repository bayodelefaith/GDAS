import { Injectable } from '@nestjs/common';
import { type BusinessDate, type DecimalInput, round2 } from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { bdToDate } from '../common/business-date';
import type { Prisma } from '../generated/prisma/client';
import { SequencesService } from '../settings/sequences.service';

type Tx = Prisma.TransactionClient;

/**
 * The categories the system books by itself (docs/13 #3, #4, #8, #12). They have no unit types, so the expense form never
 * offers them for a manual report; they appear in the P&L under these names.
 */
export const AUTO_CATEGORY = {
  WASTE: 'Stock loss: waste (auto)',
  EXPIRY: 'Stock loss: expiry (auto)',
  DAMAGE: 'Stock loss: damage (auto)',
  ADJUSTMENT: 'Stock loss: adjustment (auto)',
  COUNT_SHORTFALL: 'Stock loss: count shortfall (auto)',
  TRANSIT: 'Stock loss: in transit (auto)',
  BAD_DEBT: 'Bad debt (auto)',
  PRICE_VARIANCE: 'Purchase price variance (auto)',
  CASH_SHORTAGE: 'Cash shortage (auto)',
} as const;
export type AutoCategory = (typeof AUTO_CATEGORY)[keyof typeof AUTO_CATEGORY];

export interface AutoExpenseInput {
  unitId: string;
  date: BusinessDate;
  category: AutoCategory;
  description: string;
  amount: DecimalInput;
  source: 'AUTO_STOCK' | 'AUTO_REPAIR' | 'AUTO_BAD_DEBT' | 'AUTO_CASH';
  /** The document behind it, e.g. StockAdjustment / its id. With the category, this makes it happen once only. */
  refType: string;
  refId: string;
  actorId: string;
  locationId?: string | null;
  farmId?: string | null;
}

/**
 * Writes an APPROVED expense that the system books by itself, inside the caller's transaction, at most once per document
 * and category: approving again or retrying returns the one already written. Nothing is written for a zero amount.
 */
@Injectable()
export class AutoExpensesService {
  constructor(
    private readonly audit: AuditService,
    private readonly sequences: SequencesService,
  ) {}

  async record(tx: Tx, input: AutoExpenseInput): Promise<{ id: string } | null> {
    const amount = round2(input.amount);
    if (amount.lte(0)) return null;
    const category = await tx.expenseCategory.upsert({
      where: { name: input.category },
      update: {},
      create: { name: input.category, unitTypes: [] },
    });
    const existing = await tx.expense.findFirst({
      where: {
        source: input.source,
        sourceRefType: input.refType,
        sourceRefId: input.refId,
        categoryId: category.id,
      },
      select: { id: true },
    });
    if (existing) return existing;
    const now = new Date();
    const row = await tx.expense.create({
      data: {
        number: await this.sequences.next(tx, 'expense'),
        unitId: input.unitId,
        locationId: input.locationId ?? null,
        farmId: input.farmId ?? null,
        date: bdToDate(input.date),
        categoryId: category.id,
        description: input.description,
        amount: amount.toFixed(2),
        status: 'APPROVED',
        source: input.source,
        sourceRefType: input.refType,
        sourceRefId: input.refId,
        submittedById: input.actorId,
        approvedById: input.actorId,
        approvedAt: now,
        confirmedById: input.actorId,
        confirmedAt: now,
      },
    });
    await this.audit.record(
      {
        action: 'EXPENSE_AUTO_RECORDED',
        entityType: 'Expense',
        entityId: row.id,
        actorId: input.actorId,
        after: {
          number: row.number,
          category: input.category,
          amount: amount.toFixed(2),
          ref: `${input.refType}:${input.refId}`,
        },
      },
      tx,
    );
    return { id: row.id };
  }
}
