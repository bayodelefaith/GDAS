import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import {
  type Channel,
  effectivePreference,
  ErrorCode,
  NOTIFICATION_TYPES,
  notificationTypeByKey,
  QueueName,
  type Role,
} from '@gdas/shared';
import type { Queue } from 'bullmq';
import { AppError } from '../common/app-error';
import type { AuthUser } from '../common/request-context';
import type { OutboundMessage, Prisma } from '../generated/prisma/client';
import { PdfService, type DocumentRequest } from '../pdf/pdf.service';
import { PrismaService } from '../prisma/prisma.service';
import { renderMessage } from './render';

type Db = PrismaService | Prisma.TransactionClient;

/** A short pause before the worker looks at a new message, so the transaction that created it has committed. */
const ENQUEUE_DELAY_MS = 1500;

export interface InAppInput {
  userId: string;
  type: string;
  title: string;
  body: string;
  link?: string;
  entityType?: string;
  entityId?: string;
  severity?: 'INFO' | 'WARNING' | 'CRITICAL';
}

export interface EmailInput {
  templateKey: string;
  to: string;
  /** Further people the same email is addressed to. */
  toMore?: string[];
  /** Copied in (an Admin and the sender, on a purchase order). */
  cc?: string[];
  toName?: string;
  userId?: string;
  customerId?: string;
  vendorId?: string;
  /** Wording the sender changed on the Send screen. The template still decides the version and the key. */
  subjectOverride?: string | null;
  bodyOverride?: string | null;
  vars: Record<string, unknown>;
  entityType?: string;
  entityId?: string;
  triggeredById?: string;
  /** PDFs to attach. They are rendered by the email worker just before sending. */
  documents?: DocumentRequest[];
  /** Files already stored (a workbook, say) to attach as they are. */
  fileIds?: string[];
}

export interface SmsInput {
  templateKey: string;
  /** E.164. */
  to: string;
  vars: Record<string, unknown>;
  customerId?: string;
  vendorId?: string;
  bodyOverride?: string | null;
  entityType?: string;
  entityId?: string;
  triggeredById?: string;
  /** Hold the message until then (quiet hours). */
  scheduledFor?: Date;
}

