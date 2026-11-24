import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode } from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { bdToDate } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import type { OutboundMessage, Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { NotificationsService } from './notifications.service';
import { SMS_PROVIDER, type SmsProvider } from './providers/providers';

/** Payslips are sent from the payroll run only (docs/modules/notifications §3): never from here. */
const NOT_RESENDABLE_PREFIXES = ['payslip.'];

/**
 * The message log (Admin only): every email and SMS GDAS has sent or tried to send, what it said, whether it arrived, and a
 * way to send it again (docs/modules/notifications §6). Money redaction is not needed: only Admin can open it.
 */
@Injectable()
export class MessagesLogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
    @Inject(SMS_PROVIDER) private readonly sms: SmsProvider,
  ) {}

  private row(
    m: OutboundMessage,
    names: { customers: Map<string, string>; vendors: Map<string, string> },
  ) {
    return {
      id: m.id,
      channel: m.channel,
      templateKey: m.templateKey,
      to: [m.toAddress, ...m.toMore],
      cc: m.ccAddresses,
      toName: m.toName,
      subject: m.subject,
      status: m.status,
      attempts: m.attempts,
      lastError: m.lastError,
      sentAt: m.sentAt,
      deliveredAt: m.deliveredAt,
      createdAt: m.createdAt,
      customer: m.customerId
        ? { id: m.customerId, name: names.customers.get(m.customerId) ?? null }
        : null,
      vendor: m.vendorId ? { id: m.vendorId, name: names.vendors.get(m.vendorId) ?? null } : null,
      entityType: m.entityType,
      entityId: m.entityId,
    };
  }

  private async names(rows: OutboundMessage[]) {
    const cIds = [...new Set(rows.flatMap((r) => (r.customerId ? [r.customerId] : [])))];
    const vIds = [...new Set(rows.flatMap((r) => (r.vendorId ? [r.vendorId] : [])))];
    const [customers, vendors] = await Promise.all([
      this.prisma.customer.findMany({
        where: { id: { in: cIds } },
        select: { id: true, name: true },
      }),
      this.prisma.vendor.findMany({
        where: { id: { in: vIds } },
        select: { id: true, name: true },
      }),
    ]);
    return {
      customers: new Map(customers.map((c) => [c.id, c.name])),
      vendors: new Map(vendors.map((v) => [v.id, v.name])),
    };
  }

  async list(q: {
    channel?: 'EMAIL' | 'SMS' | undefined;
    status?: OutboundMessage['status'] | undefined;
    templateKey?: string | undefined;
    q?: string | undefined;
    vendorId?: string | undefined;
    customerId?: string | undefined;
    entityType?: string | undefined;
    entityId?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
    page: number;
    pageSize: number;
  }) {
    const where: Prisma.OutboundMessageWhereInput = {
      ...(q.channel ? { channel: q.channel } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.templateKey ? { templateKey: q.templateKey } : {}),
      ...(q.vendorId ? { vendorId: q.vendorId } : {}),
      ...(q.customerId ? { customerId: q.customerId } : {}),
      ...(q.entityType ? { entityType: q.entityType } : {}),
      ...(q.entityId ? { entityId: q.entityId } : {}),
      ...(q.q
        ? {
            OR: [
              { toAddress: { contains: q.q, mode: 'insensitive' } },
              { toName: { contains: q.q, mode: 'insensitive' } },
              { subject: { contains: q.q, mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(q.from || q.to
        ? {
            createdAt: {
              ...(q.from ? { gte: lagosStart(q.from) } : {}),
              ...(q.to ? { lt: lagosStart(q.to, 1) } : {}),
            },
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.outboundMessage.count({ where }),
      this.prisma.outboundMessage.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    const names = await this.names(rows);
    return {
      items: rows.map((r) => this.row(r, names)),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  /** One message with its full text and attachments, and the messages that were re-sends of it or that it re-sent. */
  async get(id: string) {
    const m = await this.prisma.outboundMessage.findUnique({ where: { id } });
    if (!m) throw new AppError(ErrorCode.NOT_FOUND, 'Message not found.');
    const names = await this.names([m]);
    const files = await this.prisma.fileObject.findMany({
      where: {
        id: { in: m.attachmentFileIds.filter((a) => a.startsWith('file:')).map((a) => a.slice(5)) },
      },
      select: { id: true, originalName: true, sizeBytes: true },
    });
    const resends = await this.prisma.auditLog.findMany({
      where: { action: 'MESSAGE_RESENT', entityType: 'OutboundMessage', entityId: m.id },
      orderBy: { at: 'asc' },
      select: { at: true, reason: true, after: true, actorId: true },
    });
    return {
      ...this.row(m, names),
      body: m.body,
      templateVersion: m.templateVersion,
      providerMessageId: m.providerMessageId,
      attachments: files.map((f) => ({ id: f.id, name: f.originalName, sizeBytes: f.sizeBytes })),
      resends: resends.map((r) => ({
        at: r.at,
        reason: r.reason,
        by: r.actorId,
        messageId: (r.after as { messageId?: string } | null)?.messageId ?? null,
      })),
    };
  }

  /**
   * Sends a message again, as a new row. An Admin pressing this is the human step the financial messages need (CLAUDE.md
   * rule 6); a message still waiting to go out, or a payslip, cannot be resent from here.
   */
  async resend(user: AuthUser, id: string, reason: string) {
    const m = await this.prisma.outboundMessage.findUnique({ where: { id } });
    if (!m) throw new AppError(ErrorCode.NOT_FOUND, 'Message not found.');
    if (NOT_RESENDABLE_PREFIXES.some((p) => m.templateKey.startsWith(p)))
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'Payslips are sent from the payroll run, not from here.',
      );
    if (m.status === 'QUEUED')
      throw new AppError(ErrorCode.INVALID_STATE, 'This message is still waiting to be sent.');
    const newId = await this.notifications.requeueCopy(m, user.id);
    await this.audit.record({
      action: 'MESSAGE_RESENT',
      entityType: 'OutboundMessage',
      entityId: m.id,
      reason,
      after: { messageId: newId, channel: m.channel, to: m.toAddress, templateKey: m.templateKey },
    });
    return { id: newId };
  }

  /** What is left on the SMS account, against the level that triggers a warning. The gateway being down is reported, not thrown. */
  async smsBalance() {
    const threshold = await this.settings.getNumber('notifications.smsLowBalance');
    try {
      const b = await this.sms.balance();
      return {
        balance: b.balance,
        currency: b.currency,
        threshold,
        low: b.balance < threshold,
        error: null,
      };
    } catch (e) {
      return { balance: null, currency: null, threshold, low: false, error: (e as Error).message };
    }
  }
}

/** Midnight at the start of a business day in Africa/Lagos (UTC+1, no daylight saving), as a moment in time. */
function lagosStart(bd: string, plusDays = 0): Date {
  const d = bdToDate(bd);
  d.setUTCDate(d.getUTCDate() + plusDays);
  return new Date(d.getTime() - 3_600_000);
}
