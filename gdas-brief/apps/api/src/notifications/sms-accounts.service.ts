import { hkdfSync } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, SMS_COMPANIES, SMS_COMPANY_NAME, type SaveSmsAccountInput } from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { decryptField, encryptField, parseKey } from '../common/field-crypto';
import { APP_ENV } from '../config/app-config.module';
import type { Env } from '../config/env';
import type { SmsAccount } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { SmsGateway, SmsMessage, SmsProvider } from './providers/providers';
import {
  BulkSmsNigeriaProvider,
  LogSmsProvider,
  TermiiSmsProvider,
} from './providers/sms.providers';

const TERMII_DEFAULT_URL = 'https://api.ng.termii.com';
const NOT_SET_UP =
  'Text messages are not set up yet. An Admin does this in Settings > Text messages.';
const TEST_TEXT = 'GDAS test message. If you can read this, text messages are working.';

/** The secret in the address SMS companies send delivery reports to. Worked out from the server's key, so there is nothing to set. */
export const smsWebhookToken = (fieldKey: string): string =>
  Buffer.from(
    hkdfSync('sha256', parseKey(fieldKey), Buffer.alloc(0), 'gdas-sms-webhook-v1', 32),
  ).toString('base64url');

/**
 * The SMS company texts go out through (D45). The Admin chooses it and gives its API key and sender ID in Settings. The key is
 * encrypted in the database, is never sent back to the browser and never appears in the audit log.
 */
@Injectable()
export class SmsAccountsService {
  private readonly log = new LogSmsProvider();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  /** The company in use, read each time so a change counts at once in the api and the worker. Null when there is none. */
  async active(): Promise<{ gateway: SmsGateway; senderId: string } | null> {
    const row = await this.prisma.smsAccount.findFirst({ where: { isActive: true } });
    if (row) return { gateway: this.gateway(row), senderId: row.senderId };
    // On a developer's machine texts go to the log. On the live system they wait for an account, and say so.
    return this.env.NODE_ENV === 'production' ? null : { gateway: this.log, senderId: 'GDAS' };
  }

  private gateway(row: SmsAccount): SmsGateway {
    const apiKey = decryptField(row.apiKeyEnc, this.env.FIELD_ENCRYPTION_KEY);
    if (row.provider === 'TERMII')
      return new TermiiSmsProvider({ apiKey, baseUrl: row.baseUrl ?? TERMII_DEFAULT_URL });
    const callback = this.callbackUrl();
    return new BulkSmsNigeriaProvider({
      apiKey,
      // Only an address the company can reach: never http or a developer's machine.
      callbackUrl: callback.startsWith('https://') ? callback : undefined,
    });
  }

  private callbackUrl(): string {
    const token = smsWebhookToken(this.env.FIELD_ENCRYPTION_KEY);
    return `${this.env.APP_URL.replace(/\/+$/, '')}/api/v1/webhooks/sms?token=${token}`;
  }

  /** What the settings page shows. Keys are only described, never returned. */
  async view() {
    const rows = await this.prisma.smsAccount.findMany();
    const people = await this.prisma.user.findMany({
      where: { id: { in: rows.flatMap((r) => (r.updatedById ? [r.updatedById] : [])) } },
      select: { id: true, name: true },
    });
    return {
      active: rows.find((r) => r.isActive)?.provider ?? null,
      companies: SMS_COMPANIES.map((provider) => {
        const row = rows.find((r) => r.provider === provider);
        return {
          provider,
          name: SMS_COMPANY_NAME[provider],
          senderId: row?.senderId ?? null,
          keyEnding: row
            ? decryptField(row.apiKeyEnc, this.env.FIELD_ENCRYPTION_KEY).slice(-4)
            : null,
          baseUrl: row?.baseUrl ?? null,
          updatedAt: row?.updatedAt ?? null,
          updatedByName: people.find((p) => p.id === row?.updatedById)?.name ?? null,
        };
      }),
      // BulkSMSNigeria is told this with every text; Termii has to be given it on its own dashboard.
      callbackUrl: this.callbackUrl(),
    };
  }

