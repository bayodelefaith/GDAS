import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ErrorCode, Role, businessDate, dec, formatNaira, round2, round3 } from '@gdas/shared';
import { subject } from '@casl/ability';
import { AuditService } from '../audit/audit.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { AbilityService } from '../authz/ability.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import type { AuthUser } from '../common/request-context';
import { AUTO_CATEGORY, AutoExpensesService } from '../finance/auto-expenses.service';
import { type ApprovalRequest, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SequencesService } from '../settings/sequences.service';
import { SettingsService } from '../settings/settings.service';
import { InventoryService } from './inventory.service';

type Tx = Prisma.TransactionClient;
const STOCK_LOCATION_TYPES = ['STORE', 'FARM', 'SUPPLY_HOLDING', 'CENTRAL'];
// D42: the Sales Manager approves counts at their stores, so sees what the books expect there (every path is store-scoped).
const privileged = (u: Pick<AuthUser, 'role'>) =>
  u.role === Role.ADMIN || u.role === Role.OPS_MANAGER || u.role === Role.SALES_MANAGER;

@Injectable()
export class CountsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
    private readonly abilities: AbilityService,
    private readonly inventory: InventoryService,
    private readonly sequences: SequencesService,
    private readonly settings: SettingsService,
    private readonly autoExpenses: AutoExpensesService,
  ) {}

  onModuleInit(): void {
    this.approvals.register('COUNT_VARIANCE', {
      onApproved: (tx, req, by) => this.postVariances(tx, req, by),
      onRejected: async (tx, req) => {
        await tx.stockCount.updateMany({
          where: { id: req.entityId, status: 'SUBMITTED' },
          data: { status: 'REJECTED', version: { increment: 1 } },
        });
        await this.audit.record(
          {
            action: 'STOCK_COUNT_REJECTED',
            entityType: 'StockCount',
            entityId: req.entityId,
            reason: req.decisionNote,
          },
          tx,
        );
      },
      onCancelled: async () => undefined,
    });
  }

  private async assertCan(
    user: AuthUser,
    action: 'create' | 'read' | 'update',
    locationId: string,
  ) {
    if (
      !(await this.abilities.forUser(user)).can(
        action,
        subject('StockCount', { locationId }) as never,
      )
    ) {
      throw new AppError(ErrorCode.FORBIDDEN, 'You can only count stock at your own location.');
    }
  }

  /** Stock at a moment in time, straight from the ledger: what the books said when a line was counted. */
  private async ledgerAt(
    tx: Tx,
    productId: string,
    locationId: string,
    batchId: string | null,
    at: Date,
  ): Promise<Prisma.Decimal> {
    const r = await tx.stockMovement.aggregate({
      where: { productId, locationId, batchId, at: { lte: at } },
      _sum: { qty: true },
    });
    return r._sum.qty ?? new Prisma.Decimal(0);
  }

  private async load(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "stock_counts" WHERE "id" = ${id} FOR UPDATE`;
    const c = await tx.stockCount.findUnique({ where: { id }, include: { lines: true } });
    if (!c) throw new AppError(ErrorCode.NOT_FOUND, 'Stock count not found.');
    return c;
  }

  // ------------------------------------------------------------------ create

  async create(
    user: AuthUser,
    input: {
      locationId: string;
      scope: 'FULL' | 'CATEGORY' | 'SELECTED';
      categoryId?: string;
      productIds?: string[];
      notes?: string;
    },
  ) {
    await this.assertCan(user, 'create', input.locationId);
    const id = await this.prisma.$transaction(async (tx) => {
      const loc = await tx.location.findUnique({ where: { id: input.locationId } });
      if (!loc || !loc.isActive || !STOCK_LOCATION_TYPES.includes(loc.type))
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Choose a valid stock location.');
      const open = await tx.stockCount.count({
        where: {
          locationId: input.locationId,
          status: 'OPEN',
          scope: input.scope === 'FULL' ? 'FULL' : undefined,
        },
      });
      if (input.scope === 'FULL' && open > 0)
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'A full count is already open at this location.',
        );

      const productWhere: Prisma.ProductWhereInput = {
        type: { not: 'SERVICE' },
        ...(input.scope === 'CATEGORY' ? { categoryId: input.categoryId } : {}),
        ...(input.scope === 'SELECTED' ? { id: { in: input.productIds } } : {}),
      };
      const products = await tx.product.findMany({
        where: productWhere,
        include: { stockBalances: { where: { locationId: input.locationId } } },
      });
      if (input.scope === 'SELECTED' && products.length !== new Set(input.productIds).size)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'One of the products does not exist or is a service.',
        );
      // FULL and CATEGORY list what the books say is here; SELECTED lists exactly what was asked for.
      const chosen =
        input.scope === 'SELECTED'
          ? products
          : products.filter((p) => p.stockBalances.some((b) => !b.qtyOnHand.isZero()));
      if (chosen.length === 0)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'There is no stock to count with those choices.',
        );

      const number = await this.sequences.next(tx, 'stockCount');
      const count = await tx.stockCount.create({
        data: {
          number,
          locationId: input.locationId,
          scope: input.scope,
          categoryId: input.scope === 'CATEGORY' ? input.categoryId : null,
          startedById: user.id,
          notes: input.notes ?? null,
        },
      });

      const lines: Prisma.StockCountLineCreateManyInput[] = [];
      for (const p of chosen) {
        if (p.tracksBatch) {
          const bbs = await tx.batchBalance.findMany({
            where: { locationId: input.locationId, batch: { productId: p.id }, qty: { not: 0 } },
          });
          if (bbs.length === 0 && input.scope === 'SELECTED') continue; // nothing batch-level to count yet; add the batch with add-item
          for (const b of bbs)
            lines.push({
              countId: count.id,
              productId: p.id,
              batchId: b.batchId,
              expectedQty: b.qty,
            });
        } else {
          lines.push({
            countId: count.id,
            productId: p.id,
            batchId: null,
            expectedQty: p.stockBalances[0]?.qtyOnHand ?? 0,
          });
        }
      }
      if (lines.length === 0)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'There is no stock to count with those choices.',
        );
      await tx.stockCountLine.createMany({ data: lines });
      await this.audit.record(
        {
          action: 'STOCK_COUNT_STARTED',
          entityType: 'StockCount',
          entityId: count.id,
          after: { number, locationId: input.locationId, scope: input.scope, lines: lines.length },
        },
        tx,
      );
      return count.id;
    });
    return this.get(user, id);
  }

  /** Adds something found on the shelf that the books did not list. */
  async addItem(user: AuthUser, id: string, input: { productId: string; batchId?: string | null }) {
    await this.prisma.$transaction(async (tx) => {
      const c = await this.load(tx, id);
      await this.assertCan(user, 'update', c.locationId);
      if (c.status !== 'OPEN')
        throw new AppError(ErrorCode.INVALID_STATE, 'This count is no longer open.');
      const p = await tx.product.findUnique({ where: { id: input.productId } });
      if (!p || p.type === 'SERVICE')
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Choose a stock product.');
      if (p.tracksBatch && !input.batchId)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          `${p.name} is batch tracked: choose the batch.`,
        );
      if (!p.tracksBatch && input.batchId)
        throw new AppError(ErrorCode.VALIDATION_FAILED, `${p.name} does not track batches.`);
      if (
        input.batchId &&
        (await tx.batch.findUnique({ where: { id: input.batchId } }))?.productId !== p.id
      )
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'That batch does not belong to the product.',
        );
      if (
        c.lines.some((l) => l.productId === p.id && (l.batchId ?? null) === (input.batchId ?? null))
      )
        throw new AppError(ErrorCode.DUPLICATE, 'That item is already on the count.');
      const expected = await this.ledgerAt(
        tx,
        p.id,
        c.locationId,
        input.batchId ?? null,
        c.createdAt,
      );
      await tx.stockCountLine.create({
        data: {
          countId: id,
          productId: p.id,
          batchId: input.batchId ?? null,
          expectedQty: expected,
        },
      });
      await this.audit.record(
        { action: 'STOCK_COUNT_ITEM_ADDED', entityType: 'StockCount', entityId: id, after: input },
        tx,
      );
    });
    return this.get(user, id);
  }

  async putLines(
    user: AuthUser,
    id: string,
    lines: { lineId: string; countedQty: string | null; note?: string }[],
  ) {
    await this.prisma.$transaction(async (tx) => {
      const c = await this.load(tx, id);
      await this.assertCan(user, 'update', c.locationId);
      if (c.status !== 'OPEN')
        throw new AppError(ErrorCode.INVALID_STATE, 'This count is no longer open.');
      const products = await tx.product.findMany({
        where: { id: { in: c.lines.map((l) => l.productId) } },
        select: { id: true, name: true, allowDecimalQty: true },
      });
      const prod = new Map(products.map((p) => [p.id, p]));
      for (const l of lines) {
        const line = c.lines.find((x) => x.id === l.lineId);
        if (!line)
          throw new AppError(ErrorCode.VALIDATION_FAILED, 'One of the lines is not on this count.');
        if (l.countedQty !== null) {
          const q = round3(l.countedQty);
          const p = prod.get(line.productId)!;
          if (!p.allowDecimalQty && !q.isInteger())
            throw new AppError(ErrorCode.VALIDATION_FAILED, `${p.name} is counted in whole units.`);
        }
        // updatedAt marks when this line was counted: the books are compared to stock as it was at that moment.
        await tx.stockCountLine.update({
          where: { id: line.id },
          data: { countedQty: l.countedQty, note: l.note ?? line.note },
        });
      }
    });
    return this.get(user, id);
  }

  // ------------------------------------------------------------------ submit / approve

  async submit(user: AuthUser, id: string) {
    await this.prisma.$transaction(async (tx) => {
      const c = await this.load(tx, id);
      await this.assertCan(user, 'update', c.locationId);
      if (c.status !== 'OPEN')
        throw new AppError(ErrorCode.INVALID_STATE, 'This count is not open.');
      const counted = c.lines.filter((l) => l.countedQty !== null);
      if (counted.length === 0)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'Count at least one item before submitting.',
        );

      let anyVariance = false;
      let totalValue = new Prisma.Decimal(0);
      const bal = await tx.stockBalance.findMany({
        where: { locationId: c.locationId, productId: { in: counted.map((l) => l.productId) } },
      });
      const avg = new Map(bal.map((b) => [b.productId, b.avgCost]));
      for (const l of counted) {
        // Books at the moment of counting: sales made since do not count against the person who counted.
        const expectedThen = await this.ledgerAt(
          tx,
          l.productId,
          c.locationId,
          l.batchId,
          l.updatedAt,
        );
        const variance = l.countedQty!.minus(expectedThen);
        await tx.stockCountLine.update({
          where: { id: l.id },
          data: { varianceQty: variance, expectedQty: expectedThen },
        });
        if (!variance.isZero()) {
          anyVariance = true;
          totalValue = totalValue.plus(variance.abs().times(avg.get(l.productId) ?? 0));
        }
      }

      if (!anyVariance) {
        await tx.stockCount.update({
          where: { id },
          data: {
            status: 'APPROVED',
            submittedAt: new Date(),
            approvedAt: new Date(),
            version: { increment: 1 },
          },
        });
        await this.audit.record(
          {
            action: 'STOCK_COUNT_CLOSED_NO_VARIANCE',
            entityType: 'StockCount',
            entityId: id,
            after: { counted: counted.length },
          },
          tx,
        );
        return;
      }
      await tx.stockCount.update({
        where: { id },
        data: { status: 'SUBMITTED', submittedAt: new Date(), version: { increment: 1 } },
      });
      await this.approvals.request(
        {
          type: 'COUNT_VARIANCE',
          entityType: 'StockCount',
          entityId: id,
          amount: round2(totalValue.toString()).toFixed(2),
          summary: `Stock count ${c.number}: variances worth ${formatNaira(totalValue.toString())}`,
          payload: { valueOfVariance: round2(totalValue.toString()).toFixed(2) },
          locationId: c.locationId,
        },
        user,
        tx,
      );
      await this.audit.record(
        {
          action: 'STOCK_COUNT_SUBMITTED',
          entityType: 'StockCount',
          entityId: id,
          after: {
            counted: counted.length,
            varianceValue: round2(totalValue.toString()).toFixed(2),
          },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  /** Posts the approved variances as adjustments. If stock moved so that a decrease no longer fits, the whole approval fails. */
  private async postVariances(tx: Tx, req: ApprovalRequest, by: string) {
    const c = await this.load(tx, req.entityId);
    if (c.status !== 'SUBMITTED') return;
    const lines = c.lines.filter((l) => l.varianceQty && !l.varianceQty.isZero());
    await this.inventory.lockBalances(
      tx,
      lines.map((l) => ({ productId: l.productId, locationId: c.locationId })),
    );
    let short = dec(0);
    for (const l of lines) {
      const v = l.varianceQty!;
      const common = {
        productId: l.productId,
        locationId: c.locationId,
        batchId: l.batchId,
        refType: 'StockCount',
        refId: c.id,
        refLineId: l.id,
        createdById: by,
        reason: `Stock count ${c.number}`,
      };
      if (v.gt(0))
        await this.inventory.post(tx, { ...common, type: 'ADJUSTMENT_IN', qty: v.toFixed(3) });
      else {
        try {
          const moves = await this.inventory.issue(tx, {
            ...common,
            type: 'ADJUSTMENT_OUT',
            qty: v.abs().toFixed(3),
          });
          for (const mv of moves) short = short.plus(mv.totalCost.toString());
        } catch (e) {
          if (e instanceof AppError && e.code === ErrorCode.INSUFFICIENT_STOCK) {
            throw new AppError(
              ErrorCode.INVALID_STATE,
              'Stock changed since the count, so this decrease no longer fits. Reject this count and recount.',
              { lineId: l.id },
            );
          }
          throw e;
        }
      }
    }
    // The shortfall is a loss in the location's unit, booked once at cost (docs/13 #3). A surplus is not booked yet:
    // decision D-4 in docs/13.
    const place = await tx.location.findUniqueOrThrow({
      where: { id: c.locationId },
      select: { unitId: true, name: true },
    });
    await this.autoExpenses.record(tx, {
      unitId: place.unitId,
      locationId: c.locationId,
      date: businessDate(),
      category: AUTO_CATEGORY.COUNT_SHORTFALL,
      description: `Stock count ${c.number} at ${place.name}: shortfall`,
      amount: short,
      source: 'AUTO_STOCK',
      refType: 'StockCount',
      refId: c.id,
      actorId: by,
    });
    await tx.stockCount.update({
      where: { id: c.id },
      data: {
        status: 'APPROVED',
        approvedById: by,
        approvedAt: new Date(),
        version: { increment: 1 },
      },
    });
    await this.audit.record(
      {
        action: 'STOCK_COUNT_APPROVED',
        entityType: 'StockCount',
        entityId: c.id,
        actorId: by,
        after: { adjustments: lines.length },
      },
      tx,
    );
  }

  async decide(user: AuthUser, id: string, decision: 'APPROVED' | 'REJECTED', note?: string) {
    const req = await this.prisma.approvalRequest.findFirst({
      where: { type: 'COUNT_VARIANCE', entityType: 'StockCount', entityId: id, status: 'PENDING' },
    });
    if (!req)
      throw new AppError(ErrorCode.INVALID_STATE, 'This count is not waiting for approval.');
    await this.approvals.decide(user, req.id, decision, { note });
    return this.get(user, id);
  }

  async cancel(user: AuthUser, id: string, reason: string) {
    await this.prisma.$transaction(async (tx) => {
      const c = await this.load(tx, id);
      await this.assertCan(user, 'update', c.locationId);
      if (c.status !== 'OPEN' && c.status !== 'SUBMITTED')
        throw new AppError(ErrorCode.INVALID_STATE, 'This count can no longer be cancelled.');
      if (c.startedById !== user.id && !privileged(user))
        throw new AppError(
          ErrorCode.FORBIDDEN,
          'Only the person who started this count can cancel it.',
        );
      await this.approvals.cancelForEntity(tx, 'StockCount', id);
      await tx.stockCount.update({
        where: { id },
        data: {
          status: 'CANCELLED',
          notes: [c.notes, `Cancelled: ${reason}`].filter(Boolean).join('\n'),
          version: { increment: 1 },
        },
      });
      await this.audit.record(
        {
          action: 'STOCK_COUNT_CANCELLED',
          entityType: 'StockCount',
          entityId: id,
          before: { status: c.status },
          reason,
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  // ------------------------------------------------------------------ reads

  private scopeWhere(user: AuthUser): Prisma.StockCountWhereInput {
    const scope = locationScope(user);
    return scope ? { locationId: { in: scope } } : {};
  }

  async list(
    user: AuthUser,
    q: { page: number; pageSize: number; status?: string; locationId?: string },
  ) {
    const where: Prisma.StockCountWhereInput = {
      ...this.scopeWhere(user),
      ...(q.status ? { status: q.status as never } : {}),
      ...(q.locationId ? { locationId: q.locationId } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.stockCount.count({ where }),
      this.prisma.stockCount.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { _count: { select: { lines: true } } },
      }),
    ]);
    const locs = await this.prisma.location.findMany({
      where: { id: { in: rows.map((r) => r.locationId) } },
      select: { id: true, name: true },
    });
    const name = new Map(locs.map((l) => [l.id, l.name]));
    return {
      items: rows.map(({ _count, ...r }) => ({
        ...r,
        lineCount: _count.lines,
        locationName: name.get(r.locationId),
      })),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  /** Blind counts: people who count never see what the books expect (setting inventory.blindCounts, docs/modules/inventory section 7). */
  async get(user: AuthUser, id: string) {
    const c = await this.prisma.stockCount.findFirst({
      where: { id, ...this.scopeWhere(user) },
      include: { lines: { orderBy: { createdAt: 'asc' } } },
    });
    if (!c) throw new AppError(ErrorCode.NOT_FOUND, 'Stock count not found.');
    const blind = !privileged(user) && (await this.settings.getBoolean('inventory.blindCounts'));
    const [products, batches, loc, approval] = await Promise.all([
      this.prisma.product.findMany({
        where: { id: { in: c.lines.map((l) => l.productId) } },
        select: { id: true, sku: true, name: true, baseUom: true },
      }),
      this.prisma.batch.findMany({
        where: { id: { in: c.lines.map((l) => l.batchId).filter((b): b is string => !!b) } },
        select: { id: true, batchNo: true, expiryDate: true },
      }),
      this.prisma.location.findUnique({ where: { id: c.locationId }, select: { name: true } }),
      this.prisma.approvalRequest.findFirst({
        where: { entityType: 'StockCount', entityId: id },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const stock = privileged(user)
      ? await this.prisma.stockBalance.findMany({
          where: { locationId: c.locationId, productId: { in: products.map((p) => p.id) } },
        })
      : [];
    const avg = new Map(stock.map((s) => [s.productId, s.avgCost]));
    const p = new Map(products.map((x) => [x.id, x]));
    const b = new Map(batches.map((x) => [x.id, x]));
    return {
      ...c,
      locationName: loc?.name,
      blind,
      pendingApprovalId: approval?.status === 'PENDING' ? approval.id : null,
      lines: c.lines.map((l) => {
        const { expectedQty, varianceQty, ...rest } = l;
        return {
          ...rest,
          product: p.get(l.productId) ?? null,
          batchNo: l.batchId ? (b.get(l.batchId)?.batchNo ?? null) : null,
          expiryDate: l.batchId ? (b.get(l.batchId)?.expiryDate ?? null) : null,
          ...(blind ? {} : { expectedQty, varianceQty }),
          // Value of the variance: removed from the response for roles that cannot see cost.
          varianceValue:
            varianceQty && !blind
              ? round2(varianceQty.times(avg.get(l.productId) ?? 0).toString()).toFixed(2)
              : null,
        };
      }),
    };
  }
}
