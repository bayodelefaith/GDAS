import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ErrorCode, businessDate, dec, formatNaira, round2, round3 } from '@gdas/shared';
import { subject } from '@casl/ability';
import { AuditService } from '../audit/audit.service';
import { ApprovalsService } from '../approvals/approvals.service';
import { AbilityService } from '../authz/ability.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import type { AuthUser } from '../common/request-context';
import { FilesService } from '../files/files.service';
import {
  AUTO_CATEGORY,
  type AutoCategory,
  AutoExpensesService,
} from '../finance/auto-expenses.service';
import { type ApprovalRequest, type MovementType, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SequencesService } from '../settings/sequences.service';
import { InventoryService } from './inventory.service';

type Tx = Prisma.TransactionClient;
type Kind = 'ADJUSTMENT' | 'WASTE' | 'EXPIRY_WRITE_OFF' | 'DAMAGE_WRITE_OFF';
const STOCK_LOCATION_TYPES = ['STORE', 'FARM', 'SUPPLY_HOLDING', 'CENTRAL'];

/** Movement type for a decrease, by kind (docs/modules/inventory section 3). */
const OUT_TYPE: Record<Kind, MovementType> = {
  ADJUSTMENT: 'ADJUSTMENT_OUT',
  WASTE: 'WASTE',
  EXPIRY_WRITE_OFF: 'EXPIRY_WRITE_OFF',
  DAMAGE_WRITE_OFF: 'DAMAGE_WRITE_OFF',
};

/** The expense category a loss of each kind is booked under. */
const LOSS_CATEGORY: Record<Kind, AutoCategory> = {
  ADJUSTMENT: AUTO_CATEGORY.ADJUSTMENT,
  WASTE: AUTO_CATEGORY.WASTE,
  EXPIRY_WRITE_OFF: AUTO_CATEGORY.EXPIRY,
  DAMAGE_WRITE_OFF: AUTO_CATEGORY.DAMAGE,
};

interface LineIn {
  productId: string;
  batchId?: string | null;
  qtyChange: string;
  note?: string;
}

