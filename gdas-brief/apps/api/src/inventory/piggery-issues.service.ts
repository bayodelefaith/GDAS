import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  type CreatePiggeryIssueInput,
  ErrorCode,
  Role,
  businessDate,
  dec,
  round2,
  round3,
} from '@gdas/shared';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { bdToDate } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SequencesService } from '../settings/sequences.service';
import { InventoryService } from './inventory.service';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaService;
const INCLUDE = { lines: { orderBy: { createdAt: 'asc' } } } satisfies Prisma.PiggeryIssueInclude;
type Full = Prisma.PiggeryIssueGetPayload<{ include: typeof INCLUDE }>;

const isOverseer = (u: Pick<AuthUser, 'role'>) =>
  u.role === Role.ADMIN || u.role === Role.OPS_MANAGER;

/** The expense category an issue is booked under, from what the item is (docs/modules/inventory.md §6). */
const categoryNameFor = (kind: string): 'Feed' | 'Drugs and vaccines' | 'Others' =>
  kind === 'FEED'
    ? 'Feed'
    : kind === 'VET_DRUG' || kind === 'VACCINE'
      ? 'Drugs and vaccines'
      : 'Others';

interface Issued {
  productId: string;
  batchId: string | null;
  qty: string;
  unitCost: string;
  lineCost: string;
}

/**
 * Issue to Piggery (docs/modules/inventory.md §6, decision D17). Feed and drugs bought through the stores are moved to the piggery;
 * the cost, at what the stock cost, is expensed to the piggery at once: one approved expense per category. An attendant records an
 * issue from their own store and it waits for the Operations Manager or Admin; what they record themselves goes straight through.
 * Goods bought for the piggery directly are issued the moment they are received.
 */
