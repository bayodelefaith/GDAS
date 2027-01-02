import { createHash, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ErrorCode } from '@gdas/shared';
import { AppError } from '../../common/app-error';
import { APP_ENV } from '../../config/app-config.module';
import type { Env } from '../../config/env';
import { PrismaService } from '../../prisma/prisma.service';
import { MessageDeliveryService } from '../message-delivery.service';
import { smsWebhookToken } from '../sms-accounts.service';
import { type BrevoEvent, parseBrevoEvent } from './brevo';
import {
  isTrustedSnsUrl,
  isTrustedSubscribeUrl,
  parseSesEvent,
  verifySnsSignature,
  type SnsMessage,
} from './sns';

const TYPES = ['Notification', 'SubscriptionConfirmation', 'UnsubscribeConfirmation'];
const REQUIRED = [
  'MessageId',
  'TopicArn',
  'Message',
  'Timestamp',
  'SignatureVersion',
  'Signature',
  'SigningCertURL',
];
const FETCH_TIMEOUT_MS = 5000;
const MAX_CACHED_CERTS = 10;

/**
 * What the mail and SMS providers tell us after sending: delivered, bounced, failed (docs/modules/notifications §6).
 * These routes are open to the internet, so each call proves where it came from: SES events through the signature SNS puts
 * on them, SMS delivery reports through a shared secret. A call that fails the proof changes nothing.
 */
