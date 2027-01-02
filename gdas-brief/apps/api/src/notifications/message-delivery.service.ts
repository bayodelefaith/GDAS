import { Inject, Injectable, Logger } from '@nestjs/common';
import { nextAllowedSendTime } from '@gdas/shared';
import { UnrecoverableError } from 'bullmq';
import type { Redis } from 'ioredis';
import { APP_ENV } from '../config/app-config.module';
import type { Env } from '../config/env';
import { FILE_STORAGE, type FileStorage } from '../files/file-storage';
import type { OutboundMessage } from '../generated/prisma/client';
import { PdfService } from '../pdf/pdf.service';
import { PrismaService } from '../prisma/prisma.service';
import { MAX_ATTEMPTS } from '../queues/backoff';
import { REDIS } from '../redis/redis.module';
import { SettingsService } from '../settings/settings.service';
import { NotificationsService } from './notifications.service';
import {
  EMAIL_PROVIDER,
  PermanentSendError,
  SMS_PROVIDER,
  type EmailAttachment,
  type EmailProvider,
  type SmsProvider,
} from './providers/providers';
import { textToHtml } from './render';

export type DeliveryOutcome =
  { kind: 'SENT' | 'SUPPRESSED' | 'SKIPPED' } | { kind: 'DEFERRED'; until: Date };

/** Customer messages the customer may opt out of by email. Receipts and invoices they asked for are not among them. */
const isReminder = (templateKey: string) => templateKey.startsWith('customer.reminder');

/**
 * Sends one OutboundMessage (docs/modules/notifications §6). Runs only in the worker. It re-checks every rule at the
 * moment of sending, because things change between queueing and sending: a customer opts out, the clock passes 20:00.
 * Outcomes: SENT, SUPPRESSED (a rule says no, recorded with the reason), DEFERRED (later, same message), SKIPPED (already
 * dealt with). Failures throw: transient ones are retried by the queue, permanent ones are not.
 */
