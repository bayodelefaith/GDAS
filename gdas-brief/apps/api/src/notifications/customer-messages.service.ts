import { Injectable, Logger } from '@nestjs/common';
import {
  ErrorCode,
  formatBusinessDate,
  formatNaira,
  nextAllowedSendTime,
  Role,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ReceivablesService } from '../receivables/receivables.service';
import { SettingsService } from '../settings/settings.service';
import { NotificationsService } from './notifications.service';

const MANAGERS: readonly string[] = [Role.ADMIN, Role.OPS_MANAGER];
const firstName = (name: string | null | undefined): string =>
  (name ?? '').trim().split(/\s+/)[0] || 'customer';

/**
 * Everything GDAS sends to a customer (docs/modules/notifications §3): the emailed receipt, the payment receipt, an
 * invoice when the button is pressed, a statement, and the thank-you SMS. Each is a person's decision except the
 * thank-you, which is automatic and guarded by consent, opt-out, once a day and quiet hours.
 */
@Injectable()
export class CustomerMessagesService {
  private readonly logger = new Logger(CustomerMessagesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
    private readonly receivables: ReceivablesService,
    private readonly audit: AuditService,
  ) {}

  private async companyName(): Promise<string> {
    try {
      return String((await this.settings.get('company.legalName')) ?? 'GDAS');
    } catch {
      return 'GDAS';
    }
  }

  private assertLocation(user: AuthUser, locationId: string | null): void {
    const scope = locationScope(user);
    if (!scope) return;
    if (!locationId || !scope.includes(locationId)) {
      throw new AppError(ErrorCode.FORBIDDEN, 'You can only send documents for your own store.');
    }
  }

  private needAddress(to: string | null | undefined): string {
    if (!to)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Enter an email address to send this to.');
    return to;
  }

  // ------------------------------------------------------------------ receipt

  async emailReceipt(
    user: AuthUser,
    saleId: string,
    input: { email?: string | undefined; saveToCustomer?: boolean | undefined },
  ) {
    const sale = await this.prisma.sale.findUnique({
      where: { id: saleId },
      include: { customer: true, location: { select: { name: true } } },
    });
    if (!sale || sale.status !== 'COMPLETED' || !sale.number)
      throw new AppError(ErrorCode.NOT_FOUND, 'Receipt not found.');
    this.assertLocation(user, sale.locationId);
    const to = this.needAddress(input.email ?? sale.customer?.email);

    if (input.saveToCustomer && input.email && sale.customer && !sale.customer.email) {
      await this.prisma.$transaction(async (tx) => {
        const after = await tx.customer.update({
          where: { id: sale.customer!.id },
          data: { email: input.email, version: { increment: 1 } },
        });
        await this.audit.record(
          {
            action: 'CUSTOMER_EMAIL_SAVED',
            entityType: 'Customer',
            entityId: after.id,
            before: { email: null },
            after: { email: after.email },
          },
          tx,
        );
      });
    }
    const id = await this.queueReceipt(sale, to, user.id);
    await this.audit.record({
      action: 'RECEIPT_EMAIL_QUEUED',
      entityType: 'Sale',
      entityId: sale.id,
      after: { to, messageId: id },
    });
    return { queued: id !== null, messageId: id, to };
  }

  private async queueReceipt(
    sale: Prisma.SaleGetPayload<{
      include: { customer: true; location: { select: { name: true } } };
    }>,
    to: string,
    triggeredById: string,
  ): Promise<string | null> {
    return this.notifications.sendEmail({
      templateKey: 'sale.receipt',
      to,
      ...(sale.customer ? { toName: sale.customer.name, customerId: sale.customer.id } : {}),
      entityType: 'Sale',
      entityId: sale.id,
      triggeredById,
      vars: {
        firstName: firstName(sale.customer?.name),
        storeName: sale.location.name,
        receiptNumber: sale.number,
        total: formatNaira(sale.total.toString()),
        companyName: await this.companyName(),
      },
      documents: [{ kind: 'RECEIPT', entityId: sale.id }],
    });
  }

