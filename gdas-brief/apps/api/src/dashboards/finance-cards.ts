import {
  type BusinessDate,
  Role,
  addBusinessDays,
  businessWeekday,
  dec,
  startOfBusinessWeek,
  toMoneyString,
} from '@gdas/shared';
import { bdToDate, dateToBd } from '../common/business-date';
import type { FinanceFiguresService } from '../finance/finance-figures.service';
import type { PrismaService } from '../prisma/prisma.service';

type Severity = 'info' | 'warning' | 'critical';
interface Attention {
  key: string;
  label: string;
  count: number;
  link: string;
  severity: Severity;
}

/**
 * The finance and payroll cards for the Admin and Operations Manager (docs/modules/dashboards-reports §2). Both see revenue and
 * each unit's result; only the Admin sees the company-wide result and the check on it (docs/11 D20). Payroll is for both, but only
 * the Admin is asked to approve a run.
 */
export async function financeCard(
  prisma: PrismaService,
  figures: FinanceFiguresService,
  o: { role: Role; from: BusinessDate; to: BusinessDate },
) {
  const pnls = await figures.unitPnls({ from: o.from, to: o.to });
  // `code` and `type` let the web app give each unit its colour (CATHEDRAL, ODA, every FARM, SUPPLY, PIGGERY).
  const units = pnls
    .map((u) => ({
      unitId: u.unitId,
      code: u.code,
      type: u.type,
      name: u.name,
      revenue: u.revenue,
      result: u.operatingResult,
    }))
    .sort((a, b) => dec(b.result).comparedTo(dec(a.result)));
  const [awaitingConfirmation, awaitingApproval] = await Promise.all([
    prisma.expense.count({ where: { status: 'SUBMITTED' } }),
    prisma.expense.count({ where: { status: 'PENDING_APPROVAL' } }),
  ]);
  const card: Record<string, unknown> = {
    revenueByUnit: units.map((u) => ({
      unitId: u.unitId,
      code: u.code,
      type: u.type,
      name: u.name,
      revenue: u.revenue,
    })),
    unitResults: units.map((u) => ({ unitId: u.unitId, name: u.name, result: u.result })),
    expensesAwaitingConfirmation: awaitingConfirmation,
    expensesAwaitingApproval: awaitingApproval,
  };
  if (o.role === Role.ADMIN) {
    const total = pnls.reduce((a, u) => a.plus(u.operatingResult), dec(0));
    const revenue = pnls.reduce((a, u) => a.plus(u.revenue), dec(0));
    const out = pnls.reduce((a, u) => a.plus(u.internalTransfersOutAtCost), dec(0));
    const into = pnls.reduce((a, u) => a.plus(u.internalTransfersInAtCost), dec(0));
    card.company = {
      revenue: toMoneyString(revenue),
      result: toMoneyString(total),
      transfersBalanced: out.equals(into),
    };
  }
  const attention: Attention[] = [];
  if (awaitingConfirmation > 0)
    attention.push({
      key: 'expensesToConfirm',
      label: 'Expense reports waiting for an amount',
      count: awaitingConfirmation,
      link: '/finance/expenses',
      severity: 'info',
    });
  if (o.role === Role.ADMIN && awaitingApproval > 0)
    attention.push({
      key: 'expensesToApprove',
      label: 'Expenses waiting for your approval',
      count: awaitingApproval,
      link: '/finance/expenses',
      severity: 'warning',
    });
  return { card, attention };
}

export async function payrollCard(prisma: PrismaService, o: { role: Role; today: BusinessDate }) {
  const weekStart = startOfBusinessWeek(o.today);
  const monthStart = `${o.today.slice(0, 7)}-01`;
  const [byStatus, next, advances, weekly, confirmed, costToDate, unpaid] = await Promise.all([
    prisma.payrollRun.groupBy({
      by: ['status'],
      _count: true,
      where: { status: { in: ['DRAFT', 'IN_REVIEW', 'APPROVED', 'PARTIALLY_PAID'] } },
    }),
    prisma.payrollRun.findMany({
      where: {
        status: { in: ['DRAFT', 'IN_REVIEW', 'APPROVED', 'PARTIALLY_PAID'] },
        payDate: { gte: bdToDate(o.today) },
      },
      orderBy: { payDate: 'asc' },
      take: 3,
      select: { id: true, number: true, frequency: true, payDate: true, status: true },
    }),
    prisma.advance.aggregate({
      where: { status: 'ACTIVE' },
      _sum: { balance: true },
      _count: true,
    }),
    prisma.employee.count({
      where: {
        status: 'ACTIVE',
        payFrequency: 'WEEKLY',
        rateBasis: { in: ['DAILY', 'HOURLY'] },
        startDate: { lte: bdToDate(addBusinessDays(weekStart, 6)) },
      },
    }),
    prisma.attendanceEntry.count({
      where: {
        periodStart: bdToDate(weekStart),
        confirmedAt: { not: null },
        employee: { payFrequency: 'WEEKLY' },
      },
    }),
    prisma.$queryRaw<{ v: string }[]>`
      SELECT COALESCE(SUM(pl.gross + pl."pensionEmployer" + pl.nsitf), 0)::text AS v
      FROM payroll_lines pl JOIN payroll_runs pr ON pr.id = pl."runId"
      WHERE pr.status IN ('APPROVED','PARTIALLY_PAID','PAID','LOCKED') AND pr."payDate" BETWEEN ${bdToDate(monthStart)} AND ${bdToDate(o.today)}`,
    prisma.payrollRun.count({ where: { status: 'APPROVED', payDate: { lte: bdToDate(o.today) } } }),
  ]);
  const count = (s: string) => byStatus.find((b) => b.status === s)?._count ?? 0;
  const missing = Math.max(0, weekly - confirmed);
  const card = {
    runsInProgress: {
      draft: count('DRAFT'),
      inReview: count('IN_REVIEW'),
      approved: count('APPROVED'),
      partlyPaid: count('PARTIALLY_PAID'),
    },
    nextPayDates: next.map((r) => ({
      id: r.id,
      number: r.number,
      frequency: r.frequency,
      payDate: dateToBd(r.payDate),
      status: r.status,
    })),
    costThisMonth: toMoneyString(dec(costToDate[0]?.v ?? '0')),
    advancesOutstanding: toMoneyString(dec((advances._sum.balance ?? 0).toString())),
    advancesRunning: advances._count,
    weeklyAttendanceMissing: missing,
  };
  const attention: Attention[] = [];
  if (o.role === Role.ADMIN && count('IN_REVIEW') > 0)
    attention.push({
      key: 'payrollToApprove',
      label: 'Payroll runs waiting for your approval',
      count: count('IN_REVIEW'),
      link: '/payroll',
      severity: 'warning',
    });
  if (unpaid > 0)
    attention.push({
      key: 'payrollUnpaid',
      label: 'Approved payroll runs whose pay date has come and are not paid',
      count: unpaid,
      link: '/payroll',
      severity: 'warning',
    });
  // From Thursday: the weekly pay run is two days away (docs/modules/payroll.md section 7).
  if (missing > 0 && businessWeekday(o.today) >= 4)
    attention.push({
      key: 'attendanceMissing',
      label: 'Weekly staff with no confirmed attendance this week',
      count: missing,
      link: '/payroll/attendance',
      severity: 'info',
    });
  return { card, attention };
}