@Injectable()
export class MessageDeliveryService {
  private readonly logger = new Logger(MessageDeliveryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly pdf: PdfService,
    @Inject(EMAIL_PROVIDER) private readonly email: EmailProvider,
    @Inject(SMS_PROVIDER) private readonly sms: SmsProvider,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  async deliver(messageId: string): Promise<DeliveryOutcome> {
    const msg = await this.prisma.outboundMessage.findUnique({ where: { id: messageId } });
    if (!msg || msg.status !== 'QUEUED') return { kind: 'SKIPPED' };
    const now = new Date();
    if (msg.scheduledFor && msg.scheduledFor > now)
      return { kind: 'DEFERRED', until: msg.scheduledFor };

    const reason = await this.suppression(msg);
    if (reason) {
      await this.prisma.outboundMessage.update({
        where: { id: msg.id },
        data: { status: 'SUPPRESSED', lastError: reason },
      });
      return { kind: 'SUPPRESSED' };
    }

    if (msg.channel === 'SMS') {
      const wait = await this.smsWait(msg, now);
      if (wait) return { kind: 'DEFERRED', until: wait };
    }

    const attempts = msg.attempts + 1;
    await this.prisma.outboundMessage.update({ where: { id: msg.id }, data: { attempts } });
    try {
      const sent = msg.channel === 'EMAIL' ? await this.sendEmail(msg) : await this.sendSms(msg);
      await this.prisma.outboundMessage.update({
        where: { id: msg.id },
        data: {
          status: 'SENT',
          providerMessageId: sent.providerMessageId,
          sentAt: new Date(),
          lastError: null,
        },
      });
      await this.afterSent(msg);
      return { kind: 'SENT' };
    } catch (e) {
      const permanent = e instanceof PermanentSendError;
      const final = permanent || attempts >= MAX_ATTEMPTS;
      const why = (e instanceof Error ? e.message : String(e)).slice(0, 500);
      await this.prisma.outboundMessage.update({
        where: { id: msg.id },
        data: { lastError: why, status: final ? 'FAILED' : 'QUEUED' },
      });
      if (final) await this.reportFailure(msg, why);
      // A refused address or number, or the last attempt, ends the job; anything else gets the queue's backoff.
      if (final) throw new UnrecoverableError(why);
      throw e;
    }
  }

  // ------------------------------------------------------------------ rules

  /** Why this message must not go out, or null. */
  private async suppression(msg: OutboundMessage): Promise<string | null> {
    if (msg.channel === 'SMS') {
      const allow = this.env.SMS_ALLOWLIST;
      if (allow && allow.length > 0 && !allow.includes(msg.toAddress))
        return 'Not on the SMS test allowlist';
      const problem = await this.sms.problem();
      if (problem) return problem;
      if (msg.customerId) {
        const c = await this.prisma.customer.findUnique({
          where: { id: msg.customerId },
          select: { consentSms: true, optedOutSmsAt: true },
        });
        if (!c || !c.consentSms) return 'The customer has not agreed to SMS';
        if (c.optedOutSmsAt) return 'The customer has opted out of SMS';
      }
    }
    if (msg.channel === 'EMAIL') {
      const allow = this.env.EMAIL_ALLOWLIST;
      if (
        allow.length > 0 &&
        [msg.toAddress, ...msg.toMore, ...msg.ccAddresses].some(
          (a) => !allow.includes(a.toLowerCase()),
        )
      )
        return 'Not on the email test allowlist';
    }
    if (msg.channel === 'EMAIL' && msg.customerId && isReminder(msg.templateKey)) {
      const c = await this.prisma.customer.findUnique({
        where: { id: msg.customerId },
        select: { consentEmail: true, optedOutEmailAt: true },
      });
      if (!c || !c.consentEmail) return 'The customer has not agreed to email reminders';
      if (c.optedOutEmailAt) return 'The customer has opted out of email';
    }
    return null;
  }

  /** When an SMS must wait, if it must: outside the quiet-hours window (customers only), or over the hourly limit. */
  private async smsWait(msg: OutboundMessage, now: Date): Promise<Date | null> {
    if (msg.customerId) {
      const start = String(await this.settings.get('notifications.quietHoursStart'));
      const end = String(await this.settings.get('notifications.quietHoursEnd'));
      const at = nextAllowedSendTime(now, start, end);
      if (at > now) {
        await this.prisma.outboundMessage.update({
          where: { id: msg.id },
          data: { scheduledFor: at },
        });
        return at;
      }
    }
    const perHour = Number(await this.settings.get('notifications.smsPerHour'));
    const bucket = `gdas:sms:rate:${now.toISOString().slice(0, 13)}`; // one counter per clock hour
    const used = await this.redis.incr(bucket);
    if (used === 1) await this.redis.expire(bucket, 2 * 3600);
    if (used > perHour) {
      const next = new Date(now);
      next.setUTCMinutes(0, 0, 0);
      next.setUTCHours(next.getUTCHours() + 1);
      return next;
    }
    return null;
  }

  // ------------------------------------------------------------------ sending

  private async sendEmail(msg: OutboundMessage) {
    const attachments = await this.attachments(msg);
    return this.email.send({
      to: [msg.toAddress, ...msg.toMore],
      ...(msg.ccAddresses.length > 0 ? { cc: msg.ccAddresses } : {}),
      subject: msg.subject ?? '(no subject)',
      text: msg.body,
      html: textToHtml(msg.body),
      attachments,
    });
  }

  private async sendSms(msg: OutboundMessage) {
    return this.sms.send({ to: msg.toAddress, text: msg.body });
  }

  /**
   * Turns the attachment markers into files. `file:<id>` is a finished file; `doc:<id>` is a document to render now, here in
   * the worker. Once rendered the marker is replaced with the real file id, so a resend does not render it again.
   */
  private async attachments(msg: OutboundMessage): Promise<EmailAttachment[]> {
    const out: EmailAttachment[] = [];
    const resolved: string[] = [];
    for (const m of msg.attachmentFileIds) {
      let fileId = m.startsWith('file:') ? m.slice(5) : m;
      if (m.startsWith('doc:')) {
        const docId = m.slice(4);
        await this.pdf.generate(docId); // returns at once if it is already finished
        const doc = await this.prisma.generatedDocument.findUnique({ where: { id: docId } });
        if (!doc?.fileId) throw new Error(`Document ${docId} could not be rendered`);
        fileId = doc.fileId;
      }
      const file = await this.prisma.fileObject.findUnique({ where: { id: fileId } });
      if (!file) throw new PermanentSendError(`Attachment ${fileId} no longer exists`);
      out.push({
        filename: file.originalName ?? 'document.pdf',
        contentType: file.mimeType,
        content: await this.storage.get(file.key),
      });
      resolved.push(`file:${fileId}`);
    }
    if (resolved.length > 0 && resolved.join() !== msg.attachmentFileIds.join()) {
      await this.prisma.outboundMessage.update({
        where: { id: msg.id },
        data: { attachmentFileIds: resolved },
      });
    }
    return out;
  }

  private async afterSent(msg: OutboundMessage): Promise<void> {
    if (msg.templateKey === 'sale.receipt' && msg.entityType === 'Sale' && msg.entityId) {
      await this.prisma.sale.updateMany({
        where: { id: msg.entityId },
        data: { receiptEmailedAt: new Date() },
      });
    }
  }

  /** Every failure that is final goes to the Admin's bell, so a message that never arrived is not a silent loss. */
  async reportFailure(msg: OutboundMessage, reason: string): Promise<void> {
    try {
      await this.notifications.inAppToAdmins({
        type: 'alert.message_failed',
        title: 'A message could not be sent',
        body: `The ${msg.channel === 'SMS' ? 'SMS' : 'email'} to ${msg.toAddress} failed: ${reason}`,
        severity: 'WARNING',
        entityType: 'OutboundMessage',
        entityId: msg.id,
      });
    } catch (e) {
      this.logger.error(
        `Could not raise the failed-message alert for ${msg.id}: ${(e as Error).message}`,
      );
    }
  }
}