  // ------------------------------------------------------------------ payment receipt

  async emailPaymentReceipt(
    user: AuthUser,
    paymentId: string,
    input: { email?: string | undefined },
  ) {
    const p = await this.prisma.customerPayment.findUnique({
      where: { id: paymentId },
      include: { customer: true },
    });
    if (!p) throw new AppError(ErrorCode.NOT_FOUND, 'Payment not found.');
    this.assertLocation(user, p.locationId);
    const to = this.needAddress(input.email ?? p.customer.email);
    const id = await this.notifications.sendEmail({
      templateKey: 'customer.payment_receipt',
      to,
      toName: p.customer.name,
      customerId: p.customerId,
      entityType: 'CustomerPayment',
      entityId: p.id,
      triggeredById: user.id,
      vars: {
        firstName: firstName(p.customer.name),
        receiptNumber: p.number,
        amount: formatNaira(p.amount.toString()),
        date: formatBusinessDate(dateToBd(p.businessDate)),
        balance: formatNaira((await this.receivables.outstanding(p.customerId)).toString()),
        companyName: await this.companyName(),
      },
      documents: [{ kind: 'PAYMENT_RECEIPT', entityId: p.id }],
    });
    await this.audit.record({
      action: 'PAYMENT_RECEIPT_EMAIL_QUEUED',
      entityType: 'CustomerPayment',
      entityId: p.id,
      after: { to, messageId: id },
    });
    return { queued: id !== null, messageId: id, to };
  }

  // ------------------------------------------------------------------ invoice (the Send button)

