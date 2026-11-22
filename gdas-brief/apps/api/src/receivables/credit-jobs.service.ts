import { Injectable, Logger } from '@nestjs/common';
import { businessDate, dec, formatBusinessDate, formatNaira, shouldAutoPause } from '@gdas/shared';
import { dateToBd } from '../common/business-date';
import { CustomersService } from '../customers/customers.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { COUNTED_STATUSES, ReceivablesService } from './receivables.service';
import { RemindersService } from './reminders.service';

export interface OverdueScanResult {
  markedOverdue: number;
  paused: { customerId: string; name: string }[];
  draft: { batchId: string | null; items: number };
}

/**
 * The daily credit routine (docs/modules/notifications-jobs §4 `receivables.overdueScan`, docs/05 §9). In order: mark
 * invoices that are past due as OVERDUE; pause the credit of any approved customer who is overdue by more than
 * `sales.creditPauseDaysOverdue` days (unless `sales.creditAutoPauseEnabled` is off) and tell the Admin; draft the
 * payment reminders for the Admin to approve. Safe to run twice in a day: every step is a no-op the second time.
 */
@Injectable()
export class CreditJobsService {
  private readonly logger = new Logger(CreditJobsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly receivables: ReceivablesService,
    private readonly customers: CustomersService,
    private readonly reminders: RemindersService,
    private readonly notifications: NotificationsService,
  ) {}

  async overdueScan(today: string = businessDate()): Promise<OverdueScanResult> {
    const markedOverdue = await this.receivables.markOverdue(today);
    const paused = await this.autoPause(today);
    const draft = await this.reminders.generateDraft(today);
    return { markedOverdue, paused, draft };
  }

  private async autoPause(today: string): Promise<{ customerId: string; name: string }[]> {
    const enabled = await this.settings.getBoolean('sales.creditAutoPauseEnabled');
    if (!enabled) return [];
    const days = await this.settings.getNumber('sales.creditPauseDaysOverdue');

    // Only customers who can currently buy on credit and have something open: the rest cannot be paused.
    const candidates = await this.prisma.customer.findMany({
      where: {
        creditStatus: 'APPROVED',
        invoices: { some: { status: { in: [...COUNTED_STATUSES] } } },
      },
      include: {
        invoices: { where: { status: { in: [...COUNTED_STATUSES] } }, orderBy: { dueDate: 'asc' } },
      },
    });

    const out: { customerId: string; name: string }[] = [];
    for (const c of candidates) {
      const open = c.invoices.map((i) => ({
        dueDate: dateToBd(i.dueDate),
        balance: dec(i.amount.toString()).minus(i.amountPaid.toString()),
      }));
      if (!shouldAutoPause(open, today, days)) continue;
      const worst = c.invoices[0]!; // the oldest due date
      const reason = `Invoice ${worst.number} is more than ${days} days overdue`;
      if (!(await this.customers.autoPause(c.id, reason))) continue;
      out.push({ customerId: c.id, name: c.name });
      await this.tellAdmins(c.id, c.name, worst, days);
    }
    return out;
  }

  /** The Admin is told when credit is paused (docs/modules/notifications §3): in the bell, and by email unless they opted out. */
  private async tellAdmins(
    customerId: string,
    name: string,
    invoice: {
      number: string;
      amount: { toString(): string };
      amountPaid: { toString(): string };
      dueDate: Date;
    },
    days: number,
  ): Promise<void> {
    const admins = await this.prisma.user.findMany({
      where: { role: 'ADMIN', status: 'ACTIVE' },
      select: { id: true },
    });
    const balance = dec(invoice.amount.toString()).minus(invoice.amountPaid.toString());
    for (const a of admins) {
      try {
        await this.notifications.notify(a.id, 'alert.credit_paused', {
          title: 'Credit paused',
          body: `${name}'s credit was paused: invoice ${invoice.number} is more than ${days} days overdue.`,
          link: `/customers/${customerId}`,
          entityType: 'Customer',
          entityId: customerId,
          severity: 'WARNING',
          emailTemplate: 'alert.credit_paused',
          emailVars: {
            customerName: name,
            invoiceNumber: invoice.number,
            amount: formatNaira(balance),
            dueDate: formatBusinessDate(dateToBd(invoice.dueDate)),
            days,
          },
        });
      } catch (e) {
        this.logger.error(
          `Could not tell admin ${a.id} that ${name}'s credit was paused: ${(e as Error).message}`,
        );
      }
    }
  }
}
