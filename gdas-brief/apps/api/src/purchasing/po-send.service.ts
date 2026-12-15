import { Injectable } from '@nestjs/common';
import { ErrorCode, formatBusinessDate } from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PdfService } from '../pdf/pdf.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { inPoScope } from './po-scope';
import { PurchaseOrdersService } from './purchase-orders.service';
import { canDo, poDisplayNumber, refusal, type PoStatusName } from './po-state';

const include = {
  vendor: true,
  deliveryLocation: { select: { name: true } },
} satisfies Prisma.PurchaseOrderInclude;
type PoForSend = Prisma.PurchaseOrderGetPayload<{ include: typeof include }>;

interface SendInput {
  emailTo: string[];
  smsTo: string[];
  subject?: string | undefined;
  body?: string | undefined;
  smsBody?: string | undefined;
}

/**
 * Sending an order to its vendor (docs/modules/purchasing §2). Approving never sends: this is the separate, final button.
 * One email goes to every address chosen, with the PDF attached and an Admin and the sender copied in, and one SMS goes to
 * each number chosen. The order becomes SENT when the email is queued; whether it was delivered is tracked on the message.
 */
@Injectable()
export class PoSendService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly pdf: PdfService,
    private readonly settings: SettingsService,
    private readonly orders: PurchaseOrdersService,
  ) {}

  // ------------------------------------------------------------------------------------------------ helpers

  private async load(
    user: AuthUser,
    id: string,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<PoForSend> {
    const po = await db.purchaseOrder.findUnique({ where: { id }, include });
    // A Sales Manager reaches only orders for their own stores (D42); the same "not found" as a missing order.
    if (!po || !inPoScope(user, po))
      throw new AppError(ErrorCode.NOT_FOUND, 'Purchase order not found.');
    return po;
  }

  private async companyName(): Promise<string> {
    try {
      return String((await this.settings.get<string>('company.legalName')) ?? 'GDAS');
    } catch {
      return 'GDAS';
    }
  }

  private async vars(po: PoForSend, user: AuthUser, primaryEmail: string | null) {
    return {
      vendorName: po.vendor.name,
      poNumber: poDisplayNumber(po.number, po.revision),
      orderDate: formatBusinessDate(dateToBd(po.orderDate)),
      expectedDate: po.expectedDate
        ? formatBusinessDate(dateToBd(po.expectedDate))
        : 'the earliest date you can',
      deliverTo: po.deliverToPiggery
        ? 'the GDAS piggery'
        : (po.deliveryLocation?.name ?? 'our store'),
      senderName: user.name,
      companyName: await this.companyName(),
      vendorEmail: primaryEmail ?? '',
    };
  }

  /** Every Admin and the sender are copied, except anyone already addressed. */
  private async copies(user: AuthUser, to: string[]): Promise<string[]> {
    const admins = await this.prisma.user.findMany({
      where: { role: 'ADMIN', status: 'ACTIVE', email: { not: null } },
      select: { email: true },
    });
    const sender = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { email: true },
    });
    const direct = new Set(to.map((a) => a.toLowerCase()));
    return [
      ...new Set(
        [...admins.map((a) => a.email!), ...(sender?.email ? [sender.email] : [])].map((a) =>
          a.toLowerCase(),
        ),
      ),
    ].filter((a) => !direct.has(a));
  }

  private keys(po: PoForSend, mode: 'send' | 'cancel') {
    return mode === 'cancel'
      ? { email: 'po.cancelled', sms: 'po.cancelled' }
      : po.revision > 0
        ? { email: 'po.revised', sms: 'po.revised_notice' }
        : { email: 'po.send', sms: 'po.send_notice' };
  }

  // ------------------------------------------------------------------------------------------------ preview

  /**
   * What would go out, so the sender can read and change it first: the recipients (the vendor's addresses and numbers,
   * the first being the primary), who is copied, the email and SMS wording, and the PDF being made.
   */
  async preview(user: AuthUser, id: string, mode: 'send' | 'cancel') {
    const po = await this.load(user, id);
    const keys = this.keys(po, mode);
    const vars = await this.vars(po, user, po.vendor.emails[0] ?? null);
    const [email, sms] = await Promise.all([
      this.notifications.previewTemplate(keys.email, 'EMAIL', vars),
      this.notifications.previewTemplate(keys.sms, 'SMS', vars),
    ]);
    const pdf =
      mode === 'send'
        ? await this.pdf.request(user, { kind: 'PURCHASE_ORDER', entityId: id })
        : null;
    return {
      poNumber: vars.poNumber,
      status: po.status,
      mode,
      vendor: {
        id: po.vendor.id,
        name: po.vendor.name,
        emails: po.vendor.emails,
        phones: po.vendor.phones,
      },
      email: email
        ? {
            to: po.vendor.emails,
            cc: await this.copies(user, po.vendor.emails),
            subject: email.subject,
            body: email.body,
          }
        : null,
      sms: sms ? { to: po.vendor.phones.slice(0, 1), body: sms.body } : null,
      pdf,
    };
  }

  // ------------------------------------------------------------------------------------------------ sending

  async send(user: AuthUser, id: string, input: SendInput) {
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "purchase_orders" WHERE "id" = ${id} FOR UPDATE`;
      const po = await this.load(user, id, tx);
      const first = po.status === 'APPROVED';
      if (!canDo('send', po.status as PoStatusName) && !canDo('resend', po.status as PoStatusName))
        throw new AppError(
          ErrorCode.INVALID_STATE,
          po.status === 'DRAFT' || po.status === 'PENDING_APPROVAL'
            ? 'This order has not been approved yet. Approve it first; approving does not send it.'
            : refusal('send', po.status as PoStatusName),
        );
      await this.orders.assertCanAct('send', user, po.total.toString(), tx);
      if (first && !po.vendor.isActive)
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'This vendor is deactivated, so it cannot be sent new orders.',
        );

      const keys = this.keys(po, 'send');
      const vars = await this.vars(po, user, input.emailTo[0] ?? null);
      const messageIds: string[] = [];
      const emailId = await this.notifications.queueEmail(
        {
          templateKey: keys.email,
          to: input.emailTo[0]!,
          toMore: input.emailTo.slice(1),
          cc: await this.copies(user, input.emailTo),
          toName: po.vendor.name,
          vendorId: po.vendor.id,
          entityType: 'PurchaseOrder',
          entityId: po.id,
          triggeredById: user.id,
          vars,
          subjectOverride: input.subject ?? null,
          bodyOverride: input.body ?? null,
          documents: [{ kind: 'PURCHASE_ORDER', entityId: po.id }],
        },
        tx,
      );
      if (emailId === null)
        throw new AppError(ErrorCode.INTERNAL, 'The email could not be prepared. Tell the Admin.');
      messageIds.push(emailId);
      for (const number of input.smsTo) {
        const id = await this.notifications.sendSms(
          {
            templateKey: keys.sms,
            to: number,
            vars,
            vendorId: po.vendor.id,
            bodyOverride: input.smsBody ?? null,
            entityType: 'PurchaseOrder',
            entityId: po.id,
            triggeredById: user.id,
          },
          tx,
        );
        if (id) messageIds.push(id);
      }

      if (first)
        await tx.purchaseOrder.update({
          where: { id },
          data: {
            status: 'SENT',
            sentById: user.id,
            sentAt: new Date(),
            version: { increment: 1 },
          },
        });
      await this.audit.record(
        {
          action: first ? 'PO_SENT' : 'PO_RESENT',
          entityType: 'PurchaseOrder',
          entityId: id,
          before: { status: po.status },
          after: {
            status: first ? 'SENT' : po.status,
            emailTo: input.emailTo,
            smsTo: input.smsTo,
            messageIds,
            revision: po.revision,
            editedWording: Boolean(input.subject || input.body || input.smsBody),
          },
        },
        tx,
      );
      return { messageIds, resent: !first };
    });
    return { ...(await this.orders.get(user, id)), ...result };
  }

  /** After cancelling an order that had already gone out: tell the vendor not to deliver it. */
  async notifyCancellation(user: AuthUser, id: string, input: SendInput) {
    const messageIds = await this.prisma.$transaction(async (tx) => {
      const po = await this.load(user, id, tx);
      if (po.status !== 'CANCELLED' || !po.sentAt)
        throw new AppError(
          ErrorCode.INVALID_STATE,
          po.status === 'CANCELLED'
            ? 'This order was never sent, so there is nothing to tell the vendor.'
            : 'Only a cancelled order needs a cancellation notice.',
        );
      await this.orders.assertCanAct('send', user, po.total.toString(), tx);
      const keys = this.keys(po, 'cancel');
      const vars = await this.vars(po, user, input.emailTo[0] ?? null);
      const ids: string[] = [];
      const emailId = await this.notifications.queueEmail(
        {
          templateKey: keys.email,
          to: input.emailTo[0]!,
          toMore: input.emailTo.slice(1),
          cc: await this.copies(user, input.emailTo),
          toName: po.vendor.name,
          vendorId: po.vendor.id,
          entityType: 'PurchaseOrder',
          entityId: po.id,
          triggeredById: user.id,
          vars,
          subjectOverride: input.subject ?? null,
          bodyOverride: input.body ?? null,
        },
        tx,
      );
      if (emailId === null)
        throw new AppError(ErrorCode.INTERNAL, 'The email could not be prepared. Tell the Admin.');
      ids.push(emailId);
      for (const number of input.smsTo) {
        const sid = await this.notifications.sendSms(
          {
            templateKey: keys.sms,
            to: number,
            vars,
            vendorId: po.vendor.id,
            bodyOverride: input.smsBody ?? null,
            entityType: 'PurchaseOrder',
            entityId: po.id,
            triggeredById: user.id,
          },
          tx,
        );
        if (sid) ids.push(sid);
      }
      await this.audit.record(
        {
          action: 'PO_CANCELLATION_NOTICE_SENT',
          entityType: 'PurchaseOrder',
          entityId: id,
          after: { emailTo: input.emailTo, smsTo: input.smsTo, messageIds: ids },
        },
        tx,
      );
      return ids;
    });
    return { messageIds };
  }

  // ------------------------------------------------------------------------------------------------ tracking

  /** Every message sent about this order, newest first, with where each one has got to. */
  async messages(user: AuthUser, id: string) {
    await this.load(user, id);
    const rows = await this.prisma.outboundMessage.findMany({
      where: { entityType: 'PurchaseOrder', entityId: id },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        channel: true,
        templateKey: true,
        toAddress: true,
        toMore: true,
        ccAddresses: true,
        subject: true,
        status: true,
        attempts: true,
        lastError: true,
        createdAt: true,
        sentAt: true,
        deliveredAt: true,
      },
    });
    return { items: rows };
  }
}
