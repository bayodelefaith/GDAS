import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import {
  addBusinessDays,
  businessDate,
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
import { ReceivablesService } from '../receivables/receivables.service';
import {
  discountsVoidsReturns,
  profitBy,
  salesBy,
  topCustomers,
  topProducts,
  type Cell,
  type ReportColumn,
  type ReportResult,
  type SalesScope,
} from './sales-reports';

const MANAGERS: readonly Role[] = [Role.ADMIN, Role.OPS_MANAGER];
const SELLERS: readonly Role[] = [Role.ADMIN, Role.OPS_MANAGER, Role.STORE_ATTENDANT];
const MAX_DAYS = 366;

interface ReportDef {
  key: ReportKey;
  title: string;
  module: 'Sales' | 'Receivables';
  roles: readonly Role[];
  /** Which filters the screen should offer. */
  filters: ('period' | 'store' | 'cashier' | 'customer' | 'groupBy' | 'limit')[];
  groups?: readonly string[];
  defaultGroup?: string;
}

/** The reports that exist, and who may run each (docs/modules/dashboards-reports §3). Attendants see their own store only. */
const CATALOGUE: readonly ReportDef[] = [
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
    roles: MANAGERS,
    filters: ['period', 'store', 'cashier', 'groupBy'],
    groups: ['product', 'category', 'store', 'cashier'],
    defaultGroup: 'product',
  },
  {
    key: 'sales.discounts-voids-returns',
    title: 'Discounts, voids and returns',
    module: 'Sales',
    roles: MANAGERS,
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
];

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly receivables: ReceivablesService,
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
      case 'sales.daily':
        return { ...out, ...(await salesBy(this.prisma, group as 'day', scope)) };
      case 'sales.weekly':
        return { ...out, ...(await salesBy(this.prisma, 'week', scope)) };
      case 'sales.top-products':
        return { ...out, ...(await topProducts(this.prisma, scope, q.limit)) };
      case 'sales.top-customers':
        return { ...out, ...(await topCustomers(this.prisma, scope, q.limit)) };
      case 'sales.profit':
        return { ...out, ...(await profitBy(this.prisma, group as 'product', scope)) };
      case 'sales.discounts-voids-returns':
        return { ...out, ...(await discountsVoidsReturns(this.prisma, scope)) };
      case 'sales.cash-reconciliation':
        return { ...out, ...(await this.cash(user, scope)) };
      default:
        throw new AppError(ErrorCode.NOT_FOUND, 'There is no such report.');
    }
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
    const variance = rows.reduce((a, r) => (r.variance ? a + Number(r.variance) : a), 0);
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
      totals: { date: 'Total', variance: toMoneyString(variance.toFixed(2)) },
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