@Injectable()
export class AdjustmentsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
    private readonly abilities: AbilityService,
    private readonly inventory: InventoryService,
    private readonly sequences: SequencesService,
    private readonly files: FilesService,
    private readonly autoExpenses: AutoExpensesService,
  ) {}

  onModuleInit(): void {
    const handler = {
      onApproved: (tx: Tx, req: ApprovalRequest, by: string) => this.post(tx, req, by),
      onRejected: async (tx: Tx, req: ApprovalRequest) => {
        await tx.stockAdjustment.updateMany({
          where: { id: req.entityId, status: 'PENDING_APPROVAL' },
          data: { status: 'REJECTED', version: { increment: 1 } },
        });
        await this.audit.record(
          {
            action: 'STOCK_ADJUSTMENT_REJECTED',
            entityType: 'StockAdjustment',
            entityId: req.entityId,
            reason: req.decisionNote,
          },
          tx,
        );
      },
      onCancelled: async () => undefined,
    };
    this.approvals.register('STOCK_ADJUSTMENT', handler);
    this.approvals.register('WRITE_OFF', handler);
  }

  private async assertCan(user: AuthUser, action: 'create' | 'read', locationId: string) {
    if (
      !(await this.abilities.forUser(user)).can(
        action,
        subject('StockAdjustment', { locationId }) as never,
      )
    ) {
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'You can only record adjustments at your own location.',
      );
    }
  }

  private async load(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "stock_adjustments" WHERE "id" = ${id} FOR UPDATE`;
    const a = await tx.stockAdjustment.findUnique({ where: { id }, include: { lines: true } });
    if (!a) throw new AppError(ErrorCode.NOT_FOUND, 'Adjustment not found.');
    return a;
  }

  /** Rules per kind, checked on create and again at approval (stock and dates change in between). */
  private async validateLines(tx: Tx, kind: Kind, lines: LineIn[], bDate: Date) {
    const seen = new Set<string>();
    const products = await tx.product.findMany({
      where: { id: { in: lines.map((l) => l.productId) } },
    });
    const byId = new Map(products.map((p) => [p.id, p]));
    for (const l of lines) {
      const p = byId.get(l.productId);
      if (!p)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'One of the products does not exist.');
      if (p.type === 'SERVICE')
        throw new AppError(ErrorCode.VALIDATION_FAILED, `${p.name} is a service and has no stock.`);
      const q = round3(l.qtyChange);
      if (q.isZero())
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'A line cannot change stock by zero.');
      if (!p.allowDecimalQty && !q.isInteger())
        throw new AppError(ErrorCode.VALIDATION_FAILED, `${p.name} is counted in whole units.`);
      if (p.tracksBatch && !l.batchId)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          `${p.name} is batch tracked: choose the batch.`,
        );
      if (!p.tracksBatch && l.batchId)
        throw new AppError(ErrorCode.VALIDATION_FAILED, `${p.name} does not track batches.`);
      const key = `${l.productId}|${l.batchId ?? ''}`;
      if (seen.has(key))
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          `${p.name} appears twice. Combine the quantities.`,
        );
      seen.add(key);
      if (l.batchId) {
        const b = await tx.batch.findUnique({ where: { id: l.batchId } });
        if (!b || b.productId !== p.id)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'That batch does not belong to the product.',
          );
        if (kind === 'EXPIRY_WRITE_OFF' && !(b.expiryDate && b.expiryDate < bDate)) {
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            `Batch ${b.batchNo} has not expired, so it cannot be written off as expired.`,
          );
        }
      } else if (kind === 'EXPIRY_WRITE_OFF') {
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'Only batches that have expired can be written off as expired.',
        );
      }
      if (kind !== 'ADJUSTMENT' && q.gt(0))
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'A write-off or waste entry must reduce stock.',
        );
    }
  }

  async create(
    user: AuthUser,
    input: {
      locationId: string;
      kind: Kind;
      reason: string;
      photoFileIds?: string[];
      submit?: boolean;
      lines: LineIn[];
    },
  ) {
    await this.assertCan(user, 'create', input.locationId);
    const id = await this.prisma.$transaction(async (tx) => {
      const loc = await tx.location.findUnique({ where: { id: input.locationId } });
      if (!loc || !loc.isActive || !STOCK_LOCATION_TYPES.includes(loc.type))
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Choose a valid stock location.');
      await this.validateLines(
        tx,
        input.kind,
        input.lines,
        new Date(`${businessDate()}T00:00:00.000Z`),
      );
      const number = await this.sequences.next(tx, 'adjustment');
      const a = await tx.stockAdjustment.create({
        data: {
          number,
          locationId: input.locationId,
          kind: input.kind,
          reason: input.reason,
          requestedById: user.id,
          photoFileIds: input.photoFileIds ?? [],
          lines: {
            create: input.lines.map((l) => ({
              productId: l.productId,
              batchId: l.batchId ?? null,
              qtyChange: l.qtyChange,
              note: l.note ?? null,
            })),
          },
        },
      });
      await this.files.attach(input.photoFileIds ?? [], 'StockAdjustment', a.id, user, tx as never);
      await this.audit.record(
        {
          action: 'STOCK_ADJUSTMENT_CREATED',
          entityType: 'StockAdjustment',
          entityId: a.id,
          after: { number, kind: input.kind, locationId: input.locationId, lines: input.lines },
          reason: input.reason,
        },
        tx,
      );
      if (input.submit) await this.submitInTx(tx, user, a.id);
      return a.id;
    });
    return this.get(user, id);
  }

  async submit(user: AuthUser, id: string) {
    await this.prisma.$transaction((tx) => this.submitInTx(tx, user, id));
    return this.get(user, id);
  }

  private async submitInTx(tx: Tx, user: AuthUser, id: string) {
    const a = await this.load(tx, id);
    await this.assertCan(user, 'create', a.locationId);
    if (a.status !== 'DRAFT')
      throw new AppError(ErrorCode.INVALID_STATE, 'Only a draft can be submitted.');
    // The value at stake decides nothing about who may approve (docs/03 section 3) but helps the approver judge it.
    const bal = await tx.stockBalance.findMany({
      where: { locationId: a.locationId, productId: { in: a.lines.map((l) => l.productId) } },
    });
    const avg = new Map(bal.map((b) => [b.productId, b.avgCost]));
    const value = a.lines.reduce(
      (s, l) => s.plus(l.qtyChange.abs().times(avg.get(l.productId) ?? 0)),
      new Prisma.Decimal(0),
    );
    await tx.stockAdjustment.update({
      where: { id },
      data: { status: 'PENDING_APPROVAL', version: { increment: 1 } },
    });
    await this.approvals.request(
      {
        type: a.kind === 'ADJUSTMENT' ? 'STOCK_ADJUSTMENT' : 'WRITE_OFF',
        entityType: 'StockAdjustment',
        entityId: id,
        amount: round2(value.toString()).toFixed(2),
        summary: `${a.number} (${a.kind.toLowerCase().replace(/_/g, ' ')}): ${a.lines.length} ${a.lines.length === 1 ? 'item' : 'items'}, ${formatNaira(value.toString())}. ${a.reason}`,
        payload: { kind: a.kind },
        locationId: a.locationId,
      },
      user,
      tx,
    );
    await this.audit.record(
      {
        action: 'STOCK_ADJUSTMENT_SUBMITTED',
        entityType: 'StockAdjustment',
        entityId: id,
        before: { status: 'DRAFT' },
        after: { status: 'PENDING_APPROVAL' },
      },
      tx,
    );
  }

  private post(tx: Tx, req: ApprovalRequest, by: string) {
    return this.apply(tx, req.entityId, by);
  }

  /**
   * An adjustment the Admin makes and approves in one step, used when a whole place is reset to zero stock. It goes
   * through the same posting as an approved adjustment, so the movements, the loss and the audit are the same.
   */
  async createApproved(
    tx: Tx,
    input: { locationId: string; reason: string; lines: LineIn[]; by: string },
  ): Promise<{ id: string; number: string }> {
    const number = await this.sequences.next(tx, 'adjustment');
    const a = await tx.stockAdjustment.create({
      data: {
        number,
        locationId: input.locationId,
        kind: 'ADJUSTMENT',
        reason: input.reason,
        status: 'PENDING_APPROVAL',
        requestedById: input.by,
        photoFileIds: [],
        lines: {
          create: input.lines.map((l) => ({
            productId: l.productId,
            batchId: l.batchId ?? null,
            qtyChange: l.qtyChange,
            note: l.note ?? null,
          })),
        },
      },
    });
    await this.audit.record(
      {
        action: 'STOCK_ADJUSTMENT_CREATED',
        entityType: 'StockAdjustment',
        entityId: a.id,
        actorId: input.by,
        after: {
          number,
          kind: 'ADJUSTMENT',
          locationId: input.locationId,
          lines: input.lines.length,
        },
        reason: input.reason,
      },
      tx,
    );
    await this.apply(tx, a.id, input.by);
    return { id: a.id, number };
  }

  private async apply(tx: Tx, id: string, by: string) {
    const a = await this.load(tx, id);
    if (a.status !== 'PENDING_APPROVAL') return;
    await this.validateLines(
      tx,
      a.kind as Kind,
      a.lines.map((l) => ({
        productId: l.productId,
        batchId: l.batchId,
        qtyChange: l.qtyChange.toString(),
      })),
      new Date(`${businessDate()}T00:00:00.000Z`),
    );
    await this.inventory.lockBalances(
      tx,
      a.lines.map((l) => ({ productId: l.productId, locationId: a.locationId })),
    );
    let lost = dec(0);
    for (const l of a.lines) {
      const common = {
        productId: l.productId,
        locationId: a.locationId,
        batchId: l.batchId,
        refType: 'StockAdjustment',
        refId: a.id,
        refLineId: l.id,
        createdById: by,
        reason: a.reason,
      };
      if (l.qtyChange.gt(0))
        await this.inventory.post(tx, {
          ...common,
          type: 'ADJUSTMENT_IN',
          qty: l.qtyChange.toFixed(3),
        });
      else {
        const moves = await this.inventory.issue(tx, {
          ...common,
          type: OUT_TYPE[a.kind as Kind],
          qty: l.qtyChange.abs().toFixed(3),
        });
        for (const mv of moves) lost = lost.plus(mv.totalCost.toString());
      }
    }
    // What left the shelf is a loss in the location's unit, booked once, at the movements' cost (docs/13 #3).
    // Stock found (adjustment in) is not booked yet: decision D-4 in docs/13.
    const place = await tx.location.findUniqueOrThrow({
      where: { id: a.locationId },
      select: { unitId: true, name: true },
    });
    await this.autoExpenses.record(tx, {
      unitId: place.unitId,
      locationId: a.locationId,
      date: businessDate(),
      category: LOSS_CATEGORY[a.kind as Kind],
      description: `${a.number} at ${place.name}: ${a.reason}`,
      amount: lost,
      source: 'AUTO_STOCK',
      refType: 'StockAdjustment',
      refId: a.id,
      actorId: by,
    });
    await tx.stockAdjustment.update({
      where: { id: a.id },
      data: {
        status: 'APPROVED',
        approvedById: by,
        approvedAt: new Date(),
        version: { increment: 1 },
      },
    });
    await this.audit.record(
      {
        action: 'STOCK_ADJUSTMENT_APPROVED',
        entityType: 'StockAdjustment',
        entityId: a.id,
        actorId: by,
        after: { lines: a.lines.length },
      },
      tx,
    );
  }

  async decide(user: AuthUser, id: string, decision: 'APPROVED' | 'REJECTED', note?: string) {
    const req = await this.prisma.approvalRequest.findFirst({
      where: {
        type: { in: ['STOCK_ADJUSTMENT', 'WRITE_OFF'] },
        entityType: 'StockAdjustment',
        entityId: id,
        status: 'PENDING',
      },
    });
    if (!req)
      throw new AppError(ErrorCode.INVALID_STATE, 'This adjustment is not waiting for approval.');
    await this.approvals.decide(user, req.id, decision, { note });
    return this.get(user, id);
  }

  // ------------------------------------------------------------------ reads

  private scopeWhere(user: AuthUser): Prisma.StockAdjustmentWhereInput {
    const scope = locationScope(user);
    return scope ? { locationId: { in: scope } } : {};
  }

  async list(
    user: AuthUser,
    q: { page: number; pageSize: number; status?: string; locationId?: string; kind?: string },
  ) {
    const where: Prisma.StockAdjustmentWhereInput = {
      ...this.scopeWhere(user),
      ...(q.status ? { status: q.status as never } : {}),
      ...(q.locationId ? { locationId: q.locationId } : {}),
      ...(q.kind ? { kind: q.kind as never } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.stockAdjustment.count({ where }),
      this.prisma.stockAdjustment.findMany({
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

  async get(user: AuthUser, id: string) {
    const a = await this.prisma.stockAdjustment.findFirst({
      where: { id, ...this.scopeWhere(user) },
      include: { lines: { orderBy: { createdAt: 'asc' } } },
    });
    if (!a) throw new AppError(ErrorCode.NOT_FOUND, 'Adjustment not found.');
    const [products, batches, loc, approval, bal] = await Promise.all([
      this.prisma.product.findMany({
        where: { id: { in: a.lines.map((l) => l.productId) } },
        select: { id: true, sku: true, name: true, baseUom: true },
      }),
      this.prisma.batch.findMany({
        where: { id: { in: a.lines.map((l) => l.batchId).filter((b): b is string => !!b) } },
        select: { id: true, batchNo: true, expiryDate: true },
      }),
      this.prisma.location.findUnique({ where: { id: a.locationId }, select: { name: true } }),
      this.prisma.approvalRequest.findFirst({
        where: { entityType: 'StockAdjustment', entityId: id },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.stockBalance.findMany({
        where: { locationId: a.locationId, productId: { in: a.lines.map((l) => l.productId) } },
      }),
    ]);
    const p = new Map(products.map((x) => [x.id, x]));
    const b = new Map(batches.map((x) => [x.id, x]));
    const avg = new Map(bal.map((x) => [x.productId, x.avgCost]));
    return {
      ...a,
      locationName: loc?.name,
      pendingApprovalId: approval?.status === 'PENDING' ? approval.id : null,
      decisionNote: approval?.decisionNote ?? null,
      lines: a.lines.map((l) => ({
        ...l,
        product: p.get(l.productId) ?? null,
        batchNo: l.batchId ? (b.get(l.batchId)?.batchNo ?? null) : null,
        expiryDate: l.batchId ? (b.get(l.batchId)?.expiryDate ?? null) : null,
        // Removed for roles that cannot see cost.
        valueDelta: round2(l.qtyChange.times(avg.get(l.productId) ?? 0).toString()).toFixed(2),
      })),
    };
  }
}
