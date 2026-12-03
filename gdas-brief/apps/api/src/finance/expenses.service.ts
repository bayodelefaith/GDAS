import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  type ConfirmExpenseInput,
  ErrorCode,
  type MarkExpensePaidInput,
  Role,
  type SubmitExpenseInput,
  type UpdateExpenseInput,
  businessDate,
  dec,
} from '@gdas/shared';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { assertFarmAccess } from '../farms/farm-access';
import { type ExpenseSource, Prisma } from '../generated/prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SequencesService } from '../settings/sequences.service';
import { ClosedPeriodService } from './closed-period.service';

type Db = Prisma.TransactionClient | PrismaService;

const INCLUDE = {
  category: { select: { id: true, name: true } },
  unit: { select: { id: true, name: true, type: true } },
} satisfies Prisma.ExpenseInclude;
type Row = Prisma.ExpenseGetPayload<{ include: typeof INCLUDE }>;

/** Expenses that stand for money really paid out; the ones the system books by itself move no cash (docs/13 #11). */
const PAYABLE_SOURCES: ExpenseSource[] = ['MANUAL', 'RECURRING'];

const isOverseer = (u: Pick<AuthUser, 'role'>) =>
  u.role === Role.ADMIN || u.role === Role.OPS_MANAGER;

/** Where an expense was spent, worked out from what the person named. */
interface Place {
  unitId: string;
  locationId: string | null;
  farmId: string | null;
  cropCycleId: string | null;
  plotId: string | null;
}

/**
 * Expense reports and their approval (docs/05 §19, docs/modules/finance.md §2). A manager, officer or attendant reports what was
 * spent, with receipts and **no amount**. The Admin or Operations Manager confirms the amount (or queries it), and it is
 * approved: by the Admin or Operations Manager up to `finance.expenseApprovalThreshold`, by the Admin above it. Only approved
 * expenses count in any result. The amount never reaches anyone but the Admin and Operations Manager.
 */