@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);
  private readonly certs = new Map<string, string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly delivery: MessageDeliveryService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  private async fetchText(url: string): Promise<string> {
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`${url} answered ${res.status}`);
    return res.text();
  }

  private async certificate(url: string): Promise<string> {
    const known = this.certs.get(url);
    if (known) return known;
    const pem = await this.fetchText(url);
    if (this.certs.size >= MAX_CACHED_CERTS) this.certs.clear();
    this.certs.set(url, pem);
    return pem;
  }

  // ------------------------------------------------------------------------------------------------ SES through SNS

  private parseSns(raw: unknown): SnsMessage {
    let body: unknown = raw;
    if (typeof raw === 'string') {
      try {
        body = JSON.parse(raw);
      } catch {
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Not a notification.');
      }
    }
    const m = body as Record<string, unknown> | null;
    if (
      !m ||
      typeof m !== 'object' ||
      !TYPES.includes(String(m.Type)) ||
      REQUIRED.some((k) => typeof m[k] !== 'string')
    )
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Not a notification.');
    return m as unknown as SnsMessage;
  }

  async handleSes(raw: unknown): Promise<{ ok: true; handled?: string; confirmed?: boolean }> {
    const topic = this.env.SES_WEBHOOK_TOPIC_ARN;
    // Not set up: behave as if the route does not exist.
    if (!topic) throw new AppError(ErrorCode.NOT_FOUND, 'Not found.');
    const m = this.parseSns(raw);
    if (m.TopicArn !== topic || !isTrustedSnsUrl(m.SigningCertURL))
      throw new AppError(ErrorCode.FORBIDDEN, 'Not accepted.');
    let pem: string;
    try {
      pem = await this.certificate(m.SigningCertURL);
    } catch (e) {
      this.logger.warn(`Could not fetch the SNS certificate: ${(e as Error).message}`);
      throw new AppError(ErrorCode.FORBIDDEN, 'Not accepted.');
    }
    if (!verifySnsSignature(m, pem)) throw new AppError(ErrorCode.FORBIDDEN, 'Not accepted.');

    if (m.Type === 'SubscriptionConfirmation') {
      if (!m.SubscribeURL || !isTrustedSubscribeUrl(m.SubscribeURL))
        throw new AppError(ErrorCode.FORBIDDEN, 'Not accepted.');
      await this.fetchText(m.SubscribeURL);
      this.logger.log('Confirmed the SES notification subscription.');
      return { ok: true, confirmed: true };
    }
    if (m.Type !== 'Notification') return { ok: true };

    const event = parseSesEvent(m.Message);
    if (!event) return { ok: true, handled: 'ignored' };
    // A temporary bounce (full mailbox) is retried by SES itself; only a permanent one means the address is bad.
    if (event.kind === 'BOUNCED' && !event.permanent)
      return { ok: true, handled: 'temporary bounce' };
    return this.applyEmailEvent(event);
  }

  // ------------------------------------------------------------------------------------------------ Brevo

  async handleBrevo(
    secret: string | undefined,
    body: unknown,
  ): Promise<{ ok: true; handled?: string }> {
    const expected = this.env.BREVO_WEBHOOK_SECRET;
    if (!expected) throw new AppError(ErrorCode.NOT_FOUND, 'Not found.');
    if (!this.sameSecret(secret, expected))
      throw new AppError(ErrorCode.FORBIDDEN, 'Not accepted.');
    const events = (Array.isArray(body) ? body : [body]).slice(0, 100);
    let handled = 'ignored';
    for (const one of events) {
      const event = parseBrevoEvent(one);
      if (event) handled = (await this.applyEmailEvent(event)).handled;
    }
    return { ok: true, handled };
  }

  /** What an email provider says happened to a message we sent. */
  private async applyEmailEvent(
    event: Pick<BrevoEvent, 'providerMessageId' | 'kind'> & { reason?: string; at?: Date | null },
  ): Promise<{ ok: true; handled: string }> {
    const msg = await this.prisma.outboundMessage.findFirst({
      where: { providerMessageId: event.providerMessageId, channel: 'EMAIL' },
    });
    if (!msg) return { ok: true, handled: 'unknown message' };

    if (event.kind === 'DELIVERED') {
      const r = await this.prisma.outboundMessage.updateMany({
        where: { id: msg.id, status: 'SENT' },
        data: { status: 'DELIVERED', deliveredAt: event.at ?? new Date() },
      });
      return { ok: true, handled: r.count > 0 ? 'delivered' : 'already known' };
    }
    if (event.kind === 'BOUNCED') {
      const reason = `Bounced: ${event.reason}`.slice(0, 500);
      const r = await this.prisma.outboundMessage.updateMany({
        where: { id: msg.id, status: { in: ['SENT', 'DELIVERED'] } },
        data: { status: 'BOUNCED', lastError: reason },
      });
      if (r.count > 0) await this.delivery.reportFailure(msg, reason);
      return { ok: true, handled: r.count > 0 ? 'bounced' : 'already known' };
    }
    const reason = 'The recipient marked this email as spam.';
    const r = await this.prisma.outboundMessage.updateMany({
      where: { id: msg.id, OR: [{ lastError: null }, { lastError: { not: reason } }] },
      data: { lastError: reason },
    });
    if (r.count > 0) await this.delivery.reportFailure(msg, reason);
    return { ok: true, handled: r.count > 0 ? 'complaint' : 'already known' };
  }

  // ------------------------------------------------------------------------------------------------ SMS delivery reports

  private sameSecret(given: string | undefined, expected: string): boolean {
    if (!given) return false;
    const a = createHash('sha256').update(given).digest();
    const b = createHash('sha256').update(expected).digest();
    return timingSafeEqual(a, b);
  }

  /**
   * A delivery report from the SMS company. TODO(GDAS): the field names follow BulkSMSNigeria's and Termii's public
   * descriptions and have not been checked against a live account; confirm them with the first real texts.
   */
  async handleSms(
    secret: string | undefined,
    body: Record<string, unknown>,
  ): Promise<{ ok: true; handled?: string }> {
    if (!this.sameSecret(secret, smsWebhookToken(this.env.FIELD_ENCRYPTION_KEY)))
      throw new AppError(ErrorCode.FORBIDDEN, 'Not accepted.');

    const id = [body.message_id, body.messageId, body.id, body.request_id]
      .filter((v) => typeof v === 'string' || typeof v === 'number')
      .map(String)
      .find((v) => v.length > 0);
    const status = String(body.delivery_status ?? body.status ?? '').toLowerCase();
    if (!id || !status) return { ok: true, handled: 'ignored' };
    const msg = await this.prisma.outboundMessage.findFirst({
      where: { providerMessageId: id, channel: 'SMS' },
    });
    if (!msg) return { ok: true, handled: 'unknown message' };

    // Networks shorten these: delivrd, undeliv, rejectd.
    const failed = /(fail|rejec|undeliv|not deliver|expire|block|delete)/.test(status);
    const delivered = !failed && /(deliv|^success)/.test(status);
    if (delivered) {
      const r = await this.prisma.outboundMessage.updateMany({
        where: { id: msg.id, status: 'SENT' },
        data: { status: 'DELIVERED', deliveredAt: new Date() },
      });
      return { ok: true, handled: r.count > 0 ? 'delivered' : 'already known' };
    }
    if (failed) {
      const reason = `The network did not deliver the SMS (${status})`.slice(0, 500);
      const r = await this.prisma.outboundMessage.updateMany({
        where: { id: msg.id, status: { in: ['SENT', 'DELIVERED'] } },
        data: { status: 'FAILED', lastError: reason },
      });
      if (r.count > 0) await this.delivery.reportFailure(msg, reason);
      return { ok: true, handled: r.count > 0 ? 'failed' : 'already known' };
    }
    return { ok: true, handled: 'ignored' };
  }
}
