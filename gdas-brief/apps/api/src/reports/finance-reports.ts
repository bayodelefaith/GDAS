import { type BusinessDate, consolidate, dec, toMoneyString } from '@gdas/shared';
import { bdToDate } from '../common/business-date';
import type { FinanceFiguresService } from '../finance/finance-figures.service';
import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { Cell, ReportColumn, ReportResult } from './sales-reports';

/**
 * The finance, piggery and payroll reports (docs/modules/dashboards-reports §3). Admin and Operations Manager only, except the
 * consolidated P&L, the cash position and the payroll-to-revenue ratio, which are the Admin's. They use the same figures as the
 * Finance and Payroll screens, so a report and its screen never disagree.
 */
type Part = Pick<ReportResult, 'columns' | 'rows' | 'totals' | 'note'>;
interface Scope {
  from: BusinessDate;
  to: BusinessDate;
}

const text = (key: string, label: string): ReportColumn => ({ key, label, type: 'text' });
const cash = (key: string, label: string): ReportColumn => ({ key, label, type: 'money' });
const m = (v: Prisma.Decimal | string | number | null | undefined) =>
  toMoneyString(dec((v ?? 0).toString()));
const sum = (rows: Record<string, Cell>[], key: string) =>
  toMoneyString(rows.reduce((a, r) => a.plus(dec(String(r[key] ?? 0))), dec(0)));

export async function financeRevenueReport(
  figures: FinanceFiguresService,
  s: Scope,
): Promise<Part> {
  const [pnls, cashIn] = await Promise.all([figures.unitPnls(s), figures.cashCollected(s)]);
  const rows = pnls.map((u) => ({
    unit: u.name,
    revenue: u.revenue,
    cash: cashIn.byUnit[u.unitId] ?? '0.00',
  }));
  return {
    columns: [text('unit', 'Unit'), cash('revenue', 'Revenue'), cash('cash', 'Cash collected')],
    rows,
    totals: { unit: 'Total', revenue: sum(rows, 'revenue'), cash: cashIn.total },
    note: 'Revenue is external only. Stock moved between our own units is not revenue.',
  };
}

export async function unitPnlReport(figures: FinanceFiguresService, s: Scope): Promise<Part> {
  const pnls = await figures.unitPnls(s);
  const rows = pnls.map((u) => ({
    unit: u.name,
    revenue: u.revenue,
    cos: u.costOfSales,
    gross: u.grossProfit,
    exp: u.expensesTotal,
    pay: u.payrollCost,
    out: u.internalTransfersOutAtCost,
    result: u.operatingResult,
  }));
  return {
    columns: [
      text('unit', 'Unit'),
      cash('revenue', 'Revenue'),
      cash('cos', 'Cost of sales'),
      cash('gross', 'Gross profit'),
      cash('exp', 'Expenses'),
      cash('pay', 'Payroll'),
      cash('out', 'Moved out at cost'),
      cash('result', 'Result'),
    ],
    rows,
    totals: {
      unit: 'All units',
      revenue: sum(rows, 'revenue'),
      cos: sum(rows, 'cos'),
      gross: sum(rows, 'gross'),
      exp: sum(rows, 'exp'),
      pay: sum(rows, 'pay'),
      out: sum(rows, 'out'),
      result: sum(rows, 'result'),
    },
  };
}

export async function consolidatedPnlReport(
  figures: FinanceFiguresService,
  s: Scope,
): Promise<Part> {
  const c = consolidate(await figures.unitPnls(s));
  const rows: Record<string, Cell>[] = [
    { line: 'Revenue', amount: c.revenue },
    { line: 'Cost of sales', amount: c.costOfSales },
    { line: 'Gross profit', amount: c.grossProfit },
    ...c.expenses.map((e) => ({ line: `Expenses: ${e.category}`, amount: e.amount })),
    { line: 'Expenses (all)', amount: c.expensesTotal },
    { line: 'Payroll', amount: c.payrollCost },
    { line: 'Result', amount: c.operatingResult },
  ];
  return {
    columns: [text('line', 'Line'), cash('amount', 'Amount')],
    rows,
    note: c.reconciliation.ok
      ? 'Checks out: equals external revenue less external costs, and what moved between units balances.'
      : `Does not add up. Difference ${c.reconciliation.differenceFromResult}; transfers balanced: ${c.reconciliation.transfersBalanced}.`,
  };
}

