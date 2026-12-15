import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  type AllocateHarvestInput,
  type CreateHarvestInput,
  ErrorCode,
  type ProduceRequestInput,
  Role,
  allocationCheck,
  allocationValue,
  businessDate,
  daysBetween,
  dec,
} from '@gdas/shared';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SequencesService } from '../settings/sequences.service';
import { assertFarmAccess, requireOverseer } from './farm-access';
import { CycleCostService } from './cycle-cost.service';
import { FarmSalesService } from './farm-sales.service';
import { ClosedPeriodService } from '../finance/closed-period.service';

type Db = Prisma.TransactionClient | PrismaService;

const CYCLE = {
  id: true,
  number: true,
  status: true,
  cropId: true,
  startDate: true,
  plotId: true,
  farmId: true,
  crop: { select: { name: true } },
  plot: { select: { code: true, areaM2: true } },
  farm: { select: { id: true, name: true, locationId: true } },
} satisfies Prisma.CropCycleSelect;
const INCLUDE = {
  cropCycle: { select: CYCLE },
  allocations: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.HarvestInclude;
type Full = Prisma.HarvestGetPayload<{ include: typeof INCLUDE }>;

/**
 * Harvests and how they are shared out (docs/modules/farms.md §2, docs/05 §16). A manager records what came in and then splits
 * the marketable part between the store, supply, a direct sale and waste; never more than was harvested. Produce going to a
 * store or to supply is valued at the farm's running production cost per kilogram at that moment, which only the Admin and
 * Operations Manager see; the cost is never revised afterwards, but they may set it before the store receives the produce.
 */
@Injectable()
export class HarvestsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: SequencesService,
    private readonly cost: CycleCostService,
    private readonly sales: FarmSalesService,
    private readonly closed: ClosedPeriodService,
    private readonly approvals: ApprovalsService,
  ) {}

  onModuleInit(): void {
    // D31: when the Admin approves a store's request for produce, it becomes a share-out to that store.
    this.approvals.register('FARM_PRODUCE_REQUEST', {
      onApproved: async (tx, req, by) => {
        const p = req.payload as {
          harvestId: string;
          locationId: string;
          productId: string;
          qty: string;
        };
        const admin = await tx.user.findUniqueOrThrow({
          where: { id: by },
          select: { id: true, name: true },
        });
        const approver: AuthUser = {
          id: admin.id,
          name: admin.name,
          role: Role.ADMIN,
          isAdvisor: false,
          discountLimitPct: null,
          locationIds: [],
          unitIds: [],
          sessionId: 'approval',
        };
        const input: AllocateHarvestInput = {
          destination: 'STORE',
          qty: p.qty,
          locationId: p.locationId,
          productId: p.productId,
        };
        const product = await this.storeProduct(input, tx);
        await this.allocateInTx(tx, p.harvestId, input, approver, product);
      },
      onRejected: async () => undefined,
      onCancelled: async () => undefined,
    });
  }

  /**
   * A store asks a farm for produce harvested and not yet shared out (D31, docs/13 C2). Checked against what the harvest
   * has left; the Admin approves, and the share-out to the store then happens as any other. One open request per
   * harvest and store. Quantities only.
   */
  async requestProduce(harvestId: string, input: ProduceRequestInput, user: AuthUser) {
    const scope = locationScope(user);
    if (scope && !scope.includes(input.locationId))
      throw new AppError(ErrorCode.FORBIDDEN, 'You can only ask for produce for your own store.');
    await this.storeProduct({
      destination: 'STORE',
      qty: input.qty,
      locationId: input.locationId,
      productId: input.productId,
    });
    const h = await this.prisma.harvest.findUnique({
      where: { id: harvestId },
      include: {
        allocations: { select: { qty: true } },
        cropCycle: {
          select: { farm: { select: { name: true } }, crop: { select: { name: true } } },
        },
      },
    });
    if (!h) throw new AppError(ErrorCode.NOT_FOUND, 'Harvest not found.');
    const left = allocationCheck(
      h.marketableQty.toString(),
      h.allocations.map((a) => a.qty.toString()),
    ).remaining;
    if (dec(input.qty).gt(left))
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        `Only ${left} kg of this harvest is left to share out.`,
      );
    const store = await this.prisma.location.findUniqueOrThrow({ where: { id: input.locationId } });
    return this.prisma.$transaction(async (tx) => {
      const req = await this.approvals.request(
        {
          type: 'FARM_PRODUCE_REQUEST',
          entityType: 'Harvest',
          entityId: `${harvestId}:${input.locationId}`,
          summary: `${store.name} asks ${h.cropCycle.farm.name} for ${input.qty} kg of ${h.cropCycle.crop.name} (harvest ${h.number})`,
          payload: {
            harvestId,
            locationId: input.locationId,
            productId: input.productId,
            qty: input.qty,
            ...(input.note ? { note: input.note } : {}),
          },
        },
        user,
        tx,
      );
      await this.audit.record(
        {
          action: 'PRODUCE_REQUESTED',
          entityType: 'Harvest',
          entityId: harvestId,
          after: { store: store.name, qty: input.qty, approvalId: req.id },
        },
        tx,
      );
      return { approvalId: req.id, status: req.status };
    });
  }

  // ------------------------------------------------------------------------------------------------ views

  private async view(h: Full, db: Db = this.prisma) {
    const { cropCycle, allocations, date, ...rest } = h;
    const transferIds = allocations.map((a) => a.transferId).filter((x): x is string => x !== null);
    const transfers = transferIds.length
      ? await db.transfer.findMany({
          where: { id: { in: transferIds } },
          select: { id: true, number: true, status: true, toLocationId: true },
        })
      : [];
    const places = new Map(
      (
        await db.location.findMany({
          where: {
            id: { in: allocations.map((a) => a.locationId).filter((x): x is string => x !== null) },
          },
          select: { id: true, name: true },
        })
      ).map((l) => [l.id, l.name]),
    );
    const check = allocationCheck(
      h.marketableQty.toString(),
      allocations.map((a) => a.qty.toString()),
    );
    return {
      ...rest,
      date: dateToBd(date),
      cycleNumber: cropCycle.number,
      cropName: cropCycle.crop.name,
      plotCode: cropCycle.plot.code,
      farmId: cropCycle.farmId,
      farmName: cropCycle.farm.name,
      allocated: check.allocated,
      remaining: check.remaining,
      allocations: allocations.map((a) => {
        const t = transfers.find((x) => x.id === a.transferId);
        return {
          ...a,
          date: dateToBd(a.date),
          locationName: a.locationId ? (places.get(a.locationId) ?? null) : null,
          transferNumber: t?.number ?? null,
          transferStatus: t?.status ?? null,
          value: a.unitCost ? allocationValue(a.qty.toString(), a.unitCost.toString()) : null,
        };
      }),
    };
  }

  private async load(id: string, user: AuthUser, db: Db = this.prisma): Promise<Full> {
    const h = await db.harvest.findUnique({ where: { id }, include: INCLUDE });
    if (!h) throw new AppError(ErrorCode.NOT_FOUND, 'Harvest not found.');
    assertFarmAccess(user, h.cropCycle.farm);
    return h;
  }

  async list(
    q: {
      cropCycleId?: string | undefined;
      farmId?: string | undefined;
      page: number;
      pageSize: number;
    },
    user: AuthUser,
  ) {
    const scope = locationScope(user);
    const where: Prisma.HarvestWhereInput = {
      cropCycle: {
        ...(scope ? { farm: { locationId: { in: scope } } } : {}),
        ...(q.farmId ? { farmId: q.farmId } : {}),
      },
      ...(q.cropCycleId ? { cropCycleId: q.cropCycleId } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.harvest.count({ where }),
      this.prisma.harvest.findMany({
        where,
        include: INCLUDE,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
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

  // ------------------------------------------------------------------------------------------------ record

  async create(cropCycleId: string, input: CreateHarvestInput, user: AuthUser) {
    const cycle = await this.prisma.cropCycle.findUnique({
      where: { id: cropCycleId },
      select: CYCLE,
    });
    if (!cycle) throw new AppError(ErrorCode.NOT_FOUND, 'Crop cycle not found.');
    assertFarmAccess(user, cycle.farm);
    if (cycle.status !== 'GROWING' && cycle.status !== 'HARVESTING')
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'A harvest is recorded while the crop is growing or being harvested. Move the crop cycle along first.',
      );
    if (input.date > businessDate())
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'A harvest cannot be dated in the future.');
    if (input.date < dateToBd(cycle.startDate))
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'A harvest cannot be dated before the crop cycle started.',
      );
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "crop_cycles" WHERE "id" = ${cropCycleId} FOR UPDATE`;
      const row = await tx.harvest.create({
        data: {
          number: await this.sequences.next(tx, 'harvest'),
          cropCycleId,
          date: bdToDate(input.date),
          marketableQty: input.marketableQty,
          wasteQty: input.wasteQty,
          plantMortality: input.plantMortality ?? null,
          notes: input.notes ?? null,
          recordedById: user.id,
        },
        include: INCLUDE,
      });
      if (cycle.status === 'GROWING')
        await tx.cropCycle.update({
          where: { id: cropCycleId },
          data: { status: 'HARVESTING', version: { increment: 1 } },
        });
      const view = await this.view(row, tx);
      await this.audit.record(
        { action: 'HARVEST_RECORDED', entityType: 'Harvest', entityId: row.id, after: view },
        tx,
      );
      return view;
    });
  }

  // ------------------------------------------------------------------------------------------------ share out

  async allocate(harvestId: string, input: AllocateHarvestInput, user: AuthUser) {
    await this.load(harvestId, user);
    const product = await this.storeProduct(input);
    return this.prisma.$transaction((tx) => this.allocateInTx(tx, harvestId, input, user, product));
  }

  /** For a share-out to a store: the store and the produce item must be real and in use. */
  private async storeProduct(input: AllocateHarvestInput, db: Db = this.prisma) {
    if (input.destination !== 'STORE') return null;
    const [loc, p] = await Promise.all([
      db.location.findUnique({ where: { id: input.locationId! } }),
      db.product.findUnique({ where: { id: input.productId! } }),
    ]);
    if (!loc?.isActive || loc.type !== 'STORE')
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Choose one of the stores.');
    if (!p?.isActive || p.type !== 'PRODUCE')
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Choose a produce item the store sells.');
    return { id: p.id, name: p.name };
  }

  /** Shares out a harvest inside the caller's transaction (also used when the Admin approves a store's request). */
  private async allocateInTx(
    tx: Prisma.TransactionClient,
    harvestId: string,
    input: AllocateHarvestInput,
    user: AuthUser,
    product: { id: string; name: string } | null,
  ) {
    // Two people sharing out the same harvest are taken one after the other, so the total can never pass what was harvested.
    await tx.$queryRaw`SELECT "id" FROM "harvests" WHERE "id" = ${harvestId} FOR UPDATE`;
    const h = await this.load(harvestId, user, tx);
    // The day it was shared out (docs/13 #14): today unless given, never before the harvest, never in the future.
    const day = input.date ?? businessDate();
    if (day > businessDate())
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Sharing out cannot be dated in the future.');
    if (day < dateToBd(h.date))
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        `Sharing out cannot be dated before the harvest (${dateToBd(h.date)}).`,
      );
    await this.closed.assertOpen(day, user, { what: 'Harvest allocation' }, tx);
    const check = allocationCheck(h.marketableQty.toString(), [
      ...h.allocations.map((a) => a.qty.toString()),
      input.qty,
    ]);
    if (check.over)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        `Only ${
          allocationCheck(
            h.marketableQty.toString(),
            h.allocations.map((a) => a.qty.toString()),
          ).remaining
        } of this harvest is left to share out.`,
      );

    const valued = input.destination === 'STORE' || input.destination === 'SUPPLY';
    const pc = valued ? await this.cost.productionCost(h.cropCycleId, tx) : null;
    const alloc = await tx.harvestAllocation.create({
      data: {
        harvestId,
        destination: input.destination,
        qty: input.qty,
        date: bdToDate(day),
        locationId: input.destination === 'STORE' ? input.locationId! : null,
        unitCost: pc?.unitCost ?? null,
        costPending: pc?.costPending ?? false,
        createdById: user.id,
      },
    });

    if (input.destination === 'STORE') {
      const transfer = await tx.transfer.create({
        data: {
          number: await this.sequences.next(tx, 'transfer'),
          fromLocationId: h.cropCycle.farm.locationId,
          toLocationId: input.locationId!,
          // The produce is already on its way: there is no farm stock to take it from, and the store books it in on receipt.
          status: 'DISPATCHED',
          kind: 'HARVEST_TO_STORE',
          harvestId,
          requestedById: user.id,
          dispatchedById: user.id,
          dispatchedAt: new Date(),
          notes: `Harvest ${h.number}, ${h.cropCycle.crop.name}`,
          lines: {
            create: {
              productId: product!.id,
              qtyRequested: input.qty,
              qtySent: input.qty,
              unitCost: pc!.unitCost,
            },
          },
        },
      });
      await tx.harvestAllocation.update({
        where: { id: alloc.id },
        data: { transferId: transfer.id },
      });
    } else if (input.destination === 'DIRECT_SALE') {
      const sale = await this.sales.record(
        tx,
        {
          farmId: h.cropCycle.farmId,
          harvestId,
          date: day,
          cropId: h.cropCycle.cropId,
          qtySold: input.qty,
          customerId: input.customerId,
          buyerName: input.buyerName,
          marketDestination: input.marketDestination,
          agentName: input.agentName,
        },
        user,
      );
      await tx.harvestAllocation.update({
        where: { id: alloc.id },
        data: { farmSaleId: sale.id },
      });
    }

    const fresh = await this.load(harvestId, user, tx);
    const view = await this.view(fresh, tx);
    await this.audit.record(
      {
        action: 'HARVEST_ALLOCATED',
        entityType: 'Harvest',
        entityId: harvestId,
        after: {
          allocationId: alloc.id,
          destination: input.destination,
          qty: input.qty,
          unitCost: pc?.unitCost ?? null,
          costPending: pc?.costPending ?? false,
        },
      },
      tx,
    );
    return view;
  }

  /**
   * The Admin or Operations Manager sets the cost per kilogram of produce going to a store or to supply, while it can still be
   * changed: before the store has received it. Nothing is ever revalued afterwards (docs/05 §16).
   */
  async setCost(allocationId: string, input: { unitCost: string; reason: string }, user: AuthUser) {
    requireOverseer(user, 'set the cost of harvested produce');
    const a = await this.prisma.harvestAllocation.findUnique({ where: { id: allocationId } });
    if (!a) throw new AppError(ErrorCode.NOT_FOUND, 'Allocation not found.');
    await this.load(a.harvestId, user);
    if (a.destination !== 'STORE' && a.destination !== 'SUPPLY')
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'Only produce going to a store or to supply has a cost.',
      );
    return this.prisma.$transaction(async (tx) => {
      if (a.destination === 'STORE') {
        await tx.$queryRaw`SELECT "id" FROM "transfers" WHERE "id" = ${a.transferId} FOR UPDATE`;
        const t = await tx.transfer.findUniqueOrThrow({ where: { id: a.transferId! } });
        if (t.status !== 'DISPATCHED')
          throw new AppError(
            ErrorCode.INVALID_STATE,
            'The store has already received this produce, so its cost can no longer be changed.',
          );
        await tx.transferLine.updateMany({
          where: { transferId: t.id },
          data: { unitCost: input.unitCost },
        });
      } else if (a.supplySourcingId) {
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'This produce is already part of a supply order, so its cost can no longer be changed.',
        );
      }
      await tx.harvestAllocation.update({
        where: { id: allocationId },
        data: { unitCost: input.unitCost, costPending: false },
      });
      await this.audit.record(
        {
          action: 'HARVEST_ALLOCATION_COST_SET',
          entityType: 'HarvestAllocation',
          entityId: allocationId,
          before: { unitCost: a.unitCost?.toString() ?? null, costPending: a.costPending },
          after: { unitCost: input.unitCost, costPending: false },
          reason: input.reason,
        },
        tx,
      );
      return this.view(await this.load(a.harvestId, user, tx), tx);
    });
  }

  /**
   * Where a harvest came from (docs/modules/farms.md §8): the plot and crop cycle, the seed lots sown for it with what is known
   * about them, and every treatment with its product, lot, quantity, day and operator, and whether the waiting period had passed by
   * the harvest. Quantities and activities only, so it can be printed and shown to a buyer without a price on it.
   */
  async traceability(id: string, user: AuthUser) {
    const h = await this.load(id, user);
    const cycle = await this.prisma.cropCycle.findUniqueOrThrow({
      where: { id: h.cropCycleId },
      include: { plot: true, crop: { select: { name: true } }, farm: { select: { name: true } } },
    });
    const harvestDay = dateToBd(h.date);
    const [nurseries, treatments] = await Promise.all([
      this.prisma.nurseryBatch.findMany({
        where: { cropCycleId: cycle.id },
        orderBy: { sowDate: 'asc' },
      }),
      this.prisma.treatment.findMany({
        where: { cropCycleId: cycle.id, status: 'DONE' },
        include: { product: { select: { name: true, baseUom: true } } },
        orderBy: [{ appliedAt: 'asc' }, { number: 'asc' }],
      }),
    ]);
    const lotIds = nurseries.map((n) => n.seedBatchId).filter((x): x is string => x !== null);
    const [lots, seedProducts, protocols, batches] = await Promise.all([
      this.prisma.batch.findMany({ where: { id: { in: lotIds } } }),
      this.prisma.product.findMany({
        where: {
          id: { in: nurseries.map((n) => n.seedProductId).filter((x): x is string => x !== null) },
        },
        select: { id: true, name: true },
      }),
      this.prisma.protocol.findMany({
        where: {
          productId: { in: [...new Set(treatments.map((t) => t.productId))] },
          isActive: true,
          subject: 'CROP',
          OR: [{ cropId: cycle.cropId }, { cropId: null }],
        },
        select: { productId: true, phiDays: true },
      }),
      this.prisma.batch.findMany({
        where: {
          id: { in: treatments.map((t) => t.batchId).filter((x): x is string => x !== null) },
        },
        select: { id: true, batchNo: true },
      }),
    ]);
    return {
      harvest: {
        id: h.id,
        number: h.number,
        date: harvestDay,
        marketableQty: h.marketableQty.toString(),
        wasteQty: h.wasteQty.toString(),
      },
      farmName: cycle.farm.name,
      plot: { code: cycle.plot.code, areaM2: cycle.plot.areaM2.toString() },
      cycle: {
        id: cycle.id,
        number: cycle.number,
        crop: cycle.crop.name,
        variety: cycle.varietyText,
        startDate: dateToBd(cycle.startDate),
      },
      seedLots: nurseries.map((n) => {
        const lot = lots.find((l) => l.id === n.seedBatchId);
        return {
          nursery: n.number,
          sowDate: dateToBd(n.sowDate),
          seedProduct: seedProducts.find((p) => p.id === n.seedProductId)?.name ?? null,
          lotNo: lot?.batchNo ?? null,
          purityPct: lot?.purityPct?.toString() ?? null,
          germinationRatePct: lot?.germinationRatePct?.toString() ?? null,
          testDate: lot?.testDate ? dateToBd(lot.testDate) : null,
          seedSource: lot?.seedSource ?? null,
          botanicalName: lot?.botanicalName ?? null,
        };
      }),
      treatments: treatments.map((t) => {
        const phis = protocols
          .filter((p) => p.productId === t.productId && p.phiDays !== null)
          .map((p) => p.phiDays as number);
        const phi = phis.length ? Math.max(...phis) : null;
        const days = daysBetween(dateToBd(t.appliedAt), harvestDay);
        return {
          number: t.number,
          date: dateToBd(t.appliedAt),
          kind: t.kind,
          product: t.product.name,
          lotNo: batches.find((b) => b.id === t.batchId)?.batchNo ?? null,
          qtyUsed: t.qtyUsedBase.toString(),
          uom: t.product.baseUom,
          operator: t.operatorName,
          daysBeforeHarvest: days,
          waitingPeriodDays: phi,
          waitingPeriod: phi === null ? 'UNKNOWN' : days >= phi ? 'OK' : 'TOO_SOON',
        };
      }),
      destinations: h.allocations.map((a) => ({
        destination: a.destination,
        qty: a.qty.toString(),
      })),
    };
  }
}