  /** A person presses Send (docs/05: nothing financial leaves automatically). Records who and when on the invoice. */
  async sendInvoice(user: AuthUser, invoiceId: string, input: { email?: string | undefined }) {
    if (!MANAGERS.includes(user.role))
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'Invoices are sent by the Operations Manager or Admin.',
      );
    const inv = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: { customer: true },
    });
    if (!inv) throw new AppError(ErrorCode.NOT_FOUND, 'Invoice not found.');
    if (inv.status === 'CANCELLED')
      throw new AppError(ErrorCode.INVALID_STATE, 'A cancelled invoice cannot be sent.');
    const to = this.needAddress(input.email ?? inv.customer.email);
    const id = await this.notifications.sendEmail({
      templateKey: 'invoice.send',
      to,
      toName: inv.customer.name,
      customerId: inv.customerId,
      entityType: 'Invoice',
      entityId: inv.id,
      triggeredById: user.id,
      vars: {
        firstName: firstName(inv.customer.name),
        invoiceNumber: inv.number,
        amount: formatNaira(inv.amount.toString()),
        dueDate: formatBusinessDate(dateToBd(inv.dueDate)),
        companyName: await this.companyName(),
      },
      documents: [{ kind: 'INVOICE', entityId: inv.id }],
    });
    if (id === null)
      throw new AppError(
        ErrorCode.INTERNAL,
        'The invoice email could not be prepared. Tell the Admin.',
      );
    await this.prisma.$transaction(async (tx) => {
      const after = await tx.invoice.update({
        where: { id: inv.id },
        data: { sentAt: new Date(), sentById: user.id, version: { increment: 1 } },
      });
      await this.audit.record(
        {
          action: 'INVOICE_SENT',
          entityType: 'Invoice',
          entityId: inv.id,
          before: { sentAt: inv.sentAt },
          after: { sentAt: after.sentAt, to, messageId: id },
        },
        tx,
      );
    });
    return { queued: true, messageId: id, to };
  }

  // ------------------------------------------------------------------ statement

  async emailStatement(
    user: AuthUser,
    customerId: string,
    input: { email?: string | undefined; from?: string | undefined; to?: string | undefined },
  ) {
    if (!MANAGERS.includes(user.role))
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'Statements are for the Operations Manager and Admin.',
      );
    const customer = await this.prisma.customer.findUnique({ where: { id: customerId } });
    if (!customer) throw new AppError(ErrorCode.NOT_FOUND, 'Customer not found.');
    const to = this.needAddress(input.email ?? customer.email);
    const id = await this.notifications.sendEmail({
      templateKey: 'customer.statement',
      to,
      toName: customer.name,
      customerId,
      entityType: 'Customer',
      entityId: customerId,
      triggeredById: user.id,
      vars: {
        firstName: firstName(customer.name),
        balance: formatNaira((await this.receivables.outstanding(customerId)).toString()),
        companyName: await this.companyName(),
      },
      documents: [{ kind: 'STATEMENT', entityId: customerId, from: input.from, to: input.to }],
    });
    await this.audit.record({
      action: 'STATEMENT_EMAIL_QUEUED',
      entityType: 'Customer',
      entityId: customerId,
      after: { to, messageId: id },
    });
    return { queued: id !== null, messageId: id, to };
  }

  // ------------------------------------------------------------------ after a sale

  /**
   * Called once a sale has been committed. The emailed receipt (if asked for and an address is known) and the thank-you
   * SMS. Neither can ever fail or slow the sale: the customer has already paid, so every problem here is only logged.
   */
  async afterSaleCompleted(
    saleId: string,
    opts: { emailReceipt?: boolean | undefined } = {},
  ): Promise<void> {
    try {
      if (opts.emailReceipt) {
        const sale = await this.prisma.sale.findUnique({
          where: { id: saleId },
          include: { customer: true, location: { select: { name: true } } },
        });
        if (sale?.customer?.email)
          await this.queueReceipt(sale, sale.customer.email, sale.cashierId);
      }
    } catch (e) {
      this.logger.error(`Receipt email for sale ${saleId} was not queued: ${(e as Error).message}`);
    }
    try {
      await this.thankYou(saleId);
    } catch (e) {
      this.logger.error(`Thank-you SMS for sale ${saleId} was not queued: ${(e as Error).message}`);
    }
  }

  /**
   * The thank-you SMS (docs/05 §20): only if the customer has a phone and has agreed to SMS and not opted out, once per
   * customer per business day, and not during quiet hours. The log row is inserted first; its uniqueness, not a check
   * followed by an insert, is what stops two sales in one day (or two servers) both sending.
   */
  async thankYou(saleId: string): Promise<{ sent: boolean; reason?: string }> {
    const sale = await this.prisma.sale.findUnique({
      where: { id: saleId },
      include: { customer: true, location: { select: { name: true } } },
    });
    if (!sale || sale.status !== 'COMPLETED' || !sale.businessDate)
      return { sent: false, reason: 'NOT_COMPLETED' };
    const c = sale.customer;
    if (!c) return { sent: false, reason: 'NO_CUSTOMER' };
    if (!c.phone) return { sent: false, reason: 'NO_PHONE' };
    if (!c.consentSms) return { sent: false, reason: 'NO_CONSENT' };
    if (c.optedOutSmsAt) return { sent: false, reason: 'OPTED_OUT' };

    const start = String(await this.settings.get('notifications.quietHoursStart'));
    const end = String(await this.settings.get('notifications.quietHoursEnd'));
    const now = new Date();
    const at = nextAllowedSendTime(now, start, end);

    try {
      await this.prisma.$transaction(async (tx) => {
        const log = await tx.thankYouLog.create({
          data: { customerId: c.id, businessDate: sale.businessDate! },
        });
        const messageId = await this.notifications.sendSms(
          {
            templateKey: 'sale.thank_you',
            to: c.phone!,
            vars: { storeName: sale.location.name, firstName: firstName(c.name) },
            customerId: c.id,
            entityType: 'Sale',
            entityId: sale.id,
            ...(at > now ? { scheduledFor: at } : {}),
          },
          tx,
        );
        await tx.thankYouLog.update({ where: { id: log.id }, data: { messageId } });
      });
      return { sent: true };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        return { sent: false, reason: 'ALREADY_SENT_TODAY' };
      }
      throw e;
    }
  }
}
