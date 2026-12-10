import { Injectable } from '@nestjs/common';
import {
  type CreateFarmTaskInput,
  ErrorCode,
  type UpdateFarmTaskInput,
  businessDate,
  isCycleActive,
  nextOccurrence,
  nextServiceDue,
  type CropCycleStatusName,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import { type AuthUser, entryTime } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertFarmAccess } from './farm-access';

type Row = Prisma.FarmTaskGetPayload<{
  include: { farm: { select: { id: true; name: true; locationId: true } } };
}>;
const INCLUDE = { farm: { select: { id: true, name: true, locationId: true } } } as const;

interface Recurrence {
  everyDays: number;
  until?: string | undefined;
}
const asRecurrence = (j: Prisma.JsonValue | null): Recurrence | null =>
  j && typeof j === 'object' && !Array.isArray(j) ? (j as unknown as Recurrence) : null;

export interface CalendarEntry {
  date: string;
  kind: 'TASK' | 'TREATMENT' | 'TRANSPLANT' | 'HARVEST' | 'SERVICE';
  title: string;
  farmId: string;
  farmName: string;
  plotId: string | null;
  cropCycleId: string | null;
  refType: string;
  refId: string;
  status: string;
  /** Open, and its day has passed. */
  overdue: boolean;
}

const TREATMENT_LABEL = 'Treatment';