  async save(userId: string, input: SaveSmsAccountInput) {
    await this.prisma.$transaction(async (tx) => {
      const have = await tx.smsAccount.findUnique({ where: { provider: input.provider } });
      if (!have && !input.apiKey)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Enter the API key.');
      const before = await tx.smsAccount.findFirst({ where: { isActive: true } });
      await tx.smsAccount.updateMany({
        where: { isActive: true, provider: { not: input.provider } },
        data: { isActive: false },
      });
      const data = {
        senderId: input.senderId,
        baseUrl: input.provider === 'TERMII' ? (input.baseUrl ?? have?.baseUrl ?? null) : null,
        isActive: true,
        updatedById: userId,
      };
      const apiKeyEnc = input.apiKey && encryptField(input.apiKey, this.env.FIELD_ENCRYPTION_KEY);
      const row = have
        ? await tx.smsAccount.update({
            where: { id: have.id },
            data: { ...data, ...(apiKeyEnc ? { apiKeyEnc } : {}) },
          })
        : await tx.smsAccount.create({
            data: { ...data, provider: input.provider, apiKeyEnc: apiKeyEnc! },
          });
      await this.audit.record(
        {
          action: 'SMS_ACCOUNT_SAVED',
          entityType: 'SmsAccount',
          entityId: row.id,
          before: before && { provider: before.provider, senderId: before.senderId },
          after: {
            provider: row.provider,
            senderId: row.senderId,
            baseUrl: row.baseUrl,
            newApiKey: !!input.apiKey,
          },
        },
        tx,
      );
    });
    return this.view();
  }

  /** Stops all texts. The saved details stay, so they can be switched on again. */
  async turnOff() {
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.smsAccount.findFirst({ where: { isActive: true } });
      if (!row) return;
      await tx.smsAccount.update({ where: { id: row.id }, data: { isActive: false } });
      await this.audit.record(
        {
          action: 'SMS_TURNED_OFF',
          entityType: 'SmsAccount',
          entityId: row.id,
          before: { provider: row.provider, senderId: row.senderId },
        },
        tx,
      );
    });
    return this.view();
  }

  /**
   * Sends one real text now and says at once whether the company took it. It is kept in the message log like any other, so
   * the delivery report shows there.
   */
  async sendTest(userId: string, phone: string): Promise<{ ok: boolean; error: string | null }> {
    const allow = this.env.SMS_ALLOWLIST;
    if (allow.length > 0 && !allow.includes(phone))
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'This server only texts the numbers on its test list (SMS_ALLOWLIST). Use one of those, or empty the list to go live.',
      );
    const active = await this.active();
    if (!active) throw new AppError(ErrorCode.INVALID_STATE, NOT_SET_UP);
    let providerMessageId: string | null = null;
    let error: string | null = null;
    try {
      ({ providerMessageId } = await active.gateway.send({
        to: phone,
        text: TEST_TEXT,
        senderId: active.senderId,
      }));
    } catch (e) {
      error = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    }
    const msg = await this.prisma.outboundMessage.create({
      data: {
        channel: 'SMS',
        templateKey: 'sms.test',
        templateVersion: 1,
        toAddress: phone,
        userId,
        body: TEST_TEXT,
        attachmentFileIds: [],
        status: error ? 'FAILED' : 'SENT',
        providerMessageId,
        attempts: 1,
        lastError: error,
        triggeredById: userId,
        sentAt: error ? null : new Date(),
      },
    });
    await this.audit.record({
      action: 'SMS_TEST_SENT',
      entityType: 'OutboundMessage',
      entityId: msg.id,
      after: { to: phone, ok: !error, error },
    });
    return { ok: !error, error };
  }
}

/** Sends through whichever company is in use at that moment. */
@Injectable()
export class ConfiguredSmsProvider implements SmsProvider {
  constructor(private readonly accounts: SmsAccountsService) {}

  private async current() {
    const active = await this.accounts.active();
    if (!active) throw new Error(NOT_SET_UP);
    return active;
  }

  async send(m: SmsMessage) {
    const { gateway, senderId } = await this.current();
    return gateway.send({ ...m, senderId });
  }

  async balance() {
    return (await this.current()).gateway.balance();
  }

  async problem() {
    return (await this.accounts.active()) ? null : NOT_SET_UP;
  }
}
