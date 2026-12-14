import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import ExcelJS from 'exceljs';
import {
  addBusinessDays,
  BUSINESS_TZ,
  businessDate,
  businessWeekday,
  dec,
  ErrorCode,
  Role,
  toMoneyString,
  type ReportKey,
  type ReportQuery,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { PrismaService } from '../prisma/prisma.service';
import { CycleCostService } from '../farms/cycle-cost.service';
import { FinanceFiguresService } from '../finance/finance-figures.service';
import { ReceivablesService } from '../receivables/receivables.service';
import { PdfService } from '../pdf/pdf.service';
import { jobDefinition } from '../jobs/job-definitions';
import {
  conversionReport,
  outcomesReport,
  problemsReport,
  productsReport,
  reviewReport,
} from './advisory-reports';
import {
  cycleSummaryReport,
  germinationReport,
  harvestDestinationsReport,
  harvestReconciliationReport,
  tasksReport,
  waterReport,
  treatmentsReport,
  yieldReport,
} from './farm-reports';
import {
  cashPositionReport,
  consolidatedPnlReport,
  expensesReport,
  financeRevenueReport,
  payrollAdvancesReport,
  payrollCostByUnitReport,
  payrollOvertimeReport,
  payrollRemittanceReport,
  payrollRevenueRatioReport,
  payrollSummaryReport,
  payrollYtdReport,
  piggerySummaryReport,
  unitPnlReport,
} from './finance-reports';
import {
  deliveriesReport,
  orderProfitReport,
  wasteReport,
  weeklyTrackerReport,
} from './supply-reports';
import {
  discountsVoidsReturns,
  profitBy,
  salesBy,
  topCustomers,
  topProducts,
  productWeekly,
  type Cell,
  type ReportColumn,
  type ReportResult,
  type SalesScope,
} from './sales-reports';

const MANAGERS: readonly Role[] = [Role.ADMIN, Role.OPS_MANAGER];
const ADMIN_ONLY: readonly Role[] = [Role.ADMIN];
const FARMERS: readonly Role[] = [Role.ADMIN, Role.OPS_MANAGER, Role.FARM_MANAGER];
const SUPPLIERS: readonly Role[] = [Role.ADMIN, Role.OPS_MANAGER, Role.SUPPLY_OFFICER];
const SELLERS: readonly Role[] = [
  Role.ADMIN,
  Role.OPS_MANAGER,
  Role.SALES_MANAGER,
  Role.STORE_ATTENDANT,
];
/** D42: the managers' store reports (profit, voids, cash differences, advisory outcomes), for their own stores. */
const STORE_LEADS: readonly Role[] = [Role.ADMIN, Role.OPS_MANAGER, Role.SALES_MANAGER];
const MAX_DAYS = 366;

interface ReportDef {
  key: ReportKey;
  title: string;
  module:
    'Sales' | 'Receivables' | 'Advisory' | 'Farms' | 'Supply' | 'Finance' | 'Piggery' | 'Payroll';
  roles: readonly Role[];
  /** Which filters the screen should offer. */
  filters: ('period' | 'store' | 'cashier' | 'customer' | 'groupBy' | 'limit')[];
  groups?: readonly string[];
  defaultGroup?: string;
}

/** The reports that exist, and who may run each (docs/modules/dashboards-reports §3). Attendants see their own store only. */
const CATALOGUE: readonly ReportDef[] = [
  {
    key: 'finance.revenue',
    title: 'Revenue and cash collected by unit',
    module: 'Finance',
    roles: MANAGERS,
    filters: ['period'],
  },
  {
    key: 'finance.unit-pnl',
    title: 'Profit and loss by unit',
    module: 'Finance',
    roles: MANAGERS,
    filters: ['period'],
  },
  {
    key: 'finance.consolidated-pnl',
    title: 'Profit and loss, all units together',
    module: 'Finance',
    roles: ADMIN_ONLY,
    filters: ['period'],
  },
  {
    key: 'finance.cash-position',
    title: 'Cash position',
    module: 'Finance',
    roles: ADMIN_ONLY,
    filters: ['period'],
  },
  {
    key: 'finance.expenses',
    title: 'Expenses by unit and category',
    module: 'Finance',
    roles: MANAGERS,
    filters: ['period'],
  },
  {
    key: 'piggery.summary',
    title: 'Piggery summary',
    module: 'Piggery',
    roles: MANAGERS,
    filters: ['period'],
  },
  {
    key: 'payroll.summary',
    title: 'Payroll summary by employee',
    module: 'Payroll',
    roles: MANAGERS,
    filters: ['period'],
  },
  {
    key: 'payroll.cost-by-unit',
    title: 'Payroll cost by unit',
    module: 'Payroll',
    roles: MANAGERS,
    filters: ['period'],
  },
  {
    key: 'payroll.remittance',
    title: 'Tax and pension to remit',
    module: 'Payroll',
    roles: MANAGERS,
    filters: ['period'],
  },
  {
    key: 'payroll.advances',
    title: 'Advances outstanding',
    module: 'Payroll',
    roles: MANAGERS,
    filters: [],
  },
  {
    key: 'payroll.ytd',
    title: 'Pay year to date by employee',
    module: 'Payroll',
    roles: MANAGERS,
    filters: ['period'],
  },
  {
    key: 'payroll.overtime',
    title: 'Overtime pay',
    module: 'Payroll',
    roles: MANAGERS,
    filters: ['period'],
  },
  {
    key: 'payroll.revenue-ratio',
    title: 'Payroll as a share of revenue',
    module: 'Payroll',
    roles: ADMIN_ONLY,
    filters: ['period'],
  },
  {
    key: 'sales.daily',
    title: 'Sales by day, store, cashier, payment method or category',
    module: 'Sales',
    roles: SELLERS,
    filters: ['period', 'store', 'cashier', 'groupBy'],
    groups: ['day', 'week', 'store', 'cashier', 'method', 'category'],
    defaultGroup: 'day',
  },
  {
    key: 'sales.weekly',
    title: 'Sales by week',
    module: 'Sales',
    roles: SELLERS,
    filters: ['period', 'store', 'cashier'],
  },
  {
    key: 'sales.top-products',
    title: 'Top products',
    module: 'Sales',
    roles: SELLERS,
    filters: ['period', 'store', 'limit'],
  },
  {
    key: 'sales.product-weekly',
    title: 'Product sales by week, with stock left',
    module: 'Sales',
    roles: SELLERS,
    filters: ['period', 'store'],
  },
  {
    key: 'sales.top-customers',
    title: 'Top customers',
    module: 'Sales',
    roles: SELLERS,
    filters: ['period', 'store', 'limit'],
  },
  {
    key: 'sales.profit',
    title: 'Profit and margin',
    module: 'Sales',
    roles: STORE_LEADS,
    filters: ['period', 'store', 'cashier', 'groupBy'],
    groups: ['product', 'category', 'store', 'cashier'],
    defaultGroup: 'product',
  },
  {
    key: 'sales.discounts-voids-returns',
    title: 'Discounts, voids and returns',
    module: 'Sales',
    roles: STORE_LEADS,
    filters: ['period', 'store', 'cashier'],
  },
  {
    key: 'sales.cash-reconciliation',
    title: 'Cash reconciliation by shift',
    module: 'Sales',
    roles: SELLERS,
    filters: ['period', 'store', 'cashier'],
  },
  {
    key: 'sales.referrals',
    title: 'Customers sent elsewhere',
    module: 'Sales',
    roles: SELLERS,
    filters: ['period', 'store'],
  },
  {
    key: 'sales.cash-variance-by-cashier',
    title: 'Till differences by cashier',
    module: 'Sales',
    roles: STORE_LEADS,
    filters: ['period', 'store'],
  },
  {
    key: 'receivables.aging',
    title: 'Receivables aging',
    module: 'Receivables',
    roles: MANAGERS,
    filters: ['customer'],
  },
  {
    key: 'receivables.statement',
    title: 'Customer statement',
    module: 'Receivables',
    roles: MANAGERS,
    filters: ['period', 'customer'],
  },
  {
    key: 'advisory.problems',
    title: 'Problems advisors dealt with, and which are rising',
    module: 'Advisory',
    roles: SELLERS,
    filters: ['period', 'store', 'limit'],
  },
  {
    key: 'advisory.products',
    title: 'Products prescribed, and how much was bought',
    module: 'Advisory',
    roles: SELLERS,
    filters: ['period', 'store', 'limit'],
  },
  {
    key: 'advisory.conversion',
    title: 'Prescriptions that led to a sale',
    module: 'Advisory',
    roles: SELLERS,
    filters: ['period', 'store'],
  },
  {
    key: 'advisory.outcomes',
    title: 'How each protocol worked out',
    module: 'Advisory',
    roles: STORE_LEADS,
    filters: ['period', 'store', 'limit'],
  },
  {
    key: 'advisory.review',
    title: 'Protocols overdue for review',
    module: 'Advisory',
    roles: STORE_LEADS,
    filters: [],
  },
  {
    key: 'farm.cycle-summary',
    title: 'Crop cycles and what they have yielded',
    module: 'Farms',
    roles: FARMERS,
    filters: ['period', 'store'],
  },
  {
    key: 'farm.yield',
    title: 'Yield by crop',
    module: 'Farms',
    roles: FARMERS,
    filters: ['period', 'store'],
  },
  {
    key: 'farm.treatments',
    title: 'Treatments done',
    module: 'Farms',
    roles: FARMERS,
    filters: ['period', 'store'],
  },
  {
    key: 'farm.harvest-destinations',
    title: 'Where the harvests went',
    module: 'Farms',
    roles: FARMERS,
    filters: ['period', 'store'],
  },
  {
    key: 'farm.harvest-reconciliation',
    title: 'Harvest to sale, by crop cycle',
    module: 'Farms',
    roles: FARMERS,
    filters: ['period', 'store'],
  },
  {
    key: 'farm.germination',
    title: 'Nursery germination',
    module: 'Farms',
    roles: FARMERS,
    filters: ['period', 'store'],
  },
  {
    key: 'farm.tasks',
    title: 'Open and late farm tasks',
    module: 'Farms',
    roles: FARMERS,
    filters: ['period', 'store'],
  },
  {
    key: 'farm.water',
    title: 'Water pumped',
    module: 'Farms',
    roles: FARMERS,
    filters: ['period', 'store', 'groupBy'],
    groups: ['day', 'week', 'month', 'farm'],
    defaultGroup: 'day',
  },
  {
    key: 'farm.cycle-money',
    title: 'Crop cycle cost, income and profit',
    module: 'Farms',
    roles: MANAGERS,
    filters: ['period', 'store', 'limit'],
  },
  {
    key: 'supply.weekly-tracker',
    title: 'The weekly supply sheet',
    module: 'Supply',
    roles: SUPPLIERS,
    filters: ['period'],
  },
  {
    key: 'supply.waste',
    title: 'Supply waste by stage',
    module: 'Supply',
    roles: SUPPLIERS,
    filters: ['period'],
  },
  {
    key: 'supply.deliveries',
    title: 'Deliveries on time and late',
    module: 'Supply',
    roles: SUPPLIERS,
    filters: ['period'],
  },
  {
    key: 'supply.order-profit',
    title: 'Cost, revenue and profit by supply order',
    module: 'Supply',
    roles: MANAGERS,
    filters: ['period'],
  },
];

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly receivables: ReceivablesService,
    private readonly cycleCost: CycleCostService,
    private readonly figures: FinanceFiguresService,
    private readonly moduleRef: ModuleRef,
  ) {}

  catalogue(user: AuthUser) {
    return {
      items: CATALOGUE.filter((d) => d.roles.includes(user.role)).map((d) => ({
        key: d.key,
        title: d.title,
        module: d.module,
        filters: d.filters,
        groups: d.groups ?? null,
        defaultGroup: d.defaultGroup ?? null,
      })),
    };
  }

  /**
   * What the reports page shows beside the catalogue: the person's own recent exports (from the audit log, which records
   * every one), and for the Admin when the weekly summary goes out next. The schedule is the job's, not a copy of it.
   */
  async home(user: AuthUser) {
    const titles = new Map<string, string>(CATALOGUE.map((d) => [d.key, d.title]));
    const rows = await this.prisma.auditLog.findMany({
      where: { actorId: user.id, action: 'REPORT_EXPORTED', entityType: 'Report' },
      orderBy: { at: 'desc' },
      take: 5,
      select: { id: true, at: true, entityId: true, after: true },
    });
    const recentExports = rows.map((r) => {
      const after = (r.after ?? {}) as {
        format?: string;
        from?: string | null;
        to?: string | null;
      };
      return {
        id: r.id,
        key: r.entityId,
        title: (r.entityId && titles.get(r.entityId)) ?? 'Report',
        format: after.format === 'pdf' ? 'PDF' : 'Excel',
        from: after.from ?? null,
        to: after.to ?? null,
        at: r.at.toISOString(),
      };
    });
    let weeklySummary = null;
    const job = jobDefinition('reports-weekly-summary');
    if (user.role === Role.ADMIN && job) {
      const [minute, hour, , , dow] = job.pattern.split(' ').map(Number) as number[];
      const now = new Date();
      const today = businessDate(now);
      const clock = new Intl.DateTimeFormat('en-GB', {
        timeZone: BUSINESS_TZ,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(now);
      const at = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
      // cron counts Sunday as 0; business weekdays count it as 7
      const day = dow === 0 ? 7 : dow!;
      let next = today;
      for (let i = 0; i <= 7; i += 1) {
        const d = addBusinessDays(today, i);
        if (businessWeekday(d) === day && (i > 0 || clock < at)) {
          next = d;
          break;
        }
      }
      const last = await this.prisma.weeklySummaryRun.findFirst({
        where: { sentAt: { not: null } },
        orderBy: { sentAt: 'desc' },
        select: { sentAt: true },
      });
      weeklySummary = { when: job.when, at, next, lastSentAt: last?.sentAt ?? null };
    }
    return { recentExports, weeklySummary };
  }

  private def(user: AuthUser, key: string): ReportDef {
    const d = CATALOGUE.find((x) => x.key === key);
    if (!d) throw new AppError(ErrorCode.NOT_FOUND, 'There is no such report.');
    // A report you may not run is "not found", like a document you may not open.
    if (!d.roles.includes(user.role))
      throw new AppError(ErrorCode.NOT_FOUND, 'There is no such report.');
    return d;
  }

  /** The stores this person may look at, narrowed by the store filter. `null` is every store. */
  private locations(user: AuthUser, locationId?: string): string[] | null {
    const scope = locationScope(user);
    if (locationId) {
      if (scope && !scope.includes(locationId))
        throw new AppError(ErrorCode.FORBIDDEN, 'You can only look at your own store.');
      return [locationId];
    }
    return scope;
  }

  private period(q: ReportQuery): { from: string; to: string } {
    const to = q.to ?? businessDate();
    const from = q.from ?? addBusinessDays(to, -29);
    if (from > to)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'The start date is after the end date.');
    const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
    if (days > MAX_DAYS)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        `Choose a period of at most ${MAX_DAYS} days.`,
      );
    return { from, to };
  }

  async run(user: AuthUser, key: string, q: ReportQuery): Promise<ReportResult> {
    const d = this.def(user, key);
    const group = q.groupBy ?? d.defaultGroup;
    if (q.groupBy && d.groups && !d.groups.includes(q.groupBy)) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        `This report cannot be grouped by ${q.groupBy}.`,
      );
    }
    const base = { key: d.key, title: d.title };

    if (d.key === 'receivables.aging') return { ...base, ...(await this.aging(q)) };
    if (d.key === 'receivables.statement') return { ...base, ...(await this.statement(q)) };

    if (d.key === 'advisory.review') return { ...base, ...(await reviewReport(this.prisma)) };

    const { from, to } = this.period(q);
    const scope: SalesScope = {
      from,
      to,
      locationIds: this.locations(user, q.locationId),
      cashierId: q.cashierId,
      customerId: q.customerId,
    };
    const out = { ...base, from, to };

    switch (d.key) {
      case 'finance.revenue':
        return { ...out, ...(await financeRevenueReport(this.figures, { from, to })) };
      case 'finance.unit-pnl':
        return { ...out, ...(await unitPnlReport(this.figures, { from, to })) };
      case 'finance.consolidated-pnl':
        return { ...out, ...(await consolidatedPnlReport(this.figures, { from, to })) };
      case 'finance.cash-position':
        return { ...out, ...(await cashPositionReport(this.prisma, this.figures, { from, to })) };
      case 'finance.expenses':
        return { ...out, ...(await expensesReport(this.prisma, { from, to })) };
      case 'piggery.summary':
        return { ...out, ...(await piggerySummaryReport(this.prisma, this.figures, { from, to })) };
      case 'payroll.summary':
        return { ...out, ...(await payrollSummaryReport(this.prisma, { from, to })) };
      case 'payroll.cost-by-unit':
        return { ...out, ...(await payrollCostByUnitReport(this.prisma, { from, to })) };
      case 'payroll.remittance':
        return { ...out, ...(await payrollRemittanceReport(this.prisma, { from, to })) };
      case 'payroll.advances':
        return { ...out, ...(await payrollAdvancesReport(this.prisma)) };
      case 'payroll.ytd':
        return { ...out, ...(await payrollYtdReport(this.prisma, { from, to })) };
      case 'payroll.overtime':
        return { ...out, ...(await payrollOvertimeReport(this.prisma, { from, to })) };
      case 'payroll.revenue-ratio':
        return { ...out, ...(await payrollRevenueRatioReport(this.figures, { from, to })) };
      case 'sales.daily':
        return { ...out, ...(await salesBy(this.prisma, group as 'day', scope)) };
      case 'sales.weekly':
        return { ...out, ...(await salesBy(this.prisma, 'week', scope)) };
      case 'sales.top-products':
        return { ...out, ...(await topProducts(this.prisma, scope, q.limit)) };
      case 'sales.product-weekly':
        return { ...out, ...(await productWeekly(this.prisma, scope)) };
      case 'sales.top-customers':
        return { ...out, ...(await topCustomers(this.prisma, scope, q.limit)) };
      case 'sales.profit':
        return { ...out, ...(await profitBy(this.prisma, group as 'product', scope)) };
      case 'sales.discounts-voids-returns':
        return { ...out, ...(await discountsVoidsReturns(this.prisma, scope)) };
      case 'sales.cash-reconciliation':
        return { ...out, ...(await this.cash(user, scope)) };
      case 'sales.referrals':
        return { ...out, ...(await this.referralsReport(scope)) };
      case 'sales.cash-variance-by-cashier':
        return { ...out, ...(await this.cashByCashier(scope)) };
      case 'advisory.problems':
        return { ...out, ...(await problemsReport(this.prisma, scope, q.limit)) };
      case 'advisory.products':
        return { ...out, ...(await productsReport(this.prisma, scope, q.limit)) };
      case 'advisory.conversion':
        return { ...out, ...(await conversionReport(this.prisma, scope)) };
      case 'advisory.outcomes':
        return { ...out, ...(await outcomesReport(this.prisma, scope, q.limit)) };
      case 'farm.cycle-summary':
      case 'farm.yield':
      case 'farm.treatments':
      case 'farm.harvest-destinations':
      case 'farm.harvest-reconciliation':
      case 'farm.germination':
      case 'farm.tasks':
      case 'farm.water':
      case 'farm.cycle-money': {
        const fs = { from, to, locationIds: scope.locationIds };
        if (d.key === 'farm.water')
          return { ...out, ...(await waterReport(this.prisma, fs, group)) };
        if (d.key === 'farm.cycle-money')
          return { ...out, ...(await this.cycleMoney(user, fs, q.limit)) };
        const run = {
          'farm.cycle-summary': cycleSummaryReport,
          'farm.yield': yieldReport,
          'farm.treatments': treatmentsReport,
          'farm.harvest-destinations': harvestDestinationsReport,
          'farm.harvest-reconciliation': harvestReconciliationReport,
          'farm.germination': germinationReport,
          'farm.tasks': tasksReport,
        }[d.key];
        return { ...out, ...(await run(this.prisma, fs)) };
      }
      case 'supply.weekly-tracker':
      case 'supply.waste':
      case 'supply.deliveries':
      case 'supply.order-profit': {
        const ss = { from, to, money: MANAGERS.includes(user.role) };
        const run = {
          'supply.weekly-tracker': weeklyTrackerReport,
          'supply.waste': wasteReport,
          'supply.deliveries': deliveriesReport,
          'supply.order-profit': orderProfitReport,
        }[d.key];
        return { ...out, ...(await run(this.prisma, ss)) };
      }
      default:
        throw new AppError(ErrorCode.NOT_FOUND, 'There is no such report.');
    }
  }

  /** What each crop cycle going in the period cost and earned. Admin and Operations Manager only; the role list guards it. */
  private async cycleMoney(
    user: AuthUser,
    s: { from: string; to: string; locationIds: string[] | null },
    limit: number,
  ): Promise<Pick<ReportResult, 'columns' | 'rows' | 'totals'>> {
    const cycles = await this.prisma.cropCycle.findMany({
      where: {
        farm: s.locationIds ? { locationId: { in: s.locationIds } } : {},
        startDate: { lte: new Date(`${s.to}T00:00:00Z`) },
        OR: [{ closedAt: null }, { closedAt: { gte: new Date(`${s.from}T00:00:00Z`) } }],
      },
      include: {
        crop: { select: { name: true } },
        farm: { select: { name: true } },
        plot: { select: { code: true } },
      },
      orderBy: [{ startDate: 'desc' }, { number: 'asc' }],
      take: limit,
    });
    const rows: Record<string, string | null>[] = [];
    for (const c of cycles) {
      const m = await this.cycleCost.money(c.id, user);
      rows.push({
        cycle: c.number,
        farm: c.farm.name,
        plot: c.plot.code,
        crop: c.crop.name,
        status: c.status,
        cost: m.result.cost,
        income: m.result.income,
        profit: m.result.profit,
        costPerKg: m.productionCostPerKg?.unitCost ?? null,
        profitPerHectare: m.result.profitPerHectare,
      });
    }
    const sum = (k: 'cost' | 'income' | 'profit') =>
      toMoneyString(rows.reduce((a, r) => a + Number(r[k]), 0).toFixed(2));
    return {
      columns: [
        { key: 'cycle', label: 'Crop cycle', type: 'text' },
        { key: 'farm', label: 'Farm', type: 'text' },
        { key: 'plot', label: 'Plot', type: 'text' },
        { key: 'crop', label: 'Crop', type: 'text' },
        { key: 'status', label: 'Stage', type: 'text' },
        { key: 'cost', label: 'Cost so far', type: 'money' },
        { key: 'income', label: 'Income', type: 'money' },
        { key: 'profit', label: 'Profit', type: 'money' },
        { key: 'costPerKg', label: 'Production cost per kg', type: 'money' },
        { key: 'profitPerHectare', label: 'Profit per hectare', type: 'money' },
      ],
      rows,
      totals: { cycle: 'Total', cost: sum('cost'), income: sum('income'), profit: sum('profit') },
    };
  }

  // ------------------------------------------------------------------ the reports that are not plain sales queries

  /** Shifts with what was expected, what was counted and the difference. An attendant sees only their own shifts. */
  private async cash(
    user: AuthUser,
    s: SalesScope,
  ): Promise<Pick<ReportResult, 'columns' | 'rows' | 'totals'>> {
    const own = user.role === Role.STORE_ATTENDANT;
    const shifts = await this.prisma.shift.findMany({
      where: {
        businessDate: { gte: new Date(`${s.from}T00:00:00Z`), lte: new Date(`${s.to}T00:00:00Z`) },
        ...(s.locationIds ? { locationId: { in: s.locationIds } } : {}),
        ...(own ? { userId: user.id } : s.cashierId ? { userId: s.cashierId } : {}),
      },
      orderBy: [{ businessDate: 'asc' }, { openedAt: 'asc' }],
    });
    const [users, locations] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: [...new Set(shifts.map((x) => x.userId))] } },
        select: { id: true, name: true },
      }),
      this.prisma.location.findMany({
        where: { id: { in: [...new Set(shifts.map((x) => x.locationId))] } },
        select: { id: true, name: true },
      }),
    ]);
    const uName = new Map(users.map((u) => [u.id, u.name]));
    const lName = new Map(locations.map((l) => [l.id, l.name]));
    const money = (v: unknown): string | null =>
      v === null || v === undefined ? null : toMoneyString(String(v));

    const rows = shifts.map((x) => {
      const sm = (x.summary ?? {}) as Record<string, string>;
      return {
        date: dateToBd(x.businessDate),
        store: lName.get(x.locationId) ?? x.locationId,
        cashier: uName.get(x.userId) ?? x.userId,
        status: x.status,
        openingFloat: money(x.openingFloat),
        cashSales: money(sm.cashSales),
        cashCustomerPayments: money(sm.cashCustomerPayments),
        cashRefunds: money(sm.cashRefunds),
        expectedCash: money(x.expectedCash),
        countedCash: money(x.countedCash),
        variance: money(x.variance),
        note: x.varianceNote,
      };
    });
    const variance = rows.reduce((a, r) => (r.variance ? a.plus(r.variance) : a), dec(0));
    return {
      columns: [
        { key: 'date', label: 'Date', type: 'date' },
        { key: 'store', label: 'Store', type: 'text' },
        { key: 'cashier', label: 'Cashier', type: 'text' },
        { key: 'status', label: 'Status', type: 'text' },
        { key: 'openingFloat', label: 'Opening float', type: 'money' },
        { key: 'cashSales', label: 'Cash sales', type: 'money' },
        { key: 'cashCustomerPayments', label: 'Cash payments received', type: 'money' },
        { key: 'cashRefunds', label: 'Cash refunds', type: 'money' },
        { key: 'expectedCash', label: 'Expected cash', type: 'money' },
        { key: 'countedCash', label: 'Counted cash', type: 'money' },
        { key: 'variance', label: 'Difference', type: 'money' },
        { key: 'note', label: 'Note', type: 'text' },
      ],
      rows,
      totals: { date: 'Total', variance: toMoneyString(variance) },
    };
  }

  /**
   * Customers sent to another store or farm because a product was out (docs/13 C3): per product and route, how many,
   * how much, and how many were collected. The sales lost here, and where stock should be moved. Quantities only.
   */
  private async referralsReport(
    s: SalesScope,
  ): Promise<Pick<ReportResult, 'columns' | 'rows' | 'totals' | 'note'>> {
    const rows = await this.prisma.customerReferral.findMany({
      where: {
        createdAt: {
          gte: new Date(`${s.from}T00:00:00+01:00`),
          lt: new Date(`${addBusinessDays(s.to, 1)}T00:00:00+01:00`),
        },
        ...(s.locationIds ? { fromLocationId: { in: s.locationIds } } : {}),
      },
      select: {
        fromLocationId: true,
        toLocationId: true,
        productId: true,
        qty: true,
        status: true,
      },
    });
    const [places, products] = await Promise.all([
      this.prisma.location.findMany({
        where: {
          id: { in: [...new Set(rows.flatMap((r) => [r.fromLocationId, r.toLocationId]))] },
        },
        select: { id: true, name: true },
      }),
      this.prisma.product.findMany({
        where: { id: { in: [...new Set(rows.map((r) => r.productId))] } },
        select: { id: true, name: true },
      }),
    ]);
    const place = new Map(places.map((p) => [p.id, p.name]));
    const product = new Map(products.map((p) => [p.id, p.name]));
    type Acc = { count: number; collected: number; qty: ReturnType<typeof dec> };
    const acc = new Map<string, Acc>();
    for (const r of rows) {
      const k = `${r.productId}|${r.fromLocationId}|${r.toLocationId}`;
      const a = acc.get(k) ?? { count: 0, collected: 0, qty: dec(0) };
      a.count += 1;
      if (r.status === 'COLLECTED') a.collected += 1;
      if (r.qty) a.qty = a.qty.plus(r.qty.toString());
      acc.set(k, a);
    }
    const out = [...acc]
      .map(([k, a]) => {
        const [productId, from, to] = k.split('|') as [string, string, string];
        return {
          product: product.get(productId) ?? productId,
          from: place.get(from) ?? from,
          to: place.get(to) ?? to,
          referrals: a.count,
          collected: a.collected,
          qty: a.qty.toFixed(3),
        };
      })
      .sort((x, y) => y.referrals - x.referrals || x.product.localeCompare(y.product));
    return {
      columns: [
        { key: 'product', label: 'Product', type: 'text' },
        { key: 'from', label: 'Out at', type: 'text' },
        { key: 'to', label: 'Sent to', type: 'text' },
        { key: 'referrals', label: 'Customers', type: 'int' },
        { key: 'collected', label: 'Collected there', type: 'int' },
        { key: 'qty', label: 'Quantity asked for', type: 'qty' },
      ],
      rows: out,
      totals: {
        product: 'Total',
        referrals: out.reduce((a, r) => a + r.referrals, 0),
        collected: out.reduce((a, r) => a + r.collected, 0),
      },
      note: 'Most often sent away first: the stock worth moving to the store that ran out.',
    };
  }

  /**
   * Till differences per cashier and store over a period (docs/13 #12), so repeated shortages stand out. Only finished
   * shifts with a count (closed, or with the difference approved). Admin and Operations Manager only.
   */
  private async cashByCashier(
    s: SalesScope,
  ): Promise<Pick<ReportResult, 'columns' | 'rows' | 'totals' | 'note'>> {
    const shifts = await this.prisma.shift.findMany({
      where: {
        status: { in: ['CLOSED', 'APPROVED'] },
        variance: { not: null },
        businessDate: { gte: new Date(`${s.from}T00:00:00Z`), lte: new Date(`${s.to}T00:00:00Z`) },
        ...(s.locationIds ? { locationId: { in: s.locationIds } } : {}),
      },
      select: { userId: true, locationId: true, variance: true },
    });
    const [users, locations] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: [...new Set(shifts.map((x) => x.userId))] } },
        select: { id: true, name: true },
      }),
      this.prisma.location.findMany({
        where: { id: { in: [...new Set(shifts.map((x) => x.locationId))] } },
        select: { id: true, name: true },
      }),
    ]);
    const uName = new Map(users.map((u) => [u.id, u.name]));
    const lName = new Map(locations.map((l) => [l.id, l.name]));
    type Acc = {
      shifts: number;
      shortShifts: number;
      short: ReturnType<typeof dec>;
      over: ReturnType<typeof dec>;
    };
    const acc = new Map<string, Acc>();
    for (const x of shifts) {
      const k = `${x.userId}|${x.locationId}`;
      const a = acc.get(k) ?? { shifts: 0, shortShifts: 0, short: dec(0), over: dec(0) };
      const v = dec(x.variance!.toString());
      a.shifts += 1;
      if (v.lt(0)) {
        a.shortShifts += 1;
        a.short = a.short.plus(v.abs());
      } else a.over = a.over.plus(v);
      acc.set(k, a);
    }
    const rows = [...acc]
      .map(([k, a]) => {
        const [userId, locationId] = k.split('|') as [string, string];
        return {
          cashier: uName.get(userId) ?? userId,
          store: lName.get(locationId) ?? locationId,
          shifts: a.shifts,
          shortShifts: a.shortShifts,
          short: toMoneyString(a.short),
          over: toMoneyString(a.over),
          net: toMoneyString(a.over.minus(a.short)),
        };
      })
      .sort((x, y) => dec(x.net).comparedTo(y.net) || x.cashier.localeCompare(y.cashier));
    const total = (k: 'short' | 'over' | 'net') =>
      toMoneyString(rows.reduce((a, r) => a.plus(r[k]), dec(0)));
    return {
      columns: [
        { key: 'cashier', label: 'Cashier', type: 'text' },
        { key: 'store', label: 'Store', type: 'text' },
        { key: 'shifts', label: 'Shifts', type: 'int' },
        { key: 'shortShifts', label: 'Shifts short', type: 'int' },
        { key: 'short', label: 'Total short', type: 'money' },
        { key: 'over', label: 'Total over', type: 'money' },
        { key: 'net', label: 'Net difference', type: 'money' },
      ],
      rows,
      totals: { cashier: 'Total', short: total('short'), over: total('over'), net: total('net') },
      note: "Biggest shortfall first. Shortages are booked as an expense in the store's unit when the shift is finally closed.",
    };
  }

  private async aging(
    q: ReportQuery,
  ): Promise<Pick<ReportResult, 'columns' | 'rows' | 'totals' | 'note'>> {
    const a = await this.receivables.aging({ customerId: q.customerId });
    const rows = a.customers.map((c) => {
      const r = c as unknown as Record<string, string> & {
        customer: { name: string; creditStatus: string };
      };
      return {
        label: r.customer.name,
        creditStatus: r.customer.creditStatus,
        CURRENT: r.CURRENT as string,
        D1_30: r.D1_30 as string,
        D31_60: r.D31_60 as string,
        D61_90: r.D61_90 as string,
        D90_PLUS: r.D90_PLUS as string,
        total: r.total as string,
      };
    });
    return {
      columns: [
        { key: 'label', label: 'Customer', type: 'text' },
        { key: 'creditStatus', label: 'Credit', type: 'text' },
        { key: 'CURRENT', label: 'Not yet due', type: 'money' },
        { key: 'D1_30', label: '1–30 days', type: 'money' },
        { key: 'D31_60', label: '31–60 days', type: 'money' },
        { key: 'D61_90', label: '61–90 days', type: 'money' },
        { key: 'D90_PLUS', label: 'Over 90 days', type: 'money' },
        { key: 'total', label: 'Total owed', type: 'money' },
      ],
      rows,
      totals: { label: 'Total', ...(a.totals as unknown as Record<string, Cell>) },
      note: `As of ${a.asOf}`,
    };
  }

  private async statement(
    q: ReportQuery,
  ): Promise<Pick<ReportResult, 'columns' | 'rows' | 'totals' | 'from' | 'to'>> {
    if (!q.customerId)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Choose a customer for the statement.');
    const st = await this.receivables.statement(q.customerId, q.from, q.to);
    return {
      ...(q.from ? { from: q.from } : {}),
      ...(q.to ? { to: q.to } : {}),
      columns: [
        { key: 'date', label: 'Date', type: 'date' },
        { key: 'kind', label: 'Type', type: 'text' },
        { key: 'reference', label: 'Reference', type: 'text' },
        { key: 'debit', label: 'Charges', type: 'money' },
        { key: 'credit', label: 'Payments', type: 'money' },
        { key: 'balance', label: 'Balance', type: 'money' },
      ],
      rows: st.lines.map((l) => ({ ...l })),
      totals: {
        date: 'Opening',
        balance: st.openingBalance,
        kind: 'Closing',
        credit: st.closingBalance,
      },
    };
  }

  // ------------------------------------------------------------------ Excel

  /** The report as a workbook. Every export is written to the audit log (it may hold customer or money data). */
  /**
   * Asks for the report as a PDF. It is run here first, so a report the person may not run, or bad filters, fail now and
   * not in the worker; the export is audited like the Excel one.
   */
  async requestPdf(user: AuthUser, key: string, q: ReportQuery) {
    const r = await this.run(user, key, q);
    await this.audit.record({
      action: 'REPORT_EXPORTED',
      entityType: 'Report',
      entityId: key,
      after: {
        format: 'pdf',
        rows: r.rows.length,
        from: r.from ?? null,
        to: r.to ?? null,
        filters: q,
      },
    });
    // PdfService is looked up when needed: it, in turn, runs reports in the worker.
    return this.moduleRef.get(PdfService, { strict: false }).requestReport(user, key, q);
  }

  async workbook(
    user: AuthUser,
    key: string,
    q: ReportQuery,
  ): Promise<{ wb: ExcelJS.Workbook; filename: string }> {
    const r = await this.run(user, key, q);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(r.title.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31));
    ws.columns = r.columns.map((c: ReportColumn) => ({
      header: c.label,
      key: c.key,
      width: Math.max(14, c.label.length + 4),
      style: { numFmt: FORMAT[c.type] },
    }));
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    const asCell = (v: Cell, type: ReportColumn['type']) =>
      v === null || v === undefined || v === ''
        ? null
        : ['money', 'qty', 'percent', 'int'].includes(type) && !Number.isNaN(Number(v))
          ? Number(v)
          : v;
    for (const row of r.rows)
      ws.addRow(
        Object.fromEntries(r.columns.map((c) => [c.key, asCell(row[c.key] ?? null, c.type)])),
      );
    if (r.totals) {
      const t = ws.addRow(
        Object.fromEntries(r.columns.map((c) => [c.key, asCell(r.totals![c.key] ?? null, c.type)])),
      );
      t.font = { bold: true };
    }
    await this.audit.record({
      action: 'REPORT_EXPORTED',
      entityType: 'Report',
      entityId: key,
      after: { rows: r.rows.length, from: r.from ?? null, to: r.to ?? null, filters: q },
    });
    return { wb, filename: `${key}-${businessDate()}.xlsx` };
  }
}

const FORMAT: Record<ReportColumn['type'], string> = {
  text: '@',
  money: '#,##0.00',
  qty: '#,##0.000',
  int: '0',
  date: '@',
  percent: '0.0',
};
