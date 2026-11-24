import { Injectable, Logger } from '@nestjs/common';
import {
  businessDate,
  dec,
  formatBusinessDate,
  formatNaira,
  vendorInvoiceBalance,
} from '@gdas/shared';
import { bdToDate, dateToBd } from '../common/business-date';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { PayablesService } from './payables.service';

const MAX_LINES = 25;

function addDays(bd: string, n: number): string {
  const d = bdToDate(bd);
  d.setUTCDate(d.getUTCDate() + n);
  return dateToBd(d);
}
const daysBetween = (from: string, to: string) =>
  Math.round((bdToDate(to).getTime() - bdToDate(from).getTime()) / 86_400_000);

/**
 * Daily purchasing alerts (docs/modules/purchasing §3 and notifications §3, §4): orders that are late, approved orders
 * nobody has sent, and vendor invoices that are due or overdue. A scan that runs twice in a day, or on two workers, tells
 * nobody twice: each reason and day is written once to `alert_dispatches` before anything is sent, and released again if
 * sending fails so the next run can retry.
 */
@Injectable()
export class PurchasingAlertsService {
  private readonly logger = new Logger(PurchasingAlertsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
    private readonly payables: PayablesService,
  ) {}

  /** True the first time a key is seen. */
  private async claim(key: string): Promise<boolean> {
    const r = await this.prisma.alertDispatch.createMany({ data: [{ key }], skipDuplicates: true });
    return r.count === 1;
  }
  private release(keys: string[]) {
    return this.prisma.alertDispatch.deleteMany({ where: { key: { in: keys } } });
  }

  private async userIds(roles: ('ADMIN' | 'OPS_MANAGER')[]): Promise<string[]> {
    const users = await this.prisma.user.findMany({
      where: { status: 'ACTIVE', role: { in: roles } },
      select: { id: true },
    });
    return users.map((u) => u.id);
  }

  /**
   * Orders that should have arrived by now: sent, confirmed or part delivered, with a promised (or else expected) date
   * before today. One alert per order per day to Admin and Operations Manager, until the order is received or closed.
   */
  async lateScan(today: string = businessDate()) {
    const day = bdToDate(today);
    const late = await this.prisma.purchaseOrder.findMany({
      where: {
        status: { in: ['SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED'] },
        OR: [{ promisedDate: { lt: day } }, { promisedDate: null, expectedDate: { lt: day } }],
      },
      select: {
        id: true,
        number: true,
        promisedDate: true,
        expectedDate: true,
        vendor: { select: { name: true } },
      },
      orderBy: { number: 'asc' },
    });
    const people = await this.userIds(['ADMIN', 'OPS_MANAGER']);
    let lateTold = 0;
    for (const po of late) {
      const key = `po_late:${po.id}:${today}`;
      if (!(await this.claim(key))) continue;
      const due = dateToBd((po.promisedDate ?? po.expectedDate)!);
      const days = daysBetween(due, today);
      try {
        for (const userId of people)
          await this.notifications.notify(userId, 'alert.po_late', {
            title: `Late order ${po.number}`,
            body: `${po.number} from ${po.vendor.name} was due ${formatBusinessDate(due)} (${days} day${days === 1 ? '' : 's'} ago) and has not been fully received.`,
            link: `/purchasing/orders/${po.id}`,
            entityType: 'PurchaseOrder',
            entityId: po.id,
            severity: 'WARNING',
            emailTemplate: 'alert.po_late',
            emailVars: {
              number: po.number,
              vendor: po.vendor.name,
              due: formatBusinessDate(due),
              days,
            },
          });
        lateTold++;
      } catch (e) {
        await this.release([key]);
        this.logger.error(`Could not announce late order ${po.number}: ${(e as Error).message}`);
      }
    }
    const unsent = await this.unsentScan(today);
    return { late: late.length, lateTold, unsent: unsent.found, unsentTold: unsent.told };
  }