/**
 * Notifications: in-app rows (the bell), and email and SMS as OutboundMessage rows that a worker delivers. A message is
 * always written first and queued second; a crash between the two is caught by `requeueStragglers`, so nothing is lost
 * and nothing is sent from inside a web request (docs/modules/notifications §6).
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly pdf: PdfService,
    @InjectQueue(QueueName.EMAIL) private readonly emailQueue: Queue,
    @InjectQueue(QueueName.SMS) private readonly smsQueue: Queue,
  ) {}

  // ------------------------------------------------------------------ in-app

  async inApp(input: InAppInput, db: Db = this.prisma): Promise<void> {
    await db.inAppNotification.create({
      data: {
        userId: input.userId,
        type: input.type,
        title: input.title,
        body: input.body,
        link: input.link ?? null,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        severity: input.severity ?? 'INFO',
      },
    });
  }

  async inAppToAdmins(input: Omit<InAppInput, 'userId'>, db: Db = this.prisma): Promise<void> {
    const admins = await db.user.findMany({
      where: { role: 'ADMIN', status: 'ACTIVE' },
      select: { id: true },
    });
    for (const a of admins) await this.inApp({ ...input, userId: a.id }, db);
  }

  // ------------------------------------------------------------------ templates and queueing

  /** The newest active version of a template, rendered. Null when there is none: a missing template never breaks a flow. */
  private async render(
    db: Db,
    key: string,
    channel: Channel,
    vars: Record<string, unknown>,
  ): Promise<{ version: number; subject: string | null; body: string } | null> {
    const tpl = await db.notificationTemplate.findFirst({
      where: { key, channel, isActive: true },
      orderBy: { version: 'desc' },
    });
    if (!tpl) {
      this.logger.warn(`No active ${channel} template "${key}"; nothing queued.`);
      return null;
    }
    try {
      const out = renderMessage(
        {
          key: tpl.key,
          subject: tpl.subject,
          body: tpl.body,
          allowedFieldClasses: tpl.allowedFieldClasses,
        },
        vars,
      );
      return { version: tpl.version, ...out };
    } catch (e) {
      // A template edited to use a field it may not carry is refused, loudly, and the message is not sent.
      this.logger.error(`Template "${key}" could not be rendered: ${(e as Error).message}`);
      return null;
    }
  }

  /** What a template would say with these values, without sending or storing anything. Null when there is no template. */
  previewTemplate(
    key: string,
    channel: Channel,
    vars: Record<string, unknown>,
  ): Promise<{ version: number; subject: string | null; body: string } | null> {
    return this.render(this.prisma, key, channel, vars);
  }

  private async enqueue(
    queue: Queue,
    messageId: string,
    delayMs = ENQUEUE_DELAY_MS,
  ): Promise<void> {
    try {
      await queue.add(
        'send',
        { messageId },
        { jobId: messageId, delay: Math.max(ENQUEUE_DELAY_MS, delayMs) },
      );
    } catch (e) {
      // The row is safe in the database; the sweep will queue it.
      this.logger.error(`Could not queue message ${messageId}: ${(e as Error).message}`);
    }
  }

  /** Renders the newest active template for the key and stores a QUEUED email, then queues its delivery. */
  async queueEmail(input: EmailInput, db: Db = this.prisma): Promise<string | null> {
    const out = await this.render(db, input.templateKey, 'EMAIL', input.vars);
    if (!out) return null;

    const markers: string[] = [];
    for (const id of input.fileIds ?? []) markers.push(`file:${id}`);
    for (const d of input.documents ?? []) {
      const prepared = await this.pdf.prepareForEmail(
        input.triggeredById ?? input.userId ?? 'system',
        d,
      );
      markers.push('fileId' in prepared ? `file:${prepared.fileId}` : `doc:${prepared.documentId}`);
    }

    const msg = await db.outboundMessage.create({
      data: {
        channel: 'EMAIL',
        templateKey: input.templateKey,
        templateVersion: out.version,
        toAddress: input.to,
        toMore: input.toMore ?? [],
        ccAddresses: input.cc ?? [],
        toName: input.toName ?? null,
        userId: input.userId ?? null,
        customerId: input.customerId ?? null,
        vendorId: input.vendorId ?? null,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        subject: input.subjectOverride ?? out.subject,
        body: input.bodyOverride ?? out.body,
        attachmentFileIds: markers,
        triggeredById: input.triggeredById ?? null,
        status: 'QUEUED',
      },
    });
    await this.enqueue(this.emailQueue, msg.id);
    return msg.id;
  }

  /** Same as `queueEmail`, named for the new callers. */
  sendEmail(input: EmailInput, db: Db = this.prisma): Promise<string | null> {
    return this.queueEmail(input, db);
  }

  /** Renders an SMS template and queues it. Consent, opt-out, quiet hours and the allowlist are checked again at send time. */
  async sendSms(input: SmsInput, db: Db = this.prisma): Promise<string | null> {
    const out = await this.render(db, input.templateKey, 'SMS', input.vars);
    if (!out) return null;
    const msg = await db.outboundMessage.create({
      data: {
        channel: 'SMS',
        templateKey: input.templateKey,
        templateVersion: out.version,
        toAddress: input.to,
        customerId: input.customerId ?? null,
        vendorId: input.vendorId ?? null,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        body: input.bodyOverride ?? out.body,
        attachmentFileIds: [],
        triggeredById: input.triggeredById ?? null,
        scheduledFor: input.scheduledFor ?? null,
        status: 'QUEUED',
      },
    });
    const wait = input.scheduledFor ? input.scheduledFor.getTime() - Date.now() : 0;
    await this.enqueue(this.smsQueue, msg.id, wait);
    return msg.id;
  }

  /**
   * Sends a message again: a new row with the same wording, recipients and attachments, queued for delivery. The original
   * stays as it was, so the log shows both. Returns the new message's id.
   */
  async requeueCopy(original: OutboundMessage, triggeredById: string): Promise<string> {
    const copy = await this.prisma.outboundMessage.create({
      data: {
        channel: original.channel,
        templateKey: original.templateKey,
        templateVersion: original.templateVersion,
        toAddress: original.toAddress,
        toMore: original.toMore,
        ccAddresses: original.ccAddresses,
        toName: original.toName,
        customerId: original.customerId,
        vendorId: original.vendorId,
        employeeId: original.employeeId,
        userId: original.userId,
        entityType: original.entityType,
        entityId: original.entityId,
        subject: original.subject,
        body: original.body,
        attachmentFileIds: original.attachmentFileIds,
        triggeredById,
        status: 'QUEUED',
      },
    });
    await this.enqueue(original.channel === 'EMAIL' ? this.emailQueue : this.smsQueue, copy.id);
    return copy.id;
  }

  /**
   * Safety net, run every minute by the worker: queues any message that is still waiting but whose job was never added
   * (the process died between saving it and queueing it) or was lost. Adding a job for a message that already has one is
   * harmless: the job id is the message id, and a sent message is skipped.
   */
  async requeueStragglers(): Promise<number> {
    const now = new Date();
    const old = new Date(now.getTime() - 60_000);
    const rows = await this.prisma.outboundMessage.findMany({
      where: {
        status: 'QUEUED',
        createdAt: { lt: old },
        OR: [{ scheduledFor: null }, { scheduledFor: { lte: now } }],
      },
      select: { id: true, channel: true },
      take: 500,
    });
    for (const r of rows) {
      if (r.channel === 'EMAIL') await this.enqueue(this.emailQueue, r.id);
      else if (r.channel === 'SMS') await this.enqueue(this.smsQueue, r.id);
    }
    return rows.length;
  }

  // ------------------------------------------------------------------ preferences

  async listPreferences(user: AuthUser) {
    const saved = await this.prisma.notificationPreference.findMany({ where: { userId: user.id } });
    return {
      items: NOTIFICATION_TYPES.map((def) => {
        const p = effectivePreference(
          def,
          user.role,
          saved.find((s) => s.type === def.key),
        );
        return { type: def.key, label: def.label, channels: def.channels, ...p };
      }),
    };
  }

  async setPreference(
    user: AuthUser,
    input: {
      type: string;
      email?: boolean | undefined;
      inApp?: boolean | undefined;
      digest?: boolean | undefined;
    },
  ) {
    const def = notificationTypeByKey(input.type);
    if (!def)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'That is not a kind of notification.');
    const current = effectivePreference(def, user.role, await this.stored(user.id, def.key));
    if (current.mandatory && (input.email === false || input.inApp === false)) {
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'This notification cannot be switched off for your role.',
      );
    }
    const next = {
      email: input.email ?? current.email,
      inApp: input.inApp ?? current.inApp,
      digest: input.digest ?? current.digest,
    };
    await this.prisma.notificationPreference.upsert({
      where: { userId_type: { userId: user.id, type: def.key } },
      create: { userId: user.id, type: def.key, ...next },
      update: next,
    });
    return this.listPreferences(user);
  }

  private async stored(userId: string, type: string) {
    return this.prisma.notificationPreference.findUnique({
      where: { userId_type: { userId, type } },
    });
  }

  /**
   * An alert for one person, honouring their choices: in-app and/or email, each only if their preference (or a mandatory
   * rule for their role) says so and the type uses that channel.
   */
  async notify(
    userId: string,
    type: string,
    payload: Omit<InAppInput, 'userId' | 'type'> & {
      emailTemplate?: string;
      emailVars?: Record<string, unknown>;
    },
  ): Promise<{ inApp: boolean; email: boolean }> {
    const def = notificationTypeByKey(type);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, role: true, status: true },
    });
    if (!def || !user || user.status !== 'ACTIVE') return { inApp: false, email: false };
    const pref = effectivePreference(def, user.role as Role, await this.stored(userId, type));
    let sentEmail = false;
    if (pref.inApp) await this.inApp({ ...payload, userId, type });
    if (pref.email && user.email && payload.emailTemplate) {
      sentEmail =
        (await this.queueEmail({
          templateKey: payload.emailTemplate,
          to: user.email,
          toName: user.name,
          userId,
          vars: payload.emailVars ?? { name: user.name },
          ...(payload.entityType ? { entityType: payload.entityType } : {}),
          ...(payload.entityId ? { entityId: payload.entityId } : {}),
        })) !== null;
    }
    return { inApp: pref.inApp, email: sentEmail };
  }

  // ------------------------------------------------------------------ the bell

  async listMine(
    user: AuthUser,
    q: { unread?: string | undefined; page: number; pageSize: number },
  ) {
    const where: Prisma.InAppNotificationWhereInput = {
      userId: user.id,
      ...(q.unread === 'true' ? { readAt: null } : {}),
    };
    const [total, unread, items] = await Promise.all([
      this.prisma.inAppNotification.count({ where }),
      this.prisma.inAppNotification.count({ where: { userId: user.id, readAt: null } }),
      this.prisma.inAppNotification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return { items, unread, total, page: q.page, pageSize: q.pageSize };
  }

  async unreadCount(user: AuthUser): Promise<{ unread: number }> {
    return {
      unread: await this.prisma.inAppNotification.count({
        where: { userId: user.id, readAt: null },
      }),
    };
  }

  /** Only my own notifications can be marked read: someone else's id is simply "not found". */
  async markRead(user: AuthUser, id: string): Promise<{ unread: number }> {
    const res = await this.prisma.inAppNotification.updateMany({
      where: { id, userId: user.id, readAt: null },
      data: { readAt: new Date() },
    });
    if (res.count === 0) {
      const exists = await this.prisma.inAppNotification.findFirst({
        where: { id, userId: user.id },
        select: { id: true },
      });
      if (!exists) throw new AppError(ErrorCode.NOT_FOUND, 'Notification not found.');
    }
    return this.unreadCount(user);
  }

  async markAllRead(user: AuthUser): Promise<{ unread: number }> {
    await this.prisma.inAppNotification.updateMany({
      where: { userId: user.id, readAt: null },
      data: { readAt: new Date() },
    });
    return { unread: 0 };
  }
}
