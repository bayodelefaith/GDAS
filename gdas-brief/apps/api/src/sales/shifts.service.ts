import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  businessDate,
  cashVariance,
  ErrorCode,
  expectedCash,
  formatNaira,
  Role,
  toMoneyString,
  withinCashTolerance,
  ZERO,
} from '@gdas/shared';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { AUTO_CATEGORY, AutoExpensesService } from '../finance/auto-expenses.service';

type Tx = Prisma.TransactionClient;
type Db = PrismaService | Tx;

export interface ShiftTotals {
  salesCount: number;
  cashSales: string;
  cardTotal: string;
  transferTotal: string;
  creditTotal: string;
  cashCustomerPayments: string;
  cashRefunds: string;
}

// D42: the Sales Manager steps in at their own stores like an Operations Manager (every path checks the store too).
const MANAGERS: readonly string[] = [Role.ADMIN, Role.OPS_MANAGER, Role.SALES_MANAGER];

@Injectable()
export class ShiftsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly approvals: ApprovalsService,
    private readonly autoExpenses: AutoExpensesService,
  ) {}

  /**
   * Cash short at the till is a loss in the store's unit, booked once per shift when the shift is finally closed (within
   * tolerance at once, otherwise when the variance is approved), at the shift's business date (docs/13 #12). Cash over is
   * not booked yet: decision D-4 in docs/13.
   */
  private async bookShortage(
    tx: Tx,
    shift: { id: string; locationId: string; businessDate: Date; variance: Prisma.Decimal | null },
    by: string,
  ): Promise<void> {
    if (!shift.variance || !shift.variance.lt(0)) return;
    const place = await tx.location.findUniqueOrThrow({
      where: { id: shift.locationId },
      select: { unitId: true, name: true },
    });
    await this.autoExpenses.record(tx, {
      unitId: place.unitId,
      locationId: shift.locationId,
      date: dateToBd(shift.businessDate),
      category: AUTO_CATEGORY.CASH_SHORTAGE,
      description: `Till short at ${place.name}, shift of ${dateToBd(shift.businessDate)}`,
      amount: shift.variance.abs().toString(),
      source: 'AUTO_CASH',
      refType: 'Shift',
      refId: shift.id,
      actorId: by,
    });
  }

  onModuleInit(): void {
    this.approvals.register('CASH_VARIANCE', {
      onApproved: (tx, req, by) => this.finishApproved(tx, req.entityId, by),
      onRejected: (tx, req) => this.reopen(tx, req.entityId, 'SHIFT_VARIANCE_REJECTED'),
      onCancelled: (tx, req) => this.reopen(tx, req.entityId, 'SHIFT_VARIANCE_CANCELLED'),
    });
  }

  // ------------------------------------------------------------------ access

  private assertLocation(user: AuthUser, locationId: string): void {
    const scope = locationScope(user);
    if (scope && !scope.includes(locationId)) {
      throw new AppError(ErrorCode.FORBIDDEN, 'You can only work at your own store.');
    }
  }

  private async lockShift(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "shifts" WHERE "id" = ${id} FOR UPDATE`;
    const shift = await tx.shift.findUnique({ where: { id } });
    if (!shift) throw new AppError(ErrorCode.NOT_FOUND, 'Shift not found.');
    return shift;
  }

  // ------------------------------------------------------------------ totals

  /** What a shift has taken, by method, from completed sales and cash customer payments (docs/05 §10). */
  async totals(shiftId: string, db: Db = this.prisma): Promise<ShiftTotals> {
    const [pay, count, custCash, refunds] = await Promise.all([
      db.salePayment.groupBy({
        by: ['method'],
        where: { sale: { shiftId, status: 'COMPLETED' } },
        _sum: { amount: true },
      }),
      db.sale.count({ where: { shiftId, status: 'COMPLETED' } }),
      db.customerPayment.aggregate({
        where: { shiftId, method: 'CASH' },
        _sum: { amount: true },
      }),
      // Cash handed back on returns came out of this drawer (docs/05 §10).
      db.saleReturn.aggregate({
        where: { shiftId, status: 'COMPLETED', refundMethod: 'CASH' },
        _sum: { refundMoney: true },
      }),
    ]);
    const by = (m: string) =>
      toMoneyString((pay.find((p) => p.method === m)?._sum.amount ?? 0).toString());
    return {
      salesCount: count,
      cashSales: by('CASH'),
      cardTotal: by('CARD'),
      transferTotal: by('TRANSFER'),
      creditTotal: by('CREDIT'),
      cashCustomerPayments: toMoneyString((custCash._sum.amount ?? 0).toString()),
      cashRefunds: toMoneyString((refunds._sum.refundMoney ?? 0).toString()),
    };
  }

  private expected(openingFloat: Prisma.Decimal, t: ShiftTotals) {
    return expectedCash({
      openingFloat: openingFloat.toString(),
      cashSales: t.cashSales,
      cashCustomerPayments: t.cashCustomerPayments,
      cashRefunds: t.cashRefunds,
    });
  }

  private async view(shift: Prisma.ShiftGetPayload<object>, db: Db = this.prisma) {
    const totals = await this.totals(shift.id, db);
    return {
      ...shift,
      totals,
      expectedCashNow: toMoneyString(this.expected(shift.openingFloat, totals)),
    };
  }

  // ------------------------------------------------------------------ open

  async open(user: AuthUser, input: { locationId: string; openingFloat: string }) {
    this.assertLocation(user, input.locationId);
    const location = await this.prisma.location.findUnique({ where: { id: input.locationId } });
    if (!location || location.type !== 'STORE') {
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Shifts are opened at a store.');
    }
    const today = businessDate();

    const created = await this.prisma
      .$transaction(async (tx) => {
        const mine = await tx.shift.findFirst({
          where: {
            userId: user.id,
            locationId: input.locationId,
            status: { in: ['OPEN', 'PENDING_VARIANCE'] },
          },
        });
        if (mine) {
          const stale = dateToBd(mine.businessDate) < today;
          throw new AppError(
            ErrorCode.INVALID_STATE,
            mine.status === 'PENDING_VARIANCE'
              ? 'Your last shift is waiting for a manager to approve the cash difference.'
              : stale
                ? `Close your shift from ${dateToBd(mine.businessDate)} before opening a new one.`
                : 'You already have a shift open at this store.',
            { shiftId: mine.id, stale },
          );
        }
        const closed = await tx.storeDay.findUnique({
          where: {
            locationId_businessDate: {
              locationId: input.locationId,
              businessDate: bdToDate(today),
            },
          },
        });
        if (closed) {
          throw new AppError(
            ErrorCode.INVALID_STATE,
            'Today has already been closed for this store. Corrections are made through returns and adjustments.',
          );
        }
        const shift = await tx.shift.create({
          data: {
            locationId: input.locationId,
            userId: user.id,
            businessDate: bdToDate(today),
            openingFloat: input.openingFloat,
          },
        });
        await this.audit.record(
          { action: 'SHIFT_OPENED', entityType: 'Shift', entityId: shift.id, after: shift },
          tx,
        );
        return shift;
      })
      .catch((e: unknown) => {
        // Two taps at once: the partial unique index (one open shift per user and store) stops the second.
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
          throw new AppError(
            ErrorCode.INVALID_STATE,
            'You already have a shift open at this store.',
          );
        }
        throw e;
      });
    return this.view(created);
  }

  // ------------------------------------------------------------------ read

  /** The signed-in user's open shifts (one per store), with live totals. */
  async current(user: AuthUser, locationId?: string) {
    const shifts = await this.prisma.shift.findMany({
      where: {
        userId: user.id,
        status: { in: ['OPEN', 'PENDING_VARIANCE'] },
        ...(locationId ? { locationId } : {}),
      },
      orderBy: { openedAt: 'asc' },
    });
    return { items: await Promise.all(shifts.map((s) => this.view(s))) };
  }

  async get(user: AuthUser, id: string) {
    const shift = await this.prisma.shift.findUnique({ where: { id } });
    if (!shift) throw new AppError(ErrorCode.NOT_FOUND, 'Shift not found.');
    this.assertLocation(user, shift.locationId);
    return this.view(shift);
  }

  async list(user: AuthUser, q: { locationId?: string; businessDate?: string; status?: string }) {
    const scope = locationScope(user);
    if (q.locationId) this.assertLocation(user, q.locationId);
    const rows = await this.prisma.shift.findMany({
      where: {
        ...(q.locationId
          ? { locationId: q.locationId }
          : scope
            ? { locationId: { in: scope } }
            : {}),
        ...(q.businessDate ? { businessDate: bdToDate(q.businessDate) } : {}),
        ...(q.status ? { status: q.status as never } : {}),
      },
      orderBy: { openedAt: 'desc' },
      take: 200,
    });
    return { items: rows };
  }

  // ------------------------------------------------------------------ close

  async close(user: AuthUser, id: string, input: { countedCash: string; note?: string }) {
    const tolerance = await this.settings.getNumber('sales.cashVarianceTolerance');
    return this.prisma.$transaction(async (tx) => {
      const shift = await this.lockShift(tx, id);
      if (shift.userId !== user.id) {
        throw new AppError(ErrorCode.FORBIDDEN, 'Only the person who opened a shift can close it.');
      }
      if (shift.status !== 'OPEN') {
        throw new AppError(ErrorCode.INVALID_STATE, 'This shift is not open.');
      }
      const held = await tx.sale.count({ where: { shiftId: id, status: 'HELD' } });
      if (held > 0) {
        throw new AppError(
          ErrorCode.INVALID_STATE,
          `Complete or void the ${held} held sale${held === 1 ? '' : 's'} before closing the shift.`,
          { held },
        );
      }

      const totals = await this.totals(id, tx);
      const expected = this.expected(shift.openingFloat, totals);
      const variance = cashVariance(input.countedCash, expected);
      const within = withinCashTolerance(variance, String(tolerance));
      if (!within && !input.note?.trim()) {
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'The cash counted is different from what was expected. Add a note explaining the difference.',
          { variance: variance.toFixed(2) },
        );
      }

      const now = new Date();
      const base = {
        countedCash: toMoneyString(input.countedCash),
        expectedCash: toMoneyString(expected),
        variance: toMoneyString(variance),
        varianceNote: input.note?.trim() || null,
        summary: totals as unknown as Prisma.InputJsonValue,
      };

      if (within) {
        const after = await tx.shift.update({
          where: { id },
          data: { ...base, status: 'CLOSED', closedAt: now, lockedAt: now },
        });
        await this.audit.record(
          { action: 'SHIFT_CLOSED', entityType: 'Shift', entityId: id, before: shift, after },
          tx,
        );
        await this.bookShortage(tx, after, user.id);
        await this.maybeCloseDay(tx, shift.locationId, dateToBd(shift.businessDate), user.id);
        return { ...(await this.view(after, tx)), approvalRequestId: null };
      }

      const after = await tx.shift.update({
        where: { id },
        data: { ...base, status: 'PENDING_VARIANCE', closedAt: now },
      });
      const request = await this.approvals.request(
        {
          type: 'CASH_VARIANCE',
          entityType: 'Shift',
          entityId: id,
          amount: toMoneyString(variance.abs()),
          payload: { variance: variance.toFixed(2), note: base.varianceNote },
          summary: `Cash ${variance.lt(0) ? 'short' : 'over'} by ${formatNaira(variance.abs().toString())} at shift close`,
          locationId: shift.locationId,
        },
        user,
        tx,
      );
      await this.audit.record(
        {
          action: 'SHIFT_VARIANCE_SUBMITTED',
          entityType: 'Shift',
          entityId: id,
          before: shift,
          after,
          reason: base.varianceNote,
        },
        tx,
      );
      return { ...(await this.view(after, tx)), approvalRequestId: request.id };
    });
  }

  /** `POST /shifts/:id/approve-variance`: decides the open CASH_VARIANCE request for the shift. */
  async approveVariance(user: AuthUser, id: string, note: string) {
    const req = await this.prisma.approvalRequest.findFirst({
      where: { entityType: 'Shift', entityId: id, type: 'CASH_VARIANCE', status: 'PENDING' },
    });
    if (!req)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'No cash difference is waiting for approval on this shift.',
      );
    await this.approvals.decide(user, req.id, 'APPROVED', { note });
    return this.get(user, id);
  }

  // Approval outcomes ---------------------------------------------------------------------------------

  private async finishApproved(tx: Tx, shiftId: string, by: string): Promise<void> {
    const shift = await this.lockShift(tx, shiftId);
    if (shift.status !== 'PENDING_VARIANCE') return;
    const now = new Date();
    const after = await tx.shift.update({
      where: { id: shiftId },
      data: {
        status: 'APPROVED',
        approvedById: by,
        closedAt: shift.closedAt ?? now,
        lockedAt: now,
      },
    });
    await this.audit.record(
      {
        action: 'SHIFT_VARIANCE_APPROVED',
        entityType: 'Shift',
        entityId: shiftId,
        before: shift,
        after,
        actorId: by,
      },
      tx,
    );
    await this.bookShortage(tx, after, by);
    await this.maybeCloseDay(tx, shift.locationId, dateToBd(shift.businessDate), by);
  }

  /** A rejected (or cancelled) variance puts the shift back to OPEN so the cashier can recount. */
  private async reopen(tx: Tx, shiftId: string, action: string): Promise<void> {
    const shift = await this.lockShift(tx, shiftId);
    if (shift.status !== 'PENDING_VARIANCE') return;
    const after = await tx.shift.update({
      where: { id: shiftId },
      data: {
        status: 'OPEN',
        closedAt: null,
        countedCash: null,
        expectedCash: null,
        variance: null,
        summary: Prisma.JsonNull,
      },
    });
    await this.audit.record(
      { action, entityType: 'Shift', entityId: shiftId, before: shift, after },
      tx,
    );
  }

  // ------------------------------------------------------------------ force close

  /** OPS or ADMIN closes someone's forgotten shift. No cash count exists, so none is recorded (docs/modules/sales-pos §1). */
  async forceClose(user: AuthUser, id: string, note: string) {
    if (!MANAGERS.includes(user.role)) {
      throw new AppError(
        ErrorCode.FORBIDDEN,
        "Only an Admin, Operations or Sales Manager can close another person's shift.",
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const shift = await this.lockShift(tx, id);
      this.assertLocation(user, shift.locationId);
      if (shift.status !== 'OPEN' && shift.status !== 'PENDING_VARIANCE') {
        throw new AppError(ErrorCode.INVALID_STATE, 'This shift is already closed.');
      }
      // Anything still parked on the shift can no longer be completed, so it is voided with the reason.
      const voided = await tx.sale.updateMany({
        where: { shiftId: id, status: 'HELD' },
        data: {
          status: 'VOIDED',
          voidedAt: new Date(),
          voidedById: user.id,
          voidReason: 'Shift force-closed',
        },
      });
      await this.approvals.cancelForEntity(tx, 'Shift', id);
      const totals = await this.totals(id, tx);
      const now = new Date();
      const after = await tx.shift.update({
        where: { id },
        data: {
          status: 'CLOSED',
          closedAt: now,
          lockedAt: now,
          forceClosedById: user.id,
          varianceNote: note,
          countedCash: null,
          expectedCash: toMoneyString(this.expected(shift.openingFloat, totals)),
          variance: null,
          summary: totals as unknown as Prisma.InputJsonValue,
        },
      });
      await this.audit.record(
        {
          action: 'SHIFT_FORCE_CLOSED',
          entityType: 'Shift',
          entityId: id,
          before: shift,
          after: { ...after, heldSalesVoided: voided.count },
          reason: note,
        },
        tx,
      );
      await this.maybeCloseDay(tx, shift.locationId, dateToBd(shift.businessDate), user.id);
      return this.view(after, tx);
    });
  }

  // ------------------------------------------------------------------ day close

  /**
   * When the last open shift of a store's business date closes, the store day is closed and locked (docs/05 §10).
   * The summary keeps the day's takings by method and the cash difference across its shifts.
   */
  private async maybeCloseDay(
    tx: Tx,
    locationId: string,
    bd: string,
    by: string,
  ): Promise<boolean> {
    const date = bdToDate(bd);
    const shifts = await tx.shift.findMany({ where: { locationId, businessDate: date } });
    if (
      shifts.length === 0 ||
      shifts.some((s) => s.status === 'OPEN' || s.status === 'PENDING_VARIANCE')
    ) {
      return false;
    }
    const [pay, salesCount] = await Promise.all([
      tx.salePayment.groupBy({
        by: ['method'],
        where: { sale: { locationId, businessDate: date, status: 'COMPLETED' } },
        _sum: { amount: true },
      }),
      tx.sale.count({ where: { locationId, businessDate: date, status: 'COMPLETED' } }),
    ]);
    const by2 = (m: string) =>
      toMoneyString((pay.find((p) => p.method === m)?._sum.amount ?? 0).toString());
    const variance = shifts.reduce(
      (s, x) => (x.variance ? s.plus(x.variance.toString()) : s),
      ZERO,
    );
    const summary = {
      shifts: shifts.length,
      salesCount,
      cashSales: by2('CASH'),
      cardTotal: by2('CARD'),
      transferTotal: by2('TRANSFER'),
      creditTotal: by2('CREDIT'),
      cashVariance: toMoneyString(variance),
    };
    const existing = await tx.storeDay.findUnique({
      where: { locationId_businessDate: { locationId, businessDate: date } },
    });
    if (existing) return true;
    const day = await tx.storeDay.create({
      data: { locationId, businessDate: date, closedById: by, summary },
    });
    await this.audit.record(
      {
        action: 'STORE_DAY_CLOSED',
        entityType: 'StoreDay',
        entityId: day.id,
        after: day,
        actorId: by,
      },
      tx,
    );
    // TODO(slice 4/5): enqueue the end-of-day summary job for this store.
    return true;
  }

  /** Is this store day closed? Used to refuse anything dated on a locked day. */
  async isDayClosed(locationId: string, bd: string, db: Db = this.prisma): Promise<boolean> {
    const d = await db.storeDay.findUnique({
      where: { locationId_businessDate: { locationId, businessDate: bdToDate(bd) } },
      select: { id: true },
    });
    return Boolean(d);
  }

  /** The store days of a location, newest first (for the day-close screen). */
  async storeDays(user: AuthUser, locationId: string) {
    this.assertLocation(user, locationId);
    const rows = await this.prisma.storeDay.findMany({
      where: { locationId },
      orderBy: { businessDate: 'desc' },
      take: 60,
    });
    return { items: rows };
  }
}
