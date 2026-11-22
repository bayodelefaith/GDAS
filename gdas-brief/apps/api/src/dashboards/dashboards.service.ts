import { Injectable } from '@nestjs/common';
import {
  businessDate,
  dec,
  ErrorCode,
  periodRange,
  Role,
  toMoneyString,
  type DashboardPeriod,
} from '@gdas/shared';
import { ApprovalsService } from '../approvals/approvals.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { StockService } from '../inventory/stock.service';
import { PrismaService } from '../prisma/prisma.service';
import { COUNTED_STATUSES, ReceivablesService } from '../receivables/receivables.service';
import { periodTotals, profitBy, salesBy, type SalesScope } from '../reports/sales-reports';
import { ShiftsService } from '../sales/shifts.service';

const TITLES: Record<Role, string> = {
  ADMIN: 'Admin dashboard',
  OPS_MANAGER: 'Operations dashboard',
  STORE_ATTENDANT: 'Store dashboard',
  SUPPLY_OFFICER: 'Supply dashboard',
  FARM_MANAGER: 'Farm dashboard',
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
  ) {}

  private locations(user: AuthUser, locationId?: string): string[] | null {
    const scope = locationScope(user);
    if (locationId) {
      if (scope && !scope.includes(locationId))
        throw new AppError(ErrorCode.FORBIDDEN, 'You can only look at your own store.');
      return [locationId];
    }
    return scope;
  }

  async me(user: AuthUser, q: { period: DashboardPeriod; locationId?: string | undefined }) {
    const today = businessDate();
    const range = periodRange(q.period, today);
    const isManager = MANAGERS.includes(user.role);
    const sells = isManager || user.role === Role.STORE_ATTENDANT;
    const locationIds = this.locations(user, q.locationId);

    const [pendingApprovals, low, expired] = await Promise.all([
      this.approvals.pendingCount(user),
      this.stock.list(user, { lowOnly: true, page: 1, pageSize: 1 }),
      this.stock.listBatches(user, { expired: true, page: 1, pageSize: 1 }),
    ]);
    const tiles = [
      {
        key: 'pendingApprovals',
        label: isManager ? 'Waiting for your approval' : 'Your requests waiting for approval',
        value: pendingApprovals,
        link: '/approvals',
      },
      {
        key: 'lowStock',
        label: 'Items at or below reorder level',
        value: low.total,
        link: '/stock?lowOnly=true',
      },
      {
        key: 'expiredBatches',
        label: 'Expired batches still on the shelf',
        value: expired.total,
        link: '/stock/batches?expired=true',
      },
    ];
    const attention: Attention[] = [];
    if (pendingApprovals > 0) {
      attention.push({
        key: 'pendingApprovals',
        label: isManager ? 'Waiting for your approval' : 'Your requests waiting for approval',
        count: pendingApprovals,
        link: '/approvals',
        severity: isManager ? 'warning' : 'info',
      });
    }
    if (expired.total > 0)
      attention.push({
        key: 'expiredBatches',
        label: 'Expired batches on the shelf',
        count: expired.total,
        link: '/stock/batches?expired=true',
        severity: 'critical',
      });
    if (low.total > 0)
      attention.push({
        key: 'lowStock',
        label: 'Items at or below reorder level',
        count: low.total,
        link: '/stock?lowOnly=true',
        severity: 'warning',
      });

    const sections: Record<string, unknown> = {};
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
      };
      sections.sales = sales;

      if (isManager) {
        const [profit, byStore, recv, shifts, reminders, failed, paused, near] = await Promise.all([
          profitBy(this.prisma, 'store', scope),
          salesBy(this.prisma, 'store', scope),
          this.receivablesCard(),
          this.shiftCounts(locationIds),
          this.prisma.reminderBatch.count({ where: { status: 'DRAFT' } }),
          user.role === Role.ADMIN
            ? this.prisma.outboundMessage.count({
                where: {
                  status: 'FAILED',
                  createdAt: { gte: new Date(Date.now() - 24 * 3600_000) },
                },
              })
            : Promise.resolve(0),
          this.prisma.customer.count({ where: { creditStatus: 'PAUSED', isActive: true } }),
          this.nearLimit(),
        ]);
        sales.grossProfit = profit.totals?.grossProfit ?? '0.00';
        sales.marginPct = profit.totals?.marginPct ?? null;
        sections.byStore = byStore.rows;
        sections.receivables = { ...recv, pausedCustomers: paused, nearLimit: near };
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
            link: '/shifts',
            severity: 'warning',
          });
        if (user.role === Role.ADMIN && reminders > 0)
          attention.push({
            key: 'reminders',
            label: 'Payment reminders waiting for you to approve',
            count: reminders,
            link: '/reminders',
            severity: 'warning',
          });
        if (recv.overdueCustomers > 0)
          attention.push({
            key: 'overdue',
            label: 'Customers with overdue invoices',
            count: recv.overdueCustomers,
            link: '/receivables',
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
            link: '/messages',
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
            link: '/pos',
            severity: 'info',
          });
        if (!shift)
          attention.push({
            key: 'noShift',
            label: 'You have no shift open',
            count: 1,
            link: '/shifts/open',
            severity: 'info',
          });
      }
    }

    const rank: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
    attention.sort((a, b) => rank[a.severity] - rank[b.severity] || b.count - a.count);
    return {
      role: user.role,
      title: TITLES[user.role],
      placeholder: !sells, // supply and farm tiles arrive with their modules
      period: q.period,
      range,
      tiles,
      attention,
      sections,
      updatedAt: new Date().toISOString(),
    };
  }

  // ------------------------------------------------------------------ pieces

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