@Injectable()
export class ExpensesService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
    private readonly sequences: SequencesService,
    private readonly notifications: NotificationsService,
    private readonly closed: ClosedPeriodService,
  ) {}

  onModuleInit(): void {
    this.approvals.register('EXPENSE', {
      onApproved: async (tx, req, by) => {
        const done = await tx.expense.updateMany({
          where: { id: req.entityId, status: 'PENDING_APPROVAL' },
          data: {
            status: 'APPROVED',
            approvedById: by,
            approvedAt: new Date(),
            version: { increment: 1 },
          },
        });
        if (done.count === 1)
          await this.audit.record(
            {
              action: 'EXPENSE_APPROVED',
              entityType: 'Expense',
              entityId: req.entityId,
              actorId: by,
              before: { status: 'PENDING_APPROVAL' },
              after: { status: 'APPROVED' },
              reason: req.decisionNote,
            },
            tx,
          );
      },
      onRejected: async (tx, req, by) => {
        const done = await tx.expense.updateMany({
          where: { id: req.entityId, status: 'PENDING_APPROVAL' },
          data: { status: 'REJECTED', version: { increment: 1 } },
        });
        if (done.count === 1)
          await this.audit.record(
            {
              action: 'EXPENSE_REJECTED',
              entityType: 'Expense',
              entityId: req.entityId,
              actorId: by,
              before: { status: 'PENDING_APPROVAL' },
              after: { status: 'REJECTED' },
              reason: req.decisionNote,
            },
            tx,
          );
      },
      onCancelled: async () => undefined,
    });
  }

  // ------------------------------------------------------------------------------------------------ views

  private view(e: Row) {
    const { category, unit, date, ...rest } = e;
    return {
      ...rest,
      date: dateToBd(date),
      categoryName: category.name,
      unitName: unit.name,
      unitType: unit.type,
    };
  }

  private async load(id: string, user: AuthUser, db: Db = this.prisma): Promise<Row> {
    const e = await db.expense.findUnique({ where: { id }, include: INCLUDE });
    // Someone else's report is "not found" to people who only report their own.
    if (!e || (!isOverseer(user) && e.submittedById !== user.id))
      throw new AppError(ErrorCode.NOT_FOUND, 'Expense not found.');
    return e;
  }

  async list(
    q: {
      status?: string | undefined;
      unitId?: string | undefined;
      categoryId?: string | undefined;
      farmId?: string | undefined;
      cropCycleId?: string | undefined;
      from?: string | undefined;
      to?: string | undefined;
      mine?: 'true' | 'false' | undefined;
      paid?: 'true' | 'false' | undefined;
      page: number;
      pageSize: number;
    },
    user: AuthUser,
  ) {
    const date: Prisma.DateTimeFilter = {};
    if (q.from) date.gte = bdToDate(q.from);
    if (q.to) date.lte = bdToDate(q.to);
    const where: Prisma.ExpenseWhereInput = {
      ...(!isOverseer(user) || q.mine === 'true' ? { submittedById: user.id } : {}),
      ...(q.status ? { status: q.status as Row['status'] } : {}),
      ...(q.unitId ? { unitId: q.unitId } : {}),
      ...(q.categoryId ? { categoryId: q.categoryId } : {}),
      ...(q.farmId ? { farmId: q.farmId } : {}),
      ...(q.cropCycleId ? { cropCycleId: q.cropCycleId } : {}),
      ...(Object.keys(date).length ? { date } : {}),
      ...(q.paid === 'true'
        ? { paidAt: { not: null } }
        : q.paid === 'false'
          ? { status: 'APPROVED' as const, paidAt: null, source: { in: PAYABLE_SOURCES } }
          : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.expense.count({ where }),
      this.prisma.expense.findMany({
        where,
        include: INCLUDE,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return { items: rows.map((r) => this.view(r)), page: q.page, pageSize: q.pageSize, total };
  }

  async get(id: string, user: AuthUser) {
    return this.view(await this.load(id, user));
  }

  // ------------------------------------------------------------------------------------------------ categories

  async categories(
    q: { unitType?: string | undefined; all?: 'true' | 'false' | undefined },
    user: AuthUser,
  ) {
    const rows = await this.prisma.expenseCategory.findMany({
      where: {
        ...(q.all === 'true' && user.role === Role.ADMIN ? {} : { isActive: true }),
        ...(q.unitType ? { unitTypes: { has: q.unitType as never } } : {}),
      },
      orderBy: { name: 'asc' },
    });
    return { items: rows };
  }

  async createCategory(input: { name: string; unitTypes: string[] }, user: AuthUser) {
    if (user.role !== Role.ADMIN)
      throw new AppError(ErrorCode.FORBIDDEN, 'Only the Admin can change the expense categories.');
    if (await this.prisma.expenseCategory.findUnique({ where: { name: input.name } }))
      throw new AppError(ErrorCode.DUPLICATE, 'There is already a category with that name.');
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.expenseCategory.create({
        data: { name: input.name, unitTypes: input.unitTypes as never },
      });
      await this.audit.record(
        {
          action: 'EXPENSE_CATEGORY_CREATED',
          entityType: 'ExpenseCategory',
          entityId: row.id,
          after: row,
        },
        tx,
      );
      return row;
    });
  }

  async updateCategory(
    id: string,
    input: {
      name?: string | undefined;
      unitTypes?: string[] | undefined;
      isActive?: boolean | undefined;
    },
    user: AuthUser,
  ) {
    if (user.role !== Role.ADMIN)
      throw new AppError(ErrorCode.FORBIDDEN, 'Only the Admin can change the expense categories.');
    const before = await this.prisma.expenseCategory.findUnique({ where: { id } });
    if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Category not found.');
    if (input.name && input.name !== before.name) {
      if (await this.prisma.expenseCategory.findUnique({ where: { name: input.name } }))
        throw new AppError(ErrorCode.DUPLICATE, 'There is already a category with that name.');
    }
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.expenseCategory.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.unitTypes !== undefined ? { unitTypes: input.unitTypes as never } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      });
      await this.audit.record(
        {
          action: 'EXPENSE_CATEGORY_UPDATED',
          entityType: 'ExpenseCategory',
          entityId: id,
          before,
          after: row,
        },
        tx,
      );
      return row;
    });
  }

  // ------------------------------------------------------------------------------------------------ checks shared by report and confirm

  /** Works out the unit, place, farm, cycle and plot, and refuses a place the person may not report on. */
  private async place(
    input: {
      locationId?: string | undefined;
      unitId?: string | undefined;
      cropCycleId?: string | null | undefined;
      plotId?: string | null | undefined;
    },
    user: AuthUser,
    db: Db = this.prisma,
  ): Promise<Place> {
    if (input.cropCycleId || input.plotId) {
      const cycle = input.cropCycleId
        ? await db.cropCycle.findUnique({
            where: { id: input.cropCycleId },
            include: { farm: true },
          })
        : null;
      if (input.cropCycleId && !cycle)
        throw new AppError(ErrorCode.NOT_FOUND, 'Crop cycle not found.');
      const plot = input.plotId
        ? await db.plot.findUnique({ where: { id: input.plotId }, include: { farm: true } })
        : null;
      if (input.plotId && !plot) throw new AppError(ErrorCode.NOT_FOUND, 'Plot not found.');
      const farm = (cycle?.farm ?? plot?.farm)!;
      if (cycle && plot && cycle.plotId !== plot.id)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'That crop cycle is not on that plot.');
      assertFarmAccess(user, farm);
      if (input.locationId && input.locationId !== farm.locationId)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'That crop cycle or plot is at another farm.',
        );
      return {
        unitId: farm.unitId,
        locationId: farm.locationId,
        farmId: farm.id,
        cropCycleId: cycle?.id ?? null,
        plotId: plot?.id ?? cycle?.plotId ?? null,
      };
    }
    const scope = locationScope(user);
    let locationId = input.locationId ?? null;
    if (!locationId && scope) {
      if (scope.length !== 1)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Say which place the money was spent for.');
      locationId = scope[0]!;
    }
    if (locationId) {
      if (scope && !scope.includes(locationId))
        throw new AppError(ErrorCode.FORBIDDEN, 'You can only report expenses for your own place.');
      const loc = await db.location.findUnique({ where: { id: locationId } });
      if (!loc?.isActive) throw new AppError(ErrorCode.NOT_FOUND, 'Place not found.');
      const farm = loc.type === 'FARM' ? await db.farm.findUnique({ where: { locationId } }) : null;
      return {
        unitId: loc.unitId,
        locationId,
        farmId: farm?.id ?? null,
        cropCycleId: null,
        plotId: null,
      };
    }
    if (!input.unitId)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'Say which place or business unit it was for.',
      );
    const unit = await db.unit.findUnique({ where: { id: input.unitId } });
    if (!unit?.isActive) throw new AppError(ErrorCode.NOT_FOUND, 'Business unit not found.');
    return { unitId: unit.id, locationId: null, farmId: null, cropCycleId: null, plotId: null };
  }

  private async assertCategory(categoryId: string, unitId: string, db: Db = this.prisma) {
    const [cat, unit] = await Promise.all([
      db.expenseCategory.findUnique({ where: { id: categoryId } }),
      db.unit.findUnique({ where: { id: unitId } }),
    ]);
    if (!cat?.isActive) throw new AppError(ErrorCode.NOT_FOUND, 'Expense category not found.');
    if (!unit || !cat.unitTypes.includes(unit.type))
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        `"${cat.name}" is not used for ${unit?.name ?? 'that unit'}. Choose another category.`,
      );
  }

  private async assertReceipts(ids: string[], db: Db = this.prisma) {
    if (ids.length === 0) return;
    const n = await db.fileObject.count({ where: { id: { in: ids } } });
    if (n !== new Set(ids).size)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'One of the receipts was not found. Upload it first.',
      );
  }

  /** The same amount, for the same vendor and unit, on a day within a week: warn before it is saved twice. */
  private async assertNotDuplicate(
    e: { unitId: string; vendorId: string | null; date: string; amount: string },
    except: string | null,
    allow: boolean | undefined,
    db: Db,
  ) {
    if (allow) return;
    const day = bdToDate(e.date);
    const near = await db.expense.findMany({
      where: {
        unitId: e.unitId,
        vendorId: e.vendorId,
        amount: new Prisma.Decimal(e.amount),
        status: { not: 'REJECTED' },
        date: {
          gte: new Date(day.getTime() - 7 * 86_400_000),
          lte: new Date(day.getTime() + 7 * 86_400_000),
        },
        ...(except ? { id: { not: except } } : {}),
      },
      select: { id: true, number: true, date: true },
    });
    if (near.length)
      throw new AppError(
        ErrorCode.DUPLICATE,
        'An expense for the same amount was already entered within a week. Save it anyway only if it is a different one.',
        { duplicates: near.map((d) => ({ id: d.id, number: d.number, date: dateToBd(d.date) })) },
      );
  }

  private async tellOverseers(summary: string, entityId: string, exceptId: string, tx: Db) {
    const people = await tx.user.findMany({
      where: { status: 'ACTIVE', role: { in: ['ADMIN', 'OPS_MANAGER'] }, id: { not: exceptId } },
      select: { id: true },
    });
    for (const p of people)
      await this.notifications.notify(p.id, 'expense.submitted', {
        title: 'Expense report to confirm',
        body: summary,
        link: `/finance/expenses/${entityId}`,
        entityType: 'Expense',
        entityId,
        severity: 'INFO',
      });
  }

  // ------------------------------------------------------------------------------------------------ report, edit, confirm, query, decide

  async submit(input: SubmitExpenseInput, user: AuthUser) {
    const overseer = isOverseer(user);
    if (
      !overseer &&
      (input.amount || input.vendorId || input.unitId || input.allowDuplicate !== undefined)
    )
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'You report what was spent and attach the receipts. The Admin or Operations Manager enters the amount.',
      );
    if (input.date > businessDate())
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'An expense cannot be dated in the future.');
    await this.closed.assertOpen(input.date, user);
    const place = await this.place(input, user);
    await this.assertCategory(input.categoryId, place.unitId);
    await this.assertReceipts(input.receiptFileIds);
    if (input.vendorId && !(await this.prisma.vendor.findUnique({ where: { id: input.vendorId } })))
      throw new AppError(ErrorCode.NOT_FOUND, 'Vendor not found.');

    return this.prisma.$transaction(async (tx) => {
      if (input.amount)
        await this.assertNotDuplicate(
          {
            unitId: place.unitId,
            vendorId: input.vendorId ?? null,
            date: input.date,
            amount: input.amount,
          },
          null,
          input.allowDuplicate,
          tx,
        );
      const admin = user.role === Role.ADMIN;
      const status = !input.amount ? 'SUBMITTED' : admin ? 'APPROVED' : 'PENDING_APPROVAL';
      const now = new Date();
      const row = await tx.expense.create({
        data: {
          number: await this.sequences.next(tx, 'expense'),
          ...place,
          date: bdToDate(input.date),
          categoryId: input.categoryId,
          description: input.description,
          amount: input.amount ?? null,
          vendorId: input.vendorId ?? null,
          receiptFileIds: input.receiptFileIds,
          status,
          submittedById: user.id,
          ...(input.amount
            ? {
                confirmedById: user.id,
                confirmedAt: now,
                ...(admin ? { approvedById: user.id, approvedAt: now } : {}),
              }
            : {}),
        },
        include: INCLUDE,
      });
      await this.audit.record(
        {
          action: 'EXPENSE_SUBMITTED',
          entityType: 'Expense',
          entityId: row.id,
          after: { ...this.view(row), amount: input.amount ?? null },
        },
        tx,
      );
      if (status === 'PENDING_APPROVAL')
        await this.approvals.request(
          {
            type: 'EXPENSE',
            entityType: 'Expense',
            entityId: row.id,
            amount: input.amount!,
            summary: `Expense ${row.number}: ${input.description}`,
          },
          user,
          tx,
        );
      if (status === 'SUBMITTED')
        await this.tellOverseers(
          `${user.name} reported an expense: ${input.description}`,
          row.id,
          user.id,
          tx,
        );
      return this.view(row);
    });
  }

  /** The reporter fixes what they reported, from the version they saw; a queried report goes back to waiting. */
  async update(id: string, input: UpdateExpenseInput, user: AuthUser) {
    const before = await this.load(id, user);
    await this.closed.assertOpen(dateToBd(before.date), user);
    if (before.status !== 'SUBMITTED' && before.status !== 'QUERIED')
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'Only a report that is waiting or queried can be changed.',
      );
    if (!isOverseer(user) && before.submittedById !== user.id)
      throw new AppError(ErrorCode.NOT_FOUND, 'Expense not found.');
    if (before.version !== input.version)
      throw new AppError(
        ErrorCode.VERSION_CONFLICT,
        'Someone else changed this report. Reload it and try again.',
        { currentVersion: before.version },
      );
    if (input.date && input.date > businessDate())
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'An expense cannot be dated in the future.');
    let place: Place | null = null;
    if (input.cropCycleId !== undefined || input.plotId !== undefined) {
      const user2 = user;
      place = await this.place(
        {
          cropCycleId: input.cropCycleId === undefined ? before.cropCycleId : input.cropCycleId,
          plotId: input.plotId === undefined ? before.plotId : input.plotId,
          ...(before.locationId ? { locationId: before.locationId } : { unitId: before.unitId }),
        },
        user2,
      );
      if (place.unitId !== before.unitId)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'That is at a different business unit.');
    }
    if (input.categoryId) await this.assertCategory(input.categoryId, before.unitId);
    if (input.receiptFileIds) await this.assertReceipts(input.receiptFileIds);
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.expense.updateMany({
        where: { id, version: before.version, status: { in: ['SUBMITTED', 'QUERIED'] } },
        data: {
          status: 'SUBMITTED',
          queryNote: null,
          version: { increment: 1 },
          ...(input.date ? { date: bdToDate(input.date) } : {}),
          ...(input.categoryId ? { categoryId: input.categoryId } : {}),
          ...(input.description ? { description: input.description } : {}),
          ...(input.receiptFileIds ? { receiptFileIds: input.receiptFileIds } : {}),
          ...(place ? { cropCycleId: place.cropCycleId, plotId: place.plotId } : {}),
        },
      });
      if (claimed.count === 0)
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Someone else changed this report. Reload it and try again.',
        );
      const row = await tx.expense.findUniqueOrThrow({ where: { id }, include: INCLUDE });
      await this.audit.record(
        {
          action: 'EXPENSE_UPDATED',
          entityType: 'Expense',
          entityId: id,
          before: this.view(before),
          after: this.view(row),
        },
        tx,
      );
      if (before.status === 'QUERIED')
        await this.tellOverseers(
          `${user.name} answered the query on ${row.number}.`,
          id,
          user.id,
          tx,
        );
      return this.view(row);
    });
  }

  /** Admin or Operations Manager: set the amount. The Admin's confirmation is also the approval; the Operations Manager's goes for approval. */
  async confirm(id: string, input: ConfirmExpenseInput, user: AuthUser) {
    if (!isOverseer(user))
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'Only the Admin or Operations Manager can confirm an amount.',
      );
    const before = await this.load(id, user);
    await this.closed.assertOpen(dateToBd(before.date), user);
    if (before.status !== 'SUBMITTED')
      throw new AppError(
        ErrorCode.INVALID_STATE,
        before.status === 'QUERIED'
          ? 'This report was queried. It can be confirmed once the reporter has answered.'
          : 'Only a report that is waiting can be confirmed.',
      );
    if (before.version !== input.version)
      throw new AppError(
        ErrorCode.VERSION_CONFLICT,
        'Someone else changed this report. Reload it and try again.',
        { currentVersion: before.version },
      );
    let place: Place | null = null;
    if (input.cropCycleId !== undefined || input.plotId !== undefined) {
      place = await this.place(
        {
          cropCycleId: input.cropCycleId === undefined ? before.cropCycleId : input.cropCycleId,
          plotId: input.plotId === undefined ? before.plotId : input.plotId,
          ...(before.locationId ? { locationId: before.locationId } : { unitId: before.unitId }),
        },
        user,
      );
      if (place.unitId !== before.unitId)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'That is at a different business unit.');
    }
    const categoryId = input.categoryId ?? before.categoryId;
    if (input.categoryId) await this.assertCategory(categoryId, before.unitId);
    const vendorId = input.vendorId === undefined ? before.vendorId : input.vendorId;
    if (input.vendorId && !(await this.prisma.vendor.findUnique({ where: { id: input.vendorId } })))
      throw new AppError(ErrorCode.NOT_FOUND, 'Vendor not found.');

    return this.prisma.$transaction(async (tx) => {
      await this.assertNotDuplicate(
        { unitId: before.unitId, vendorId, date: dateToBd(before.date), amount: input.amount },
        id,
        input.allowDuplicate,
        tx,
      );
      const admin = user.role === Role.ADMIN;
      const now = new Date();
      const claimed = await tx.expense.updateMany({
        where: { id, version: before.version, status: 'SUBMITTED' },
        data: {
          amount: input.amount,
          status: admin ? 'APPROVED' : 'PENDING_APPROVAL',
          confirmedById: user.id,
          confirmedAt: now,
          ...(admin ? { approvedById: user.id, approvedAt: now } : {}),
          categoryId,
          vendorId,
          queryNote: null,
          version: { increment: 1 },
          ...(input.description ? { description: input.description } : {}),
          ...(place ? { cropCycleId: place.cropCycleId, plotId: place.plotId } : {}),
        },
      });
      if (claimed.count === 0)
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Someone else changed this report. Reload it and try again.',
        );
      const row = await tx.expense.findUniqueOrThrow({ where: { id }, include: INCLUDE });
      await this.audit.record(
        {
          action: 'EXPENSE_CONFIRMED',
          entityType: 'Expense',
          entityId: id,
          before: { status: 'SUBMITTED', amount: null },
          after: { status: row.status, amount: input.amount },
        },
        tx,
      );
      if (!admin) {
        // The report's author is the requester, so the Operations Manager who confirmed it can approve it within the limit;
        // an expense the Operations Manager reported themselves has to go to someone else.
        const author = await tx.user.findUniqueOrThrow({
          where: { id: before.submittedById },
          select: { id: true, name: true },
        });
        await this.approvals.request(
          {
            type: 'EXPENSE',
            entityType: 'Expense',
            entityId: id,
            amount: input.amount,
            summary: `Expense ${row.number}: ${row.description}`,
          },
          author,
          tx,
        );
      } else {
        await this.audit.record(
          {
            action: 'EXPENSE_APPROVED',
            entityType: 'Expense',
            entityId: id,
            before: { status: 'SUBMITTED' },
            after: { status: 'APPROVED' },
            reason: 'Confirmed by the Admin',
          },
          tx,
        );
      }
      return this.view(row);
    });
  }

  async query(id: string, input: { version: number; note: string }, user: AuthUser) {
    if (!isOverseer(user))
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'Only the Admin or Operations Manager can query a report.',
      );
    const before = await this.load(id, user);
    if (before.status !== 'SUBMITTED')
      throw new AppError(ErrorCode.INVALID_STATE, 'Only a report that is waiting can be queried.');
    if (before.version !== input.version)
      throw new AppError(
        ErrorCode.VERSION_CONFLICT,
        'Someone else changed this report. Reload it and try again.',
        { currentVersion: before.version },
      );
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.expense.updateMany({
        where: { id, version: before.version, status: 'SUBMITTED' },
        data: { status: 'QUERIED', queryNote: input.note, version: { increment: 1 } },
      });
      if (claimed.count === 0)
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Someone else changed this report. Reload it and try again.',
        );
      const row = await tx.expense.findUniqueOrThrow({ where: { id }, include: INCLUDE });
      await this.audit.record(
        {
          action: 'EXPENSE_QUERIED',
          entityType: 'Expense',
          entityId: id,
          before: { status: 'SUBMITTED' },
          after: { status: 'QUERIED' },
          reason: input.note,
        },
        tx,
      );
      await this.notifications.notify(before.submittedById, 'expense.queried', {
        title: 'Your expense report was queried',
        body: `${row.number}: ${input.note}`,
        link: `/finance/expenses/${id}`,
        entityType: 'Expense',
        entityId: id,
        severity: 'WARNING',
      });
      return this.view(row);
    });
  }

  /** The open approval request of an expense waiting for approval, whose decision the approvals module owns. */
  private async openRequest(id: string) {
    const req = await this.prisma.approvalRequest.findFirst({
      where: { type: 'EXPENSE', entityType: 'Expense', entityId: id, status: 'PENDING' },
    });
    if (!req)
      throw new AppError(ErrorCode.INVALID_STATE, 'This expense is not waiting for approval.');
    return req;
  }

  /**
   * The Admin or Operations Manager records that an approved expense has been paid (docs/13 #11), so the cash position
   * counts it. Expenses the system booked by itself (stock losses, bad debt, piggery issues) move no cash and cannot be
   * marked paid. Audited; checked against a closed month on the day it was paid.
   */
  async markPaid(id: string, input: MarkExpensePaidInput, user: AuthUser) {
    if (!isOverseer(user))
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'Only the Admin or Operations Manager can mark an expense paid.',
      );
    if (input.paidAt > businessDate())
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'A payment cannot be dated in the future.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "expenses" WHERE "id" = ${id} FOR UPDATE`;
      const before = await this.load(id, user, tx);
      if (before.status !== 'APPROVED')
        throw new AppError(ErrorCode.INVALID_STATE, 'Only an approved expense can be marked paid.');
      if (!PAYABLE_SOURCES.includes(before.source))
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'The system booked this expense by itself; no money was paid out for it.',
        );
      if (before.paidAt)
        throw new AppError(ErrorCode.INVALID_STATE, 'This expense is already marked paid.');
      await this.closed.assertOpen(input.paidAt, user, { what: 'Expense payment' }, tx);
      const after = await tx.expense.update({
        where: { id },
        data: {
          paidAt: bdToDate(input.paidAt),
          paidMethod: input.method,
          paidReference: input.reference ?? null,
          paidById: user.id,
          paidRecordedAt: new Date(),
          version: { increment: 1 },
        },
        include: INCLUDE,
      });
      await this.audit.record(
        {
          action: 'EXPENSE_MARKED_PAID',
          entityType: 'Expense',
          entityId: id,
          before: { paidAt: null },
          after: { paidAt: input.paidAt, method: input.method, reference: input.reference ?? null },
        },
        tx,
      );
      return this.view(after);
    });
  }

  async approve(id: string, note: string | undefined, user: AuthUser) {
    await this.load(id, user);
    const req = await this.openRequest(id);
    await this.approvals.decide(user, req.id, 'APPROVED', note ? { note } : {});
    return this.get(id, user);
  }

  /** A report waiting for its amount is turned down here; one waiting for approval is rejected through its approval. */
  async reject(id: string, note: string, user: AuthUser) {
    if (!isOverseer(user))
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'Only the Admin or Operations Manager can reject an expense.',
      );
    const before = await this.load(id, user);
    if (before.status === 'PENDING_APPROVAL') {
      const req = await this.openRequest(id);
      await this.approvals.decide(user, req.id, 'REJECTED', { note });
      return this.get(id, user);
    }
    if (before.status !== 'SUBMITTED' && before.status !== 'QUERIED')
      throw new AppError(ErrorCode.INVALID_STATE, 'This expense can no longer be rejected.');
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.expense.updateMany({
        where: { id, status: before.status },
        data: { status: 'REJECTED', queryNote: note, version: { increment: 1 } },
      });
      if (claimed.count === 0)
        throw new AppError(ErrorCode.INVALID_STATE, 'This expense was just dealt with.');
      const row = await tx.expense.findUniqueOrThrow({ where: { id }, include: INCLUDE });
      await this.audit.record(
        {
          action: 'EXPENSE_REJECTED',
          entityType: 'Expense',
          entityId: id,
          before: { status: before.status },
          after: { status: 'REJECTED' },
          reason: note,
        },
        tx,
      );
      return this.view(row);
    });
  }

  /** Used by the cycle cost: what has been approved, as exact decimals. */
  static sum(rows: { amount: Prisma.Decimal | null }[]): string {
    return rows.reduce((a, r) => a.plus(r.amount ?? 0), dec(0)).toFixed(2);
  }
}