export async function cashPositionReport(
  prisma: PrismaService,
  figures: FinanceFiguresService,
  s: Scope,
): Promise<Part> {
  const from = bdToDate(s.from);
  const to = bdToDate(s.to);
  const dayAfter = new Date(to.getTime() + 86_400_000);
  const [cashIn, vendor, source, payroll] = await Promise.all([
    figures.cashCollected(s),
    prisma.vendorPayment.aggregate({
      _sum: { amount: true },
      where: { paidAt: { gte: from, lte: to } },
    }),
    prisma.sourcePayment.aggregate({
      _sum: { amount: true },
      where: { paidAt: { gte: from, lte: to } },
    }),
    prisma.payrollPayment.aggregate({
      _sum: { amount: true },
      where: { paidAt: { gte: from, lt: dayAfter } },
    }),
  ]);
  const out = dec((vendor._sum.amount ?? 0).toString())
    .plus((source._sum.amount ?? 0).toString())
    .plus((payroll._sum.amount ?? 0).toString());
  return {
    columns: [text('line', 'Line'), cash('amount', 'Amount')],
    rows: [
      { line: 'Cash in: collected from sales and customers', amount: cashIn.total },
      { line: 'Cash out: vendor payments', amount: m(vendor._sum.amount) },
      { line: 'Cash out: payments to produce sources', amount: m(source._sum.amount) },
      { line: 'Cash out: payroll payments', amount: m(payroll._sum.amount) },
      { line: 'Net', amount: toMoneyString(dec(cashIn.total).minus(out)) },
    ],
    note: 'Recorded payments only. There is no bank reconciliation in version 1.',
  };
}

export async function expensesReport(prisma: PrismaService, s: Scope): Promise<Part> {
  const rows = await prisma.$queryRaw<
    { unit: string; category: string; n: number; amount: string }[]
  >(Prisma.sql`
    SELECT u.name AS unit, c.name AS category, COUNT(*)::int AS n, SUM(e.amount)::text AS amount
    FROM expenses e JOIN units u ON u.id = e."unitId" JOIN expense_categories c ON c.id = e."categoryId"
    WHERE e.status = 'APPROVED' AND e.amount IS NOT NULL AND e.date BETWEEN ${bdToDate(s.from)} AND ${bdToDate(s.to)}
    GROUP BY 1, 2 ORDER BY 1, 4 DESC`);
  const out = rows.map((r) => ({
    unit: r.unit,
    category: r.category,
    count: r.n,
    amount: m(r.amount),
  }));
  return {
    columns: [
      text('unit', 'Unit'),
      text('category', 'Category'),
      { key: 'count', label: 'Expenses', type: 'int' },
      cash('amount', 'Amount'),
    ],
    rows: out,
    totals: { unit: 'Total', amount: sum(out, 'amount') },
    note: 'Approved expenses only.',
  };
}

export async function piggerySummaryReport(
  prisma: PrismaService,
  figures: FinanceFiguresService,
  s: Scope,
): Promise<Part> {
  const unit = await prisma.unit.findFirst({ where: { type: 'PIGGERY' } });
  const [pnls, sales] = await Promise.all([
    figures.unitPnls(s),
    prisma.pigSale.aggregate({
      where: { status: { not: 'VOIDED' }, date: { gte: bdToDate(s.from), lte: bdToDate(s.to) } },
      _sum: { pigsCount: true, amount: true },
      _count: true,
    }),
  ]);
  const p = pnls.find((x) => x.unitId === unit?.id);
  return {
    columns: [text('line', 'Line'), text('value', 'Value')],
    rows: [
      { line: 'Pig sales', value: String(sales._count) },
      { line: 'Pigs sold', value: String(sales._sum.pigsCount ?? 0) },
      { line: 'Revenue', value: p?.revenue ?? '0.00' },
      { line: 'Expenses (including feed and drugs issued)', value: p?.expensesTotal ?? '0.00' },
      { line: 'Payroll', value: p?.payrollCost ?? '0.00' },
      { line: 'Result', value: p?.operatingResult ?? '0.00' },
    ],
  };
}

// ------------------------------------------------------------------------------------------------ payroll

