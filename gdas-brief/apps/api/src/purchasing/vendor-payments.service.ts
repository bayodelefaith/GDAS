import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  allocatePayment,
  businessDate,
  dec,
  round2,
  toMoneyString,
  vendorInvoiceBalance,
  vendorInvoiceStatus,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { SequencesService } from '../settings/sequences.service';
import { NEEDS_ACKNOWLEDGEMENT } from './vendor-invoices.service';

type Tx = Prisma.TransactionClient;
type Allocation = { invoiceId: string; amount: string };
type Method = 'TRANSFER' | 'CASH' | 'CHEQUE' | 'OTHER';

const OPEN = ['UNPAID', 'PART_PAID', 'OVERDUE'] as const;
type OpenInvoice = Prisma.VendorInvoiceGetPayload<object>;

/**
 * Paying vendors (docs/modules/purchasing §5). A payment is spread over open invoices, oldest due first, or over the ones
 * named; what is left stays on account and can be applied later. Credit notes from vendor returns settle invoices the same
 * way. An invoice whose match found a variance is paid only by someone who says they know about it.
 */
@Injectable()
export class VendorPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: SequencesService,
  ) {}

  // ------------------------------------------------------------------------------------------------ helpers

  /** The vendor's open invoices, locked so two payments at once cannot both pay the same balance. */
  private async lockOpen(tx: Tx, vendorId: string): Promise<OpenInvoice[]> {
    await tx.$queryRaw`SELECT "id" FROM "vendor_invoices" WHERE "vendorId" = ${vendorId} AND "status" IN ('UNPAID','PART_PAID','OVERDUE') ORDER BY "id" FOR UPDATE`;
    return tx.vendorInvoice.findMany({
      where: { vendorId, status: { in: [...OPEN] } },
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
    });
  }

  private balanceOf(i: OpenInvoice): string {
    return vendorInvoiceBalance({
      amount: i.amount.toString(),
      amountPaid: i.amountPaid.toString(),
      writtenOff: i.writtenOffAmount.toString(),
    });
  }

  /** Works out how `amount` is split, turning the calculation's complaints into plain 400s. */
  private split(amount: string, open: OpenInvoice[], explicit?: Allocation[]) {
    try {
      return allocatePayment(
        amount,
        open.map((i) => ({ id: i.id, balance: this.balanceOf(i), dueDate: dateToBd(i.dueDate) })),
        explicit,
      );
    } catch (e) {
      if (e instanceof RangeError)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          e.message
            .replace('for this customer', 'for this vendor')
            .replace(/Invoice (\S+)/, 'An invoice'),
        );
      throw e;
    }
  }

  /**
   * Puts money against invoices. Refuses an invoice with an unacknowledged variance unless `acknowledge` is set, in which
   * case the acknowledgement is recorded on the invoice and in the audit log.
   */
  private async apply(
    tx: Tx,
    user: AuthUser,
    open: OpenInvoice[],
    allocations: { invoiceId: string; amount: { toString(): string } }[],
    acknowledge: boolean,
  ): Promise<void> {
    const byId = new Map(open.map((i) => [i.id, i]));
    const flagged = allocations
      .map((a) => byId.get(a.invoiceId)!)
      .filter((i) => NEEDS_ACKNOWLEDGEMENT.includes(i.matchStatus) && !i.varianceAcknowledgedAt);
    if (flagged.length > 0 && !acknowledge)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        `${flagged.map((i) => i.invoiceNo).join(', ')} does not match what was ordered and received. Check it, then confirm you want to pay it anyway.`,
        {
          needsAcknowledgement: true,
          invoices: flagged.map((i) => ({
            id: i.id,
            invoiceNo: i.invoiceNo,
            matchStatus: i.matchStatus,
          })),
        },
      );
    for (const i of flagged) {
      await tx.vendorInvoice.update({
        where: { id: i.id },
        data: { varianceAcknowledgedById: user.id, varianceAcknowledgedAt: new Date() },
      });
      await this.audit.record(
        {
          action: 'VENDOR_INVOICE_VARIANCE_ACKNOWLEDGED',
          entityType: 'VendorInvoice',
          entityId: i.id,
          after: { matchStatus: i.matchStatus },
        },
        tx,
      );
    }
    for (const a of allocations) {
      const i = byId.get(a.invoiceId)!;
      const paid = dec(i.amountPaid.toString()).plus(a.amount.toString());
      await tx.vendorInvoice.update({
        where: { id: i.id },
        data: {
          amountPaid: paid.toString(),
          status: vendorInvoiceStatus({
            amount: i.amount.toString(),
            amountPaid: paid.toString(),
            writtenOff: i.writtenOffAmount.toString(),
            dueDate: dateToBd(i.dueDate),
            today: businessDate(),
          }),
          version: { increment: 1 },
        },
      });
    }
  }

  // ------------------------------------------------------------------------------------------------ reading

  private view(
    p: Prisma.VendorPaymentGetPayload<{
      include: {
        vendor: { select: { id: true; name: true } };
        allocations: { include: { invoice: { select: { id: true; invoiceNo: true } } } };
      };
    }>,
  ) {
    return {
      id: p.id,
      number: p.number,
      vendor: p.vendor,
      paidAt: dateToBd(p.paidAt),
      amount: toMoneyString(p.amount.toString()),
      method: p.method,
      reference: p.reference,
      notes: p.notes,
      unallocated: toMoneyString(p.unallocated.toString()),
      recordedById: p.recordedById,
      createdAt: p.createdAt,
      allocations: p.allocations.map((a) => ({
        id: a.id,
        invoice: a.invoice,
        amount: toMoneyString(a.amount.toString()),
      })),
    };
  }

  private readonly include = {
    vendor: { select: { id: true, name: true } },
    allocations: { include: { invoice: { select: { id: true, invoiceNo: true } } } },
  } satisfies Prisma.VendorPaymentInclude;

  async list(q: { vendorId?: string | undefined; page: number; pageSize: number }) {
    const where: Prisma.VendorPaymentWhereInput = q.vendorId ? { vendorId: q.vendorId } : {};
    const [total, rows] = await Promise.all([
      this.prisma.vendorPayment.count({ where }),
      this.prisma.vendorPayment.findMany({
        where,
        orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: this.include,
      }),
    ]);
    return { items: rows.map((r) => this.view(r)), page: q.page, pageSize: q.pageSize, total };
  }

  async get(id: string) {
    const p = await this.prisma.vendorPayment.findUnique({ where: { id }, include: this.include });
    if (!p) throw new AppError(ErrorCode.NOT_FOUND, 'Payment not found.');
    return this.view(p);
  }

  // ------------------------------------------------------------------------------------------------ paying

  async create(
    user: AuthUser,
    input: {
      vendorId: string;
      amount: string;
      method: Method;
      reference?: string | undefined;
      paidOn?: string | undefined;
      notes?: string | undefined;
      allocations?: Allocation[] | undefined;
      acknowledgeVariance: boolean;
    },
  ) {
    const vendor = await this.prisma.vendor.findUnique({ where: { id: input.vendorId } });
    if (!vendor) throw new AppError(ErrorCode.NOT_FOUND, 'Vendor not found.');
    const paidOn = input.paidOn ?? businessDate();
    if (paidOn > businessDate())
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'A payment cannot be dated in the future.');

    const id = await this.prisma.$transaction(async (tx) => {
      const open = await this.lockOpen(tx, vendor.id);
      const spread = this.split(input.amount, open, input.allocations);
      await this.apply(tx, user, open, spread.allocations, input.acknowledgeVariance);
      const number = await this.sequences.next(tx, 'vendorPayment');
      const p = await tx.vendorPayment.create({
        data: {
          number,
          vendorId: vendor.id,
          paidAt: bdToDate(paidOn),
          amount: round2(input.amount).toString(),
          method: input.method,
          reference: input.reference ?? null,
          notes: input.notes ?? null,
          recordedById: user.id,
          unallocated: spread.unallocated.toString(),
          allocations: {
            create: spread.allocations.map((a) => ({
              invoiceId: a.invoiceId,
              amount: a.amount.toString(),
            })),
          },
        },
      });
      await this.audit.record(
        {
          action: 'VENDOR_PAYMENT_RECORDED',
          entityType: 'VendorPayment',
          entityId: p.id,
          after: {
            number,
            vendorId: vendor.id,
            amount: round2(input.amount).toString(),
            method: input.method,
            allocated: spread.allocations.map((a) => ({
              invoiceId: a.invoiceId,
              amount: a.amount.toString(),
            })),
            onAccount: spread.unallocated.toString(),
          },
        },
        tx,
      );
      return p.id;
    });
    return this.get(id);
  }

  /** Puts money that was paid on account against invoices. */
  async allocate(
    user: AuthUser,
    paymentId: string,
    input: { allocations: Allocation[]; acknowledgeVariance: boolean },
  ) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "vendor_payments" WHERE "id" = ${paymentId} FOR UPDATE`;
      const p = await tx.vendorPayment.findUnique({ where: { id: paymentId } });
      if (!p) throw new AppError(ErrorCode.NOT_FOUND, 'Payment not found.');
      const total = input.allocations.reduce((s, a) => s.plus(a.amount), dec(0));
      if (total.gt(p.unallocated.toString()))
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          `Only ${toMoneyString(p.unallocated.toString())} of this payment is still on account.`,
        );
      const open = await this.lockOpen(tx, p.vendorId);
      const spread = this.split(total.toString(), open, input.allocations);
      await this.apply(tx, user, open, spread.allocations, input.acknowledgeVariance);
      await tx.vendorPaymentAllocation.createMany({
        data: spread.allocations.map((a) => ({
          paymentId,
          invoiceId: a.invoiceId,
          amount: a.amount.toString(),
        })),
      });
      await tx.vendorPayment.update({
        where: { id: paymentId },
        data: { unallocated: dec(p.unallocated.toString()).minus(total).toString() },
      });
      await this.audit.record(
        {
          action: 'VENDOR_PAYMENT_ALLOCATED',
          entityType: 'VendorPayment',
          entityId: paymentId,
          after: {
            allocated: spread.allocations.map((a) => ({
              invoiceId: a.invoiceId,
              amount: a.amount.toString(),
            })),
          },
        },
        tx,
      );
    });
    return this.get(paymentId);
  }

  // ------------------------------------------------------------------------------------------------ credit notes

  async creditNotes(vendorId: string) {
    const rows = await this.prisma.vendorCreditNote.findMany({
      where: { vendorId },
      orderBy: { createdAt: 'desc' },
      include: { vendorReturn: { select: { id: true, number: true } } },
    });
    return {
      items: rows.map((c) => ({
        id: c.id,
        amount: toMoneyString(c.amount.toString()),
        appliedAmount: toMoneyString(c.appliedAmount.toString()),
        remaining: toMoneyString(dec(c.amount.toString()).minus(c.appliedAmount.toString())),
        vendorReturn: c.vendorReturn,
        note: c.note,
        createdAt: c.createdAt,
      })),
    };
  }

  /** Uses (part of) a credit note to settle invoices. */
  async applyCredit(
    user: AuthUser,
    creditNoteId: string,
    input: { allocations: Allocation[]; acknowledgeVariance: boolean },
  ) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "vendor_credit_notes" WHERE "id" = ${creditNoteId} FOR UPDATE`;
      const note = await tx.vendorCreditNote.findUnique({ where: { id: creditNoteId } });
      if (!note) throw new AppError(ErrorCode.NOT_FOUND, 'Credit note not found.');
      const left = dec(note.amount.toString()).minus(note.appliedAmount.toString());
      const total = input.allocations.reduce((s, a) => s.plus(a.amount), dec(0));
      if (total.gt(left))
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          `Only ${toMoneyString(left)} of this credit note is still unused.`,
        );
      const open = await this.lockOpen(tx, note.vendorId);
      const spread = this.split(total.toString(), open, input.allocations);
      await this.apply(tx, user, open, spread.allocations, input.acknowledgeVariance);
      await tx.vendorCreditAllocation.createMany({
        data: spread.allocations.map((a) => ({
          creditNoteId,
          invoiceId: a.invoiceId,
          amount: a.amount.toString(),
          createdById: user.id,
        })),
      });
      await tx.vendorCreditNote.update({
        where: { id: creditNoteId },
        data: { appliedAmount: dec(note.appliedAmount.toString()).plus(total).toString() },
      });
      await this.audit.record(
        {
          action: 'VENDOR_CREDIT_APPLIED',
          entityType: 'VendorCreditNote',
          entityId: creditNoteId,
          after: {
            allocated: spread.allocations.map((a) => ({
              invoiceId: a.invoiceId,
              amount: a.amount.toString(),
            })),
          },
        },
        tx,
      );
    });
    return this.creditNotes(
      (await this.prisma.vendorCreditNote.findUniqueOrThrow({ where: { id: creditNoteId } }))
        .vendorId,
    );
  }
}
