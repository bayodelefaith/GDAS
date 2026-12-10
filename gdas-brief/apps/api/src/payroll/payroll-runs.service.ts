import { Inject, Injectable } from '@nestjs/common';
import {
  type CreatePayrollRunInput,
  ErrorCode,
  type PayrollAdjustmentInput,
  type PayrollEmployeeInput,
  type PayrollLineResult,
  type PayrollPaymentInput,
  type TaxRules,
  calculateLine,
  changePct,
  dec,
  lineChecks,
  payrollRunNumber,
  payrollRunTotals,
  settleLine,
  toMoneyString,
  validateRunPeriod,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import { decryptField } from '../common/field-crypto';
import type { AuthUser } from '../common/request-context';
import { APP_ENV } from '../config/app-config.module';
import type { Env } from '../config/env';
import { Prisma } from '../generated/prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { TaxRulesService } from './tax-rules.service';
import { ClosedPeriodService } from '../finance/closed-period.service';

type Tx = Prisma.TransactionClient;
const PAID_STATES = ['APPROVED', 'PARTIALLY_PAID', 'PAID', 'LOCKED'] as const;
const money = (v: Prisma.Decimal | string | number | null | undefined) => dec((v ?? 0).toString());

const EMPLOYEE_INCLUDE = {
  components: true,
  unit: { select: { id: true, name: true } },
} satisfies Prisma.EmployeeInclude;
type EmployeeFull = Prisma.EmployeeGetPayload<{ include: typeof EMPLOYEE_INCLUDE }>;

interface BuiltLine {
  employeeId: string;
  unitId: string;
  result: PayrollLineResult;
  otherDeductions: { reason: string; amount: string }[];
  broughtForward: string;
  highlight: boolean;
  snapshot: Prisma.InputJsonValue;
}

/** The overtime hours recorded for a line, read back from the snapshot taken when it was calculated. */
const snapshotOvertimeHours = (snapshot: unknown): string | null =>
  (snapshot as { input?: { attendance?: { overtimeHours?: string } | null } } | null)?.input
    ?.attendance?.overtimeHours ?? null;

/** A run's period as a readable label for narrations and messages. */
const periodLabel = (start: Date, end: Date) => `${dateToBd(start)} to ${dateToBd(end)}`;

/**
 * Payroll runs (docs/modules/payroll.md §4). The Operations Manager or Admin prepares a run; the **Admin gives final approval of
 * every run** (docs/11 D22). Lifecycle: DRAFT, IN_REVIEW, APPROVED, PARTIALLY_PAID, PAID, LOCKED (CANCELLED from the first two).
 * The figures come from the pure calculations in `@gdas/shared`; nothing here does money arithmetic on floating point.
 */
@Injectable()
export class PayrollRunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly taxRules: TaxRulesService,
    private readonly settings: SettingsService,
    @Inject(APP_ENV) private readonly env: Env,
    private readonly closed: ClosedPeriodService,
  ) {}

  // ------------------------------------------------------------------------------------------------ reading

  async list(q: { frequency?: string; status?: string }) {
    const rows = await this.prisma.payrollRun.findMany({
      where: {
        ...(q.frequency ? { frequency: q.frequency as never } : {}),
        ...(q.status ? { status: q.status as never } : {}),
      },
      orderBy: [{ periodStart: 'desc' }, { createdAt: 'desc' }],
      include: { _count: { select: { lines: true } } },
    });
    return rows.map((r) => ({
      id: r.id,
      number: r.number,
      frequency: r.frequency,
      periodStart: dateToBd(r.periodStart),
      periodEnd: dateToBd(r.periodEnd),
      payDate: dateToBd(r.payDate),
      status: r.status,
      lineCount: r._count.lines,
      totals: r.totals,
    }));
  }

  private async load(id: string, db: Tx | PrismaService = this.prisma) {
    const run = await db.payrollRun.findUnique({ where: { id } });
    if (!run) throw new AppError(ErrorCode.NOT_FOUND, 'Payroll run not found.');
    return run;
  }

  async get(id: string) {
    const run = await this.load(id);
    const lines = await this.prisma.payrollLine.findMany({
      where: { runId: id },
      include: {
        employee: {
          select: {
            id: true,
            fullName: true,
            staffCode: true,
            designation: true,
            userId: true,
            bankName: true,
            bankAccountNoEnc: true,
            bankDetailsChangedAt: true,
          },
        },
      },
      orderBy: { employee: { fullName: 'asc' } },
    });
    const rules = await this.prisma.taxRuleSet.findUnique({
      where: { id: run.taxRuleSetId },
      select: { name: true, approvedNote: true, effectiveFrom: true },
    });
    const units = new Map(
      (await this.prisma.unit.findMany({ select: { id: true, name: true } })).map((u) => [
        u.id,
        u.name,
      ]),
    );
    const adjustments = await this.prisma.payrollAdjustment.findMany({
      where: { runId: id },
      select: { id: true, employeeId: true, kind: true, amount: true, reason: true },
      orderBy: { createdAt: 'asc' },
    });

    // What each person still owes on their advances, and who prepared the run (both shown on the run screen).
    const owed = await this.prisma.advance.groupBy({
      by: ['employeeId'],
      where: { status: 'ACTIVE', employeeId: { in: lines.map((l) => l.employeeId) } },
      _sum: { balance: true },
    });
    const owedBy = new Map(owed.map((o) => [o.employeeId, o._sum.balance]));
    const preparedBy = await this.prisma.user.findUnique({
      where: { id: run.preparedById },
      select: { name: true },
    });

    // The previous paid run of the same kind: what this one is compared with.
    const previousRun = await this.previousRun(run);
    const prev = previousRun
      ? await this.prisma.payrollLine.findMany({
          where: { runId: previousRun.id },
          select: { employeeId: true, gross: true, netPay: true, calcSnapshot: true },
        })
      : [];
    const prevBy = new Map(prev.map((p) => [p.employeeId, p]));
    const nowIds = new Set(lines.map((l) => l.employeeId));
    const limits = {
      payChangePct: String(
        await this.settings
          .get<string | number>('payroll.reviewPayChangePct', run.periodEnd)
          .catch(() => '0.1000'),
      ),
      overtimeSpikeHours: String(
        await this.settings
          .get<string | number>('payroll.reviewOvertimeSpikeHours', run.periodEnd)
          .catch(() => 20),
      ),
    };

    // A draft has no stored totals yet (they are taken when it is sent for approval); work them out so the page can show them.
    const totals = run.totals ?? (lines.length > 0 ? this.totalsOf(lines) : null);
    const gross = lines.reduce((a, l) => a.plus(money(l.gross)), money(0));
    const previousGross = previousRun
      ? prev.reduce((a, p) => a.plus(money(p.gross)), money(0))
      : null;

    return {
      ...run,
      totals,
      periodStart: dateToBd(run.periodStart),
      periodEnd: dateToBd(run.periodEnd),
      payDate: dateToBd(run.payDate),
      preparedByName: preparedBy?.name ?? null,
      taxRuleSetName: rules?.name ?? null,
      taxRuleEffectiveFrom: rules ? dateToBd(rules.effectiveFrom) : null,
      taxRulesSignedOff: Boolean(rules?.approvedNote),
      adjustments,
      comparison: {
        previousNumber: previousRun?.number ?? null,
        grossChangePct:
          previousGross === null || previousGross.isZero()
            ? null
            : changePct(toMoneyString(gross), toMoneyString(previousGross)),
        joined: previousRun ? lines.filter((l) => !prevBy.has(l.employeeId)).length : 0,
        left: previousRun ? prev.filter((p) => !nowIds.has(p.employeeId)).length : 0,
      },
      lines: lines.map(({ calcSnapshot, employee, ...l }) => {
        const before = prevBy.get(l.employeeId);
        const hasBank = Boolean(employee.bankName && employee.bankAccountNoEnc);
        return {
          ...l,
          unitName: units.get(l.unitId) ?? '',
          employee: {
            id: employee.id,
            fullName: employee.fullName,
            staffCode: employee.staffCode,
            designation: employee.designation,
          },
          bankDetailsChanged: employee.bankDetailsChangedAt !== null,
          hasBankDetails: hasBank,
          advanceBalance: toMoneyString(money(owedBy.get(l.employeeId) ?? 0)),
          checks: lineChecks(
            {
              netPay: l.netPay.toString(),
              grossPay: l.gross.toString(),
              previousNetPay: before ? before.netPay.toString() : null,
              overtimeHours: snapshotOvertimeHours(calcSnapshot),
              previousOvertimeHours: before
                ? (snapshotOvertimeHours(before.calcSnapshot) ?? '0')
                : null,
              flags: l.flags,
              highlightForAdmin: l.highlightForAdmin,
              hasBankDetails: hasBank,
              bankDetailsChanged: employee.bankDetailsChangedAt !== null,
            },
            limits,
          ),
          advanceRepayments: ((calcSnapshot as { advanceRepayments?: unknown } | null)
            ?.advanceRepayments ?? []) as unknown,
        };
      }),
    };
  }

  /** The totals of a set of lines, the same sums that are stored when a run is sent for approval. */
  private totalsOf(
    lines: {
      unitId: string;
      gross: Prisma.Decimal;
      netPay: Prisma.Decimal;
      paye: Prisma.Decimal;
      advanceRecovery: Prisma.Decimal;
      pensionEmployee: Prisma.Decimal;
      pensionEmployer: Prisma.Decimal;
      nhf: Prisma.Decimal;
      nsitf: Prisma.Decimal;
    }[],
  ) {
    return payrollRunTotals(
      lines.map((l) => ({
        unitId: l.unitId,
        line: {
          gross: l.gross.toString(),
          netPay: l.netPay.toString(),
          paye: l.paye.toString(),
          advanceRecovery: l.advanceRecovery.toString(),
          pensionEmployee: l.pensionEmployee.toString(),
          pensionEmployer: l.pensionEmployer.toString(),
          nhf: l.nhf.toString(),
          nsitf: l.nsitf.toString(),
          employerCost: toMoneyString(
            money(l.gross).plus(money(l.pensionEmployer)).plus(money(l.nsitf)),
          ),
        } as PayrollLineResult,
      })),
    );
  }

  /**
   * What the Admin looks at before approving: each line against the previous run, new joiners and leavers, bank detail changes,
   * and the lines of the Operations Manager that changed (docs/11 D22).
   */
  async review(id: string) {
    const run = await this.load(id);
    const [lines, previousRun] = await Promise.all([
      this.prisma.payrollLine.findMany({
        where: { runId: id },
        include: { employee: { select: { fullName: true, bankDetailsChangedAt: true } } },
      }),
      this.previousRun(run),
    ]);
    const prev = previousRun
      ? await this.prisma.payrollLine.findMany({
          where: { runId: previousRun.id },
          include: { employee: { select: { fullName: true } } },
        })
      : [];
    const prevBy = new Map(prev.map((p) => [p.employeeId, p]));
    const nowIds = new Set(lines.map((l) => l.employeeId));
    return {
      run: { id: run.id, number: run.number, status: run.status },
      previousRun: previousRun ? { id: previousRun.id, number: previousRun.number } : null,
      changes: lines.map((l) => {
        const p = prevBy.get(l.employeeId);
        return {
          employeeId: l.employeeId,
          fullName: l.employee.fullName,
          netPay: l.netPay.toString(),
          previousNetPay: p ? p.netPay.toString() : null,
          change: p ? toMoneyString(money(l.netPay).minus(money(p.netPay))) : null,
          highlightForAdmin: l.highlightForAdmin,
          flags: l.flags,
        };
      }),
      joiners: lines
        .filter((l) => !prevBy.has(l.employeeId) && previousRun)
        .map((l) => l.employee.fullName),
      leavers: prev.filter((p) => !nowIds.has(p.employeeId)).map((p) => p.employee.fullName),
      bankChanges: lines
        .filter((l) => l.employee.bankDetailsChangedAt)
        .map((l) => l.employee.fullName),
      highlighted: lines.filter((l) => l.highlightForAdmin).map((l) => l.employee.fullName),
      noAttendance: lines
        .filter((l) => l.flags.includes('NO_ATTENDANCE'))
        .map((l) => l.employee.fullName),
    };
  }

  private previousRun(
    run: { frequency: 'MONTHLY' | 'WEEKLY'; periodStart: Date; id: string },
    db: Tx | PrismaService = this.prisma,
  ) {
    return db.payrollRun.findFirst({
      where: {
        frequency: run.frequency,
        periodStart: { lt: run.periodStart },
        status: { in: [...PAID_STATES] },
      },
      orderBy: { periodStart: 'desc' },
    });
  }

  // ------------------------------------------------------------------------------------------------ building lines

  /** Calculates every eligible employee's line for a run, with the run's attendance, adjustments, advances and carry-forward. */
  private async buildLines(
    tx: Tx,
    run: { id: string; frequency: 'MONTHLY' | 'WEEKLY'; periodStart: Date; periodEnd: Date },
    rules: TaxRules,
  ): Promise<BuiltLine[]> {
    const employees: EmployeeFull[] = await tx.employee.findMany({
      where: {
        status: 'ACTIVE',
        payFrequency: run.frequency,
        startDate: { lte: run.periodEnd },
        OR: [{ endDate: null }, { endDate: { gte: run.periodStart } }],
      },
      include: EMPLOYEE_INCLUDE,
      orderBy: { fullName: 'asc' },
    });
    const ids = employees.map((e) => e.id);
    const [attendance, adjustments, advances, prevRun, users] = await Promise.all([
      tx.attendanceEntry.findMany({
        where: {
          employeeId: { in: ids },
          periodStart: run.periodStart,
          confirmedAt: { not: null },
        },
      }),
      tx.payrollAdjustment.findMany({ where: { runId: run.id } }),
      tx.advance.findMany({
        where: { employeeId: { in: ids }, status: 'ACTIVE' },
        orderBy: [{ approvedAt: 'asc' }, { createdAt: 'asc' }],
      }),
      this.previousRun(run, tx),
      tx.user.findMany({
        where: { id: { in: employees.flatMap((e) => (e.userId ? [e.userId] : [])) } },
        select: { id: true, role: true },
      }),
    ]);
    const prevLines = prevRun
      ? await tx.payrollLine.findMany({ where: { runId: prevRun.id, employeeId: { in: ids } } })
      : [];
    const prevBy = new Map(prevLines.map((l) => [l.employeeId, l]));
    const roleOf = new Map(users.map((u) => [u.id, u.role]));

    return employees.map((e) => {
      const onPeriodEnd = e.components.filter(
        (c) =>
          c.effectiveFrom <= run.periodEnd &&
          (c.effectiveTo === null || c.effectiveTo >= run.periodEnd),
      );
      const sum = (type: string) =>
        onPeriodEnd
          .filter((c) => c.type === type)
          .reduce((a, c) => a.plus(money(c.amount)), dec(0))
          .toString();
      const rate = (type: string) =>
        onPeriodEnd
          .filter((c) => c.type === type)
          .sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime())[0]
          ?.amount.toString();
      const pensionable = onPeriodEnd
        .filter(
          (c) =>
            c.isPensionable &&
            ['BASIC', 'HOUSING', 'TRANSPORT', 'OTHER_ALLOWANCE'].includes(c.type),
        )
        .reduce((a, c) => a.plus(money(c.amount)), dec(0))
        .toString();
      const att = attendance.find((a) => a.employeeId === e.id);
      const adj = adjustments.filter((a) => a.employeeId === e.id);
      const total = (kinds: string[]) =>
        adj.filter((a) => kinds.includes(a.kind)).reduce((s, a) => s.plus(money(a.amount)), dec(0));
      const overtimeAdj = adj.filter((a) => a.kind === 'OVERTIME_AMOUNT');
      const deductions = adj
        .filter((a) => a.kind === 'DEDUCTION')
        .map((a) => ({ reason: a.reason, amount: a.amount.toString() }));

      const input: PayrollEmployeeInput = {
        payFrequency: e.payFrequency,
        rateBasis: e.rateBasis,
        components: {
          basic: sum('BASIC'),
          housing: sum('HOUSING'),
          transport: sum('TRANSPORT'),
          otherAllowance: sum('OTHER_ALLOWANCE'),
        },
        dailyRate: rate('DAILY_RATE'),
        hourlyRate: rate('HOURLY_RATE'),
        overtimeRate: rate('OVERTIME_RATE'),
        attendance: att
          ? {
              ...(att.daysWorked !== null ? { daysWorked: att.daysWorked.toString() } : {}),
              ...(att.hoursWorked !== null ? { hoursWorked: att.hoursWorked.toString() } : {}),
              ...(att.overtimeHours !== null
                ? { overtimeHours: att.overtimeHours.toString() }
                : {}),
              ...(att.absenceDays !== null ? { absenceDays: att.absenceDays.toString() } : {}),
            }
          : undefined,
        pensionApplies: e.pensionApplies,
        pensionableAmount: pensionable,
        nhfOptIn: e.nhfOptIn,
        ...(e.nhisAmount ? { nhisAmount: e.nhisAmount.toString() } : {}),
        ...(e.annualRentPaid ? { annualRentPaid: e.annualRentPaid.toString() } : {}),
        rentEvidence: e.rentEvidenceFileIds.length > 0,
        adjustments: {
          bonus: total(['BONUS', 'COMMISSION']).toString(),
          otherEarnings: total(['ALLOWANCE']).toString(),
          ...(overtimeAdj.length ? { overtimeAmount: total(['OVERTIME_AMOUNT']).toString() } : {}),
          otherDeductions: total(['DEDUCTION']).toString(),
        },
        advances: advances
          .filter((a) => a.employeeId === e.id)
          .map((a) => ({
            id: a.id,
            balance: a.balance.toString(),
            plan: a.plan,
            ...(a.instalmentAmount ? { instalmentAmount: a.instalmentAmount.toString() } : {}),
          })),
      };
      const result = calculateLine(input, rules);
      const before = prevBy.get(e.id);
      const opsOwn = e.userId !== null && roleOf.get(e.userId) === 'OPS_MANAGER';
      const highlight =
        opsOwn &&
        (adj.length > 0 ||
          e.bankDetailsChangedAt !== null ||
          !before ||
          !money(before.netPay).equals(money(result.netPay)));
      return {
        employeeId: e.id,
        unitId: e.unitId,
        result,
        otherDeductions: deductions,
        broughtForward: toMoneyString(money(before?.balanceRetained)),
        highlight,
        snapshot: {
          advanceRepayments: result.advanceRepayments,
          input: {
            rateBasis: e.rateBasis,
            components: input.components,
            attendance: input.attendance ?? null,
          },
        } as unknown as Prisma.InputJsonValue,
      };
    });
  }

  private lineData(b: BuiltLine) {
    const r = b.result;
    const { salaryDue, balanceRetained } = settleLine({
      netPay: r.netPay,
      broughtForward: b.broughtForward,
      amountPaid: '0',
    });
    return {
      unitId: b.unitId,
      basic: r.basic,
      allowances: r.allowances,
      overtime: r.overtime,
      bonus: r.bonus,
      otherEarnings: r.otherEarnings,
      absenceDeduction: r.absenceDeduction,
      gross: r.gross,
      pensionEmployee: r.pensionEmployee,
      pensionEmployer: r.pensionEmployer,
      nhf: r.nhf,
      nhis: r.nhis,
      nsitf: r.nsitf,
      rentRelief: r.rentRelief,
      chargeableAnnual: r.chargeableAnnual,
      annualTax: r.annualTax,
      paye: r.paye,
      advanceRecovery: r.advanceRecovery,
      otherDeductions: b.otherDeductions as unknown as Prisma.InputJsonValue,
      otherDeductionsTotal: r.otherDeductions,
      broughtForward: b.broughtForward,
      netPay: r.netPay,
      salaryDue,
      amountPaid: '0',
      balanceRetained,
      flags: r.flags,
      highlightForAdmin: b.highlight,
      calcSnapshot: b.snapshot,
    };
  }

  /** Recalculates every line of a draft run, keeping the comments people wrote. */
  private async rebuild(
    tx: Tx,
    run: { id: string; frequency: 'MONTHLY' | 'WEEKLY'; periodStart: Date; periodEnd: Date },
    rules: TaxRules,
  ) {
    const built = await this.buildLines(tx, run, rules);
    const keep = new Set(built.map((b) => b.employeeId));
    await tx.payrollLine.deleteMany({ where: { runId: run.id, employeeId: { notIn: [...keep] } } });
    for (const b of built) {
      const data = this.lineData(b);
      await tx.payrollLine.upsert({
        where: { runId_employeeId: { runId: run.id, employeeId: b.employeeId } },
        create: { runId: run.id, employeeId: b.employeeId, ...data },
        update: { ...data, version: { increment: 1 } },
      });
    }
    return built.length;
  }

  // ------------------------------------------------------------------------------------------------ preparing

  async create(input: CreatePayrollRunInput, user: AuthUser) {
    const problem = validateRunPeriod(input.frequency, input.periodStart, input.periodEnd);
    if (problem) throw new AppError(ErrorCode.VALIDATION_FAILED, problem);
    const tax = await this.taxRules.activeFor(input.periodEnd);
    return this.prisma.$transaction(async (tx) => {
      // Payroll cost lands in the month of the pay date.
      await this.closed.assertOpen(input.payDate, user, { what: 'Payroll run' }, tx);
      const clash = await tx.payrollRun.findFirst({
        where: {
          frequency: input.frequency,
          status: { not: 'CANCELLED' },
          periodStart: { lte: bdToDate(input.periodEnd) },
          periodEnd: { gte: bdToDate(input.periodStart) },
        },
      });
      if (clash)
        throw new AppError(
          ErrorCode.DUPLICATE,
          `${clash.number} already covers some of those dates.`,
        );
      const earlier = await tx.payrollRun.count({
        where: { frequency: input.frequency, periodStart: bdToDate(input.periodStart) },
      });
      const base = payrollRunNumber(input.frequency, input.periodStart);
      const run = await tx.payrollRun.create({
        data: {
          number: earlier === 0 ? base : `${base}-R${earlier + 1}`,
          frequency: input.frequency,
          periodStart: bdToDate(input.periodStart),
          periodEnd: bdToDate(input.periodEnd),
          payDate: bdToDate(input.payDate),
          taxRuleSetId: tax.id,
          preparedById: user.id,
          notes: input.notes ?? null,
        },
      });
      const count = await this.rebuild(tx, run, tax.rules);
      if (count === 0)
        throw new AppError(
          ErrorCode.INVALID_STATE,
          `There are no active ${input.frequency.toLowerCase()} employees for that period.`,
        );
      await this.audit.record(
        {
          action: 'PAYROLL_RUN_CREATED',
          entityType: 'PayrollRun',
          entityId: run.id,
          actorId: user.id,
          before: null,
          after: {
            number: run.number,
            lines: count,
            taxRuleSetId: tax.id,
            taxSignedOff: tax.signedOff,
          },
        },
        tx,
      );
      return { id: run.id, number: run.number, lines: count, taxRulesSignedOff: tax.signedOff };
    });
  }

  private assertDraft(run: { status: string; number: string }) {
    if (run.status !== 'DRAFT')
      throw new AppError(
        ErrorCode.INVALID_STATE,
        `${run.number} is ${run.status.toLowerCase().replace('_', ' ')} and cannot be changed.`,
      );
  }

  async addAdjustment(runId: string, input: PayrollAdjustmentInput, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const run = await this.load(runId, tx);
      this.assertDraft(run);
      if (
        !(await tx.payrollLine.findUnique({
          where: { runId_employeeId: { runId, employeeId: input.employeeId } },
        }))
      )
        throw new AppError(ErrorCode.NOT_FOUND, 'That employee is not on this run.');
      const row = await tx.payrollAdjustment.create({
        data: { runId, ...input, createdById: user.id },
      });
      const tax = await this.taxRules.activeFor(dateToBd(run.periodEnd), tx);
      await this.rebuild(tx, run, tax.rules);
      await tx.payrollLine.update({
        where: { runId_employeeId: { runId, employeeId: input.employeeId } },
        data: { manuallyAdjusted: true },
      });
      await this.audit.record(
        {
          action: 'PAYROLL_ADJUSTMENT_ADDED',
          entityType: 'PayrollRun',
          entityId: runId,
          actorId: user.id,
          before: null,
          after: input,
          reason: input.reason,
        },
        tx,
      );
      return { id: row.id };
    });
  }

  async removeAdjustment(runId: string, adjustmentId: string, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const run = await this.load(runId, tx);
      this.assertDraft(run);
      const adj = await tx.payrollAdjustment.findFirst({ where: { id: adjustmentId, runId } });
      if (!adj) throw new AppError(ErrorCode.NOT_FOUND, 'Adjustment not found.');
      await tx.payrollAdjustment.delete({ where: { id: adjustmentId } });
      const tax = await this.taxRules.activeFor(dateToBd(run.periodEnd), tx);
      await this.rebuild(tx, run, tax.rules);
      await this.audit.record(
        {
          action: 'PAYROLL_ADJUSTMENT_REMOVED',
          entityType: 'PayrollRun',
          entityId: runId,
          actorId: user.id,
          before: { kind: adj.kind, amount: adj.amount.toString(), reason: adj.reason },
          after: null,
        },
        tx,
      );
      return { removed: true };
    });
  }

  async recalculate(runId: string, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const run = await this.load(runId, tx);
      this.assertDraft(run);
      const tax = await this.taxRules.activeFor(dateToBd(run.periodEnd), tx);
      await tx.payrollRun.update({ where: { id: runId }, data: { taxRuleSetId: tax.id } });
      const lines = await this.rebuild(tx, run, tax.rules);
      await this.audit.record(
        {
          action: 'PAYROLL_RUN_RECALCULATED',
          entityType: 'PayrollRun',
          entityId: runId,
          actorId: user.id,
          before: null,
          after: { lines },
        },
        tx,
      );
      return { lines };
    });
  }

  /** Comments. The preparer's comment is the Admin's and Operations Manager's; the approver's comment is the Admin's alone. */
  async setLineComment(
    runId: string,
    lineId: string,
    input: { version: number; comment?: string | null; adminComment?: string | null },
    user: AuthUser,
  ) {
    if (input.adminComment !== undefined && user.role !== 'ADMIN')
      throw new AppError(ErrorCode.FORBIDDEN, 'Only the Admin writes the approver comment.');
    return this.prisma.$transaction(async (tx) => {
      const run = await this.load(runId, tx);
      if (['LOCKED', 'CANCELLED'].includes(run.status))
        throw new AppError(ErrorCode.INVALID_STATE, `${run.number} cannot be changed.`);
      const line = await tx.payrollLine.findFirst({ where: { id: lineId, runId } });
      if (!line) throw new AppError(ErrorCode.NOT_FOUND, 'Line not found.');
      if (line.version !== input.version)
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Someone else changed this line. Reload and try again.',
          { currentVersion: line.version },
        );
      await tx.payrollLine.update({
        where: { id: lineId },
        data: {
          ...(input.comment !== undefined ? { comment: input.comment } : {}),
          ...(input.adminComment !== undefined ? { adminComment: input.adminComment } : {}),
          version: { increment: 1 },
        },
      });
      await this.audit.record(
        {
          action: 'PAYROLL_LINE_COMMENTED',
          entityType: 'PayrollRun',
          entityId: runId,
          actorId: user.id,
          before: { comment: line.comment, adminComment: line.adminComment },
          after: input,
        },
        tx,
      );
      return { id: lineId };
    });
  }

  // ------------------------------------------------------------------------------------------------ approval

  async submit(runId: string, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const run = await this.load(runId, tx);
      this.assertDraft(run);
      const lines = await tx.payrollLine.findMany({ where: { runId } });
      if (lines.length === 0) throw new AppError(ErrorCode.INVALID_STATE, 'This run has no lines.');
      const totals = this.totalsOf(lines);
      await tx.payrollRun.update({
        where: { id: runId },
        data: {
          status: 'IN_REVIEW',
          submittedAt: new Date(),
          totals: totals as unknown as Prisma.InputJsonValue,
          rejectedNote: null,
          version: { increment: 1 },
        },
      });
      await this.audit.record(
        {
          action: 'PAYROLL_RUN_SUBMITTED',
          entityType: 'PayrollRun',
          entityId: runId,
          actorId: user.id,
          before: { status: 'DRAFT' },
          after: { status: 'IN_REVIEW', totals },
        },
        tx,
      );
      await this.notifications.inAppToAdmins(
        {
          type: 'payroll.submitted',
          title: 'A payroll run is waiting for your approval',
          body: `${run.number} (${periodLabel(run.periodStart, run.periodEnd)}) has been submitted: net pay ₦${totals.netPay}.`,
          link: `/payroll/runs/${runId}`,
          entityType: 'PayrollRun',
          entityId: runId,
        },
        tx,
      );
      return { id: runId, status: 'IN_REVIEW' as const, totals };
    });
  }

  async reject(runId: string, note: string, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const run = await this.load(runId, tx);
      if (run.status !== 'IN_REVIEW')
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'Only a run that is waiting for review can be sent back.',
        );
      await tx.payrollRun.update({
        where: { id: runId },
        data: { status: 'DRAFT', rejectedNote: note, submittedAt: null, version: { increment: 1 } },
      });
      await this.audit.record(
        {
          action: 'PAYROLL_RUN_REJECTED',
          entityType: 'PayrollRun',
          entityId: runId,
          actorId: user.id,
          before: { status: 'IN_REVIEW' },
          after: { status: 'DRAFT' },
          reason: note,
        },
        tx,
      );
      await this.notifications.inApp(
        {
          userId: run.preparedById,
          type: 'payroll.rejected',
          title: 'A payroll run was sent back',
          body: `${run.number}: ${note}`,
          link: `/payroll/runs/${runId}`,
          entityType: 'PayrollRun',
          entityId: runId,
          severity: 'WARNING',
        },
        tx,
      );
      return { id: runId, status: 'DRAFT' as const };
    });
  }

  /**
   * The Admin's final approval. It applies the advance repayments the lines scheduled and clears the bank-change flags the Admin
   * has now seen. A set of tax rules nobody has signed off has to be acknowledged on purpose.
   */
  async approve(
    runId: string,
    input: { note?: string; acknowledgeUnsignedTax?: boolean },
    user: AuthUser,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const run = await this.load(runId, tx);
      if (run.status !== 'IN_REVIEW')
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'Only a run that is waiting for review can be approved.',
        );
      await this.closed.assertOpen(dateToBd(run.payDate), user, { what: 'Payroll approval' }, tx);
      const rules = await tx.taxRuleSet.findUnique({ where: { id: run.taxRuleSetId } });
      if (!rules?.approvedNote && !input.acknowledgeUnsignedTax)
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'The tax rules for this run have not been confirmed by the accountant. Confirm them first, or approve knowing that they are not.',
        );

      const lines = await tx.payrollLine.findMany({ where: { runId } });
      for (const line of lines) {
        const items = (
          (line.calcSnapshot as { advanceRepayments?: { id: string; amount: string }[] } | null)
            ?.advanceRepayments ?? []
        ).filter((i) => dec(i.amount).gt(0));
        for (const item of items) {
          const adv = await tx.advance.findUnique({ where: { id: item.id } });
          if (!adv || adv.status !== 'ACTIVE' || money(adv.balance).lt(dec(item.amount)))
            throw new AppError(
              ErrorCode.INVALID_STATE,
              'An advance changed since this run was calculated. Send the run back and recalculate it.',
            );
          const balance = money(adv.balance).minus(dec(item.amount));
          await tx.advance.update({
            where: { id: adv.id },
            data: { balance: balance.toFixed(2), status: balance.isZero() ? 'SETTLED' : 'ACTIVE' },
          });
          await tx.advanceRepayment.create({
            data: {
              advanceId: adv.id,
              payrollLineId: line.id,
              amount: item.amount,
              note: `Payroll ${run.number}`,
            },
          });
        }
      }
      await tx.employee.updateMany({
        where: { id: { in: lines.map((l) => l.employeeId) }, bankDetailsChangedAt: { not: null } },
        data: { bankDetailsChangedAt: null },
      });
      await tx.payrollRun.update({
        where: { id: runId },
        data: {
          status: 'APPROVED',
          approvedById: user.id,
          approvedAt: new Date(),
          version: { increment: 1 },
        },
      });
      await this.audit.record(
        {
          action: 'PAYROLL_RUN_APPROVED',
          entityType: 'PayrollRun',
          entityId: runId,
          actorId: user.id,
          before: { status: 'IN_REVIEW' },
          after: {
            status: 'APPROVED',
            totals: run.totals,
            taxSignedOff: Boolean(rules?.approvedNote),
          },
          reason: input.note,
        },
        tx,
      );
      await this.notifications.inApp(
        {
          userId: run.preparedById,
          type: 'payroll.approved',
          title: 'Payroll approved',
          body: `${run.number} was approved. You can export the bank schedule and record payments.`,
          link: `/payroll/runs/${runId}`,
          entityType: 'PayrollRun',
          entityId: runId,
        },
        tx,
      );
      return { id: runId, status: 'APPROVED' as const };
    });
  }

  async cancel(runId: string, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const run = await this.load(runId, tx);
      if (!['DRAFT', 'IN_REVIEW'].includes(run.status))
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'Only a draft or a run waiting for review can be cancelled.',
        );
      await tx.payrollRun.update({
        where: { id: runId },
        data: { status: 'CANCELLED', version: { increment: 1 } },
      });
      await this.audit.record(
        {
          action: 'PAYROLL_RUN_CANCELLED',
          entityType: 'PayrollRun',
          entityId: runId,
          actorId: user.id,
          before: { status: run.status },
          after: { status: 'CANCELLED' },
        },
        tx,
      );
      return { id: runId, status: 'CANCELLED' as const };
    });
  }

  // ------------------------------------------------------------------------------------------------ paying

  /**
   * Records what was actually paid, in full or in part. What is left on a line is its `balanceRetained`, which the next run brings
   * forward. The run is PAID once every line is settled.
   */
  async recordPayments(runId: string, input: PayrollPaymentInput, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const run = await this.load(runId, tx);
      if (!['APPROVED', 'PARTIALLY_PAID'].includes(run.status))
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'Payments can be recorded once the run is approved, and before it is locked.',
        );
      if (input.paidAt < dateToBd(run.periodStart))
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'A payment cannot be dated before the period starts.',
        );
      await this.closed.assertOpen(input.paidAt, user, { what: 'Payroll payment' }, tx);
      let total = dec(0);
      for (const p of input.payments) {
        const line = await tx.payrollLine.findUnique({
          where: { runId_employeeId: { runId, employeeId: p.employeeId } },
        });
        if (!line) throw new AppError(ErrorCode.NOT_FOUND, 'That employee is not on this run.');
        const paid = money(line.amountPaid).plus(dec(p.amount));
        if (paid.gt(money(line.salaryDue)))
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'That is more than is due to this employee.',
          );
        const s = settleLine({
          netPay: line.netPay.toString(),
          broughtForward: line.broughtForward.toString(),
          amountPaid: paid.toFixed(2),
        });
        await tx.payrollLine.update({
          where: { id: line.id },
          data: {
            amountPaid: paid.toFixed(2),
            balanceRetained: s.balanceRetained,
            version: { increment: 1 },
          },
        });
        await tx.payrollPayment.create({
          data: {
            runId,
            employeeId: p.employeeId,
            amount: p.amount,
            paidAt: bdToDate(input.paidAt),
            reference: p.reference ?? null,
            recordedById: user.id,
          },
        });
        total = total.plus(dec(p.amount));
      }
      const open = await tx.payrollLine.count({ where: { runId, balanceRetained: { gt: 0 } } });
      const status = open === 0 ? 'PAID' : 'PARTIALLY_PAID';
      await tx.payrollRun.update({
        where: { id: runId },
        data: { status, version: { increment: 1 } },
      });
      await this.audit.record(
        {
          action: 'PAYROLL_PAYMENTS_RECORDED',
          entityType: 'PayrollRun',
          entityId: runId,
          actorId: user.id,
          before: { status: run.status },
          after: {
            status,
            payments: input.payments.length,
            total: toMoneyString(total),
            paidAt: input.paidAt,
          },
        },
        tx,
      );
      return { id: runId, status, recorded: input.payments.length, total: toMoneyString(total) };
    });
  }

  /** Locks a paid run: it is read-only from then on, and corrections go in the next run (docs/modules/payroll.md §4). */
  async lock(runId: string, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      const run = await this.load(runId, tx);
      if (!['PAID', 'PARTIALLY_PAID'].includes(run.status))
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'Only a run with payments recorded can be locked.',
        );
      await tx.payrollRun.update({
        where: { id: runId },
        data: { status: 'LOCKED', lockedAt: new Date(), version: { increment: 1 } },
      });
      await this.audit.record(
        {
          action: 'PAYROLL_RUN_LOCKED',
          entityType: 'PayrollRun',
          entityId: runId,
          actorId: user.id,
          before: { status: run.status },
          after: { status: 'LOCKED' },
        },
        tx,
      );
      return { id: runId, status: 'LOCKED' as const };
    });
  }

  // ------------------------------------------------------------------------------------------------ bank schedule

  /** Who is to be paid what. Account numbers are masked here; the CSV for the bank carries the real ones. */
  async bankSchedule(runId: string, reveal: boolean, user: AuthUser) {
    const run = await this.load(runId);
    if (!PAID_STATES.includes(run.status as never))
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'The bank schedule is available once the run is approved.',
      );
    const lines = await this.prisma.payrollLine.findMany({
      where: { runId },
      include: {
        employee: {
          select: {
            fullName: true,
            bankName: true,
            bankAccountNoEnc: true,
            bankAccountName: true,
            bankDetailsChangedAt: true,
          },
        },
      },
      orderBy: { employee: { fullName: 'asc' } },
    });
    const rows: {
      name: string;
      accountNumber: string;
      bankName: string;
      amount: string;
      narration: string;
      bankChanged: boolean;
    }[] = [];
    const missing: string[] = [];
    for (const l of lines) {
      const due = money(l.salaryDue).minus(money(l.amountPaid));
      if (due.lte(0)) continue;
      const e = l.employee;
      if (!e.bankAccountNoEnc || !e.bankName) {
        missing.push(e.fullName);
        continue;
      }
      const account = decryptField(e.bankAccountNoEnc, this.env.FIELD_ENCRYPTION_KEY);
      rows.push({
        name: e.bankAccountName ?? e.fullName,
        accountNumber: reveal ? account : `******${account.slice(-4)}`,
        bankName: e.bankName,
        amount: toMoneyString(due),
        narration: `Salary ${run.number}`,
        bankChanged: e.bankDetailsChangedAt !== null,
      });
    }
    if (reveal)
      await this.audit.record({
        action: 'PAYROLL_BANK_SCHEDULE_EXPORTED',
        entityType: 'PayrollRun',
        entityId: runId,
        actorId: user.id,
        before: null,
        after: {
          rows: rows.length,
          missingBankDetails: missing.length,
          total: toMoneyString(rows.reduce((a, r) => a.plus(dec(r.amount)), dec(0))),
        },
      });
    return {
      run: { id: run.id, number: run.number },
      rows,
      missing,
      total: toMoneyString(rows.reduce((a, r) => a.plus(dec(r.amount)), dec(0))),
    };
  }

  /** The generic CSV `beneficiary_name, account_number, bank_name, amount, narration` (docs/modules/payroll.md §4). */
  async bankScheduleCsv(
    runId: string,
    user: AuthUser,
  ): Promise<{ csv: string; filename: string; missing: number }> {
    const s = await this.bankSchedule(runId, true, user);
    // A cell that starts with = + - or @ is treated as a formula by spreadsheets; the leading apostrophe stops that.
    const cell = (v: string) => {
      const safe = /^[=+\-@]/.test(v) ? `'${v}` : v;
      return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const lines = ['beneficiary_name,account_number,bank_name,amount,narration'];
    for (const r of s.rows)
      lines.push([r.name, r.accountNumber, r.bankName, r.amount, r.narration].map(cell).join(','));
    return {
      csv: `${lines.join('\r\n')}\r\n`,
      filename: `${s.run.number}-bank-schedule.csv`,
      missing: s.missing.length,
    };
  }

  // ------------------------------------------------------------------------------------------------ remittances

  /** PAYE, pension, NHF and NSITF due for a month, from every approved run (monthly and weekly) paid in it. */
  async remittances(month: string) {
    const from = bdToDate(`${month}-01`);
    const next = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
    const rows = await this.prisma.$queryRaw<
      {
        n: string;
        paye: string;
        pe: string;
        pr: string;
        nhf: string;
        nsitf: string;
        gross: string;
      }[]
    >(Prisma.sql`
      SELECT COUNT(DISTINCT pr.id)::text AS n,
        COALESCE(SUM(pl.paye),0)::text AS paye, COALESCE(SUM(pl."pensionEmployee"),0)::text AS pe,
        COALESCE(SUM(pl."pensionEmployer"),0)::text AS pr, COALESCE(SUM(pl.nhf),0)::text AS nhf,
        COALESCE(SUM(pl.nsitf),0)::text AS nsitf, COALESCE(SUM(pl.gross),0)::text AS gross
      FROM payroll_lines pl JOIN payroll_runs pr ON pr.id = pl."runId"
      WHERE pr.status IN ('APPROVED','PARTIALLY_PAID','PAID','LOCKED') AND pr."payDate" >= ${from} AND pr."payDate" < ${next}`);
    const r = rows[0]!;
    return {
      month,
      runs: Number(r.n),
      gross: toMoneyString(dec(r.gross)),
      remittances: {
        paye: toMoneyString(dec(r.paye)),
        pensionEmployee: toMoneyString(dec(r.pe)),
        pensionEmployer: toMoneyString(dec(r.pr)),
        nhf: toMoneyString(dec(r.nhf)),
        nsitf: toMoneyString(dec(r.nsitf)),
      },
    };
  }
}
