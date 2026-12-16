import { Injectable } from '@nestjs/common';
import {
  averageSale,
  businessDate,
  customRange,
  dec,
  ErrorCode,
  periodRange,
  Role,
  shiftFromEarlierDay,
  stockAlertLevel,
  toMoneyString,
  type DashboardPeriod,
  type PeriodRange,
} from '@gdas/shared';

/** What `GET /dashboards/me` and its export are asked for. */
export interface DashboardQueryInput {
  period: DashboardPeriod;
  locationId?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
}
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { dashboardWorkbook } from './dashboard-export';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { StockService } from '../inventory/stock.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { COUNTED_STATUSES, ReceivablesService } from '../receivables/receivables.service';
import { conversionReport, problemsReport } from '../reports/advisory-reports';
import { FinanceFiguresService } from '../finance/finance-figures.service';
import { financeCard, payrollCard } from './finance-cards';
import { farmCard, supplyCard } from './farm-supply-cards';
import { salesTrend } from './trend-cards';
import { periodTotals, profitBy, salesBy, type SalesScope } from '../reports/sales-reports';
import { ShiftsService } from '../sales/shifts.service';

const TITLES: Record<Role, string> = {
  ADMIN: 'Admin dashboard',
  OPS_MANAGER: 'Operations dashboard',
  STORE_ATTENDANT: 'Store dashboard',
  SUPPLY_OFFICER: 'Supply dashboard',
  FARM_MANAGER: 'Farm dashboard',
  SALES_MANAGER: 'Sales dashboard',
};

const MANAGERS: readonly Role[] = [Role.ADMIN, Role.OPS_MANAGER];
type Severity = 'info' | 'warning' | 'critical';
interface Attention {
  key: string;
  label: string;
  count: number;
  link: string;
  severity: Severity;
}

const pct = (cur: string, prev: string): string | null => {
  const p = dec(prev);
  return p.isZero() ? null : dec(cur).minus(p).div(p).times(100).toDecimalPlaces(1).toFixed(1);
};

/**
 * One dashboard per role (decision D25). Sales and receivables numbers come from the same queries as the reports, so a
 * card and the report it links to never disagree. Each role only gets what its field classes allow: attendants see
 * selling prices and quantities, never cost, profit or credit limits; profit and receivables are built only for managers.
 * Numbers are worked out when asked for rather than from summary tables (see docs/PROGRESS.md).
 */