  /**
   * Approved orders that nobody has sent for `purchasing.unsentReminderHours`. The reminder goes to people who may send
   * the order: Admin always, the Operations Manager only when the order is within their limit (docs/11 D21).
   */
  private async unsentScan(today: string) {
    const hours = await this.settings.getNumber('purchasing.unsentReminderHours');
    const threshold = dec(String(await this.settings.get('purchasing.poApprovalThreshold')));
    const cutoff = new Date(Date.now() - hours * 3_600_000);
    const orders = await this.prisma.purchaseOrder.findMany({
      where: { status: 'APPROVED', approvedAt: { lt: cutoff } },
      select: {
        id: true,
        number: true,
        total: true,
        approvedAt: true,
        vendor: { select: { name: true } },
      },
      orderBy: { number: 'asc' },
    });
    const [admins, ops] = [await this.userIds(['ADMIN']), await this.userIds(['OPS_MANAGER'])];
    let told = 0;
    for (const po of orders) {
      const key = `po_unsent:${po.id}:${today}`;
      if (!(await this.claim(key))) continue;
      const who = dec(po.total.toString()).lte(threshold) ? [...admins, ...ops] : admins;
      const waiting = Math.max(1, Math.floor((Date.now() - po.approvedAt!.getTime()) / 3_600_000));
      try {
        for (const userId of who)
          await this.notifications.notify(userId, 'alert.po_unsent', {
            title: `Order ${po.number} has not been sent`,
            body: `${po.number} for ${po.vendor.name} was approved ${waiting} hours ago and has not been sent to the vendor.`,
            link: `/purchasing/orders/${po.id}`,
            entityType: 'PurchaseOrder',
            entityId: po.id,
            severity: 'WARNING',
            emailTemplate: 'alert.po_unsent',
            emailVars: { number: po.number, vendor: po.vendor.name, hours: waiting },
          });
        told++;
      } catch (e) {
        await this.release([key]);
        this.logger.error(`Could not announce unsent order ${po.number}: ${(e as Error).message}`);
      }
    }
    return { found: orders.length, told };
  }

  /**
   * Marks invoices past their due date overdue, then tells Admin and Operations Manager about invoices that are due within
   * `purchasing.vendorDueWarnDays` or already overdue. One message per person lists what is new today; an invoice is
   * announced once per day in each state.
   */
  async vendorDueScan(today: string = businessDate()) {
    const markedOverdue = await this.payables.markOverdue(today);
    const warn = await this.settings.getNumber('purchasing.vendorDueWarnDays');
    const invoices = await this.prisma.vendorInvoice.findMany({
      where: {
        status: { in: ['UNPAID', 'PART_PAID', 'OVERDUE'] },
        dueDate: { lte: bdToDate(addDays(today, warn)) },
      },
      include: { vendor: { select: { name: true } } },
      orderBy: [{ dueDate: 'asc' }, { invoiceNo: 'asc' }],
    });
    const fresh: {
      id: string;
      key: string;
      line: string;
      overdue: boolean;
      owed: ReturnType<typeof dec>;
    }[] = [];
    for (const i of invoices) {
      const owed = dec(
        vendorInvoiceBalance({
          amount: i.amount.toString(),
          amountPaid: i.amountPaid.toString(),
          writtenOff: i.writtenOffAmount.toString(),
        }),
      );
      if (owed.lte(0)) continue;
      const due = dateToBd(i.dueDate);
      const overdue = due < today;
      const key = `vendor_due:${i.id}:${overdue ? 'OVERDUE' : 'DUE_SOON'}:${today}`;
      if (!(await this.claim(key))) continue;
      const when = overdue
        ? `overdue by ${daysBetween(due, today)} day${daysBetween(due, today) === 1 ? '' : 's'}`
        : due === today
          ? 'due today'
          : `due ${formatBusinessDate(due)}`;
      fresh.push({
        id: i.id,
        key,
        overdue,
        owed,
        line: `• ${i.vendor.name}, invoice ${i.invoiceNo}: ${formatNaira(owed)} ${when}`,
      });
    }
    if (fresh.length > 0) {
      const lines = fresh.map((f) => f.line);
      const shown = lines.slice(0, MAX_LINES);
      if (lines.length > MAX_LINES) shown.push(`…and ${lines.length - MAX_LINES} more.`);
      const overdueCount = fresh.filter((f) => f.overdue).length;
      const total = fresh.reduce((s, f) => s.plus(f.owed), dec(0));
      const title = `${fresh.length} vendor invoice${fresh.length === 1 ? '' : 's'} to pay${
        overdueCount > 0 ? ` (${overdueCount} overdue)` : ''
      }`;
      try {
        for (const userId of await this.userIds(['ADMIN', 'OPS_MANAGER']))
          await this.notifications.notify(userId, 'alert.vendor_payment_due', {
            title,
            body: shown.join('\n'),
            link: '/purchasing/payables',
            entityType: 'VendorInvoice',
            severity: overdueCount > 0 ? 'WARNING' : 'INFO',
            emailTemplate: 'alert.vendor_payment_due',
            emailVars: {
              count: fresh.length,
              overdue: overdueCount,
              total: formatNaira(total),
              items: shown.join('\n'),
            },
          });
      } catch (e) {
        await this.release(fresh.map((f) => f.key));
        this.logger.error(`Could not announce vendor payments due: ${(e as Error).message}`);
        throw e;
      }
    }
    return { markedOverdue, announced: fresh.length };
  }
}
