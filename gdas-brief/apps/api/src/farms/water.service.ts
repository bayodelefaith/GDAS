import { Injectable } from '@nestjs/common';
import { ErrorCode, businessDate, toQtyString, waterPumpedLitres } from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertFarmAccess, isOverseer } from './farm-access';

const INCLUDE = {
  farm: { select: { id: true, name: true } },
  equipment: { select: { id: true, name: true } },
} as const;
type Row = Prisma.WaterPumpingGetPayload<{ include: typeof INCLUDE }>;

/** The first day of the month `bd` is in, and of the month before it. */
const monthStart = (bd: string) => `${bd.slice(0, 7)}-01`;
const previousMonthStart = (bd: string) => {
  const [y, m] = bd.split('-').map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, '0')}-01`;
};

/**
 * Water pumped onto a farm (D40, replacing the water part of D23). The farm manager records each spell of pumping: the day,
 * how long the pump ran and its rate; the volume is worked out here, never typed. Quantities only, so the farm manager sees
 * everything on it. A mistake is voided with a reason and stays on record.
 */
@Injectable()
export class WaterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private view(r: Row) {
    return {
      id: r.id,
      farmId: r.farmId,
      farmName: r.farm.name,
      date: dateToBd(r.date),
      minutes: r.minutes,
      rate: toQtyString(r.rate.toString()),
      rateUnit: r.rateUnit,
      volumeLitres: toQtyString(r.volumeLitres.toString()),
      equipmentId: r.equipmentId,
      equipmentName: r.equipment?.name ?? null,
      source: r.source,
      notes: r.notes,
      createdById: r.createdById,
      createdAt: r.createdAt,
      voidedAt: r.voidedAt,
      voidReason: r.voidReason,
    };
  }

  private async totals(where: Prisma.WaterPumpingWhereInput, from: string, to?: string) {
    const agg = await this.prisma.waterPumping.aggregate({
      where: {
        ...where,
        voidedAt: null,
        date: { gte: bdToDate(from), ...(to ? { lt: bdToDate(to) } : {}) },
      },
      _sum: { volumeLitres: true, minutes: true },
      _count: true,
    });
    return {
      litres: toQtyString((agg._sum.volumeLitres ?? 0).toString()),
      minutes: agg._sum.minutes ?? 0,
      entries: agg._count,
    };
  }

  private scopeWhere(user: AuthUser, farmId?: string): Prisma.WaterPumpingWhereInput {
    const scope = locationScope(user);
    return {
      ...(farmId ? { farmId } : {}),
      ...(scope ? { farm: { locationId: { in: scope } } } : {}),
    };
  }

  /** The entries, newest first, with this month's and last month's totals; `from`/`to` narrow the list and add their total. */
  async list(
    q: {
      farmId?: string | undefined;
      from?: string | undefined;
      to?: string | undefined;
      page: number;
      pageSize: number;
    },
    user: AuthUser,
  ) {
    if (q.from && q.to && q.from > q.to)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'The start date is after the end date.');
    const base = this.scopeWhere(user, q.farmId);
    const where: Prisma.WaterPumpingWhereInput = {
      ...base,
      ...(q.from || q.to
        ? {
            date: {
              ...(q.from ? { gte: bdToDate(q.from) } : {}),
              ...(q.to ? { lte: bdToDate(q.to) } : {}),
            },
          }
        : {}),
    };
    const today = businessDate();
    const thisMonth = monthStart(today);
    const [total, rows, month, lastMonth, period] = await Promise.all([
      this.prisma.waterPumping.count({ where }),
      this.prisma.waterPumping.findMany({
        where,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: INCLUDE,
      }),
      this.totals(base, thisMonth),
      this.totals(base, previousMonthStart(today), thisMonth),
      q.from || q.to ? this.rangeTotals(where) : Promise.resolve(null),
    ]);
    return {
      items: rows.map((r) => this.view(r)),
      page: q.page,
      pageSize: q.pageSize,
      total,
      thisMonth: { from: thisMonth, ...month },
      lastMonth: { from: previousMonthStart(today), ...lastMonth },
      /** Only when a date range is chosen: the total for it. */
      period: period ? { from: q.from ?? null, to: q.to ?? null, ...period } : null,
    };
  }

  private async rangeTotals(where: Prisma.WaterPumpingWhereInput) {
    const agg = await this.prisma.waterPumping.aggregate({
      where: { ...where, voidedAt: null },
      _sum: { volumeLitres: true, minutes: true },
      _count: true,
    });
    return {
      litres: toQtyString((agg._sum.volumeLitres ?? 0).toString()),
      minutes: agg._sum.minutes ?? 0,
      entries: agg._count,
    };
  }

  /**
   * For the farm overview: this month, last month and the last 7 days, and each farm's share this month and last. A farm
   * manager sees their own farm; the Admin and Operations Manager see every farm.
   */
  async summary(q: { farmId?: string | undefined }, user: AuthUser) {
    const base = this.scopeWhere(user, q.farmId);
    const today = businessDate();
    const thisMonth = monthStart(today);
    const lastMonth = previousMonthStart(today);
    const weekAgo = new Date(Date.parse(`${today}T00:00:00Z`) - 6 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const scope = locationScope(user);
    const [month, prev, week, farms, perFarm, lastEntry] = await Promise.all([
      this.totals(base, thisMonth),
      this.totals(base, lastMonth, thisMonth),
      this.totals(base, weekAgo),
      this.prisma.farm.findMany({
        where: {
          isActive: true,
          ...(q.farmId ? { id: q.farmId } : {}),
          ...(scope ? { locationId: { in: scope } } : {}),
        },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.waterPumping.groupBy({
        by: ['farmId'],
        where: {
          ...base,
          voidedAt: null,
          date: { gte: bdToDate(lastMonth), lt: bdToDate(thisMonth) },
        },
        _sum: { volumeLitres: true },
        orderBy: { farmId: 'asc' },
      }),
      this.prisma.waterPumping.findFirst({
        where: { ...base, voidedAt: null },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        select: { date: true },
      }),
    ]);
    const thisMonthByFarm = await this.prisma.waterPumping.groupBy({
      by: ['farmId'],
      where: { ...base, voidedAt: null, date: { gte: bdToDate(thisMonth) } },
      _sum: { volumeLitres: true },
      orderBy: { farmId: 'asc' },
    });
    const sum = (rows: typeof thisMonthByFarm, id: string) =>
      toQtyString((rows.find((r) => r.farmId === id)?._sum.volumeLitres ?? 0).toString());
    return {
      thisMonth: { from: thisMonth, ...month },
      lastMonth: { from: lastMonth, ...prev },
      last7Days: { from: weekAgo, ...week },
      lastRecorded: lastEntry ? dateToBd(lastEntry.date) : null,
      byFarm: farms.map((f) => ({
        farmId: f.id,
        farmName: f.name,
        thisMonthLitres: sum(thisMonthByFarm, f.id),
        lastMonthLitres: sum(perFarm, f.id),
      })),
    };
  }

  async create(
    input: {
      farmId: string;
      date: string;
      minutes: number;
      rate: string;
      rateUnit: 'L_PER_MIN' | 'L_PER_HOUR' | 'M3_PER_HOUR';
      equipmentId?: string | undefined;
      source?: string | undefined;
      notes?: string | undefined;
    },
    user: AuthUser,
  ) {
    const farm = await this.prisma.farm.findUnique({ where: { id: input.farmId } });
    if (!farm) throw new AppError(ErrorCode.NOT_FOUND, 'Farm not found.');
    assertFarmAccess(user, farm);
    if (input.date > businessDate())
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'Water pumped cannot be dated in the future.',
      );
    if (input.equipmentId) {
      const pump = await this.prisma.equipment.findUnique({ where: { id: input.equipmentId } });
      if (!pump || pump.farmId !== farm.id)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'That pump is not on this farm.');
    }
    const volume = waterPumpedLitres(input.rate, input.rateUnit, input.minutes);
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.waterPumping.create({
        data: {
          farmId: farm.id,
          date: bdToDate(input.date),
          minutes: input.minutes,
          rate: input.rate,
          rateUnit: input.rateUnit,
          volumeLitres: volume.toFixed(3),
          equipmentId: input.equipmentId ?? null,
          source: input.source ?? null,
          notes: input.notes ?? null,
          createdById: user.id,
        },
        include: INCLUDE,
      });
      await this.audit.record(
        {
          action: 'WATER_PUMPING_RECORDED',
          entityType: 'WaterPumping',
          entityId: row.id,
          after: {
            farm: farm.name,
            date: input.date,
            minutes: input.minutes,
            rate: input.rate,
            rateUnit: input.rateUnit,
            volumeLitres: volume.toFixed(3),
          },
        },
        tx,
      );
      return this.view(row);
    });
  }

  /** The person who recorded it, the Admin or the Operations Manager may void an entry, with a reason. */
  async void(id: string, reason: string, user: AuthUser) {
    const row = await this.prisma.waterPumping.findUnique({
      where: { id },
      include: { ...INCLUDE, farm: { select: { id: true, name: true, locationId: true } } },
    });
    if (!row) throw new AppError(ErrorCode.NOT_FOUND, 'Entry not found.');
    assertFarmAccess(user, row.farm);
    if (!isOverseer(user) && row.createdById !== user.id)
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'Only the person who recorded it, the Admin or the Operations Manager can void this entry.',
      );
    if (row.voidedAt) throw new AppError(ErrorCode.INVALID_STATE, 'This entry is already voided.');
    return this.prisma.$transaction(async (tx) => {
      const done = await tx.waterPumping.update({
        where: { id },
        data: { voidedAt: new Date(), voidedById: user.id, voidReason: reason },
        include: INCLUDE,
      });
      await this.audit.record(
        {
          action: 'WATER_PUMPING_VOIDED',
          entityType: 'WaterPumping',
          entityId: id,
          before: { volumeLitres: row.volumeLitres.toString(), date: dateToBd(row.date) },
          reason,
        },
        tx,
      );
      return this.view(done);
    });
  }
}
