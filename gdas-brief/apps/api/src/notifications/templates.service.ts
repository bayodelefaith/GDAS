import { Injectable } from '@nestjs/common';
import { ErrorCode } from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { PrismaService } from '../prisma/prisma.service';
import { ForbiddenTemplateFieldError, renderMessage } from './render';

type ChannelName = 'EMAIL' | 'SMS' | 'IN_APP';

/** Made-up values so an editor can see what the message will look like. Nothing here is real data. */
const SAMPLE: Record<string, unknown> = {
  customerName: 'Mrs Bello',
  name: 'Mrs Bello',
  storeName: 'Cathedral store',
  number: 'RC-000123',
  receiptNumber: 'RC-000123',
  invoiceNumber: 'INV-000123',
  total: '25000.00',
  amount: '25000.00',
  balance: '25000.00',
  amountDue: '25000.00',
  dueDate: '2026-12-01',
  date: '2026-11-22',
  companyName: 'Green Development and Agro-Allied Services Limited',
  link: 'https://example.invalid/sample',
};

/** Reading and editing message templates. Editing adds a version; sent messages keep the version they used. */
@Injectable()
export class TemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Newest version of every template (one row per key and channel). */
  async list() {
    const rows = await this.prisma.notificationTemplate.findMany({
      orderBy: [{ key: 'asc' }, { channel: 'asc' }, { version: 'desc' }],
    });
    const latest = new Map<string, (typeof rows)[number] & { versions: number }>();
    for (const r of rows) {
      const k = `${r.key}|${r.channel}`;
      const seen = latest.get(k);
      if (seen) seen.versions += 1;
      else latest.set(k, { ...r, versions: 1 });
    }
    return {
      items: [...latest.values()].map((r) => ({
        key: r.key,
        channel: r.channel,
        subject: r.subject,
        body: r.body,
        version: r.version,
        versions: r.versions,
        isActive: r.isActive,
        allowedFieldClasses: r.allowedFieldClasses,
        updatedAt: r.updatedAt,
      })),
    };
  }

  /** Renders a draft with sample data. A draft that reads a field it may not carry, or that is malformed, is refused. */
  async preview(
    key: string,
    input: { channel: ChannelName; subject?: string | null | undefined; body: string },
  ) {
    const current = await this.latest(key, input.channel);
    return this.renderOrRefuse(
      key,
      { subject: input.subject ?? null, body: input.body },
      current.allowedFieldClasses,
    );
  }

  async update(
    key: string,
    actorId: string,
    input: {
      channel: ChannelName;
      subject?: string | null | undefined;
      body: string;
      basedOnVersion: number;
      reason: string;
    },
  ) {
    const created = await this.prisma.$transaction(async (tx) => {
      // Two admins saving at once must not both become the next version.
      await tx.$queryRaw`SELECT "id" FROM "notification_templates" WHERE "key" = ${key} AND "channel"::text = ${input.channel} FOR UPDATE`;
      const current = await tx.notificationTemplate.findFirst({
        where: { key, channel: input.channel },
        orderBy: { version: 'desc' },
      });
      if (!current) throw new AppError(ErrorCode.NOT_FOUND, 'There is no such template.');
      if (current.version !== input.basedOnVersion) {
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Another admin changed this template while you were editing. Reload it and try again.',
        );
      }
      const subject = input.channel === 'EMAIL' ? (input.subject?.trim() ?? null) : null;
      this.renderOrRefuse(key, { subject, body: input.body }, current.allowedFieldClasses);
      const next = await tx.notificationTemplate.create({
        data: {
          key,
          channel: input.channel,
          subject,
          body: input.body,
          allowedFieldClasses: current.allowedFieldClasses,
          version: current.version + 1,
          isActive: true,
          updatedById: actorId,
        },
      });
      await this.audit.record(
        {
          action: 'TEMPLATE_UPDATED',
          entityType: 'NotificationTemplate',
          entityId: next.id,
          before: { version: current.version, subject: current.subject, body: current.body },
          after: { version: next.version, subject: next.subject, body: next.body },
          reason: input.reason,
        },
        tx,
      );
      return next;
    });
    return { key, channel: created.channel, version: created.version };
  }

  private async latest(key: string, channel: ChannelName) {
    const row = await this.prisma.notificationTemplate.findFirst({
      where: { key, channel },
      orderBy: { version: 'desc' },
    });
    if (!row) throw new AppError(ErrorCode.NOT_FOUND, 'There is no such template.');
    return row;
  }

  private renderOrRefuse(
    key: string,
    draft: { subject: string | null; body: string },
    allowedFieldClasses: string[],
  ) {
    try {
      return renderMessage({ key, ...draft, allowedFieldClasses }, SAMPLE);
    } catch (e) {
      if (e instanceof ForbiddenTemplateFieldError) {
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          `This message cannot show "${e.field}". Remove it.`,
        );
      }
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'The message has a mistake in its {{ }} placeholders. Check that each one is closed.',
      );
    }
  }
}
