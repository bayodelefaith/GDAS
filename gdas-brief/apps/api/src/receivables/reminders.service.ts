import { Injectable } from '@nestjs/common';
import {
  addBusinessDays,
  businessDate,
  dec,
  ErrorCode,
  formatBusinessDate,
  formatNaira,
  Role,
  selectReminders,
  toMoneyString,
  type ReminderKind,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { COUNTED_STATUSES } from './receivables.service';

const REMINDER_TEMPLATES = ['customer.reminder_due', 'customer.reminder_overdue'] as const;

/** One invoice in a draft batch, as it stood when the draft was made. */
export interface ReminderItem {
  invoiceId: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  kind: ReminderKind;
  balance: string;
  dueDate: string;
  /** Where it will go, decided by what the customer agreed to. Empty means there is nobody we may contact. */
  channels: ('EMAIL' | 'SMS')[];
  /** Filled in when the batch is approved: the queued message for each channel. */
  queued?: Partial<Record<'EMAIL' | 'SMS', string | null>>;
  /** Why an item was not sent at approval time (it was paid in the meantime, for example). */
  skipped?: string;
}

/**
 * Payment reminders (docs/modules/sales-pos §8). The daily job drafts a batch; nothing is sent until the Admin approves
 * it (CLAUDE.md rule 6: nothing financial leaves the building automatically). Customer-facing text carries only the
 * invoice number, the amount due and the due date.
 */
@Injectable()
export class RemindersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  // ------------------------------------------------------------------ drafting

  /**
   * Makes today's draft: every open invoice that falls due within `sales.reminderDaysBeforeDue` days or is overdue, left
   * out if it was reminded in the last `sales.reminderRepeatDays` days. An older draft nobody approved is superseded, so
   * the Admin always sees one batch, the current one. Returns `batchId: null` when there is nothing to remind.
   */
  async generateDraft(
    today: string = businessDate(),
  ): Promise<{ batchId: string | null; items: number }> {
    const daysBefore = await this.settings.getNumber('sales.reminderDaysBeforeDue');
    const repeatDays = await this.settings.getNumber('sales.reminderRepeatDays');

    const open = await this.prisma.invoice.findMany({
      where: {
        status: { in: [...COUNTED_STATUSES] },
        dueDate: { lte: bdToDate(addBusinessDays(today, daysBefore)) },
        customer: { isActive: true },
      },
      include: { customer: true },
      orderBy: [{ dueDate: 'asc' }, { number: 'asc' }],
    });
    if (open.length === 0) return this.supersede([]);

    // When each invoice was last reminded: the newest reminder message that was not refused or lost.
    const last = await this.prisma.outboundMessage.groupBy({
      by: ['entityId'],
      where: {
        entityType: 'Invoice',
        entityId: { in: open.map((i) => i.id) },
        templateKey: { in: [...REMINDER_TEMPLATES] },
        status: { notIn: ['FAILED', 'SUPPRESSED'] },
      },
      _max: { createdAt: true },
    });
    const lastOn = new Map(
      last.map((l) => [l.entityId!, l._max.createdAt ? businessDate(l._max.createdAt) : null]),
    );

    const picked = selectReminders({
      today,
      daysBeforeDue: daysBefore,
      repeatDays,
      invoices: open.map((i) => ({
        id: i.id,
        dueDate: dateToBd(i.dueDate),
        balance: dec(i.amount.toString()).minus(i.amountPaid.toString()),
        lastRemindedOn: lastOn.get(i.id) ?? null,
      })),
    });
    const kindOf = new Map(picked.map((p) => [p.id, p.kind]));

    const items: ReminderItem[] = open
      .filter((i) => kindOf.has(i.id))
      .map((i) => {
        const c = i.customer;
        const channels: ('EMAIL' | 'SMS')[] = [];
        if (c.email && c.consentEmail && !c.optedOutEmailAt) channels.push('EMAIL');
        if (c.phone && c.consentSms && !c.optedOutSmsAt) channels.push('SMS');
        return {
          invoiceId: i.id,
          invoiceNumber: i.number,
          customerId: c.id,
          customerName: c.name,
          kind: kindOf.get(i.id)!,
          balance: toMoneyString(dec(i.amount.toString()).minus(i.amountPaid.toString())),
          dueDate: dateToBd(i.dueDate),
          channels,
        };
      });
    return this.supersede(items);
  }

  private async supersede(
    items: ReminderItem[],
  ): Promise<{ batchId: string | null; items: number }> {
    return this.prisma.$transaction(async (tx) => {
      // Yesterday's unapproved draft is replaced by today's, never left to pile up beside it.
      await tx.reminderBatch.updateMany({
        where: { status: 'DRAFT' },
        data: { status: 'CANCELLED' },
      });
      if (items.length === 0) return { batchId: null, items: 0 };
      const batch = await tx.reminderBatch.create({
        data: { status: 'DRAFT', items: items as unknown as Prisma.InputJsonValue },
      });
      await this.audit.record(
        {
          action: 'REMINDER_BATCH_DRAFTED',
          entityType: 'ReminderBatch',
          entityId: batch.id,
          after: { invoices: items.length },
          actorId: null,
        },
        tx,
      );
      const reachable = items.filter((i) => i.channels.length > 0).length;
      await this.notifications.inAppToAdmins(
        {
          type: 'approval.requested',
          title: 'Payment reminders are ready',
          body: `${reachable} of ${items.length} invoice${items.length === 1 ? '' : 's'} can be reminded. Review and approve to send.`,
          link: '/reminders',
          entityType: 'ReminderBatch',
          entityId: batch.id,
        },
        tx,
      );
      return { batchId: batch.id, items: items.length };
    });
  }

  // ------------------------------------------------------------------ reading

  private view(b: Prisma.ReminderBatchGetPayload<object>) {
    const items = (b.items as unknown as ReminderItem[]) ?? [];
    return {
      id: b.id,
      status: b.status,
      createdAt: b.createdAt,
      approvedById: b.approvedById,
      approvedAt: b.approvedAt,
      counts: {
        invoices: items.length,
        email: items.filter((i) => i.channels.includes('EMAIL')).length,
        sms: items.filter((i) => i.channels.includes('SMS')).length,
        unreachable: items.filter((i) => i.channels.length === 0).length,
      },
      items,
    };
  }

  async drafts() {
    const rows = await this.prisma.reminderBatch.findMany({
      where: { status: 'DRAFT' },
      orderBy: { createdAt: 'desc' },
    });
    return { items: rows.map((r) => this.view(r)) };
  }

  async get(id: string) {
    const b = await this.prisma.reminderBatch.findUnique({ where: { id } });
    if (!b) throw new AppError(ErrorCode.NOT_FOUND, 'Reminder batch not found.');
    return this.view(b);
  }

  // ------------------------------------------------------------------ approving

  /**
   * ADMIN approves a batch and the messages are queued. Each invoice is looked at again first: one that was paid since the
   * draft is skipped, and the amount in the message is what is owed now, not what was owed when the draft was made.
   */
  async approve(user: AuthUser, id: string) {
    if (user.role !== Role.ADMIN)
      throw new AppError(ErrorCode.FORBIDDEN, 'Only the Admin can approve payment reminders.');
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "reminder_batches" WHERE "id" = ${id} FOR UPDATE`;
      const batch = await tx.reminderBatch.findUnique({ where: { id } });
      if (!batch) throw new AppError(ErrorCode.NOT_FOUND, 'Reminder batch not found.');
      if (batch.status !== 'DRAFT') {
        throw new AppError(
          ErrorCode.INVALID_STATE,
          `This batch is already ${batch.status.toLowerCase()}.`,
        );
      }
      const company = String(
        (await this.settings.get('company.legalName', undefined, tx)) ?? 'GDAS',
      );
      const items = (batch.items as unknown as ReminderItem[]) ?? [];
      let queued = 0;
      const done: ReminderItem[] = [];

      for (const item of items) {
        const inv = await tx.invoice.findUnique({
          where: { id: item.invoiceId },
          include: { customer: true },
        });
        const balance = inv ? dec(inv.amount.toString()).minus(inv.amountPaid.toString()) : dec(0);
        if (
          !inv ||
          !(COUNTED_STATUSES as readonly string[]).includes(inv.status) ||
          balance.lte(0)
        ) {
          done.push({ ...item, skipped: 'Paid or closed since the draft' });
          continue;
        }
        const c = inv.customer;
        const templateKey =
          item.kind === 'DUE' ? 'customer.reminder_due' : 'customer.reminder_overdue';
        const vars = {
          firstName: c.name.trim().split(/\s+/)[0] || 'customer',
          invoiceNumber: inv.number,
          amount: formatNaira(balance),
          dueDate: formatBusinessDate(dateToBd(inv.dueDate)),
          companyName: company,
        };
        const result: ReminderItem['queued'] = {};
        if (item.channels.includes('EMAIL') && c.email) {
          result.EMAIL = await this.notifications.sendEmail(
            {
              templateKey,
              to: c.email,
              toName: c.name,
              customerId: c.id,
              vars,
              entityType: 'Invoice',
              entityId: inv.id,
              triggeredById: user.id,
            },
            tx,
          );
        }
        if (item.channels.includes('SMS') && c.phone) {
          result.SMS = await this.notifications.sendSms(
            {
              templateKey,
              to: c.phone,
              customerId: c.id,
              vars,
              entityType: 'Invoice',
              entityId: inv.id,
              triggeredById: user.id,
            },
            tx,
          );
        }
        queued += Object.values(result).filter(Boolean).length;
        done.push({ ...item, balance: toMoneyString(balance), queued: result });
      }

      await tx.reminderBatch.update({
        where: { id },
        data: {
          status: 'SENT',
          approvedById: user.id,
          approvedAt: new Date(),
          items: done as unknown as Prisma.InputJsonValue,
        },
      });
      await this.audit.record(
        {
          action: 'REMINDER_BATCH_APPROVED',
          entityType: 'ReminderBatch',
          entityId: id,
          before: { status: 'DRAFT' },
          after: {
            status: 'SENT',
            invoices: items.length,
            messagesQueued: queued,
            skipped: done.filter((d) => d.skipped).length,
          },
        },
        tx,
      );
    });
    return this.get(id);
  }

  async reject(user: AuthUser, id: string, reason: string) {
    if (user.role !== Role.ADMIN)
      throw new AppError(ErrorCode.FORBIDDEN, 'Only the Admin can reject payment reminders.');
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "reminder_batches" WHERE "id" = ${id} FOR UPDATE`;
      const batch = await tx.reminderBatch.findUnique({ where: { id } });
      if (!batch) throw new AppError(ErrorCode.NOT_FOUND, 'Reminder batch not found.');
      if (batch.status !== 'DRAFT') {
        throw new AppError(
          ErrorCode.INVALID_STATE,
          `This batch is already ${batch.status.toLowerCase()}.`,
        );
      }
      await tx.reminderBatch.update({ where: { id }, data: { status: 'CANCELLED' } });
      await this.audit.record(
        {
          action: 'REMINDER_BATCH_REJECTED',
          entityType: 'ReminderBatch',
          entityId: id,
          before: { status: 'DRAFT' },
          after: { status: 'CANCELLED' },
          reason,
        },
        tx,
      );
    });
    return this.get(id);
  }
}