@Injectable()
export class DashboardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly approvals: ApprovalsService,
    private readonly stock: StockService,
    private readonly shifts: ShiftsService,
    private readonly receivables: ReceivablesService,
    private readonly figures: FinanceFiguresService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  /** A number from settings, with the interim default from docs/12 when it has not been seeded yet. */
  private async number(key: string, fallback: number): Promise<number> {
    try {
      return await this.settings.getNumber(key);
    } catch {
      return fallback;
    }
  }

  private locations(user: AuthUser, locationId?: string): string[] | null {
    const scope = locationScope(user);
    if (locationId) {
      if (scope && !scope.includes(locationId))
        throw new AppError(ErrorCode.FORBIDDEN, 'You can only look at your own store.');
      return [locationId];
    }
    return scope;
  }

  /**
   * The period's dates. A custom period is for the Admin and Operations Manager only, and cannot run past today: there are
   * no figures yet for days to come.
   */
  private range(user: AuthUser, q: DashboardQueryInput, today: string): PeriodRange {
    if (q.period !== 'custom') return periodRange(q.period, today);
    if (!MANAGERS.includes(user.role))
      throw new AppError(ErrorCode.FORBIDDEN, 'Choosing your own dates is for managers.');
    if (!q.from || !q.to)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Choose both a start and an end date.');
    if (q.to > today)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'The end date cannot be after today.');
    return customRange(q.from, q.to);
  }

  async me(user: AuthUser, q: DashboardQueryInput) {
    const today = businessDate();
    const range = this.range(user, q, today);
    const isManager = MANAGERS.includes(user.role);
    // D42: the Sales Manager gets the managers' sales, margin, stock-value and advisory cards for their own stores, but no
    // company-wide receivables, credit limits, reminders, farm, supply, finance or payroll.
    const isSales = user.role === Role.SALES_MANAGER;
    const salesLead = isManager || isSales;
    const sells = salesLead || user.role === Role.STORE_ATTENDANT;
    const locationIds = this.locations(user, q.locationId);

    const [pendingApprovals, low, expired] = await Promise.all([
      this.approvals.pendingCount(user),
      this.stock.list(user, {
        lowOnly: true,
        page: 1,
        pageSize: 100,
        ...(q.locationId ? { locationId: q.locationId } : {}),
      }),
      this.stock.listBatches(user, { expired: true, page: 1, pageSize: 1 }),
    ]);
    const tiles = [
      {
        key: 'pendingApprovals',
        label: salesLead ? 'Waiting for your approval' : 'Your requests waiting for approval',
        value: pendingApprovals,
        link: '/approvals',
      },
      {
        key: 'lowStock',
        label: 'Items at or below reorder level',
        value: low.total,
        link: '/inventory?lowOnly=true',
      },
      {
        key: 'expiredBatches',
        label: 'Expired batches still on the shelf',
        value: expired.total,
        link: '/inventory/batches?expired=true',
      },
    ];
    const attention: Attention[] = [];
    if (pendingApprovals > 0) {
      attention.push({
        key: 'pendingApprovals',
        label: salesLead ? 'Waiting for your approval' : 'Your requests waiting for approval',
        count: pendingApprovals,
        link: '/approvals',
        severity: salesLead ? 'warning' : 'info',
      });
    }
    if (expired.total > 0)
      attention.push({
        key: 'expiredBatches',
        label: 'Expired batches on the shelf',
        count: expired.total,
        link: '/inventory/batches?expired=true',
        severity: 'critical',
      });
    if (low.total > 0)
      attention.push({
        key: 'lowStock',
        label: 'Items at or below reorder level',
        count: low.total,
        link: '/inventory?lowOnly=true',
        severity: 'warning',
      });

    const sections: Record<string, unknown> = {};
    if (low.total > 0) {
      // The named items behind the "at or below reorder level" count: worst first, five of them.
      const fraction = await this.number('inventory.outSoonFraction', 0.5);
      const rank = { OUT: 0, OUT_SOON: 1, LOW: 2 } as const;
      const items = low.items
        .map((i) => ({
          productId: i.productId,
          name: i.name,
          locationName: i.locationName,
          qtyOnHand: i.qtyOnHand.toString(),
          baseUom: i.baseUom,
          level: stockAlertLevel({
            qty: i.qtyOnHand.toString(),
            minLevel: i.minLevel === null ? null : i.minLevel.toString(),
            // Exact decimals never take a JavaScript number: the setting arrives as one, so pass its text.
            outSoonFraction: String(fraction),
          }),
        }))
        .filter((i): i is typeof i & { level: 'OUT' | 'OUT_SOON' | 'LOW' } => i.level !== null)
        .sort((a, b) => rank[a.level] - rank[b.level] || Number(a.qtyOnHand) - Number(b.qtyOnHand));
      sections.stockAlerts = { total: low.total, items: items.slice(0, 5) };
    }
    if (sells) {
      const scope: SalesScope = { from: range.from, to: range.to, locationIds };
      const [cur, prev] = await Promise.all([
        periodTotals(this.prisma, scope),
        periodTotals(this.prisma, { ...scope, from: range.prevFrom, to: range.prevTo }),
      ]);
      const sales: Record<string, unknown> = {
        ...cur,
        previousNetRevenue: prev.netRevenue,
        changePct: pct(cur.netRevenue, prev.netRevenue),
        avgBasket: averageSale(cur.revenue, cur.sales),
      };
      sections.sales = sales;
      // Selling prices only, so an attendant may have it for their own store.
      sections.salesTrend = await salesTrend(this.prisma, { today, days: 14, locationIds });

      if (salesLead) {
        const [profit, byStore, recv, shifts, reminders, failed, paused, near] = await Promise.all([
          profitBy(this.prisma, 'store', scope),
          salesBy(this.prisma, 'store', scope),
          isManager ? this.receivablesCard() : Promise.resolve(null),
          this.shiftCounts(locationIds),
          isManager
            ? this.prisma.reminderBatch.count({ where: { status: 'DRAFT' } })
            : Promise.resolve(0),
          user.role === Role.ADMIN
            ? this.prisma.outboundMessage.count({
                where: {
                  status: 'FAILED',
                  createdAt: { gte: new Date(Date.now() - 24 * 3600_000) },
                },
              })
            : Promise.resolve(0),
          isManager
            ? this.prisma.customer.count({ where: { creditStatus: 'PAUSED', isActive: true } })
            : Promise.resolve(0),
          isManager ? this.nearLimit() : Promise.resolve([]),
        ]);
        sales.grossProfit = profit.totals?.grossProfit ?? '0.00';
        sales.marginPct = profit.totals?.marginPct ?? null;
        // Month to date against the target in settings, and what the stock on the shelves is worth. Managers only: these are
        // profit and cost figures, so they are never built for anyone else.
        const monthFrom = `${today.slice(0, 7)}-01`;
        const [mtd, target, value] = await Promise.all([
          profitBy(this.prisma, 'store', { from: monthFrom, to: today, locationIds }),
          this.number('dashboard.marginTargetPct', 20),
          this.stock.valuation(user, q.locationId ? { locationId: q.locationId } : {}),
        ]);
        sales.marginMtd = {
          pct: mtd.totals?.marginPct ?? null,
          targetPct: String(target),
          from: monthFrom,
          to: today,
        };
        sales.stockValue = {
          total: value.valuation.total,
          byLocation: value.valuation.byLocation,
        };
        sections.byStore = byStore.rows;
        if (recv) sections.receivables = { ...recv, pausedCustomers: paused, nearLimit: near };
        else {
          // Money owed at their own stores: amounts due and how late, never credit limits (D09 stays with the Admin).
          const overdue = await this.overdueForStore(locationIds, today);
          sections.overdueCredit = overdue;
          if (overdue.length > 0)
            attention.push({
              key: 'overdue',
              label: 'Overdue invoices at your stores',
              count: overdue.length,
              link: '/customers/receivables',
              severity: 'warning',
            });
        }
        sections.shifts = shifts;
        if (user.role === Role.ADMIN) {
          sections.reminders = { waiting: reminders };
          sections.messages = { failedLast24h: failed };
        }
        if (shifts.waitingForApproval > 0)
          attention.push({
            key: 'cashVariance',
            label: 'Tills waiting for a cash difference to be approved',
            count: shifts.waitingForApproval,
            link: '/approvals',
            severity: 'warning',
          });
        if (user.role === Role.ADMIN && reminders > 0)
          attention.push({
            key: 'reminders',
            label: 'Payment reminders waiting for you to approve',
            count: reminders,
            link: '/customers/reminders',
            severity: 'warning',
          });
        if (recv && recv.overdueCustomers > 0)
          attention.push({
            key: 'overdue',
            label: 'Customers with overdue invoices',
            count: recv.overdueCustomers,
            link: '/customers/receivables',
            severity: 'warning',
          });
        if (paused > 0)
          attention.push({
            key: 'pausedCredit',
            label: 'Customers whose credit is paused',
            count: paused,
            link: '/customers?creditStatus=PAUSED',
            severity: 'info',
          });
        if (failed > 0)
          attention.push({
            key: 'failedMessages',
            label: 'Messages that could not be sent in the last 24 hours',
            count: failed,
            link: '/notifications',
            severity: 'critical',
          });
      } else {
        const [mine, held, overdue] = await Promise.all([
          this.shifts.current(user),
          this.prisma.sale.count({ where: { status: 'HELD', cashierId: user.id } }),
          this.overdueForStore(locationIds, today),
        ]);
        const shift = mine.items[0];
        sections.myShift = shift
          ? {
              id: shift.id,
              status: shift.status,
              locationId: shift.locationId,
              openedAt: shift.openedAt,
              expectedCashNow: shift.expectedCashNow,
            }
          : null;
        sections.heldCarts = held;
        sections.overdueCredit = overdue;
        if (held > 0)
          attention.push({
            key: 'heldCarts',
            label: 'Held carts waiting to be completed',
            count: held,
            link: '/sales',
            severity: 'info',
          });
        if (!shift)
          attention.push({
            key: 'noShift',
            label: 'You have no shift open',
            count: 1,
            link: '/sales',
            severity: 'info',
          });
      }
    }

    if (salesLead || (user.role === Role.STORE_ATTENDANT && user.isAdvisor)) {
      const advisory = await this.advisoryCard(user, salesLead, range, locationIds, today);
      sections.advisory = advisory;
      if (advisory.followUpsOverdue > 0)
        attention.push({
          key: 'followUpsOverdue',
          label: 'Customer follow-ups that are late',
          count: advisory.followUpsOverdue,
          link: '/advisory/follow-ups?due=overdue',
          severity: 'warning',
        });
      if (salesLead && (advisory.protocolsOverdueReview ?? 0) > 0)
        attention.push({
          key: 'protocolsOverdueReview',
          label: 'Advisory protocols past their review date',
          count: advisory.protocolsOverdueReview!,
          link: '/advisory/review',
          severity: 'info',
        });
      if (salesLead && (advisory.openFlags ?? 0) > 0)
        attention.push({
          key: 'openFlags',
          label: 'Advisory flags waiting for an answer',
          count: advisory.openFlags!,
          link: '/advisory/review',
          severity: 'info',
        });
    }

    if (isManager || user.role === Role.FARM_MANAGER) {
      const f = await farmCard(this.prisma, {
        locationIds,
        managers: isManager,
        userId: user.id,
        from: range.from,
        to: range.to,
        today,
      });
      sections.farm = f.card;
      attention.push(...f.attention);
    }
    if (isManager || user.role === Role.SUPPLY_OFFICER) {
      const sp = await supplyCard(this.prisma, {
        managers: isManager,
        from: range.from,
        to: range.to,
        today,
      });
      sections.supply = sp.card;
      attention.push(...sp.attention);
    }

    if (isManager) {
      const [fin, pay] = await Promise.all([
        financeCard(this.prisma, this.figures, { role: user.role, from: range.from, to: range.to }),
        payrollCard(this.prisma, { role: user.role, today }),
      ]);
      sections.finance = fin.card;
      sections.payroll = pay.card;
      attention.push(...fin.attention, ...pay.attention);
    }

    const preference = await this.preference(user);
    const rank: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
    attention.sort((a, b) => rank[a.severity] - rank[b.severity] || b.count - a.count);
    return {
      role: user.role,
      title: TITLES[user.role],
      placeholder: !sells && !sections.farm && !sections.supply,
      period: q.period,
      range,
      tiles,
      attention,
      sections,
      preference,
      updatedAt: new Date().toISOString(),
    };
  }

  /**
   * What the cashier's counter screen needs. The person's own sales (not the whole store's) come from the same query as the
   * reports, so the figure agrees with them. A person with several stores names one; a manager must.
   */
  async counter(user: AuthUser, q: { locationId?: string | undefined }) {
    const today = businessDate();
    const locationId = q.locationId ?? locationScope(user)?.[0];
    if (!locationId) throw new AppError(ErrorCode.VALIDATION_FAILED, 'Choose a store.');
    this.locations(user, locationId); // refuses a store the person may not look at
    const [loc, mine, totals] = await Promise.all([
      this.prisma.location.findUniqueOrThrow({
        where: { id: locationId },
        select: { id: true, name: true },
      }),
      this.shifts.current(user, locationId),
      periodTotals(this.prisma, {
        from: today,
        to: today,
        locationIds: [locationId],
        cashierId: user.id,
      }),
    ]);
    const shift = mine.items[0];
    return {
      today,
      location: loc,
      shift: shift
        ? {
            id: shift.id,
            status: shift.status,
            openedAt: shift.openedAt,
            openedOn: businessDate(new Date(shift.openedAt)),
            expectedCashNow: shift.expectedCashNow,
            openingFloat: String(shift.openingFloat),
            // A till left open from an earlier day: the "Close the day" tile turns red.
            fromEarlierDay: shiftFromEarlierDay(shift.openedAt, today),
          }
        : null,
      mySales: { sales: totals.sales, takings: totals.netRevenue },
    };
  }

  /**
   * The caller's dashboard as an Excel workbook (Admin and Operations Manager). Built from the same figures as the screen,
   * so nothing leaves that the person could not see; the export is audited.
   */
  async exportWorkbook(user: AuthUser, q: DashboardQueryInput) {
    if (!MANAGERS.includes(user.role))
      throw new AppError(ErrorCode.FORBIDDEN, 'Exporting the dashboard is for managers.');
    const d = await this.me(user, q);
    const location = q.locationId
      ? await this.prisma.location.findUnique({
          where: { id: q.locationId },
          select: { name: true },
        })
      : null;
    const madeAt = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Lagos',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(d.updatedAt));
    const wb = dashboardWorkbook(d, { locationName: location?.name ?? null, madeAt });
    await this.audit.record({
      action: 'DASHBOARD_EXPORTED',
      entityType: 'Dashboard',
      after: {
        period: q.period,
        from: d.range.from,
        to: d.range.to,
        locationId: q.locationId ?? null,
      },
    });
    return { wb, filename: `dashboard-${d.range.from}-to-${d.range.to}.xlsx` };
  }

  /** Which cards this person hid, and the order they chose (docs/modules/dashboards-reports §1). Stored on the server. */
  async preference(user: AuthUser): Promise<{ hidden: string[]; order: string[] }> {
    const row = await this.prisma.dashboardPreference.findUnique({ where: { userId: user.id } });
    const layout = (row?.layout ?? {}) as { hidden?: string[]; order?: string[] };
    return { hidden: layout.hidden ?? [], order: layout.order ?? [] };
  }

  async savePreference(user: AuthUser, layout: { hidden: string[]; order: string[] }) {
    await this.prisma.dashboardPreference.upsert({
      where: { userId: user.id },
      create: { userId: user.id, layout },
      update: { layout },
    });
    return this.preference(user);
  }

  // ------------------------------------------------------------------ pieces

  /**
   * Advisory numbers (docs/modules/dashboards-reports §2). Managers see the period's consultations, how many prescriptions
   * led to a sale, the top problems and what needs an editor; an advisor at a store sees their follow-ups and own prescriptions.
   */
  private async advisoryCard(
    user: AuthUser,
    isManager: boolean,
    range: { from: string; to: string },
    locationIds: string[] | null,
    today: string,
  ) {
    const place = locationIds
      ? { prescription: { consultation: { locationId: { in: locationIds } } } }
      : {};
    const weekEnd = new Date(bdToDate(today).getTime() + 6 * 86_400_000);
    const [dueThisWeek, overdue] = await Promise.all([
      this.prisma.followUp.count({
        where: { status: 'DUE', dueDate: { lte: weekEnd }, ...place },
      }),
      this.prisma.followUp.count({
        where: { status: 'DUE', dueDate: { lt: bdToDate(today) }, ...place },
      }),
    ]);
    if (!isManager) {
      // The store's consultations in the period and how many became a sale: counts only (templates/store-home.html).
      const conv = await conversionReport(this.prisma, {
        from: range.from,
        to: range.to,
        locationIds,
      });
      const mine = await this.prisma.prescription.findMany({
        where: { issuedById: user.id, status: 'ISSUED' },
        orderBy: { issuedAt: 'desc' },
        take: 5,
        select: {
          id: true,
          number: true,
          issuedAt: true,
          consultation: { select: { customer: { select: { name: true } } } },
        },
      });
      return {
        followUpsDueThisWeek: dueThisWeek,
        followUpsOverdue: overdue,
        consultations: conv.totals?.consultations ?? 0,
        ledToSale: conv.totals?.withSale ?? 0,
        recentPrescriptions: mine.map((p) => ({
          id: p.id,
          number: p.number,
          issuedOn: dateToBd(p.issuedAt!),
          customerName: p.consultation.customer?.name ?? null,
        })),
      };
    }
    const scope = { from: range.from, to: range.to, locationIds };
    const [conv, top, review, flags] = await Promise.all([
      conversionReport(this.prisma, scope),
      problemsReport(this.prisma, scope, 5),
      this.prisma.protocol.count({
        where: { isActive: true, nextReviewDue: { lt: bdToDate(today) } },
      }),
      this.prisma.protocolFlag.count({ where: { status: 'OPEN' } }),
    ]);
    return {
      consultations: conv.totals?.consultations ?? 0,
      prescriptions: conv.totals?.prescriptions ?? 0,
      conversionPct: conv.totals?.conversionPct ?? null,
      topProblems: top.rows.map((r) => ({
        problem: r.problem,
        host: r.host,
        consultations: r.consultations,
        trend: r.trend,
      })),
      followUpsDueThisWeek: dueThisWeek,
      followUpsOverdue: overdue,
      protocolsOverdueReview: review,
      openFlags: flags,
    };
  }

  /** Receivables for a manager: what is owed, how late it is, and how many customers are overdue. */
  private async receivablesCard() {
    const a = await this.receivables.aging({});
    const total = a.totals as unknown as Record<string, string>;
    return {
      total: total.total ?? '0.00',
      notYetDue: total.CURRENT ?? '0.00',
      overdue: toMoneyString(dec(total.total ?? '0').minus(total.CURRENT ?? '0')),
      buckets: {
        CURRENT: total.CURRENT,
        D1_30: total.D1_30,
        D31_60: total.D31_60,
        D61_90: total.D61_90,
        D90_PLUS: total.D90_PLUS,
      },
      overdueCustomers: a.customers.filter((c) =>
        dec((c as unknown as Record<string, string>).total ?? '0').gt(
          dec((c as unknown as Record<string, string>).CURRENT ?? '0'),
        ),
      ).length,
    };
  }

  /** Customers who have used 80% or more of their credit limit: the ones the Admin may want to look at. */
  private async nearLimit() {
    const approved = await this.prisma.customer.findMany({
      where: { creditStatus: 'APPROVED', isActive: true, creditLimit: { gt: 0 } },
      select: { id: true, name: true, creditLimit: true },
    });
    const owed = await this.receivables.outstandingMap(approved.map((c) => c.id));
    return approved
      .map((c) => ({
        id: c.id,
        name: c.name,
        usedPct: dec(owed.get(c.id) ?? '0')
          .div(c.creditLimit.toString())
          .times(100)
          .toDecimalPlaces(0)
          .toNumber(),
      }))
      .filter((c) => c.usedPct >= 80)
      .sort((a, b) => b.usedPct - a.usedPct)
      .slice(0, 5);
  }

  private async shiftCounts(locationIds: string[] | null) {
    const where = locationIds ? { locationId: { in: locationIds } } : {};
    const [open, waiting] = await Promise.all([
      this.prisma.shift.count({ where: { ...where, status: 'OPEN' } }),
      this.prisma.shift.count({ where: { ...where, status: 'PENDING_VARIANCE' } }),
    ]);
    return { open, waitingForApproval: waiting };
  }

  /**
   * For an attendant: customers at their store with an overdue balance, with the amount due and how late. Never the credit
   * limit or the whole account (docs/modules/dashboards-reports §2).
   */
  private async overdueForStore(locationIds: string[] | null, today: string) {
    const rows = await this.prisma.invoice.findMany({
      where: {
        status: { in: [...COUNTED_STATUSES] },
        dueDate: { lt: bdToDate(today) },
        ...(locationIds ? { locationId: { in: locationIds } } : {}),
      },
      include: { customer: { select: { name: true } } },
      orderBy: { dueDate: 'asc' },
      take: 10,
    });
    return rows.map((i) => ({
      customerName: i.customer.name,
      amountDue: toMoneyString(dec(i.amount.toString()).minus(i.amountPaid.toString())),
      dueDate: dateToBd(i.dueDate),
      daysOverdue: Math.round(
        (Date.parse(`${today}T00:00:00Z`) - i.dueDate.getTime()) / 86_400_000,
      ),
    }));
  }
}