const PAID = Prisma.sql`pr.status IN ('APPROVED','PARTIALLY_PAID','PAID','LOCKED')`;

export async function payrollSummaryReport(prisma: PrismaService, s: Scope): Promise<Part> {
  const rows = await prisma.$queryRaw<Record<string, string>[]>(Prisma.sql`
    SELECT e."fullName" AS name, u.name AS unit, SUM(pl.gross)::text AS gross, SUM(pl.paye)::text AS paye,
      SUM(pl."pensionEmployee")::text AS pension, SUM(pl."netPay")::text AS net
    FROM payroll_lines pl JOIN payroll_runs pr ON pr.id = pl."runId"
    JOIN employees e ON e.id = pl."employeeId" JOIN units u ON u.id = pl."unitId"
    WHERE ${PAID} AND pr."payDate" BETWEEN ${bdToDate(s.from)} AND ${bdToDate(s.to)}
    GROUP BY 1, 2 ORDER BY 2, 1`);
  const out = rows.map((r) => ({
    name: r.name!,
    unit: r.unit!,
    gross: m(r.gross),
    paye: m(r.paye),
    pension: m(r.pension),
    net: m(r.net),
  }));
  return {
    columns: [
      text('name', 'Employee'),
      text('unit', 'Unit'),
      cash('gross', 'Gross pay'),
      cash('paye', 'PAYE'),
      cash('pension', 'Pension (employee)'),
      cash('net', 'Net pay'),
    ],
    rows: out,
    totals: {
      name: 'Total',
      gross: sum(out, 'gross'),
      paye: sum(out, 'paye'),
      pension: sum(out, 'pension'),
      net: sum(out, 'net'),
    },
  };
}

export async function payrollCostByUnitReport(prisma: PrismaService, s: Scope): Promise<Part> {
  const rows = await prisma.$queryRaw<Record<string, string>[]>(Prisma.sql`
    SELECT u.name AS unit, SUM(pl.gross)::text AS gross, SUM(pl."pensionEmployer")::text AS pe, SUM(pl.nsitf)::text AS nsitf,
      SUM(pl.gross + pl."pensionEmployer" + pl.nsitf)::text AS cost
    FROM payroll_lines pl JOIN payroll_runs pr ON pr.id = pl."runId" JOIN units u ON u.id = pl."unitId"
    WHERE ${PAID} AND pr."payDate" BETWEEN ${bdToDate(s.from)} AND ${bdToDate(s.to)}
    GROUP BY 1 ORDER BY 1`);
  const out = rows.map((r) => ({
    unit: r.unit!,
    gross: m(r.gross),
    pe: m(r.pe),
    nsitf: m(r.nsitf),
    cost: m(r.cost),
  }));
  return {
    columns: [
      text('unit', 'Unit'),
      cash('gross', 'Gross pay'),
      cash('pe', 'Employer pension'),
      cash('nsitf', 'NSITF'),
      cash('cost', 'Cost to GDAS'),
    ],
    rows: out,
    totals: {
      unit: 'Total',
      gross: sum(out, 'gross'),
      pe: sum(out, 'pe'),
      nsitf: sum(out, 'nsitf'),
      cost: sum(out, 'cost'),
    },
  };
}

export async function payrollRemittanceReport(prisma: PrismaService, s: Scope): Promise<Part> {
  const r =
    (
      await prisma.$queryRaw<Record<string, string>[]>(Prisma.sql`
      SELECT COALESCE(SUM(pl.paye),0)::text AS paye, COALESCE(SUM(pl."pensionEmployee"),0)::text AS pe,
        COALESCE(SUM(pl."pensionEmployer"),0)::text AS pr, COALESCE(SUM(pl.nhf),0)::text AS nhf, COALESCE(SUM(pl.nsitf),0)::text AS nsitf
      FROM payroll_lines pl JOIN payroll_runs pr ON pr.id = pl."runId"
      WHERE ${PAID} AND pr."payDate" BETWEEN ${bdToDate(s.from)} AND ${bdToDate(s.to)}`)
    )[0] ?? {};
  return {
    columns: [text('what', 'What'), cash('amount', 'Amount')],
    rows: [
      { what: 'PAYE (income tax)', amount: m(r.paye) },
      { what: 'Pension, taken from pay', amount: m(r.pe) },
      { what: 'Pension, paid by GDAS', amount: m(r.pr) },
      { what: 'NHF', amount: m(r.nhf) },
      { what: 'NSITF', amount: m(r.nsitf) },
    ],
    note: 'Monthly and weekly runs together.',
  };
}

