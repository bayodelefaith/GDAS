import { Injectable } from '@nestjs/common';
import {
  type CreateEquipmentInput,
  type CreateEquipmentLogInput,
  ErrorCode,
  type UpdateEquipmentInput,
  businessDate,
  daysBetween,
  nextServiceDue,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertFarmAccess } from './farm-access';

type Row = Prisma.EquipmentGetPayload<{
  include: { farm: { select: { id: true; name: true; locationId: true } } };
}>;
const INCLUDE = { farm: { select: { id: true, name: true, locationId: true } } } as const;

/**
 * The equipment register and its logs (docs/modules/farms.md §2, §4). A repair's cost is an expense report, never a field here,
 * so a farm manager sees no money. Service due is worked out from the last service and the interval, never typed.
 */
@Injectable()
export class EquipmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private view(e: Row, today: string = businessDate()) {
    const { farm, lastServicedAt, ...rest } = e;
    const last = lastServicedAt ? dateToBd(lastServicedAt) : null;
    const due = nextServiceDue(last, e.serviceIntervalDays);
    return {
      ...rest,
      farmName: farm?.name ?? null,
      lastServicedAt: last,
      nextServiceDue: due,
      serviceOverdue: Boolean(due && due < today && e.status !== 'RETIRED'),
      daysToService: due ? daysBetween(today, due) : null,
    };
  }

  private async load(id: string, user: AuthUser): Promise<Row> {
    const e = await this.prisma.equipment.findUnique({ where: { id }, include: INCLUDE });
    if (!e) throw new AppError(ErrorCode.NOT_FOUND, 'Equipment not found.');
    if (e.farm) assertFarmAccess(user, e.farm);
    else if (locationScope(user)) throw new AppError(ErrorCode.NOT_FOUND, 'Equipment not found.');
    return e;
  }

  async list(
    q: {
      farmId?: string | undefined;
      status?: 'ACTIVE' | 'UNDER_REPAIR' | 'RETIRED' | undefined;
      dueForService?: 'true' | 'false' | undefined;
      page: number;
      pageSize: number;
    },
    user: AuthUser,
  ) {
    const scope = locationScope(user);
    const where: Prisma.EquipmentWhereInput = {
      ...(scope ? { farm: { locationId: { in: scope } } } : {}),
      ...(q.farmId ? { farmId: q.farmId } : {}),
      ...(q.status ? { status: q.status } : {}),
    };
    const today = businessDate();
    if (q.dueForService === 'true') {
      // The due day is computed, so this filter is applied to the rows rather than in the query.
      const all = await this.prisma.equipment.findMany({
        where: { ...where, status: { not: 'RETIRED' } },
        include: INCLUDE,
        orderBy: { name: 'asc' },
      });
      const due = all
        .map((e) => this.view(e, today))
        .filter((e) => e.nextServiceDue && e.nextServiceDue <= today);
      const items = due.slice((q.page - 1) * q.pageSize, q.page * q.pageSize);
      return { items, page: q.page, pageSize: q.pageSize, total: due.length };
    }
    const [total, rows] = await Promise.all([
      this.prisma.equipment.count({ where }),
      this.prisma.equipment.findMany({
        where,
        include: INCLUDE,
        orderBy: { name: 'asc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map((r) => this.view(r, today)),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  async get(id: string, user: AuthUser) {
    const e = await this.load(id, user);
    const logs = await this.prisma.equipmentLog.findMany({
      where: { equipmentId: id },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 100,
    });
    return {
      ...this.view(e),
      logs: logs.map(({ date, ...l }) => ({ ...l, date: dateToBd(date) })),
    };
  }

  async create(input: CreateEquipmentInput, user: AuthUser) {
    const farm = await this.prisma.farm.findUnique({ where: { id: input.farmId } });
    if (!farm) throw new AppError(ErrorCode.NOT_FOUND, 'Farm not found.');
    assertFarmAccess(user, farm);
    if (input.lastServicedAt && input.lastServicedAt > businessDate())
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'The last service cannot be dated in the future.',
      );
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.equipment.create({
        data: {
          farmId: farm.id,
          locationId: farm.locationId,
          name: input.name,
          type: input.type,
          serialNo: input.serialNo ?? null,
          serviceIntervalDays: input.serviceIntervalDays ?? null,
          lastServicedAt: input.lastServicedAt ? bdToDate(input.lastServicedAt) : null,
          notes: input.notes ?? null,
        },
        include: INCLUDE,
      });
      const view = this.view(row);
      await this.audit.record(
        { action: 'EQUIPMENT_CREATED', entityType: 'Equipment', entityId: row.id, after: view },
        tx,
      );
      return view;
    });
  }

  async update(id: string, input: UpdateEquipmentInput, user: AuthUser) {
    const before = await this.load(id, user);
    if (before.status === 'RETIRED' && input.status === undefined)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'This equipment is retired. Set it back to active to change it.',
      );
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.equipment.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.type !== undefined ? { type: input.type } : {}),
          ...(input.serialNo !== undefined ? { serialNo: input.serialNo } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.serviceIntervalDays !== undefined
            ? { serviceIntervalDays: input.serviceIntervalDays }
            : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
        },
        include: INCLUDE,
      });
      const view = this.view(row);
      await this.audit.record(
        {
          action: 'EQUIPMENT_UPDATED',
          entityType: 'Equipment',
          entityId: id,
          before: this.view(before),
          after: view,
        },
        tx,
      );
      return view;
    });
  }

  /**
   * One line in the equipment's history. A service sets the last service day (if it is the latest); a breakdown puts the
   * equipment under repair and a repair puts it back to work; retired equipment takes no more logs.
   */
  async log(id: string, input: CreateEquipmentLogInput, user: AuthUser) {
    const e = await this.load(id, user);
    if (e.status === 'RETIRED')
      throw new AppError(ErrorCode.INVALID_STATE, 'This equipment is retired.');
    if (input.date > businessDate())
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'A log cannot be dated in the future.');
    if (input.photoFileIds.length) {
      const n = await this.prisma.fileObject.count({ where: { id: { in: input.photoFileIds } } });
      if (n !== new Set(input.photoFileIds).size)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'One of the photos was not found. Upload it first.',
        );
    }
    return this.prisma.$transaction(async (tx) => {
      const log = await tx.equipmentLog.create({
        data: {
          equipmentId: id,
          date: bdToDate(input.date),
          kind: input.kind,
          byName: input.byName ?? user.name,
          byUserId: user.id,
          notes: input.notes ?? null,
          photoFileIds: input.photoFileIds,
        },
      });
      const latest = e.lastServicedAt ? dateToBd(e.lastServicedAt) : null;
      const data: Prisma.EquipmentUpdateInput = {};
      if (input.kind === 'SERVICE' && (!latest || input.date >= latest))
        data.lastServicedAt = bdToDate(input.date);
      if (input.kind === 'BREAKDOWN') data.status = 'UNDER_REPAIR';
      if (input.kind === 'REPAIR') data.status = 'ACTIVE';
      if (Object.keys(data).length) await tx.equipment.update({ where: { id }, data });
      await this.audit.record(
        {
          action: 'EQUIPMENT_LOGGED',
          entityType: 'Equipment',
          entityId: id,
          after: { logId: log.id, kind: input.kind, date: input.date },
        },
        tx,
      );
      return { ...log, date: input.date };
    });
  }
}
