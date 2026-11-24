import { Injectable } from '@nestjs/common';
import { ErrorCode, businessDate, cycleResult, dec, productionCostPerKg } from '@gdas/shared';
import { AppError } from '../common/app-error';
import { bdToDate } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertFarmAccess, requireOverseer } from './farm-access';

type Db = Prisma.TransactionClient | PrismaService;

export interface CycleCost {
  /** Approved expenses linked to the cycle, or to its plot within the cycle's dates. */
  expenses: string;
  /** What the farm's stock cost that went into the cycle (treatments, nursery seed, soil applications), net of any voided. */
  stockUse: string;
  total: string;
}

/**
 * What a crop cycle has cost so far (docs/05 §16): approved expenses plus the cost of the stock used on it. Only the Admin and
 * Operations Manager ever see it; the farm's production cost per kilogram is worked out from it when produce is allocated.
 */
@Injectable()
export class CycleCostService {
  constructor(private readonly prisma: PrismaService) {}

  async cost(cycleId: string, db: Db = this.prisma): Promise<CycleCost> {
    const cycle = await db.cropCycle.findUniqueOrThrow({
      where: { id: cycleId },
      select: { id: true, plotId: true, startDate: true, closedAt: true },
    });
    const end = cycle.closedAt ?? bdToDate(businessDate());
    const [expenses, treatments, nurseries, soil] = await Promise.all([
      db.expense.findMany({
        where: {
          status: 'APPROVED',
          OR: [
            { cropCycleId: cycle.id },
            { cropCycleId: null, plotId: cycle.plotId, date: { gte: cycle.startDate, lte: end } },
          ],
        },
        select: { amount: true },
      }),
      db.treatment.findMany({ where: { cropCycleId: cycle.id }, select: { id: true } }),
      db.nurseryBatch.findMany({ where: { cropCycleId: cycle.id }, select: { id: true } }),
      db.soilRecord.findMany({
        where: { plotId: cycle.plotId, date: { gte: cycle.startDate, lte: end } },
        select: { id: true },
      }),
    ]);
    const refs = [
      ...treatments.map((t) => ({ refType: 'Treatment', refId: t.id })),
      ...nurseries.map((n) => ({ refType: 'NurseryBatch', refId: n.id })),
      ...soil.map((s) => ({ refType: 'SoilRecord', refId: s.id })),
    ];
    const moves = refs.length
      ? await db.stockMovement.findMany({
          where: { type: { in: ['FARM_USE', 'REVERSAL'] }, OR: refs },
          select: { qty: true, unitCost: true },
        })
      : [];
    const expensesTotal = expenses.reduce((a, e) => a.plus(e.amount ?? 0), dec(0));
    // Issued stock has a negative quantity, a reversal a positive one at the same cost: the net is what the cycle really used.
    const stockTotal = moves.reduce(
      (a, m) => a.minus(dec(m.qty.toString()).times(m.unitCost.toString())),
      dec(0),
    );
    return {
      expenses: expensesTotal.toFixed(2),
      stockUse: stockTotal.toDecimalPlaces(2).toFixed(2),
      total: expensesTotal.plus(stockTotal).toDecimalPlaces(2).toFixed(2),
    };
  }

  /** The running cost per kilogram when produce is allocated: cost to date over everything marketable harvested to date. */
  async productionCost(cycleId: string, db: Db = this.prisma) {
    const [cost, harvested] = await Promise.all([
      this.cost(cycleId, db),
      db.harvest.aggregate({ where: { cropCycleId: cycleId }, _sum: { marketableQty: true } }),
    ]);
    return {
      ...productionCostPerKg(cost.total, harvested._sum.marketableQty ?? 0),
      cycleCost: cost.total,
    };
  }

  /** Cost, income and profit of a cycle: the Admin and Operations Manager only. */
  async money(cycleId: string, user: AuthUser) {
    requireOverseer(user, 'see what a crop cycle cost and earned');
    const cycle = await this.prisma.cropCycle.findUnique({
      where: { id: cycleId },
      include: { plot: { select: { areaM2: true } }, farm: true },
    });
    if (!cycle) throw new AppError(ErrorCode.NOT_FOUND, 'Crop cycle not found.');
    assertFarmAccess(user, cycle.farm);
    const harvestIds = (
      await this.prisma.harvest.findMany({ where: { cropCycleId: cycleId }, select: { id: true } })
    ).map((h) => h.id);
    const [cost, sales, allocations, harvested] = await Promise.all([
      this.cost(cycleId),
      this.prisma.farmSale.findMany({
        where: { status: 'PRICED', harvestId: { in: harvestIds } },
        select: { net: true },
      }),
      this.prisma.harvestAllocation.findMany({
        where: { destination: { in: ['STORE', 'SUPPLY'] }, harvestId: { in: harvestIds } },
        select: { qty: true, unitCost: true },
      }),
      this.prisma.harvest.aggregate({
        where: { cropCycleId: cycleId },
        _sum: { marketableQty: true },
      }),
    ]);
    const salesNet = sales.reduce((a, s) => a.plus(s.net ?? 0), dec(0));
    // Produce moved to a store or to supply is valued at cost (decision D15): it is a recovery for the farm, not a sale.
    const atCost = allocations.reduce(
      (a, x) => a.plus(dec(x.qty.toString()).times((x.unitCost ?? 0).toString())),
      dec(0),
    );
    const income = salesNet.plus(atCost);
    const marketable = harvested._sum.marketableQty ?? dec(0);
    return {
      cropCycleId: cycleId,
      cost,
      income: {
        salesNet: salesNet.toFixed(2),
        transferredAtCost: atCost.toDecimalPlaces(2).toFixed(2),
        total: income.toDecimalPlaces(2).toFixed(2),
      },
      productionCostPerKg: marketable.gt(0) ? productionCostPerKg(cost.total, marketable) : null,
      result: cycleResult(cost.total, income, [cycle.plot.areaM2.toString()]),
      asOf: businessDate(),
    };
  }
}
