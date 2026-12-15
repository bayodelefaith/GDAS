import { randomInt } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  type AttendanceEntryInput,
  type CreateEmployeeInput,
  ErrorCode,
  payComponentFor,
  type SalaryComponentInput,
  type UpdateEmployeeInput,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import { decryptField, encryptField } from '../common/field-crypto';
import type { AuthUser } from '../common/request-context';
import { APP_ENV } from '../config/app-config.module';
import type { Env } from '../config/env';
import { Prisma } from '../generated/prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

type EmployeeRow = Prisma.EmployeeGetPayload<{
  include: { unit: { select: { id: true; name: true } } };
}>;
const INCLUDE = { unit: { select: { id: true, name: true } } } satisfies Prisma.EmployeeInclude;

const mask = (n: string | null | undefined) => (n ? `******${n.slice(-4)}` : null);
const sixDigits = () => String(randomInt(100000, 1000000));

/**
 * Employees, their pay components and weekly attendance (docs/modules/payroll.md §2, §3). Everything here is Admin and
 * Operations Manager only. A bank detail change applies at once and is flagged to the Admin; a change to the Operations Manager's
 * own record is flagged too (docs/11 D22). The bank account number and the payslip password are stored encrypted.
 */
@Injectable()
export class EmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  private view(e: EmployeeRow) {
    const { bankAccountNoEnc, payslipPasswordEnc, unit, startDate, endDate, ...rest } = e;
    return {
      ...rest,
      startDate: dateToBd(startDate),
      endDate: endDate ? dateToBd(endDate) : null,
      unitName: unit.name,
      accountNumber: bankAccountNoEnc
        ? decryptField(bankAccountNoEnc, this.env.FIELD_ENCRYPTION_KEY)
        : null,
      hasPayslipPassword: Boolean(payslipPasswordEnc),
    };
  }

  // ------------------------------------------------------------------------------------------------ employees

  async list(q: { status?: string; payFrequency?: string; unitId?: string; q?: string }) {
    const rows = await this.prisma.employee.findMany({
      where: {
        ...(q.status ? { status: q.status as never } : {}),
        ...(q.payFrequency ? { payFrequency: q.payFrequency as never } : {}),
        ...(q.unitId ? { unitId: q.unitId } : {}),
        ...(q.q
          ? {
              OR: [
                { fullName: { contains: q.q, mode: 'insensitive' } },
                { staffCode: { contains: q.q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: INCLUDE,
      orderBy: { fullName: 'asc' },
    });
    return rows.map((r) => {
      const v = this.view(r);
      // The list never needs the full account number.
      return { ...v, accountNumber: mask(v.accountNumber) };
    });
  }

  async get(id: string) {
    const e = await this.prisma.employee.findUnique({ where: { id }, include: INCLUDE });
    if (!e) throw new AppError(ErrorCode.NOT_FOUND, 'Employee not found.');
    const components = await this.prisma.salaryComponent.findMany({
      where: { employeeId: id },
      orderBy: [{ type: 'asc' }, { effectiveFrom: 'desc' }],
    });
    const advances = await this.prisma.advance.findMany({
      where: { employeeId: id, status: { in: ['PENDING', 'ACTIVE'] } },
      select: { id: true, number: true, status: true, balance: true, plan: true },
    });
    return {
      ...this.view(e),
      components: components.map((c) => ({
        ...c,
        effectiveFrom: dateToBd(c.effectiveFrom),
        effectiveTo: c.effectiveTo ? dateToBd(c.effectiveTo) : null,
      })),
      advances,
    };
  }

  async create(input: CreateEmployeeInput, user: AuthUser) {
    const unit = await this.prisma.unit.findUnique({ where: { id: input.unitId } });
    if (!unit) throw new AppError(ErrorCode.NOT_FOUND, 'Unit not found.');
    if (input.userId) await this.assertUserFree(input.userId, null);
    const password = sixDigits();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const { accountNumber, startDate, userId, pay, ...data } = input;
        const row = await tx.employee.create({
          data: {
            ...data,
            startDate: bdToDate(startDate),
            userId: userId ?? null,
            nhisAmount: input.nhisAmount ?? null,
            annualRentPaid: input.annualRentPaid ?? null,
            bankAccountNoEnc: accountNumber
              ? encryptField(accountNumber, this.env.FIELD_ENCRYPTION_KEY)
              : null,
            // New bank details are shown to the Admin on the next approval, like a change.
            bankDetailsChangedAt: accountNumber ? new Date() : null,
            payslipPasswordEnc: encryptField(password, this.env.FIELD_ENCRYPTION_KEY),
          },
          include: INCLUDE,
        });
        // The pay entered with the person becomes their first pay component, from the start date.
        const payComponent = pay ? payComponentFor(input.payFrequency, input.rateBasis) : null;
        if (pay && payComponent)
          await tx.salaryComponent.create({
            data: {
              employeeId: row.id,
              ...payComponent,
              amount: pay,
              isTaxable: true,
              effectiveFrom: bdToDate(startDate),
            },
          });
        await this.audit.record(
          {
            action: 'EMPLOYEE_CREATED',
            entityType: 'Employee',
            entityId: row.id,
            actorId: user.id,
            before: null,
            after: {
              staffCode: row.staffCode,
              fullName: row.fullName,
              unit: unit.code,
              account: mask(accountNumber),
              ...(pay && payComponent ? { pay: { [payComponent.type]: pay } } : {}),
            },
          },
          tx,
        );
        // The payslip password is shown once, here, to be told to the employee in person (docs/modules/payroll.md §2).
        return { ...this.view(row), payslipPasswordOnce: password };
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new AppError(ErrorCode.DUPLICATE, 'That staff code is already used.');
      throw e;
    }
  }

  async update(id: string, input: UpdateEmployeeInput, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.employee.findUnique({ where: { id }, include: INCLUDE });
      if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Employee not found.');
      if (before.version !== input.version)
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Someone else changed this employee. Reload and try again.',
          {
            currentVersion: before.version,
          },
        );
      if (input.unitId && !(await tx.unit.findUnique({ where: { id: input.unitId } })))
        throw new AppError(ErrorCode.NOT_FOUND, 'Unit not found.');
      if (input.userId) await this.assertUserFree(input.userId, id, tx);

      const { version: _v, accountNumber, endDate, ...rest } = input;
      const oldAccount = before.bankAccountNoEnc
        ? decryptField(before.bankAccountNoEnc, this.env.FIELD_ENCRYPTION_KEY)
        : null;
      const bankChanged =
        (accountNumber !== undefined && accountNumber !== oldAccount) ||
        (input.bankName !== undefined && input.bankName !== before.bankName) ||
        (input.bankAccountName !== undefined && input.bankAccountName !== before.bankAccountName);

      const row = await tx.employee.update({
        where: { id },
        data: {
          ...rest,
          ...(endDate !== undefined ? { endDate: endDate ? bdToDate(endDate) : null } : {}),
          ...(accountNumber !== undefined
            ? { bankAccountNoEnc: encryptField(accountNumber, this.env.FIELD_ENCRYPTION_KEY) }
            : {}),
          ...(bankChanged ? { bankDetailsChangedAt: new Date() } : {}),
          version: { increment: 1 },
        },
        include: INCLUDE,
      });
      const own = before.userId === user.id;
      await this.audit.record(
        {
          action: 'EMPLOYEE_UPDATED',
          entityType: 'Employee',
          entityId: id,
          actorId: user.id,
          before: { ...this.diffable(before), account: mask(oldAccount) },
          after: {
            ...this.diffable(row),
            account: mask(accountNumber ?? oldAccount),
            bankChanged,
            ownRecord: own,
          },
        },
        tx,
      );
      if (bankChanged)
        await this.notifications.inAppToAdmins(
          {
            type: 'payroll.bank-changed',
            title: 'Bank details changed',
            body: `${row.fullName}'s bank details were changed${own ? ' by the employee themselves' : ''}. Check them before the next payment.`,
            link: `/payroll/employees/${id}`,
            entityType: 'Employee',
            entityId: id,
            severity: 'WARNING',
          },
          tx,
        );
      else if (own)
        await this.notifications.inAppToAdmins(
          {
            type: 'payroll.own-record',
            title: 'A manager changed their own pay record',
            body: `${row.fullName} changed their own employee record.`,
            link: `/payroll/employees/${id}`,
            entityType: 'Employee',
            entityId: id,
          },
          tx,
        );
      return this.view(row);
    });
  }

  private diffable(e: EmployeeRow) {
    const { bankAccountNoEnc: _a, payslipPasswordEnc: _p, unit: _u, ...rest } = e;
    return rest;
  }

  private async assertUserFree(
    userId: string,
    employeeId: string | null,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const [u, taken] = await Promise.all([
      db.user.findUnique({ where: { id: userId }, select: { id: true } }),
      db.employee.findUnique({ where: { userId }, select: { id: true } }),
    ]);
    if (!u) throw new AppError(ErrorCode.NOT_FOUND, 'User not found.');
    if (taken && taken.id !== employeeId)
      throw new AppError(ErrorCode.DUPLICATE, 'That user is already linked to another employee.');
  }

  /** A new payslip password, shown once. */
  async resetPayslipPassword(id: string, user: AuthUser) {
    const e = await this.prisma.employee.findUnique({ where: { id } });
    if (!e) throw new AppError(ErrorCode.NOT_FOUND, 'Employee not found.');
    const password = sixDigits();
    await this.prisma.$transaction(async (tx) => {
      await tx.employee.update({
        where: { id },
        data: {
          payslipPasswordEnc: encryptField(password, this.env.FIELD_ENCRYPTION_KEY),
          version: { increment: 1 },
        },
      });
      await this.audit.record(
        {
          action: 'EMPLOYEE_PAYSLIP_PASSWORD_RESET',
          entityType: 'Employee',
          entityId: id,
          actorId: user.id,
          before: null,
          after: { reset: true },
        },
        tx,
      );
    });
    return { payslipPasswordOnce: password };
  }

  // ------------------------------------------------------------------------------------------------ components

  async addComponent(employeeId: string, input: SalaryComponentInput, user: AuthUser) {
    const e = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true },
    });
    if (!e) throw new AppError(ErrorCode.NOT_FOUND, 'Employee not found.');
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.salaryComponent.create({
        data: {
          employeeId,
          type: input.type,
          name: input.name,
          amount: input.amount,
          isPensionable: input.isPensionable,
          isTaxable: input.isTaxable,
          effectiveFrom: bdToDate(input.effectiveFrom),
          effectiveTo: input.effectiveTo ? bdToDate(input.effectiveTo) : null,
        },
      });
      await this.audit.record(
        {
          action: 'SALARY_COMPONENT_ADDED',
          entityType: 'Employee',
          entityId: employeeId,
          actorId: user.id,
          before: null,
          after: input,
        },
        tx,
      );
      return { ...row, effectiveFrom: input.effectiveFrom, effectiveTo: input.effectiveTo ?? null };
    });
  }

  async endComponent(employeeId: string, componentId: string, effectiveTo: string, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const c = await tx.salaryComponent.findFirst({ where: { id: componentId, employeeId } });
      if (!c) throw new AppError(ErrorCode.NOT_FOUND, 'Component not found.');
      if (effectiveTo < dateToBd(c.effectiveFrom))
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'The end date is before the start date.');
      await tx.salaryComponent.update({
        where: { id: componentId },
        data: { effectiveTo: bdToDate(effectiveTo) },
      });
      await this.audit.record(
        {
          action: 'SALARY_COMPONENT_ENDED',
          entityType: 'Employee',
          entityId: employeeId,
          actorId: user.id,
          before: {
            component: c.name,
            amount: c.amount.toString(),
            effectiveTo: c.effectiveTo ? dateToBd(c.effectiveTo) : null,
          },
          after: { effectiveTo },
        },
        tx,
      );
      return { id: componentId, effectiveTo };
    });
  }

  // ------------------------------------------------------------------------------------------------ attendance

  /** Everyone who should have attendance for a period, with what was entered and whether it is confirmed. */
  async attendanceFor(periodStart: string, payFrequency?: string) {
    const employees = await this.prisma.employee.findMany({
      where: {
        status: 'ACTIVE',
        ...(payFrequency ? { payFrequency: payFrequency as never } : {}),
        startDate: { lte: bdToDate(periodStart) },
      },
      orderBy: { fullName: 'asc' },
      select: {
        id: true,
        fullName: true,
        staffCode: true,
        payFrequency: true,
        rateBasis: true,
        unit: { select: { name: true } },
      },
    });
    const entries = await this.prisma.attendanceEntry.findMany({
      where: { periodStart: bdToDate(periodStart), employeeId: { in: employees.map((e) => e.id) } },
    });
    const byEmployee = new Map(entries.map((a) => [a.employeeId, a]));
    return employees.map((e) => {
      const a = byEmployee.get(e.id);
      return {
        employeeId: e.id,
        fullName: e.fullName,
        staffCode: e.staffCode,
        unitName: e.unit.name,
        payFrequency: e.payFrequency,
        rateBasis: e.rateBasis,
        entry: a
          ? {
              id: a.id,
              periodStart: dateToBd(a.periodStart),
              periodEnd: dateToBd(a.periodEnd),
              daysWorked: a.daysWorked,
              hoursWorked: a.hoursWorked,
              overtimeHours: a.overtimeHours,
              absenceDays: a.absenceDays,
              note: a.note,
              confirmed: a.confirmedAt !== null,
              confirmedAt: a.confirmedAt,
            }
          : null,
      };
    });
  }

  /** Enter or correct a period's attendance. A correction takes the confirmation back, so it is checked again. */
  async enterAttendance(input: AttendanceEntryInput, user: AuthUser) {
    const e = await this.prisma.employee.findUnique({
      where: { id: input.employeeId },
      select: { id: true },
    });
    if (!e) throw new AppError(ErrorCode.NOT_FOUND, 'Employee not found.');
    const run = await this.prisma.payrollRun.findFirst({
      where: {
        periodStart: bdToDate(input.periodStart),
        status: { in: ['APPROVED', 'PARTIALLY_PAID', 'PAID', 'LOCKED'] },
      },
    });
    if (run)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        `Payroll run ${run.number} for this period is already approved.`,
      );
    return this.prisma.$transaction(async (tx) => {
      const data = {
        periodEnd: bdToDate(input.periodEnd),
        daysWorked: input.daysWorked ?? null,
        hoursWorked: input.hoursWorked ?? null,
        overtimeHours: input.overtimeHours ?? null,
        absenceDays: input.absenceDays ?? null,
        note: input.note ?? null,
        enteredById: user.id,
        confirmedById: null,
        confirmedAt: null,
      };
      const row = await tx.attendanceEntry.upsert({
        where: {
          employeeId_periodStart: {
            employeeId: input.employeeId,
            periodStart: bdToDate(input.periodStart),
          },
        },
        create: { employeeId: input.employeeId, periodStart: bdToDate(input.periodStart), ...data },
        update: data,
      });
      await this.audit.record(
        {
          action: 'ATTENDANCE_ENTERED',
          entityType: 'AttendanceEntry',
          entityId: row.id,
          actorId: user.id,
          before: null,
          after: input,
        },
        tx,
      );
      return { id: row.id, confirmed: false };
    });
  }

  async confirmAttendance(ids: string[], user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const done = await tx.attendanceEntry.updateMany({
        where: { id: { in: ids }, confirmedAt: null },
        data: { confirmedById: user.id, confirmedAt: new Date() },
      });
      await this.audit.record(
        {
          action: 'ATTENDANCE_CONFIRMED',
          entityType: 'AttendanceEntry',
          entityId: ids[0] ?? 'none',
          actorId: user.id,
          before: null,
          after: { ids, confirmed: done.count },
        },
        tx,
      );
      return { confirmed: done.count };
    });
  }
}
