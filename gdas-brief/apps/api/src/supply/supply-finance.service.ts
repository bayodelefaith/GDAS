import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  Role,
  businessDate,
  dec,
  formatBusinessDate,
  formatNaira,
  round2,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ReceivablesService } from '../receivables/receivables.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PdfService } from '../pdf/pdf.service';
import { SequencesService } from '../settings/sequences.service';
import { SettingsService } from '../settings/settings.service';
import { SupplyOrdersService } from './supply-orders.service';
import { ClosedPeriodService } from '../finance/closed-period.service';

type Tx = Prisma.TransactionClient;

const requireOverseer = (u: Pick<AuthUser, 'role'>, what: string) => {
  if (u.role !== Role.ADMIN && u.role !== Role.OPS_MANAGER)
    throw new AppError(ErrorCode.FORBIDDEN, `Only the Admin or Operations Manager can ${what}.`);
};

/**
 * The money side of supply (docs/modules/supply.md §2): invoicing a delivered order to an outside buyer, and paying the outside
 * sources for what was collected from them. Only the Admin and Operations Manager reach any of it.
 */
@Injectable()
export class SupplyFinanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: SequencesService,
    private readonly receivables: ReceivablesService,
    private readonly orders: SupplyOrdersService,
    private readonly notifications: NotificationsService,
    private readonly pdf: PdfService,
    private readonly settings: SettingsService,
    private readonly closed: ClosedPeriodService,
  ) {}

  // ------------------------------------------------------------------------------------------------ invoice

  /** Invoices a delivered order for what the buyer accepted at the prices entered. The buyer's balance and aging follow. */
  async invoice(orderId: string, user: AuthUser) {
    requireOverseer(user, 'invoice a supply order');
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "supply_orders" WHERE "id" = ${orderId} FOR UPDATE`;
      const o = await tx.supplyOrder.findUnique({
        where: { id: orderId },
        include: { lines: true },
      });
      if (!o) throw new AppError(ErrorCode.NOT_FOUND, 'Supply order not found.');
      if (o.destinationType !== 'EXTERNAL_BUYER')
        throw new AppError(ErrorCode.INVALID_STATE, 'An order to our own store is not invoiced.');
      if (o.status !== 'DELIVERED')
        throw new AppError(
          ErrorCode.INVALID_STATE,
          o.status === 'INVOICED' || o.status === 'PAID'
            ? 'This order has already been invoiced.'
            : 'Only a delivered order can be invoiced.',
        );
      const accepted = o.lines.filter(
        (l) => l.qtyAcceptedKg && dec(l.qtyAcceptedKg.toString()).gt(0),
      );
      if (accepted.length === 0)
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'The buyer accepted nothing, so there is nothing to invoice. The cost stays with the order as a loss.',
        );
      if (accepted.some((l) => !l.pricePerKg || !l.lineTotal))
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Enter the supply prices first.');
      const amount = accepted.reduce((a, l) => a.plus(l.lineTotal!.toString()), dec(0));
      await this.closed.assertOpen(businessDate(), user, { what: 'Supply invoice' }, tx);
      const unit = await tx.unit.findFirstOrThrow({ where: { type: 'SUPPLY' } });
      const inv = await this.receivables.issueInvoice(tx, {
        source: 'SUPPLY',
        customerId: o.customerId!,
        unitId: unit.id,
        supplyOrderId: o.id,
        amount: round2(amount).toFixed(2),
        issueDate: businessDate(),
        createdById: user.id,
      });
      await tx.supplyOrder.update({
        where: { id: orderId },
        data: { status: 'INVOICED', invoiceId: inv.id, version: { increment: 1 } },
      });
      await this.audit.record(
        {
          action: 'SUPPLY_INVOICED',
          entityType: 'SupplyOrder',
          entityId: orderId,
          before: { status: 'DELIVERED' },
          after: {
            status: 'INVOICED',
            invoiceId: inv.id,
            invoiceNumber: inv.number,
            amount: inv.amount.toString(),
          },
        },
        tx,
      );
    });
    return this.orders.get(orderId);
  }

  // ------------------------------------------------------------------------------------------------ the invoice document

  private async invoiceOf(orderId: string) {
    const o = await this.prisma.supplyOrder.findUnique({
      where: { id: orderId },
      include: { customer: { select: { id: true, name: true, email: true } } },
    });
    if (!o) throw new AppError(ErrorCode.NOT_FOUND, 'Supply order not found.');
    if (!o.invoiceId || (o.status !== 'INVOICED' && o.status !== 'PAID'))
      throw new AppError(ErrorCode.INVALID_STATE, 'This order has not been invoiced.');
    const inv = await this.prisma.invoice.findUniqueOrThrow({ where: { id: o.invoiceId } });
    return { o, inv };
  }

  /** The invoice as a PDF: asks the worker to render it; the caller polls the document until it is ready. */
  async invoicePdf(orderId: string, user: AuthUser) {
    requireOverseer(user, 'print a supply invoice');
    const { inv } = await this.invoiceOf(orderId);
    return this.pdf.request(user, { kind: 'INVOICE', entityId: inv.id });
  }

  /** Emails the invoice, with its PDF, to the buyer. It goes only when a person presses Send (CLAUDE.md rule 6). */
  async sendInvoice(orderId: string, input: { email?: string | undefined }, user: AuthUser) {
    requireOverseer(user, 'send a supply invoice');
    const { o, inv } = await this.invoiceOf(orderId);
    if (inv.status === 'CANCELLED')
      throw new AppError(ErrorCode.INVALID_STATE, 'This invoice was cancelled.');
    const to = input.email ?? o.customer?.email;
    if (!to)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Enter an email address to send this to.');
    const company = await this.settings.get<string>('company.legalName').catch(() => 'GDAS');
    const first = (o.customer?.name ?? '').trim().split(/\s+/)[0] || 'customer';
    const messageId = await this.notifications.sendEmail({
      templateKey: 'supply.invoice_send',
      to,
      toName: o.customer?.name ?? '',
      ...(o.customer ? { customerId: o.customer.id } : {}),
      entityType: 'Invoice',
      entityId: inv.id,
      triggeredById: user.id,
      vars: {
        firstName: first,
        invoiceNumber: inv.number,
        amount: formatNaira(inv.amount.toString()),
        dueDate: formatBusinessDate(dateToBd(inv.dueDate)),
        orderNumber: o.number,
        companyName: company,
      },
      documents: [{ kind: 'INVOICE', entityId: inv.id }],
    });
    if (messageId === null)
      throw new AppError(ErrorCode.INTERNAL, 'The email could not be prepared. Tell the Admin.');
    await this.prisma.$transaction(async (tx) => {
      await tx.invoice.update({
        where: { id: inv.id },
        data: { sentAt: new Date(), sentById: user.id },
      });
      await this.audit.record(
        {
          action: 'SUPPLY_INVOICE_SENT',
          entityType: 'Invoice',
          entityId: inv.id,
          after: { to, messageId, orderId },
        },
        tx,
      );
    });
    return { messageId, to };
  }

  // ------------------------------------------------------------------------------------------------ paying sources

  /** What is still owed on each collection from a source, oldest first. */
  private async owing(tx: Tx | PrismaService, sourceId: string) {
    const rows = await tx.supplySourcing.findMany({
      where: {
        sourceId,
        totalPurchaseCost: { not: null },
        paymentStatus: { in: ['UNPAID', 'PART_PAID'] },
      },
      orderBy: [{ collectedAt: 'asc' }, { createdAt: 'asc' }],
      include: {
        paymentAllocations: { select: { amount: true } },
        line: { select: { supplyOrder: { select: { number: true } } } },
      },
    });
    return rows.map((s) => {
      const paid = s.paymentAllocations.reduce((a, p) => a.plus(p.amount.toString()), dec(0));
      return {
        sourcingId: s.id,
        orderNumber: s.line.supplyOrder.number,
        collectedAt: dateToBd(s.collectedAt),
        qtyCollectedKg: s.qtyCollectedKg.toString(),
        totalPurchaseCost: s.totalPurchaseCost!.toString(),
        amountPaid: paid.toFixed(2),
        balance: dec(s.totalPurchaseCost!.toString()).minus(paid).toFixed(2),
      };
    });
  }

  /** What GDAS owes an outside source: the collections not yet paid for in full. */
  async payables(sourceId: string, user: AuthUser) {
    requireOverseer(user, 'see what is owed to a source');
    const source = await this.prisma.supplySource.findUnique({ where: { id: sourceId } });
    if (!source) throw new AppError(ErrorCode.NOT_FOUND, 'Source not found.');
    const items = (await this.owing(this.prisma, sourceId)).filter((i) => dec(i.balance).gt(0));
    return {
      sourceId,
      sourceName: source.name,
      owed: items.reduce((a, i) => a.plus(i.balance), dec(0)).toFixed(2),
      items,
    };
  }

  async pay(
    input: {
      sourceId: string;
      paidAt: string;
      amount: string;
      method: 'TRANSFER' | 'CASH' | 'CHEQUE' | 'OTHER';
      reference?: string | undefined;
      allocations?: { sourcingId: string; amount: string }[] | undefined;
    },
    user: AuthUser,
  ) {
    requireOverseer(user, 'pay a source');
    if (input.paidAt > businessDate())
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'A payment cannot be dated in the future.');
    const id = await this.prisma.$transaction(async (tx) => {
      const source = await tx.supplySource.findUnique({ where: { id: input.sourceId } });
      if (!source) throw new AppError(ErrorCode.NOT_FOUND, 'Source not found.');
      if (source.type !== 'EXTERNAL')
        throw new AppError(ErrorCode.INVALID_STATE, 'Our own farms are not paid for produce.');
      await tx.$queryRaw`SELECT "id" FROM "supply_sources" WHERE "id" = ${input.sourceId} FOR UPDATE`;
      const owing = await this.owing(tx, input.sourceId);
      const amount = round2(input.amount);

      // Either what the person named, or the oldest owing first; the whole payment must be placed against something owed.
      let shares: { sourcingId: string; amount: string }[];
      if (input.allocations?.length) {
        shares = input.allocations.map((a) => ({
          sourcingId: a.sourcingId,
          amount: round2(a.amount).toFixed(2),
        }));
        const total = shares.reduce((a, s) => a.plus(s.amount), dec(0));
        if (!total.eq(amount))
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'The amounts shared out must add up to the payment.',
          );
        if (new Set(shares.map((s) => s.sourcingId)).size !== shares.length)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'Each collection can be named only once.',
          );
        for (const s of shares) {
          const o = owing.find((x) => x.sourcingId === s.sourcingId);
          if (!o)
            throw new AppError(
              ErrorCode.VALIDATION_FAILED,
              'One of those collections is not owed to this source.',
            );
          if (dec(s.amount).gt(o.balance))
            throw new AppError(
              ErrorCode.VALIDATION_FAILED,
              'That is more than is owed on one of the collections.',
            );
        }
      } else {
        shares = [];
        let left = amount;
        for (const o of owing) {
          if (left.lte(0)) break;
          const take = left.lt(o.balance) ? left : dec(o.balance);
          if (take.gt(0)) shares.push({ sourcingId: o.sourcingId, amount: take.toFixed(2) });
          left = left.minus(take);
        }
        if (left.gt(0))
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            `That is more than is owed to this source (${owing.reduce((a, o) => a.plus(o.balance), dec(0)).toFixed(2)}).`,
          );
      }

      const payment = await tx.sourcePayment.create({
        data: {
          number: await this.sequences.next(tx, 'sourcePayment'),
          sourceId: input.sourceId,
          paidAt: bdToDate(input.paidAt),
          amount: amount.toFixed(2),
          method: input.method,
          reference: input.reference ?? null,
          recordedById: user.id,
          allocations: {
            create: shares.map((s) => ({ sourcingId: s.sourcingId, amount: s.amount })),
          },
        },
      });
      for (const s of shares) {
        const o = owing.find((x) => x.sourcingId === s.sourcingId)!;
        const paid = dec(o.amountPaid).plus(s.amount);
        await tx.supplySourcing.update({
          where: { id: s.sourcingId },
          data: { paymentStatus: paid.gte(o.totalPurchaseCost) ? 'PAID' : 'PART_PAID' },
        });
      }
      await this.audit.record(
        {
          action: 'SOURCE_PAYMENT_RECORDED',
          entityType: 'SourcePayment',
          entityId: payment.id,
          after: {
            number: payment.number,
            sourceId: input.sourceId,
            amount: amount.toFixed(2),
            shares,
          },
        },
        tx,
      );
      return payment.id;
    });
    return this.getPayment(id, user);
  }

  async getPayment(id: string, user: AuthUser) {
    requireOverseer(user, 'see payments to sources');
    const p = await this.prisma.sourcePayment.findUnique({
      where: { id },
      include: { source: { select: { name: true } }, allocations: true },
    });
    if (!p) throw new AppError(ErrorCode.NOT_FOUND, 'Payment not found.');
    const { source, paidAt, ...rest } = p;
    return { ...rest, paidAt: dateToBd(paidAt), sourceName: source.name };
  }

  async listPayments(
    q: {
      sourceId?: string | undefined;
      from?: string | undefined;
      to?: string | undefined;
      page: number;
      pageSize: number;
    },
    user: AuthUser,
  ) {
    requireOverseer(user, 'see payments to sources');
    const date: Prisma.DateTimeFilter = {};
    if (q.from) date.gte = bdToDate(q.from);
    if (q.to) date.lte = bdToDate(q.to);
    const where: Prisma.SourcePaymentWhereInput = {
      ...(q.sourceId ? { sourceId: q.sourceId } : {}),
      ...(Object.keys(date).length ? { paidAt: date } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.sourcePayment.count({ where }),
      this.prisma.sourcePayment.findMany({
        where,
        include: { source: { select: { name: true } } },
        orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map(({ source, paidAt, ...r }) => ({
        ...r,
        paidAt: dateToBd(paidAt),
        sourceName: source.name,
      })),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }
}