/** Farm tasks, repeating tasks, and the farm calendar (docs/modules/farms.md §4). Activities only: no money. */
@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private view(t: Row, today: string = businessDate()) {
    const { farm, dueDate, recurrence, ...rest } = t;
    const due = dateToBd(dueDate);
    return {
      ...rest,
      farmName: farm.name,
      dueDate: due,
      recurrence: asRecurrence(recurrence),
      overdue: t.status === 'OPEN' && due < today,
    };
  }

  private async load(
    id: string,
    user: AuthUser,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const t = await db.farmTask.findUnique({ where: { id }, include: INCLUDE });
    if (!t) throw new AppError(ErrorCode.NOT_FOUND, 'Task not found.');
    assertFarmAccess(user, t.farm);
    return t;
  }

  async list(
    q: {
      farmId?: string | undefined;
      status?: 'OPEN' | 'DONE' | 'CANCELLED' | undefined;
      from?: string | undefined;
      to?: string | undefined;
      overdue?: 'true' | 'false' | undefined;
      mine?: 'true' | 'false' | undefined;
      page: number;
      pageSize: number;
    },
    user: AuthUser,
  ) {
    const scope = locationScope(user);
    const today = businessDate();
    const due: Prisma.DateTimeFilter = {};
    if (q.from) due.gte = bdToDate(q.from);
    if (q.to) due.lte = bdToDate(q.to);
    if (q.overdue === 'true') due.lt = bdToDate(today);
    const where: Prisma.FarmTaskWhereInput = {
      ...(scope ? { farm: { locationId: { in: scope } } } : {}),
      ...(q.farmId ? { farmId: q.farmId } : {}),
      ...(q.status ? { status: q.status } : q.overdue === 'true' ? { status: 'OPEN' } : {}),
      ...(Object.keys(due).length ? { dueDate: due } : {}),
      ...(q.mine === 'true' ? { assignedToUserId: user.id } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.farmTask.count({ where }),
      this.prisma.farmTask.findMany({
        where,
        include: INCLUDE,
        orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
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
    return this.view(await this.load(id, user));
  }

  async create(input: CreateFarmTaskInput, user: AuthUser) {
    const farm = await this.prisma.farm.findUnique({ where: { id: input.farmId } });
    if (!farm?.isActive) throw new AppError(ErrorCode.NOT_FOUND, 'Farm not found.');
    assertFarmAccess(user, farm);
    if (input.dueDate < businessDate())
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'A task cannot be due in the past.');
    if (
      input.plotId &&
      !(await this.prisma.plot.count({ where: { id: input.plotId, farmId: farm.id } }))
    )
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'That plot is not on this farm.');
    if (input.cropCycleId) {
      const c = await this.prisma.cropCycle.findFirst({
        where: { id: input.cropCycleId, farmId: farm.id },
        select: { status: true },
      });
      if (!c)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'That crop cycle is not on this farm.');
      if (!isCycleActive(c.status as CropCycleStatusName))
        throw new AppError(ErrorCode.INVALID_STATE, 'That crop cycle is closed.');
    }
    if (
      input.equipmentId &&
      !(await this.prisma.equipment.count({ where: { id: input.equipmentId, farmId: farm.id } }))
    )
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'That equipment is not at this farm.');
    if (input.assignedToUserId) await this.assertAssignee(input.assignedToUserId, farm.locationId);
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.farmTask.create({
        data: {
          farmId: farm.id,
          plotId: input.plotId ?? null,
          cropCycleId: input.cropCycleId ?? null,
          equipmentId: input.equipmentId ?? null,
          title: input.title,
          type: input.type,
          dueDate: bdToDate(input.dueDate),
          assignedToUserId: input.assignedToUserId ?? null,
          assignedToName: input.assignedToName ?? null,
          recurrence: input.recurrence
            ? (input.recurrence as unknown as Prisma.InputJsonValue)
            : Prisma.JsonNull,
          createdById: user.id,
        },
        include: INCLUDE,
      });
      const view = this.view(row);
      await this.audit.record(
        { action: 'FARM_TASK_CREATED', entityType: 'FarmTask', entityId: row.id, after: view },
        tx,
      );
      return view;
    });
  }

  /** Someone who works at the farm (a user assigned to its store), or an Admin or Operations Manager. */
  private async assertAssignee(userId: string, farmLocationId: string) {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { status: true, role: true, locations: { select: { locationId: true } } },
    });
    const ok =
      u?.status === 'ACTIVE' &&
      (u.role === 'ADMIN' ||
        u.role === 'OPS_MANAGER' ||
        u.locations.some((l) => l.locationId === farmLocationId));
    if (!ok)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'That person does not work at this farm. Type a name instead.',
      );
  }

  async update(id: string, input: UpdateFarmTaskInput, user: AuthUser) {
    const before = await this.load(id, user);
    if (before.status !== 'OPEN')
      throw new AppError(ErrorCode.INVALID_STATE, 'Only an open task can be changed.');
    if (before.sourceType === 'Treatment')
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'This task comes from a planned treatment. Change or cancel the treatment instead.',
      );
    if (input.dueDate && input.dueDate < businessDate())
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'A task cannot be due in the past.');
    if (input.assignedToUserId)
      await this.assertAssignee(input.assignedToUserId, before.farm.locationId);
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.farmTask.update({
        where: { id },
        data: {
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.type !== undefined ? { type: input.type } : {}),
          ...(input.dueDate !== undefined ? { dueDate: bdToDate(input.dueDate) } : {}),
          ...(input.assignedToUserId !== undefined
            ? { assignedToUserId: input.assignedToUserId }
            : {}),
          ...(input.assignedToName !== undefined ? { assignedToName: input.assignedToName } : {}),
          ...(input.recurrence !== undefined
            ? {
                recurrence:
                  input.recurrence === null
                    ? Prisma.JsonNull
                    : (input.recurrence as unknown as Prisma.InputJsonValue),
              }
            : {}),
        },
        include: INCLUDE,
      });
      const view = this.view(row);
      await this.audit.record(
        {
          action: 'FARM_TASK_UPDATED',
          entityType: 'FarmTask',
          entityId: id,
          before: this.view(before),
          after: view,
        },
        tx,
      );
      return view;
    });
  }

  /** Marking a task done; a repeating one makes its next. A treatment's task is finished by completing the treatment. */
  async complete(id: string, user: AuthUser) {
    const t = await this.load(id, user);
    if (t.status !== 'OPEN')
      throw new AppError(ErrorCode.INVALID_STATE, 'This task is already dealt with.');
    if (t.sourceType === 'Treatment')
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'This task comes from a planned treatment. Record the treatment as done instead.',
      );
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.farmTask.updateMany({
        where: { id, status: 'OPEN' },
        data: { status: 'DONE', completedAt: entryTime(), completedById: user.id },
      });
      if (claimed.count === 0)
        throw new AppError(ErrorCode.INVALID_STATE, 'This task is already dealt with.');
      let next: ReturnType<TasksService['view']> | null = null;
      const nextDue = nextOccurrence(dateToBd(t.dueDate), asRecurrence(t.recurrence));
      if (nextDue) {
        const made = await tx.farmTask.create({
          data: {
            farmId: t.farmId,
            plotId: t.plotId,
            cropCycleId: t.cropCycleId,
            equipmentId: t.equipmentId,
            title: t.title,
            type: t.type,
            dueDate: bdToDate(nextDue),
            assignedToUserId: t.assignedToUserId,
            assignedToName: t.assignedToName,
            recurrence: t.recurrence ?? Prisma.JsonNull,
            createdById: user.id,
          },
          include: INCLUDE,
        });
        next = this.view(made);
      }
      const done = await this.load(id, user, tx);
      await this.audit.record(
        {
          action: 'FARM_TASK_COMPLETED',
          entityType: 'FarmTask',
          entityId: id,
          before: { status: 'OPEN' },
          after: { status: 'DONE', nextTaskId: next?.id ?? null },
        },
        tx,
      );
      return { task: this.view(done), next };
    });
  }

  async cancel(id: string, reason: string | undefined, user: AuthUser) {
    const t = await this.load(id, user);
    if (t.status !== 'OPEN')
      throw new AppError(ErrorCode.INVALID_STATE, 'This task is already dealt with.');
    if (t.sourceType === 'Treatment')
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'This task comes from a planned treatment. Cancel the treatment instead.',
      );
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.farmTask.updateMany({
        where: { id, status: 'OPEN' },
        data: { status: 'CANCELLED' },
      });
      if (claimed.count === 0)
        throw new AppError(ErrorCode.INVALID_STATE, 'This task is already dealt with.');
      await this.audit.record(
        {
          action: 'FARM_TASK_CANCELLED',
          entityType: 'FarmTask',
          entityId: id,
          before: { status: 'OPEN' },
          after: { status: 'CANCELLED' },
          ...(reason ? { reason } : {}),
        },
        tx,
      );
      return this.view(await this.load(id, user, tx));
    });
  }

  // ------------------------------------------------------------------------------------------------ calendar

  /**
   * Everything dated on a farm between two days: tasks, planned and done treatments, nursery batches waiting to be
   * transplanted, expected harvests of cycles still going, and equipment service due. One list, oldest first.
   */
  async calendar(q: { farmId?: string | undefined; from: string; to: string }, user: AuthUser) {
    const scope = locationScope(user);
    const today = businessDate();
    const farmWhere: Prisma.FarmWhereInput = {
      ...(scope ? { locationId: { in: scope } } : {}),
      ...(q.farmId ? { id: q.farmId } : {}),
    };
    const farms = await this.prisma.farm.findMany({
      where: farmWhere,
      select: { id: true, name: true },
    });
    const farmName = new Map(farms.map((f) => [f.id, f.name]));
    const farmIds = [...farmName.keys()];
    const range = { gte: bdToDate(q.from), lte: bdToDate(q.to) };
    const entries: CalendarEntry[] = [];

    const [tasks, treatments, nursery, cycles, equipment] = await Promise.all([
      this.prisma.farmTask.findMany({
        where: {
          farmId: { in: farmIds },
          dueDate: range,
          status: { not: 'CANCELLED' },
          OR: [{ sourceType: null }, { sourceType: { not: 'Treatment' } }],
        },
      }),
      this.prisma.treatment.findMany({
        where: {
          cropCycle: { farmId: { in: farmIds } },
          appliedAt: range,
          status: { in: ['PLANNED', 'DONE'] },
        },
        include: {
          product: { select: { name: true } },
          cropCycle: { select: { farmId: true, plotId: true } },
        },
      }),
      this.prisma.nurseryBatch.findMany({
        where: {
          farmId: { in: farmIds },
          expectedTransplantDate: range,
          transplanting: { none: {} },
        },
      }),
      this.prisma.cropCycle.findMany({
        where: {
          farmId: { in: farmIds },
          expectedHarvestDate: range,
          status: { notIn: ['CLOSED', 'ABANDONED'] },
        },
        include: { crop: { select: { name: true } }, plot: { select: { code: true } } },
      }),
      this.prisma.equipment.findMany({
        where: {
          farmId: { in: farmIds },
          status: { not: 'RETIRED' },
          serviceIntervalDays: { not: null },
        },
      }),
    ]);

    for (const t of tasks) {
      const date = dateToBd(t.dueDate);
      entries.push({
        date,
        kind: 'TASK',
        title: t.title,
        farmId: t.farmId,
        farmName: farmName.get(t.farmId) ?? '',
        plotId: t.plotId,
        cropCycleId: t.cropCycleId,
        refType: 'FarmTask',
        refId: t.id,
        status: t.status,
        overdue: t.status === 'OPEN' && date < today,
      });
    }
    for (const t of treatments) {
      const date = dateToBd(t.appliedAt);
      entries.push({
        date,
        kind: 'TREATMENT',
        title: `${TREATMENT_LABEL}: ${t.product.name}`,
        farmId: t.cropCycle.farmId,
        farmName: farmName.get(t.cropCycle.farmId) ?? '',
        plotId: t.cropCycle.plotId,
        cropCycleId: t.cropCycleId,
        refType: 'Treatment',
        refId: t.id,
        status: t.status,
        overdue: t.status === 'PLANNED' && date < today,
      });
    }
    const crops = new Map(
      (
        await this.prisma.crop.findMany({
          where: { id: { in: nursery.map((n) => n.cropId) } },
          select: { id: true, name: true },
        })
      ).map((c) => [c.id, c.name]),
    );
    for (const n of nursery) {
      const date = dateToBd(n.expectedTransplantDate!);
      entries.push({
        date,
        kind: 'TRANSPLANT',
        title: `Transplant ${crops.get(n.cropId) ?? 'crop'} (${n.number})`,
        farmId: n.farmId,
        farmName: farmName.get(n.farmId) ?? '',
        plotId: null,
        cropCycleId: n.cropCycleId,
        refType: 'NurseryBatch',
        refId: n.id,
        status: 'OPEN',
        overdue: date < today,
      });
    }
    for (const c of cycles) {
      const date = dateToBd(c.expectedHarvestDate!);
      entries.push({
        date,
        kind: 'HARVEST',
        title: `Expected harvest: ${c.crop.name}, plot ${c.plot.code}`,
        farmId: c.farmId,
        farmName: farmName.get(c.farmId) ?? '',
        plotId: c.plotId,
        cropCycleId: c.id,
        refType: 'CropCycle',
        refId: c.id,
        status: 'OPEN',
        overdue: false,
      });
    }
    for (const e of equipment) {
      const date = nextServiceDue(
        e.lastServicedAt ? dateToBd(e.lastServicedAt) : null,
        e.serviceIntervalDays,
      );
      if (!date || date < q.from || date > q.to) continue;
      entries.push({
        date,
        kind: 'SERVICE',
        title: `Service due: ${e.name}`,
        farmId: e.farmId!,
        farmName: farmName.get(e.farmId!) ?? '',
        plotId: null,
        cropCycleId: null,
        refType: 'Equipment',
        refId: e.id,
        status: 'OPEN',
        overdue: date < today,
      });
    }
    entries.sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.kind.localeCompare(b.kind) ||
        a.title.localeCompare(b.title),
    );
    return { from: q.from, to: q.to, items: entries };
  }
}
