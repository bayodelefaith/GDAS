import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type FarmAttendanceInput,
  addBusinessDays,
  startOfBusinessWeek,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { PrismaService } from '../prisma/prisma.service';
import { assertFarmAccess } from './farm-access';

/**
 * Attendance at a farm (docs/13 #15, docs/modules/farms.md §6): the farm manager enters the days, hours and overtime of the
 * weekly-paid workers whose unit is their farm, a week at a time. A narrow door into payroll: only those workers, only
 * unconfirmed weeks, and nothing about rates, pay or bank details ever goes back. The Operations Manager or Admin still
 * confirms the attendance in payroll before the run.
 */
@Injectable()
export class FarmAttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async farmFor(farmId: string, user: AuthUser) {
    const farm = await this.prisma.farm.findUnique({ where: { id: farmId } });
    if (!farm) throw new AppError(ErrorCode.NOT_FOUND, 'Farm not found.');
    assertFarmAccess(user, farm);
    return farm;
  }

  private assertMonday(periodStart: string) {
    if (startOfBusinessWeek(periodStart) !== periodStart)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'A week starts on a Monday.');
  }

  async week(farmId: string, periodStart: string, user: AuthUser) {
    this.assertMonday(periodStart);
    const farm = await this.farmFor(farmId, user);
    const workers = await this.prisma.employee.findMany({
      where: {
        unitId: farm.unitId,
        payFrequency: 'WEEKLY',
        status: 'ACTIVE',
        startDate: { lte: bdToDate(addBusinessDays(periodStart, 6)) },
      },
      orderBy: { fullName: 'asc' },
      select: { id: true, fullName: true, staffCode: true },
    });
    const entries = await this.prisma.attendanceEntry.findMany({
      where: { periodStart: bdToDate(periodStart), employeeId: { in: workers.map((w) => w.id) } },
    });
    const by = new Map(entries.map((e) => [e.employeeId, e]));
    return {
      farmId,
      periodStart,
      periodEnd: addBusinessDays(periodStart, 6),
      workers: workers.map((w) => {
        const a = by.get(w.id);
        return {
          employeeId: w.id,
          fullName: w.fullName,
          staffCode: w.staffCode,
          entry: a
            ? {
                daysWorked: a.daysWorked?.toString() ?? null,
                hoursWorked: a.hoursWorked?.toString() ?? null,
                overtimeHours: a.overtimeHours?.toString() ?? null,
                absenceDays: a.absenceDays?.toString() ?? null,
                note: a.note,
                confirmed: a.confirmedAt !== null,
                periodEnd: dateToBd(a.periodEnd),
              }
            : null,
        };
      }),
    };
  }

  async enter(farmId: string, input: FarmAttendanceInput, user: AuthUser) {
    this.assertMonday(input.periodStart);
    const farm = await this.farmFor(farmId, user);
    const worker = await this.prisma.employee.findUnique({
      where: { id: input.employeeId },
      select: { id: true, unitId: true, payFrequency: true, status: true },
    });
    // Someone outside the farm, or paid monthly, is "not found" here: the farm manager has no business with them.
    if (
      !worker ||
      worker.unitId !== farm.unitId ||
      worker.payFrequency !== 'WEEKLY' ||
      worker.status !== 'ACTIVE'
    )
      throw new AppError(
        ErrorCode.NOT_FOUND,
        'That worker is not a weekly-paid worker of this farm.',
      );
    const start = bdToDate(input.periodStart);
    const run = await this.prisma.payrollRun.findFirst({
      where: {
        frequency: 'WEEKLY',
        periodStart: { lte: start },
        periodEnd: { gte: start },
        status: { in: ['APPROVED', 'PARTIALLY_PAID', 'PAID', 'LOCKED'] },
      },
    });
    if (run)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        `Payroll run ${run.number} for this week is already approved.`,
      );
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.attendanceEntry.findUnique({
        where: { employeeId_periodStart: { employeeId: worker.id, periodStart: start } },
      });
      if (before?.confirmedAt)
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'This week has been confirmed. Ask the Operations Manager to change it.',
        );
      const data = {
        periodEnd: bdToDate(addBusinessDays(input.periodStart, 6)),
        daysWorked: input.daysWorked ?? null,
        hoursWorked: input.hoursWorked ?? null,
        overtimeHours: input.overtimeHours ?? null,
        absenceDays: input.absenceDays ?? null,
        note: input.note ?? null,
        enteredById: user.id,
      };
      const row = await tx.attendanceEntry.upsert({
        where: { employeeId_periodStart: { employeeId: worker.id, periodStart: start } },
        create: { employeeId: worker.id, periodStart: start, ...data },
        update: data,
      });
      await this.audit.record(
        {
          action: 'ATTENDANCE_ENTERED',
          entityType: 'AttendanceEntry',
          entityId: row.id,
          actorId: user.id,
          before: before
            ? {
                daysWorked: before.daysWorked?.toString() ?? null,
                hoursWorked: before.hoursWorked?.toString() ?? null,
                overtimeHours: before.overtimeHours?.toString() ?? null,
              }
            : null,
          after: { ...input, farmId },
        },
        tx,
      );
      return { employeeId: worker.id, periodStart: input.periodStart, confirmed: false };
    });
  }
}
