import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  type CropCycleStatusName,
  ErrorCode,
  businessDate,
  cycleTrueUp,
  canMoveCycle,
  cycleYield,
  germinationPct,
  isCycleActive,
  round3,
  totalPopulation,
} from '@gdas/shared';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { InventoryService } from '../inventory/inventory.service';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SequencesService } from '../settings/sequences.service';
import { CycleCostService } from './cycle-cost.service';
import { assertFarmAccess, isOverseer } from './farm-access';
import { ClosedPeriodService } from '../finance/closed-period.service';

type Db = Prisma.TransactionClient | PrismaService;

const CYCLE_INCLUDE = {
  plot: { select: { id: true, code: true, name: true, areaM2: true } },
  crop: { select: { id: true, name: true } },
  farm: { select: { id: true, name: true, locationId: true } },
} satisfies Prisma.CropCycleInclude;
type CycleFull = Prisma.CropCycleGetPayload<{ include: typeof CYCLE_INCLUDE }>;

/** Crop cycles, the nursery and transplanting. Quantities and activities only: nothing here carries money. */
@Injectable()
export class CyclesService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly inventory: InventoryService,
    private readonly sequences: SequencesService,
    private readonly cost: CycleCostService,
    private readonly closed: ClosedPeriodService,
    private readonly approvals: ApprovalsService,
  ) {}

  onModuleInit(): void {
    // A farm manager's request to abandon a cycle: on approval the cycle is abandoned, with the reason they gave.
    this.approvals.register('CYCLE_ABANDONMENT', {
      onApproved: async (tx, req) => {
        const c = await tx.cropCycle.findUnique({ where: { id: req.entityId } });
        if (!c) throw new AppError(ErrorCode.NOT_FOUND, 'This crop cycle no longer exists.');
        if (!canMoveCycle(c.status, 'ABANDONED'))
          throw new AppError(
            ErrorCode.INVALID_STATE,
            `This cycle is now ${c.status.toLowerCase()} and cannot be abandoned. Reject the request instead.`,
          );
        const { reason } = req.payload as { reason: string };
        await this.move(tx, c, 'ABANDONED', reason);
      },
    });
  }

  /** The farm manager's open request to abandon this cycle, if any. */
  private async pendingAbandonment(cycleId: string) {
    const r = await this.prisma.approvalRequest.findFirst({
      where: {
        type: 'CYCLE_ABANDONMENT',
        entityType: 'CropCycle',
        entityId: cycleId,
        status: 'PENDING',
      },
    });
    if (!r) return null;
    const by = await this.prisma.user.findUnique({
      where: { id: r.requestedById },
      select: { name: true },
    });
    return {
      id: r.id,
      reason: (r.payload as { reason?: string }).reason ?? null,
      requestedByName: by?.name ?? null,
      requestedAt: r.createdAt,
    };
  }

  /**
   * D32 (docs/13 #9): on closing a cycle, every earlier share-out to a store or supply is re-valued at the cycle's final
   * cost per kg, and the difference is posted between the farm and the receiving unit (cycle_true_ups), dated today.
   * A share-out already trued up once (the cycle was reopened and closed again) is measured from its last value.
   */
  private async trueUp(tx: Prisma.TransactionClient, cycleId: string, user: AuthUser) {
    const cycle = await tx.cropCycle.findUniqueOrThrow({
      where: { id: cycleId },
      select: { farm: { select: { unitId: true } } },
    });
    const [cost, harvested, allocations, supplyUnit] = await Promise.all([
      this.cost.cost(cycleId, tx),
      tx.harvest.aggregate({ where: { cropCycleId: cycleId }, _sum: { marketableQty: true } }),
      tx.harvestAllocation.findMany({
        where: { harvest: { cropCycleId: cycleId }, destination: { in: ['STORE', 'SUPPLY'] } },
        select: { id: true, qty: true, unitCost: true, destination: true, locationId: true },
      }),
      tx.unit.findFirst({ where: { type: 'SUPPLY' }, select: { id: true } }),
    ]);
    if (allocations.length === 0) return;
    const last = await tx.cycleTrueUp.findMany({
      where: { allocationId: { in: allocations.map((a) => a.id) } },
      orderBy: { createdAt: 'desc' },
    });
    const lastValue = new Map<string, string>();
    for (const l of last)
      if (!lastValue.has(l.allocationId)) lastValue.set(l.allocationId, l.finalUnitCost.toString());
    const r = cycleTrueUp(
      cost.total,
      harvested._sum.marketableQty?.toString() ?? '0',
      allocations.map((a) => ({
        allocationId: a.id,
        qty: a.qty.toString(),
        valuedAt: lastValue.get(a.id) ?? a.unitCost?.toString() ?? null,
      })),
    );
    if (!r.finalUnitCost || r.lines.length === 0) return;
    const today = businessDate();
    await this.closed.assertOpen(today, user, { what: 'Crop cycle true-up' }, tx);
    const places = new Map(
      (
        await tx.location.findMany({
          where: {
            id: { in: allocations.map((a) => a.locationId).filter((x): x is string => !!x) },
          },
          select: { id: true, unitId: true },
        })
      ).map((l) => [l.id, l.unitId]),
    );
    for (const line of r.lines) {
      const a = allocations.find((x) => x.id === line.allocationId)!;
      const toUnitId =
        a.destination === 'SUPPLY'
          ? supplyUnit?.id
          : a.locationId
            ? places.get(a.locationId)
            : undefined;
      if (!toUnitId) continue;
      await tx.cycleTrueUp.create({
        data: {
          cropCycleId: cycleId,
          allocationId: line.allocationId,
          fromUnitId: cycle.farm.unitId,
          toUnitId,
          date: bdToDate(today),
          qty: line.qty,
          valuedAt: line.valuedAt,
          finalUnitCost: r.finalUnitCost,
          amount: line.amount,
          createdById: user.id,
        },
      });
    }
    await this.audit.record(
      {
        action: 'CROP_CYCLE_TRUED_UP',
        entityType: 'CropCycle',
        entityId: cycleId,
        after: { finalUnitCost: r.finalUnitCost, lines: r.lines.length, total: r.total },
      },
      tx,
    );
  }

  // ------------------------------------------------------------------------------------------------ cycles

  private view(c: CycleFull) {
    const { plot, crop, farm, ...rest } = c;
    return {
      ...rest,
      startDate: dateToBd(c.startDate),
      expectedHarvestDate: c.expectedHarvestDate ? dateToBd(c.expectedHarvestDate) : null,
      farmName: farm.name,
      plotCode: plot.code,
      plotName: plot.name,
      plotAreaM2: plot.areaM2,
      cropName: crop.name,
    };
  }

  private async load(id: string, user: AuthUser, db: Db = this.prisma): Promise<CycleFull> {
    const c = await db.cropCycle.findUnique({ where: { id }, include: CYCLE_INCLUDE });
    if (!c) throw new AppError(ErrorCode.NOT_FOUND, 'Crop cycle not found.');
    assertFarmAccess(user, c.farm);
    return c;
  }

  async list(
    q: {
      farmId?: string | undefined;
      plotId?: string | undefined;
      cropId?: string | undefined;
      status?: string | undefined;
      active?: string | undefined;
      page: number;
      pageSize: number;
    },
    user: AuthUser,
  ) {
    const scope = locationScope(user);
    const where: Prisma.CropCycleWhereInput = {
      ...(scope ? { farm: { locationId: { in: scope } } } : {}),
      ...(q.farmId ? { farmId: q.farmId } : {}),
      ...(q.plotId ? { plotId: q.plotId } : {}),
      ...(q.cropId ? { cropId: q.cropId } : {}),
      ...(q.status ? { status: q.status as 'PLANNED' } : {}),
      ...(q.active === 'true' ? { status: { notIn: ['CLOSED', 'ABANDONED'] } } : {}),
      ...(q.active === 'false' ? { status: { in: ['CLOSED', 'ABANDONED'] } } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.cropCycle.count({ where }),
      this.prisma.cropCycle.findMany({
        where,
        include: CYCLE_INCLUDE,
        orderBy: [{ startDate: 'desc' }, { number: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return { items: rows.map((r) => this.view(r)), page: q.page, pageSize: q.pageSize, total };
  }

  /** One cycle with what has been recorded on it and its yield so far (quantities only; the money views come later). */
  async get(id: string, user: AuthUser) {
    const c = await this.load(id, user);
    const [nurseries, transplantings, treatments, harvests, sums, pendingAbandonment, shared] =
      await Promise.all([
        this.prisma.nurseryBatch.count({ where: { cropCycleId: id } }),
        this.prisma.transplanting.count({ where: { cropCycleId: id } }),
        this.prisma.treatment.count({ where: { cropCycleId: id, status: 'DONE' } }),
        this.prisma.harvest.count({ where: { cropCycleId: id } }),
        this.prisma.harvest.aggregate({
          where: { cropCycleId: id },
          _sum: { marketableQty: true, wasteQty: true },
        }),
        this.pendingAbandonment(id),
        this.prisma.harvestAllocation.groupBy({
          by: ['destination'],
          where: { harvest: { cropCycleId: id } },
          _sum: { qty: true },
        }),
      ]);
    const sharedTo = (d: string) =>
      round3(String(shared.find((x) => x.destination === d)?._sum.qty ?? 0)).toFixed(3);
    return {
      ...this.view(c),
      pendingAbandonment,
      counts: { nurseries, transplantings, treatments, harvests },
      /** Where the harvest went, in kilograms (templates/farms.html "Harvest allocation"). Quantities only. */
      sharedOut: {
        STORE: sharedTo('STORE'),
        SUPPLY: sharedTo('SUPPLY'),
        DIRECT_SALE: sharedTo('DIRECT_SALE'),
        WASTE: sharedTo('WASTE'),
      },
      yield: cycleYield({
        marketableQty: sums._sum.marketableQty?.toString() ?? '0',
        wasteQty: sums._sum.wasteQty?.toString() ?? '0',
        plotAreasM2: [c.plot.areaM2.toString()],
      }),
    };
  }

  async create(
    input: {
      plotId: string;
      cropId: string;
      varietyText?: string | undefined;
      botanicalName?: string | undefined;
      startDate: string;
      expectedHarvestDate?: string | undefined;
      notes?: string | undefined;
    },
    user: AuthUser,
  ) {
    const plot = await this.prisma.plot.findUnique({
      where: { id: input.plotId },
      include: { farm: true },
    });
    if (!plot) throw new AppError(ErrorCode.NOT_FOUND, 'Plot not found.');
    assertFarmAccess(user, plot.farm);
    if (!plot.farm.isActive)
      throw new AppError(ErrorCode.INVALID_STATE, 'This farm is switched off.');
    if (plot.status === 'RETIRED')
      throw new AppError(ErrorCode.INVALID_STATE, 'This plot is retired.');
    const crop = await this.prisma.crop.findUnique({ where: { id: input.cropId } });
    if (!crop?.isActive)
      throw new AppError(ErrorCode.NOT_FOUND, 'Crop not found, or switched off.');
    return this.prisma.$transaction(async (tx) => {
      // One crop at a time on a plot, unless it is set up for intercropping. The plot row is locked so two people
      // starting a cycle at once cannot both succeed.
      await tx.$queryRaw`SELECT "id" FROM "plots" WHERE "id" = ${plot.id} FOR UPDATE`;
      if (!plot.allowMultipleCycles) {
        const open = await tx.cropCycle.findFirst({
          where: { plotId: plot.id, status: { notIn: ['CLOSED', 'ABANDONED'] } },
          select: { number: true },
        });
        if (open)
          throw new AppError(
            ErrorCode.INVALID_STATE,
            `Plot ${plot.code} already has a crop cycle going (${open.number}). Close it first, or set the plot up for more than one crop.`,
          );
      }
      const row = await tx.cropCycle.create({
        data: {
          number: await this.sequences.next(tx, 'cropCycle'),
          farmId: plot.farmId,
          plotId: plot.id,
          cropId: crop.id,
          varietyText: input.varietyText ?? null,
          botanicalName: input.botanicalName ?? null,
          startDate: bdToDate(input.startDate),
          expectedHarvestDate: input.expectedHarvestDate
            ? bdToDate(input.expectedHarvestDate)
            : null,
          notes: input.notes ?? null,
          createdById: user.id,
        },
        include: CYCLE_INCLUDE,
      });
      await this.audit.record(
        {
          action: 'CROP_CYCLE_CREATED',
          entityType: 'CropCycle',
          entityId: row.id,
          after: this.view(row),
        },
        tx,
      );
      return this.view(row);
    });
  }

  async update(
    id: string,
    input: {
      version: number;
      varietyText?: string | null | undefined;
      botanicalName?: string | null | undefined;
      startDate?: string | undefined;
      expectedHarvestDate?: string | null | undefined;
      notes?: string | null | undefined;
    },
    user: AuthUser,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.load(id, user, tx);
      if (!isCycleActive(before.status))
        throw new AppError(ErrorCode.INVALID_STATE, 'A finished crop cycle cannot be changed.');
      if (before.version !== input.version)
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Someone else changed this cycle. Reload it and try again.',
          {
            currentVersion: before.version,
          },
        );
      const start = input.startDate ?? dateToBd(before.startDate);
      const end =
        input.expectedHarvestDate === undefined
          ? before.expectedHarvestDate
            ? dateToBd(before.expectedHarvestDate)
            : null
          : input.expectedHarvestDate;
      if (end && end < start)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'The expected harvest cannot be before the start.',
        );
      const moved = await tx.cropCycle.updateMany({
        where: { id, version: before.version },
        data: {
          ...(input.varietyText !== undefined ? { varietyText: input.varietyText } : {}),
          ...(input.botanicalName !== undefined ? { botanicalName: input.botanicalName } : {}),
          ...(input.startDate !== undefined ? { startDate: bdToDate(input.startDate) } : {}),
          ...(input.expectedHarvestDate !== undefined
            ? {
                expectedHarvestDate: input.expectedHarvestDate
                  ? bdToDate(input.expectedHarvestDate)
                  : null,
              }
            : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          version: { increment: 1 },
        },
      });
      if (moved.count === 0)
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Someone else changed this cycle. Reload it and try again.',
        );
      const after = await this.load(id, user, tx);
      await this.audit.record(
        {
          action: 'CROP_CYCLE_UPDATED',
          entityType: 'CropCycle',
          entityId: id,
          before: this.view(before),
          after: this.view(after),
        },
        tx,
      );
      return this.view(after);
    });
  }

  /**
   * Moves a cycle along (docs/modules/farms.md §1). Closing and abandoning stamp the time; abandoning keeps the reason.
   * A farm manager cannot abandon a cycle on their own: it goes to the Admin or Operations Manager as an approval, and
   * the cycle stays as it is until then (the answer carries `pendingAbandonment`).
   */
  async setStatus(
    id: string,
    input: { version: number; status: CropCycleStatusName; reason?: string | undefined },
    user: AuthUser,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.load(id, user, tx);
      if (before.version !== input.version)
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Someone else changed this cycle. Reload it and try again.',
          {
            currentVersion: before.version,
          },
        );
      if (!canMoveCycle(before.status, input.status))
        throw new AppError(
          ErrorCode.INVALID_STATE,
          `A cycle that is ${before.status.toLowerCase()} cannot become ${input.status.toLowerCase()}.`,
        );
      if (input.status === 'ABANDONED' && !isOverseer(user)) {
        const req = await this.approvals.request(
          {
            type: 'CYCLE_ABANDONMENT',
            entityType: 'CropCycle',
            entityId: id,
            payload: { reason: input.reason ?? '' },
            summary: `Abandon ${before.crop.name} cycle ${before.number} (${before.farm.name}, plot ${before.plot.code}): ${input.reason ?? ''}`,
          },
          user,
          tx,
        );
        return {
          ...this.view(before),
          pendingAbandonment: {
            id: req.id,
            reason: input.reason ?? null,
            requestedByName: user.name,
            requestedAt: req.createdAt,
          },
        };
      }
      await this.move(tx, before, input.status, input.reason);
      if (input.status === 'CLOSED') await this.trueUp(tx, id, user);
      return this.view(await this.load(id, user, tx));
    });
  }

  /** Changes the status and records it. A cycle that finishes takes any open request to abandon it off the list. */
  private async move(
    tx: Prisma.TransactionClient,
    before: { id: string; status: CropCycleStatusName; version: number; notes: string | null },
    status: CropCycleStatusName,
    reason: string | undefined,
  ) {
    const finishing = status === 'CLOSED' || status === 'ABANDONED';
    const moved = await tx.cropCycle.updateMany({
      where: { id: before.id, version: before.version },
      data: {
        status,
        closedAt: finishing ? new Date() : null,
        ...(status === 'ABANDONED' && reason
          ? { notes: [before.notes, `Abandoned: ${reason}`].filter(Boolean).join('\n') }
          : {}),
        version: { increment: 1 },
      },
    });
    if (moved.count === 0)
      throw new AppError(
        ErrorCode.VERSION_CONFLICT,
        'Someone else changed this cycle. Reload it and try again.',
      );
    if (finishing) {
      // Leave the request being approved alone: the approval itself is what is abandoning the cycle.
      await tx.approvalRequest.updateMany({
        where: {
          type: 'CYCLE_ABANDONMENT',
          entityType: 'CropCycle',
          entityId: before.id,
          status: 'PENDING',
        },
        data: { status: 'CANCELLED', version: { increment: 1 } },
      });
    }
    await this.audit.record(
      {
        action: 'CROP_CYCLE_STATUS_CHANGED',
        entityType: 'CropCycle',
        entityId: before.id,
        before: { status: before.status },
        after: { status },
        reason: reason ?? null,
      },
      tx,
    );
  }

  // ------------------------------------------------------------------------------------------------ nursery

  private nurseryView(
    n: Prisma.NurseryBatchGetPayload<{
      include: { farm: { select: { name: true } }; cropCycle: { select: { number: true } } };
    }>,
    cropName: string | undefined,
  ) {
    const { farm, cropCycle, ...rest } = n;
    return {
      ...rest,
      sowDate: dateToBd(n.sowDate),
      expectedTransplantDate: n.expectedTransplantDate ? dateToBd(n.expectedTransplantDate) : null,
      farmName: farm.name,
      cropCycleNumber: cropCycle?.number ?? null,
      cropName: cropName ?? null,
    };
  }

  async nurseries(
    q: {
      farmId?: string | undefined;
      cropCycleId?: string | undefined;
      page: number;
      pageSize: number;
    },
    user: AuthUser,
  ) {
    const scope = locationScope(user);
    const where: Prisma.NurseryBatchWhereInput = {
      ...(scope ? { farm: { locationId: { in: scope } } } : {}),
      ...(q.farmId ? { farmId: q.farmId } : {}),
      ...(q.cropCycleId ? { cropCycleId: q.cropCycleId } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.nurseryBatch.count({ where }),
      this.prisma.nurseryBatch.findMany({
        where,
        orderBy: [{ sowDate: 'desc' }, { number: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { farm: { select: { name: true } }, cropCycle: { select: { number: true } } },
      }),
    ]);
    const crops = await this.prisma.crop.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.cropId))] } },
      select: { id: true, name: true },
    });
    return {
      items: rows.map((r) => this.nurseryView(r, crops.find((c) => c.id === r.cropId)?.name)),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  private async loadNursery(id: string, user: AuthUser, db: Db = this.prisma) {
    const n = await db.nurseryBatch.findUnique({
      where: { id },
      include: {
        farm: { select: { name: true, locationId: true } },
        cropCycle: { select: { number: true } },
      },
    });
    if (!n) throw new AppError(ErrorCode.NOT_FOUND, 'Nursery batch not found.');
    assertFarmAccess(user, n.farm);
    return n;
  }

  async getNursery(id: string, user: AuthUser) {
    const n = await this.loadNursery(id, user);
    const crop = await this.prisma.crop.findUnique({
      where: { id: n.cropId },
      select: { name: true },
    });
    return this.nurseryView(n, crop?.name);
  }

  /** A sowing. The seed used leaves the farm's stock in the same transaction (FARM_USE), from the lot named or by first expiry. */
  async createNursery(
    input: {
      farmId: string;
      cropId: string;
      cropCycleId?: string | undefined;
      varietyText?: string | undefined;
      sowDate: string;
      seedProductId?: string | undefined;
      seedBatchId?: string | undefined;
      seedQtyBase?: string | undefined;
      qtySown: number;
      expectedTransplantDate?: string | undefined;
      notes?: string | undefined;
    },
    user: AuthUser,
  ) {
    const farm = await this.prisma.farm.findUnique({ where: { id: input.farmId } });
    if (!farm) throw new AppError(ErrorCode.NOT_FOUND, 'Farm not found.');
    assertFarmAccess(user, farm);
    if (input.sowDate > businessDate())
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'A sowing cannot be dated in the future.');
    const crop = await this.prisma.crop.findUnique({ where: { id: input.cropId } });
    if (!crop?.isActive)
      throw new AppError(ErrorCode.NOT_FOUND, 'Crop not found, or switched off.');
    if (input.seedProductId) {
      const p = await this.prisma.product.findUnique({
        where: { id: input.seedProductId },
        include: { category: true },
      });
      if (!p?.isActive || p.category.kind !== 'SEED')
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'The seed must be a product in the Seeds category.',
        );
    }
    return this.prisma.$transaction(async (tx) => {
      if (input.cropCycleId) {
        const c = await this.load(input.cropCycleId, user, tx);
        if (c.farmId !== farm.id)
          throw new AppError(ErrorCode.VALIDATION_FAILED, 'That cycle belongs to another farm.');
        if (c.cropId !== crop.id)
          throw new AppError(ErrorCode.VALIDATION_FAILED, 'That cycle is for a different crop.');
        if (!isCycleActive(c.status))
          throw new AppError(ErrorCode.INVALID_STATE, 'That crop cycle is finished.');
        if (c.status === 'PLANNED')
          await tx.cropCycle.update({
            where: { id: c.id },
            data: { status: 'NURSERY', version: { increment: 1 } },
          });
      }
      const row = await tx.nurseryBatch.create({
        data: {
          number: await this.sequences.next(tx, 'nursery'),
          farmId: farm.id,
          cropCycleId: input.cropCycleId ?? null,
          cropId: crop.id,
          varietyText: input.varietyText ?? null,
          sowDate: bdToDate(input.sowDate),
          seedBatchId: input.seedBatchId ?? null,
          seedProductId: input.seedProductId ?? null,
          seedQtyBase: input.seedQtyBase ?? null,
          qtySown: input.qtySown,
          expectedTransplantDate: input.expectedTransplantDate
            ? bdToDate(input.expectedTransplantDate)
            : null,
          notes: input.notes ?? null,
          createdById: user.id,
        },
      });
      if (input.seedProductId && input.seedQtyBase) {
        const moves = await this.inventory.issue(tx, {
          type: 'FARM_USE',
          productId: input.seedProductId,
          locationId: farm.locationId,
          batchId: input.seedBatchId ?? null,
          qty: input.seedQtyBase,
          refType: 'NurseryBatch',
          refId: row.id,
          reason: `Seed for nursery ${row.number}`,
          createdById: user.id,
        });
        await tx.nurseryBatch.update({
          where: { id: row.id },
          data: {
            stockMovementId: moves[0]?.id ?? null,
            seedBatchId: input.seedBatchId ?? moves[0]?.batchId ?? null,
          },
        });
      }
      await this.audit.record(
        {
          action: 'NURSERY_BATCH_CREATED',
          entityType: 'NurseryBatch',
          entityId: row.id,
          after: { number: row.number, qtySown: row.qtySown },
        },
        tx,
      );
      const full = await this.loadNursery(row.id, user, tx);
      return this.nurseryView(full, crop.name);
    });
  }

  /** Records how many germinated; the percentage is worked out, never typed. */
  async updateNursery(
    id: string,
    input: {
      numberGerminated?: number | undefined;
      expectedTransplantDate?: string | null | undefined;
      cropCycleId?: string | null | undefined;
      notes?: string | null | undefined;
    },
    user: AuthUser,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const before = await this.loadNursery(id, user, tx);
      let pct: string | undefined;
      if (input.numberGerminated !== undefined) {
        try {
          pct = germinationPct(input.numberGerminated, before.qtySown);
        } catch (e) {
          if (e instanceof RangeError) throw new AppError(ErrorCode.VALIDATION_FAILED, e.message);
          throw e;
        }
      }
      if (input.cropCycleId) {
        const c = await this.load(input.cropCycleId, user, tx);
        if (c.farmId !== before.farmId || c.cropId !== before.cropId)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'That cycle is for another farm or crop.',
          );
        if (!isCycleActive(c.status))
          throw new AppError(ErrorCode.INVALID_STATE, 'That crop cycle is finished.');
      }
      const row = await tx.nurseryBatch.update({
        where: { id },
        data: {
          ...(input.numberGerminated !== undefined
            ? { numberGerminated: input.numberGerminated, germinationPct: pct! }
            : {}),
          ...(input.expectedTransplantDate !== undefined
            ? {
                expectedTransplantDate: input.expectedTransplantDate
                  ? bdToDate(input.expectedTransplantDate)
                  : null,
              }
            : {}),
          ...(input.cropCycleId !== undefined ? { cropCycleId: input.cropCycleId } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
        },
        include: {
          farm: { select: { name: true, locationId: true } },
          cropCycle: { select: { number: true } },
        },
      });
      await this.audit.record(
        {
          action: 'NURSERY_BATCH_UPDATED',
          entityType: 'NurseryBatch',
          entityId: id,
          before: {
            numberGerminated: before.numberGerminated,
            germinationPct: before.germinationPct,
          },
          after: { numberGerminated: row.numberGerminated, germinationPct: row.germinationPct },
        },
        tx,
      );
      const crop = await tx.crop.findUnique({ where: { id: row.cropId }, select: { name: true } });
      return this.nurseryView(row, crop?.name);
    });
  }

  // ------------------------------------------------------------------------------------------------ transplanting

  async transplantings(cycleId: string, user: AuthUser) {
    await this.load(cycleId, user);
    const rows = await this.prisma.transplanting.findMany({
      where: { cropCycleId: cycleId },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      include: { nurseryBatch: { select: { number: true, germinationPct: true } } },
    });
    return {
      items: rows.map(({ nurseryBatch, ...t }) => ({
        ...t,
        date: dateToBd(t.date),
        nurseryNumber: nurseryBatch?.number ?? null,
        germinationPct: nurseryBatch?.germinationPct ?? null,
      })),
    };
  }

  /** Moving seedlings into the field. The first transplanting starts a planned or nursery cycle growing. */
  async createTransplanting(
    cycleId: string,
    input: {
      nurseryBatchId?: string | undefined;
      date: string;
      noOfBeds?: number | undefined;
      populationPerBed?: number | undefined;
      bedSpacing?: string | undefined;
      observations?: string | undefined;
      photoFileIds: string[];
    },
    user: AuthUser,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const cycle = await this.load(cycleId, user, tx);
      if (!isCycleActive(cycle.status))
        throw new AppError(ErrorCode.INVALID_STATE, 'That crop cycle is finished.');
      if (input.date > businessDate())
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'A transplanting cannot be dated in the future.',
        );
      if (input.nurseryBatchId) {
        const n = await tx.nurseryBatch.findUnique({ where: { id: input.nurseryBatchId } });
        if (!n || n.farmId !== cycle.farmId || n.cropId !== cycle.cropId)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'That nursery batch is for another farm or crop.',
          );
      }
      if (
        input.photoFileIds.length &&
        (await tx.fileObject.count({ where: { id: { in: input.photoFileIds } } })) !==
          new Set(input.photoFileIds).size
      )
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'One of the photos was not found. Upload it first.',
        );
      const total =
        input.noOfBeds && input.populationPerBed
          ? totalPopulation(input.noOfBeds, input.populationPerBed)
          : null;
      const row = await tx.transplanting.create({
        data: {
          cropCycleId: cycleId,
          nurseryBatchId: input.nurseryBatchId ?? null,
          date: bdToDate(input.date),
          noOfBeds: input.noOfBeds ?? null,
          bedSpacing: input.bedSpacing ?? null,
          populationPerBed: input.populationPerBed ?? null,
          totalPopulation: total,
          observations: input.observations ?? null,
          photoFileIds: input.photoFileIds,
          createdById: user.id,
        },
      });
      if (cycle.status === 'PLANNED' || cycle.status === 'NURSERY') {
        await tx.cropCycle.update({
          where: { id: cycleId },
          data: { status: 'GROWING', version: { increment: 1 } },
        });
        await this.audit.record(
          {
            action: 'CROP_CYCLE_STATUS_CHANGED',
            entityType: 'CropCycle',
            entityId: cycleId,
            before: { status: cycle.status },
            after: { status: 'GROWING' },
            reason: 'First transplanting recorded',
          },
          tx,
        );
      }
      await this.audit.record(
        {
          action: 'TRANSPLANTING_CREATED',
          entityType: 'Transplanting',
          entityId: row.id,
          after: { cycle: cycle.number, totalPopulation: total },
        },
        tx,
      );
      return { ...row, date: dateToBd(row.date) };
    });
  }
}