@Injectable()
export class PiggeryIssuesService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
    private readonly inventory: InventoryService,
    private readonly sequences: SequencesService,
  ) {}

  onModuleInit(): void {
    this.approvals.register('ISSUE_TO_PIGGERY', {
      onApproved: async (tx, req, by) => {
        const i = await tx.piggeryIssue.findUnique({ where: { id: req.entityId } });
        if (i?.status !== 'PENDING_APPROVAL') return;
        await this.post(tx, i.id, by, i.recordedById);
      },
      onRejected: async (tx, req, by) => {
        const done = await tx.piggeryIssue.updateMany({
          where: { id: req.entityId, status: 'PENDING_APPROVAL' },
          data: { status: 'DRAFT' },
        });
        if (done.count === 1)
          await this.audit.record(
            {
              action: 'PIGGERY_ISSUE_REJECTED',
              entityType: 'PiggeryIssue',
              entityId: req.entityId,
              actorId: by,
              reason: req.decisionNote,
            },
            tx,
          );
      },
      onCancelled: async () => undefined,
    });
  }

  // ------------------------------------------------------------------------------------------------ views

  private async view(i: Full, db: Db = this.prisma) {
    const { lines, issuedAt, ...rest } = i;
    const [products, place, expenses] = await Promise.all([
      db.product.findMany({
        where: { id: { in: lines.map((l) => l.productId) } },
        select: { id: true, name: true, baseUom: true },
      }),
      db.location.findUnique({ where: { id: i.sourceLocationId }, select: { name: true } }),
      db.expense.findMany({
        where: { sourceRefType: 'PiggeryIssue', sourceRefId: i.id },
        select: { id: true, number: true, category: { select: { name: true } } },
      }),
    ]);
    return {
      ...rest,
      issuedAt: issuedAt ? issuedAt.toISOString() : null,
      sourceLocationName: place?.name ?? null,
      lines: lines.map((l) => ({
        ...l,
        productName: products.find((p) => p.id === l.productId)?.name ?? null,
        baseUom: products.find((p) => p.id === l.productId)?.baseUom ?? null,
      })),
      expenses: expenses.map((e) => ({ id: e.id, number: e.number, category: e.category.name })),
    };
  }

  private async load(id: string, user: AuthUser, db: Db = this.prisma): Promise<Full> {
    const i = await db.piggeryIssue.findUnique({ where: { id }, include: INCLUDE });
    const scope = locationScope(user);
    if (!i || (scope && !scope.includes(i.sourceLocationId)))
      throw new AppError(ErrorCode.NOT_FOUND, 'Issue not found.');
    return i;
  }

  async list(
    q: {
      status?: string | undefined;
      sourceLocationId?: string | undefined;
      page: number;
      pageSize: number;
    },
    user: AuthUser,
  ) {
    const scope = locationScope(user);
    const where: Prisma.PiggeryIssueWhereInput = {
      ...(scope ? { sourceLocationId: { in: scope } } : {}),
      ...(q.status ? { status: q.status as Full['status'] } : {}),
      ...(q.sourceLocationId ? { sourceLocationId: q.sourceLocationId } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.piggeryIssue.count({ where }),
      this.prisma.piggeryIssue.findMany({
        where,
        include: INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    const items = [];
    for (const r of rows) items.push(await this.view(r));
    return { items, page: q.page, pageSize: q.pageSize, total };
  }

  async get(id: string, user: AuthUser) {
    return this.view(await this.load(id, user));
  }

  // ------------------------------------------------------------------------------------------------ recording

  async create(input: CreatePiggeryIssueInput, user: AuthUser) {
    const scope = locationScope(user);
    if (scope && !scope.includes(input.sourceLocationId))
      throw new AppError(ErrorCode.FORBIDDEN, 'You can only issue from your own store.');
    const loc = await this.prisma.location.findUnique({ where: { id: input.sourceLocationId } });
    if (!loc?.isActive || !['STORE', 'CENTRAL', 'FARM'].includes(loc.type))
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Choose a store to issue from.');
    const products = await this.prisma.product.findMany({
      where: { id: { in: input.lines.map((l) => l.productId) } },
    });
    for (const l of input.lines) {
      const p = products.find((x) => x.id === l.productId);
      if (!p?.isActive || p.type !== 'INPUT')
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'Only feed, drugs and other stock items can be issued.',
        );
      if (!p.allowDecimalQty && !round3(l.qty).isInteger())
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          `${p.name} can only be issued in whole units.`,
        );
      if (l.batchId) {
        const b = await this.prisma.batch.findUnique({ where: { id: l.batchId } });
        if (b?.productId !== p.id)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'That batch does not belong to the product.',
          );
      }
    }
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.piggeryIssue.create({
        data: {
          number: await this.sequences.next(tx, 'piggeryIssue'),
          sourceLocationId: input.sourceLocationId,
          recordedById: user.id,
          notes: input.notes ?? null,
          lines: {
            create: input.lines.map((l) => ({
              productId: l.productId,
              batchId: l.batchId ?? null,
              qty: l.qty,
            })),
          },
        },
        include: INCLUDE,
      });
      await this.audit.record(
        {
          action: 'PIGGERY_ISSUE_CREATED',
          entityType: 'PiggeryIssue',
          entityId: row.id,
          after: { number: row.number, lines: input.lines.length },
        },
        tx,
      );
      return this.view(row, tx);
    });
  }

  /** The Admin and Operations Manager's own issues go straight through; an attendant's waits for one of them. */
  async submit(id: string, user: AuthUser) {
    const before = await this.load(id, user);
    return this.prisma.$transaction(async (tx) => {
      if (isOverseer(user)) {
        const claimed = await tx.piggeryIssue.updateMany({
          where: { id, status: 'DRAFT' },
          data: { status: 'PENDING_APPROVAL' },
        });
        if (claimed.count === 0)
          throw new AppError(ErrorCode.INVALID_STATE, 'Only a draft can be issued.');
        await this.post(tx, id, user.id, user.id);
      } else {
        const claimed = await tx.piggeryIssue.updateMany({
          where: { id, status: 'DRAFT' },
          data: { status: 'PENDING_APPROVAL' },
        });
        if (claimed.count === 0)
          throw new AppError(ErrorCode.INVALID_STATE, 'Only a draft can be submitted.');
        await this.approvals.request(
          {
            type: 'ISSUE_TO_PIGGERY',
            entityType: 'PiggeryIssue',
            entityId: id,
            summary: `Issue to the piggery ${before.number}: ${before.lines.length} item${before.lines.length === 1 ? '' : 's'}`,
          },
          user,
          tx,
        );
        await this.audit.record(
          {
            action: 'PIGGERY_ISSUE_SUBMITTED',
            entityType: 'PiggeryIssue',
            entityId: id,
            after: { status: 'PENDING_APPROVAL' },
          },
          tx,
        );
      }
      return this.view(await this.load(id, user, tx), tx);
    });
  }

  async cancel(id: string, reason: string, user: AuthUser) {
    const before = await this.load(id, user);
    if (before.status !== 'DRAFT' && before.status !== 'PENDING_APPROVAL')
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'An issue that has gone out cannot be cancelled. Correct it with a stock adjustment.',
      );
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.piggeryIssue.updateMany({
        where: { id, status: before.status },
        data: {
          status: 'CANCELLED',
          notes: [before.notes, `Cancelled: ${reason}`].filter(Boolean).join('\n'),
        },
      });
      if (claimed.count === 0)
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'This issue was just changed. Reload it and try again.',
        );
      await this.approvals.cancelForEntity(tx, 'PiggeryIssue', id);
      await this.audit.record(
        {
          action: 'PIGGERY_ISSUE_CANCELLED',
          entityType: 'PiggeryIssue',
          entityId: id,
          before: { status: before.status },
          after: { status: 'CANCELLED' },
          reason,
        },
        tx,
      );
      return this.view(await this.load(id, user, tx), tx);
    });
  }

  // ------------------------------------------------------------------------------------------------ posting

  /** Takes the stock out (first expiry first), prices it at what it cost, and expenses it to the piggery. */
  private async post(
    tx: Tx,
    issueId: string,
    approvedById: string,
    actorId: string,
  ): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "piggery_issues" WHERE "id" = ${issueId} FOR UPDATE`;
    const issue = await tx.piggeryIssue.findUniqueOrThrow({
      where: { id: issueId },
      include: INCLUDE,
    });
    await this.inventory.lockBalances(
      tx,
      issue.lines.map((l) => ({ productId: l.productId, locationId: issue.sourceLocationId })),
    );
    const done: Issued[] = [];
    for (const line of issue.lines) {
      const product = await tx.product.findUniqueOrThrow({
        where: { id: line.productId },
        include: { category: true },
      });
      const moves = await this.inventory.issue(tx, {
        type: 'ISSUE_TO_PIGGERY',
        productId: line.productId,
        locationId: issue.sourceLocationId,
        batchId: line.batchId,
        qty: line.qty.toString(),
        refType: 'PiggeryIssue',
        refId: issue.id,
        refLineId: line.id,
        reason: 'Issued to the piggery',
        createdById: actorId,
      });
      const note =
        product.category.kind === 'VET_DRUG' || product.category.kind === 'VACCINE'
          ? this.withdrawalNote(product)
          : null;
      const first = moves[0]!;
      for (const [n, m] of moves.entries()) {
        const qty = m.qty.abs().toFixed(3);
        const lineCost = round2(dec(qty).times(m.unitCost.toString())).toFixed(2);
        done.push({
          productId: line.productId,
          batchId: m.batchId,
          qty,
          unitCost: m.unitCost.toFixed(4),
          lineCost,
        });
        if (n === 0)
          await tx.piggeryIssueLine.update({
            where: { id: line.id },
            data: {
              batchId: first.batchId,
              qty,
              unitCost: m.unitCost.toFixed(4),
              lineCost,
              withdrawalNote: note,
            },
          });
        else
          await tx.piggeryIssueLine.create({
            data: {
              issueId: issue.id,
              productId: line.productId,
              batchId: m.batchId,
              qty,
              unitCost: m.unitCost.toFixed(4),
              lineCost,
              withdrawalNote: note,
            },
          });
      }
    }
    await this.expense(tx, issue.id, issue.number, done, approvedById, issue.recordedById);
    await tx.piggeryIssue.update({
      where: { id: issue.id },
      data: {
        status: 'ISSUED',
        approvedById,
        issuedAt: new Date(),
        totalCost: done.reduce((a, d) => a.plus(d.lineCost), dec(0)).toFixed(2),
      },
    });
    await this.audit.record(
      {
        action: 'PIGGERY_ISSUED',
        entityType: 'PiggeryIssue',
        entityId: issue.id,
        actorId: approvedById,
        after: {
          number: issue.number,
          lines: done.length,
          totalCost: done.reduce((a, d) => a.plus(d.lineCost), dec(0)).toFixed(2),
        },
      },
      tx,
    );
  }

  private withdrawalNote(p: {
    withdrawalDaysMeat: number | null;
    withdrawalDaysMilk: number | null;
    withdrawalDaysEggs: number | null;
  }): string | null {
    const parts = [
      p.withdrawalDaysMeat !== null ? `meat ${p.withdrawalDaysMeat} days` : null,
      p.withdrawalDaysMilk !== null ? `milk ${p.withdrawalDaysMilk} days` : null,
      p.withdrawalDaysEggs !== null ? `eggs ${p.withdrawalDaysEggs} days` : null,
    ].filter(Boolean);
    return parts.length ? `Withdrawal: ${parts.join(', ')}` : null;
  }

  /** One approved expense in the piggery's unit for each category the issue falls under. Nothing at no cost. */
  private async expense(
    tx: Tx,
    issueId: string,
    number: string,
    lines: Issued[],
    approvedById: string,
    recordedById: string,
  ) {
    const products = await tx.product.findMany({
      where: { id: { in: [...new Set(lines.map((l) => l.productId))] } },
      include: { category: true },
    });
    const byCategory = new Map<string, string>();
    for (const l of lines) {
      const kind = products.find((p) => p.id === l.productId)!.category.kind;
      const name = categoryNameFor(kind);
      byCategory.set(
        name,
        dec(byCategory.get(name) ?? 0)
          .plus(l.lineCost)
          .toFixed(2),
      );
    }
    const unit = await tx.unit.findFirstOrThrow({ where: { type: 'PIGGERY' } });
    const ids: string[] = [];
    for (const [name, amount] of byCategory) {
      if (dec(amount).lte(0)) continue;
      const cat = await tx.expenseCategory.findUniqueOrThrow({ where: { name } });
      const e = await tx.expense.create({
        data: {
          number: await this.sequences.next(tx, 'expense'),
          unitId: unit.id,
          date: bdToDate(businessDate()),
          categoryId: cat.id,
          description: `Issued to the piggery: ${number} (${name.toLowerCase()})`,
          amount,
          status: 'APPROVED',
          source: 'AUTO_PIGGERY_ISSUE',
          sourceRefType: 'PiggeryIssue',
          sourceRefId: issueId,
          submittedById: recordedById,
          approvedById,
          approvedAt: new Date(),
        },
      });
      ids.push(e.id);
    }
    if (ids.length === 1)
      await tx.piggeryIssue.update({ where: { id: issueId }, data: { expenseId: ids[0]! } });
  }

  /**
   * Goods bought for the piggery arrive at the internal receiving place and go straight on to the piggery in the same transaction,
   * so the stock nets to zero there and the cost is expensed at once (docs/modules/inventory.md §6). Called by the goods receipt.
   */
  async issueFromReceiving(
    tx: Tx,
    input: {
      receivingLocationId: string;
      grnNumber: string;
      user: Pick<AuthUser, 'id'>;
      lines: { productId: string; batchId: string | null; qty: string }[];
    },
  ): Promise<string> {
    const issue = await tx.piggeryIssue.create({
      data: {
        number: await this.sequences.next(tx, 'piggeryIssue'),
        sourceLocationId: input.receivingLocationId,
        recordedById: input.user.id,
        notes: `Delivered straight to the piggery: goods received ${input.grnNumber}`,
        status: 'PENDING_APPROVAL',
        lines: {
          create: input.lines.map((l) => ({
            productId: l.productId,
            batchId: l.batchId,
            qty: l.qty,
          })),
        },
      },
    });
    await this.post(tx, issue.id, input.user.id, input.user.id);
    return issue.id;
  }
}