export async function payrollAdvancesReport(prisma: PrismaService): Promise<Part> {
  const rows = await prisma.advance.findMany({
    where: { status: { in: ['PENDING', 'ACTIVE'] } },
    include: { employee: { select: { fullName: true } } },
    orderBy: { createdAt: 'asc' },
  });
  const out = rows.map((a) => ({
    number: a.number,
    name: a.employee.fullName,
    status: a.status,
    amount: m(a.amount),
    balance: m(a.balance),
  }));
  return {
    columns: [
      text('number', 'Advance'),
      text('name', 'Employee'),
      text('status', 'State'),
      cash('amount', 'Amount'),
      cash('balance', 'Still owed'),
    ],
    rows: out,
    totals: { number: 'Total', balance: sum(out, 'balance') },
  };
}

export async function payrollYtdReport(prisma: PrismaService, s: Scope): Promise<Part> {
  const year = s.to.slice(0, 4);
  const rows = await prisma.$queryRaw<Record<string, string>[]>(Prisma.sql`
    SELECT e."fullName" AS name, SUM(pl.gross)::text AS gross, SUM(pl.paye)::text AS paye, SUM(pl."pensionEmployee")::text AS pension
    FROM payroll_lines pl JOIN payroll_runs pr ON pr.id = pl."runId" JOIN employees e ON e.id = pl."employeeId"
    WHERE ${PAID} AND pr."payDate" BETWEEN ${bdToDate(`${year}-01-01`)} AND ${bdToDate(s.to)}
    GROUP BY 1 ORDER BY 1`);
  const out = rows.map((r) => ({
    name: r.name!,
    gross: m(r.gross),
    paye: m(r.paye),
    pension: m(r.pension),
  }));
  return {
    columns: [
      text('name', 'Employee'),
      cash('gross', 'Gross pay'),
      cash('paye', 'PAYE'),
      cash('pension', 'Pension (employee)'),
    ],
    rows: out,
    totals: {
      name: 'Total',
      gross: sum(out, 'gross'),
      paye: sum(out, 'paye'),
      pension: sum(out, 'pension'),
    },
    note: `From 1 January ${year} to ${s.to}.`,
  };
}

export async function payrollOvertimeReport(prisma: PrismaService, s: Scope): Promise<Part> {
  const rows = await prisma.$queryRaw<Record<string, string>[]>(Prisma.sql`
    SELECT e."fullName" AS name, u.name AS unit, SUM(pl.overtime)::text AS overtime
    FROM payroll_lines pl JOIN payroll_runs pr ON pr.id = pl."runId" JOIN employees e ON e.id = pl."employeeId" JOIN units u ON u.id = pl."unitId"
    WHERE ${PAID} AND pl.overtime > 0 AND pr."payDate" BETWEEN ${bdToDate(s.from)} AND ${bdToDate(s.to)}
    GROUP BY 1, 2 ORDER BY 3 DESC`);
  const out = rows.map((r) => ({ name: r.name!, unit: r.unit!, overtime: m(r.overtime) }));
  return {
    columns: [text('name', 'Employee'), text('unit', 'Unit'), cash('overtime', 'Overtime pay')],
    rows: out,
    totals: { name: 'Total', overtime: sum(out, 'overtime') },
  };
}

export async function payrollRevenueRatioReport(
  figures: FinanceFiguresService,
  s: Scope,
): Promise<Part> {
  const pnls = await figures.unitPnls(s);
  const rows = pnls.map((u) => ({
    unit: u.name,
    revenue: u.revenue,
    payroll: u.payrollCost,
    ratio: dec(u.revenue).isZero() ? null : dec(u.payrollCost).div(u.revenue).times(100).toFixed(1),
  }));
  return {
    columns: [
      text('unit', 'Unit'),
      cash('revenue', 'Revenue'),
      cash('payroll', 'Payroll cost'),
      { key: 'ratio', label: 'Payroll as % of revenue', type: 'percent' },
    ],
    rows,
  };
}
