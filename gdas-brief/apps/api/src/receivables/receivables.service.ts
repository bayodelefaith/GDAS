import { Injectable } from '@nestjs/common';
import {
  AGING_BUCKETS,
  type AgingBucket,
  agingBucket,
  allocatePayment,
  businessDate,
  deriveInvoiceStatus,
  dec,
  ErrorCode,
  invoiceDueDate,
  type RecordPaymentInput,
  Role,
  toMoneyString,
  ZERO,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import { type AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { syncSupplyOrderFromInvoice } from '../supply/supply-sync';
import { SequencesService } from '../settings/sequences.service';
import { SettingsService } from '../settings/settings.service';
import { AUTO_CATEGORY, AutoExpensesService } from '../finance/auto-expenses.service';
import { ClosedPeriodService } from '../finance/closed-period.service';

type Tx = Prisma.TransactionClient;

const MANAGER_ROLES: readonly string[] = [Role.ADMIN, Role.OPS_MANAGER];

/** Invoices that still count towards what a customer owes (docs/05 §9). */
export const COUNTED_STATUSES = ['ISSUED', 'PART_PAID', 'OVERDUE'] as const;

export interface IssueInvoiceInput {
  source: 'STORE_CREDIT_SALE' | 'SUPPLY' | 'FARM_SALE' | 'PIGGERY_SALE';
  customerId: string;
  unitId: string;
  locationId?: string | null;
  /** Exactly one of these links the invoice to its origin; each is unique so an origin is invoiced once. */
  saleId?: string;
  supplyOrderId?: string;
  farmSaleId?: string;
  pigSaleId?: string;
  amount: string;
  issueDate: string;
  /** Defaults to issue date plus `sales.creditTermsDays`. */
  dueDate?: string;
  createdById?: string | null;
}

@Injectable()
export class ReceivablesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: SequencesService,
    private readonly settings: SettingsService,
    private readonly closed: ClosedPeriodService,
    private readonly autoExpenses: AutoExpensesService,
  ) {}

  /** What the customer owes across every source: store credit sales, supply, farm sales, piggery sales. */
  async outstanding(
    customerId: string,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const rows = await db.invoice.findMany({
      where: { customerId, status: { in: [...COUNTED_STATUSES] } },
      select: { amount: true, amountPaid: true },
    });
    return rows.reduce(
      (s, r) => s.plus(dec(r.amount.toString()).minus(r.amountPaid.toString())),
      ZERO,
    );
  }

  /** Outstanding for many customers in one query (customer lists). */
  async outstandingMap(customerIds: string[]): Promise<Map<string, string>> {
    if (customerIds.length === 0) return new Map();
    const rows = await this.prisma.invoice.groupBy({
      by: ['customerId'],
      where: { customerId: { in: customerIds }, status: { in: [...COUNTED_STATUSES] } },
      _sum: { amount: true, amountPaid: true },
    });
    const out = new Map<string, string>();
    for (const r of rows) {
      out.set(
        r.customerId,
        toMoneyString(
          dec((r._sum.amount ?? 0).toString()).minus((r._sum.amountPaid ?? 0).toString()),
        ),
      );
    }
    return out;
  }

  /**
   * Creates an issued invoice. Called inside the caller's transaction by whatever sold on credit (POS completion,
   * supply, farm and piggery sales), so the invoice commits or rolls back with the sale.
   */
  async issueInvoice(tx: Tx, input: IssueInvoiceInput) {
    const amount = dec(input.amount);
    if (amount.lte(0))
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'An invoice must be for more than zero.');
    const terms = await this.settings.getNumber('sales.creditTermsDays', undefined, tx);
    const dueDate = input.dueDate ?? invoiceDueDate(input.issueDate, terms);
    if (dueDate < input.issueDate) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'The due date cannot be before the issue date.',
      );
    }
    const number = await this.sequences.next(tx, 'invoice');
    const row = await tx.invoice.create({
      data: {
        number,
        source: input.source,
        customerId: input.customerId,
        unitId: input.unitId,
        locationId: input.locationId ?? null,
        saleId: input.saleId,
        supplyOrderId: input.supplyOrderId,
        farmSaleId: input.farmSaleId,
        pigSaleId: input.pigSaleId,
        issueDate: bdToDate(input.issueDate),
        dueDate: bdToDate(dueDate),
        amount: toMoneyString(amount),
        status: 'ISSUED',
        createdById: input.createdById ?? null,
      },
    });
    await this.audit.record(
      { action: 'INVOICE_ISSUED', entityType: 'Invoice', entityId: row.id, after: row },
      tx,
    );
    return row;
  }

  /**
   * Records money received from a customer and spreads it over open invoices (docs/05 §9). Oldest due date first,
   * unless the caller names the invoices; whatever is not allocated stays on the payment as `unallocated`.
   * Attendants may only record payments at their own locations.
   */
  async recordPayment(input: RecordPaymentInput, user: AuthUser) {
    this.assertLocation(user, input.locationId);
    if (input.method === 'CASH' && !input.locationId) {
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Choose the store that received the cash.');
    }
    return this.prisma.$transaction(async (tx) => {
      // Lock the customer so two payments for one customer cannot both allocate the same invoice balance.
      const [cust] = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "customers" WHERE "id" = ${input.customerId} FOR UPDATE`;
      if (!cust) throw new AppError(ErrorCode.NOT_FOUND, 'Customer not found.');

      const open = await tx.invoice.findMany({
        where: { customerId: input.customerId, status: { in: [...COUNTED_STATUSES] } },
        orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
      });
      const result = (() => {
        try {
          return allocatePayment(
            input.amount,
            open.map((i) => ({
              id: i.id,
              dueDate: dateToBd(i.dueDate),
              balance: dec(i.amount.toString()).minus(i.amountPaid.toString()),
            })),
            input.allocations,
          );
        } catch (e) {
          if (e instanceof RangeError) throw new AppError(ErrorCode.VALIDATION_FAILED, e.message);
          throw e;
        }
      })();

      // Cash taken at a store belongs to the cashier's shift, so it counts in the expected cash at close (docs/05 §10).
      let shiftId: string | null = null;
      if (input.method === 'CASH' && input.locationId) {
        const shift = await tx.shift.findFirst({
          where: { userId: user.id, locationId: input.locationId, status: 'OPEN' },
        });
        // D42: a Sales Manager takes cash at their stores without a till, like an Operations Manager.
        if (!shift && !MANAGER_ROLES.includes(user.role) && user.role !== Role.SALES_MANAGER) {
          throw new AppError(
            ErrorCode.INVALID_STATE,
            'Open a shift at this store before taking cash.',
            {
              needsShift: true,
            },
          );
        }
        shiftId = shift?.id ?? null;
      }

      const today = businessDate();
      const number = await this.sequences.next(tx, 'customerPayment');
      const payment = await tx.customerPayment.create({
        data: {
          number,
          customerId: input.customerId,
          businessDate: bdToDate(today),
          amount: toMoneyString(input.amount),
          method: input.method,
          reference: input.reference,
          locationId: input.locationId ?? null,
          shiftId,
          recordedById: user.id,
          unallocated: toMoneyString(result.unallocated),
          notes: input.notes,
        },
      });
      await this.applyAllocations(tx, payment.id, result.allocations, today);
      await this.audit.record(
        {
          action: 'CUSTOMER_PAYMENT_RECORDED',
          entityType: 'CustomerPayment',
          entityId: payment.id,
          after: {
            ...payment,
            allocations: result.allocations.map((a) => ({
              invoiceId: a.invoiceId,
              amount: a.amount.toFixed(2),
            })),
          },
        },
        tx,
      );
      return this.paymentView(tx, payment.id);
    });
  }

  /**
   * A credit note from a return (docs/modules/sales-pos §6): takes `amount` off what the customer owes, first on the
   * sale's own invoice. Whatever the invoice cannot absorb stays on the note as customer credit, to allocate later.
   * Recorded as a customer payment with method CREDIT, which only returns can create. Runs in the caller's transaction.
   */
  async applyCreditNote(
    tx: Tx,
    input: {
      customerId: string;
      amount: string;
      returnNumber: string;
      saleId: string;
      locationId: string;
      userId: string;
    },
  ): Promise<{ paymentId: string; allocated: string; onAccount: string }> {
    const amount = dec(input.amount);
    if (amount.lte(0))
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'A credit note must be more than zero.');
    await tx.$queryRaw`SELECT "id" FROM "customers" WHERE "id" = ${input.customerId} FOR UPDATE`;
    const today = businessDate();
    const number = await this.sequences.next(tx, 'customerPayment');
    const payment = await tx.customerPayment.create({
      data: {
        number,
        customerId: input.customerId,
        businessDate: bdToDate(today),
        amount: toMoneyString(amount),
        method: 'CREDIT',
        reference: `Credit note ${input.returnNumber}`,
        locationId: input.locationId,
        recordedById: input.userId,
        unallocated: toMoneyString(amount),
        notes: `Return ${input.returnNumber}`,
      },
    });
    const invoice = await tx.invoice.findUnique({ where: { saleId: input.saleId } });
    let allocated = ZERO;
    if (invoice && (COUNTED_STATUSES as readonly string[]).includes(invoice.status)) {
      await tx.$queryRaw`SELECT "id" FROM "invoices" WHERE "id" = ${invoice.id} FOR UPDATE`;
      const fresh = await tx.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
      const balance = dec(fresh.amount.toString()).minus(fresh.amountPaid.toString());
      const part = balance.lt(amount) ? balance : amount;
      if (part.gt(0)) {
        await this.applyAllocations(
          tx,
          payment.id,
          [{ invoiceId: invoice.id, amount: part }],
          today,
        );
        allocated = part;
        await tx.customerPayment.update({
          where: { id: payment.id },
          data: { unallocated: toMoneyString(amount.minus(part)) },
        });
      }
    }
    await this.audit.record(
      {
        action: 'CREDIT_NOTE_APPLIED',
        entityType: 'CustomerPayment',
        entityId: payment.id,
        after: {
          number,
          amount: toMoneyString(amount),
          allocated: toMoneyString(allocated),
          returnNumber: input.returnNumber,
        },
      },
      tx,
    );
    return {
      paymentId: payment.id,
      allocated: toMoneyString(allocated),
      onAccount: toMoneyString(amount.minus(allocated)),
    };
  }

  /** Puts part of a payment's unallocated remainder (customer credit) onto named invoices later. */
  async allocateExisting(
    paymentId: string,
    allocations: { invoiceId: string; amount: string }[],
    user: AuthUser,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<{ customerId: string }[]>`
        SELECT "customerId" FROM "customer_payments" WHERE "id" = ${paymentId} FOR UPDATE`;
      if (!locked) throw new AppError(ErrorCode.NOT_FOUND, 'Payment not found.');
      const payment = await tx.customerPayment.findUniqueOrThrow({ where: { id: paymentId } });
      this.assertLocation(user, payment.locationId ?? undefined);
      await tx.$queryRaw`SELECT "id" FROM "customers" WHERE "id" = ${payment.customerId} FOR UPDATE`;

      const open = await tx.invoice.findMany({
        where: { customerId: payment.customerId, status: { in: [...COUNTED_STATUSES] } },
        orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
      });
      let result;
      try {
        result = allocatePayment(
          payment.unallocated.toString(),
          open.map((i) => ({
            id: i.id,
            dueDate: dateToBd(i.dueDate),
            balance: dec(i.amount.toString()).minus(i.amountPaid.toString()),
          })),
          allocations,
        );
      } catch (e) {
        if (e instanceof RangeError) throw new AppError(ErrorCode.VALIDATION_FAILED, e.message);
        throw e;
      }
      // A payment can be allocated to an invoice once (unique pair), so topping up an earlier allocation is refused.
      const already = await tx.paymentAllocation.findMany({
        where: { paymentId, invoiceId: { in: result.allocations.map((a) => a.invoiceId) } },
      });
      if (already.length > 0) {
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'This payment already covers one of those invoices.',
        );
      }
      await this.applyAllocations(tx, paymentId, result.allocations, businessDate());
      await tx.customerPayment.update({
        where: { id: paymentId },
        data: { unallocated: toMoneyString(result.unallocated) },
      });
      await this.audit.record(
        {
          action: 'PAYMENT_ALLOCATED',
          entityType: 'CustomerPayment',
          entityId: paymentId,
          before: { unallocated: payment.unallocated },
          after: {
            unallocated: toMoneyString(result.unallocated),
            allocations: result.allocations.map((a) => ({
              invoiceId: a.invoiceId,
              amount: a.amount.toFixed(2),
            })),
          },
        },
        tx,
      );
      return this.paymentView(tx, paymentId);
    });
  }

  private async applyAllocations(
    tx: Tx,
    paymentId: string,
    allocations: { invoiceId: string; amount: { toFixed(n: number): string } }[],
    today: string,
  ): Promise<void> {
    for (const a of allocations) {
      // Lock the invoice row before changing what has been paid on it.
      await tx.$queryRaw`SELECT "id" FROM "invoices" WHERE "id" = ${a.invoiceId} FOR UPDATE`;
      const inv = await tx.invoice.findUniqueOrThrow({ where: { id: a.invoiceId } });
      const paid = dec(inv.amountPaid.toString()).plus(a.amount.toFixed(2));
      if (paid.gt(inv.amount.toString())) {
        throw new AppError(
          ErrorCode.INVALID_STATE,
          `Invoice ${inv.number} would be paid more than it is for.`,
        );
      }
      await tx.paymentAllocation.create({
        data: { paymentId, invoiceId: inv.id, amount: a.amount.toFixed(2) },
      });
      const updated = await tx.invoice.update({
        where: { id: inv.id },
        data: {
          amountPaid: toMoneyString(paid),
          status: deriveInvoiceStatus({
            amount: inv.amount.toString(),
            amountPaid: paid,
            dueDate: dateToBd(inv.dueDate),
            today,
          }),
          version: { increment: 1 },
        },
      });
      await syncSupplyOrderFromInvoice(tx, updated);
    }
  }

  private async paymentView(tx: Tx | PrismaService, id: string) {
    const payment = await tx.customerPayment.findUniqueOrThrow({
      where: { id },
      include: { allocations: { include: { invoice: { select: { number: true } } } } },
    });
    const remaining = await this.outstanding(payment.customerId, tx);
    return { ...payment, customerOutstanding: toMoneyString(remaining) };
  }

  async getPayment(id: string, user: AuthUser) {
    const p = await this.prisma.customerPayment.findUnique({ where: { id } });
    if (!p) throw new AppError(ErrorCode.NOT_FOUND, 'Payment not found.');
    this.assertLocation(user, p.locationId ?? undefined);
    return this.paymentView(this.prisma, id);
  }

  async listPayments(customerId: string, user: AuthUser) {
    const scope = locationScope(user);
    return this.prisma.customerPayment.findMany({
      where: { customerId, ...(scope ? { locationId: { in: scope } } : {}) },
      orderBy: { receivedAt: 'desc' },
      take: 200,
      include: { allocations: true },
    });
  }

  // ---- invoices ---------------------------------------------------------------------------------------------

  async listInvoices(q: {
    customerId?: string;
    status?: string;
    source?: string;
    unitId?: string;
    openOnly?: string;
    page: number;
    pageSize: number;
  }) {
    const where: Prisma.InvoiceWhereInput = {
      ...(q.customerId ? { customerId: q.customerId } : {}),
      ...(q.status ? { status: q.status as never } : {}),
      ...(q.source ? { source: q.source as never } : {}),
      ...(q.unitId ? { unitId: q.unitId } : {}),
      ...(q.openOnly === 'true' ? { status: { in: [...COUNTED_STATUSES] } } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.invoice.count({ where }),
      this.prisma.invoice.findMany({
        where,
        orderBy: [{ dueDate: 'asc' }, { number: 'asc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          customer: { select: { id: true, name: true, phone: true } },
          unit: { select: { name: true } },
        },
      }),
    ]);
    return {
      items: rows.map((r) => this.invoiceView(r)),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  async getInvoice(id: string) {
    const inv = await this.prisma.invoice.findUnique({
      where: { id },
      include: {
        customer: { select: { id: true, name: true, phone: true, email: true } },
        allocations: {
          include: { payment: { select: { number: true, receivedAt: true, method: true } } },
        },
      },
    });
    if (!inv) throw new AppError(ErrorCode.NOT_FOUND, 'Invoice not found.');
    return this.invoiceView(inv);
  }

  private invoiceView<
    T extends { amount: Prisma.Decimal; amountPaid: Prisma.Decimal; dueDate: Date },
  >(inv: T) {
    const balance = dec(inv.amount.toString()).minus(inv.amountPaid.toString());
    return {
      ...inv,
      balance: toMoneyString(balance),
      daysPastDue: Math.round(
        (Date.parse(`${businessDate()}T00:00:00Z`) - inv.dueDate.getTime()) / 86_400_000,
      ),
    };
  }

  /** Only an invoice nothing has been paid on can be cancelled; otherwise use a credit note (returns). */
  async cancelInvoice(id: string, reason: string, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "invoices" WHERE "id" = ${id} FOR UPDATE`;
      const inv = await tx.invoice.findUnique({ where: { id } });
      if (!inv) throw new AppError(ErrorCode.NOT_FOUND, 'Invoice not found.');
      // Cancelling takes the invoice out of the month it was issued in.
      await this.closed.assertOpen(dateToBd(inv.issueDate), user, { what: 'Invoice cancel' }, tx);
      if (!(COUNTED_STATUSES as readonly string[]).includes(inv.status) && inv.status !== 'DRAFT') {
        throw new AppError(
          ErrorCode.INVALID_STATE,
          `A ${inv.status.toLowerCase().replace('_', ' ')} invoice cannot be cancelled.`,
        );
      }
      if (dec(inv.amountPaid.toString()).gt(0)) {
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'Payments have been recorded against this invoice, so it cannot be cancelled.',
        );
      }
      const after = await tx.invoice.update({
        where: { id },
        data: { status: 'CANCELLED', cancelledReason: reason, version: { increment: 1 } },
      });
      await syncSupplyOrderFromInvoice(tx, after);
      await this.audit.record(
        {
          action: 'INVOICE_CANCELLED',
          entityType: 'Invoice',
          entityId: id,
          before: inv,
          after,
          reason,
        },
        tx,
      );
      return this.invoiceView(after);
    });
  }

  /** ADMIN only. The unpaid balance leaves what the customer owes and shows as bad debt in the unit's P&L. */
  async writeOffInvoice(id: string, reason: string, user: AuthUser) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "invoices" WHERE "id" = ${id} FOR UPDATE`;
      const inv = await tx.invoice.findUnique({ where: { id } });
      if (!inv) throw new AppError(ErrorCode.NOT_FOUND, 'Invoice not found.');
      await this.closed.assertOpen(businessDate(), user, { what: 'Invoice write-off' }, tx);
      if (!(COUNTED_STATUSES as readonly string[]).includes(inv.status)) {
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'Only an invoice with a balance owing can be written off.',
        );
      }
      const after = await tx.invoice.update({
        where: { id },
        data: {
          status: 'WRITTEN_OFF',
          writtenOffById: user.id,
          writtenOffAt: new Date(),
          writtenOffReason: reason,
          version: { increment: 1 },
        },
      });
      // The revenue stays where it was earned; what will never be paid is a bad-debt expense in the invoice's unit, dated
      // the write-off day (docs/13 #4).
      await this.autoExpenses.record(tx, {
        unitId: inv.unitId,
        locationId: inv.locationId,
        date: businessDate(),
        category: AUTO_CATEGORY.BAD_DEBT,
        description: `Invoice ${inv.number} written off: ${reason}`,
        amount: dec(inv.amount.toString()).minus(inv.amountPaid.toString()),
        source: 'AUTO_BAD_DEBT',
        refType: 'Invoice',
        refId: inv.id,
        actorId: user.id,
      });
      await this.audit.record(
        {
          action: 'INVOICE_WRITTEN_OFF',
          entityType: 'Invoice',
          entityId: id,
          before: inv,
          after,
          reason,
        },
        tx,
      );
      return this.invoiceView(after);
    });
  }

  // ---- aging and statements ---------------------------------------------------------------------------------

  /** Open balances per customer in aging buckets (current, 1–30, 31–60, 61–90, 90+). */
  async aging(q: { unitId?: string; customerId?: string }, today: string = businessDate()) {
    const rows = await this.prisma.invoice.findMany({
      where: {
        status: { in: [...COUNTED_STATUSES] },
        ...(q.unitId ? { unitId: q.unitId } : {}),
        ...(q.customerId ? { customerId: q.customerId } : {}),
      },
      include: { customer: { select: { id: true, name: true, phone: true, creditStatus: true } } },
    });
    const empty = (): Record<AgingBucket, ReturnType<typeof dec>> =>
      Object.fromEntries(AGING_BUCKETS.map((b) => [b, ZERO])) as Record<
        AgingBucket,
        ReturnType<typeof dec>
      >;
    const perCustomer = new Map<
      string,
      { customer: (typeof rows)[number]['customer']; buckets: ReturnType<typeof empty> }
    >();
    const totals = empty();
    for (const inv of rows) {
      const balance = dec(inv.amount.toString()).minus(inv.amountPaid.toString());
      if (balance.lte(0)) continue;
      const bucket = agingBucket(dateToBd(inv.dueDate), today);
      const entry = perCustomer.get(inv.customerId) ?? { customer: inv.customer, buckets: empty() };
      entry.buckets[bucket] = entry.buckets[bucket].plus(balance);
      perCustomer.set(inv.customerId, entry);
      totals[bucket] = totals[bucket].plus(balance);
    }
    const fmt = (b: ReturnType<typeof empty>) => ({
      ...Object.fromEntries(AGING_BUCKETS.map((k) => [k, toMoneyString(b[k])])),
      total: toMoneyString(AGING_BUCKETS.reduce((s, k) => s.plus(b[k]), ZERO)),
    });
    return {
      asOf: today,
      totals: fmt(totals),
      customers: [...perCustomer.values()]
        .map((e) => ({ customer: e.customer, ...fmt(e.buckets) }))
        .sort((a, b) => Number(b.total) - Number(a.total)),
    };
  }

  /** Invoices and payments for one customer, oldest first, with a running balance. */
  async statement(customerId: string, from?: string, to?: string) {
    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true, name: true, phone: true, email: true, address: true },
    });
    if (!customer) throw new AppError(ErrorCode.NOT_FOUND, 'Customer not found.');
    const inRange = (d: Date) => (!from || dateToBd(d) >= from) && (!to || dateToBd(d) <= to);
    const [invoices, payments] = await Promise.all([
      this.prisma.invoice.findMany({
        where: { customerId, status: { notIn: ['CANCELLED', 'DRAFT'] } },
      }),
      this.prisma.customerPayment.findMany({ where: { customerId } }),
    ]);
    type Line = {
      date: string;
      kind: 'INVOICE' | 'PAYMENT' | 'WRITE_OFF';
      reference: string;
      debit: string;
      credit: string;
    };
    const lines: (Line & { sort: number })[] = [];
    for (const i of invoices) {
      lines.push({
        date: dateToBd(i.issueDate),
        kind: 'INVOICE',
        reference: i.number,
        debit: toMoneyString(i.amount.toString()),
        credit: '0.00',
        sort: i.issueDate.getTime(),
      });
      if (i.status === 'WRITTEN_OFF') {
        const unpaid = dec(i.amount.toString()).minus(i.amountPaid.toString());
        lines.push({
          date: dateToBd(i.writtenOffAt ?? i.updatedAt),
          kind: 'WRITE_OFF',
          reference: i.number,
          debit: '0.00',
          credit: toMoneyString(unpaid),
          sort: (i.writtenOffAt ?? i.updatedAt).getTime(),
        });
      }
    }
    for (const p of payments) {
      // Only the allocated part reduces what is owed on invoices; the rest sits as customer credit.
      lines.push({
        date: dateToBd(p.businessDate),
        kind: 'PAYMENT',
        reference: p.number,
        debit: '0.00',
        credit: toMoneyString(p.amount.toString()),
        sort: p.receivedAt.getTime(),
      });
    }
    lines.sort((a, b) => a.sort - b.sort);
    let running = ZERO;
    const out = lines.map(({ sort: _sort, ...l }) => {
      running = running.plus(l.debit).minus(l.credit);
      return { ...l, balance: toMoneyString(running) };
    });
    // What was owed just before the period starts: the running balance on the last line dated earlier than `from`.
    const before = from ? out.filter((l) => l.date < from) : [];
    return {
      customer,
      openingBalance: before.length > 0 ? before[before.length - 1]!.balance : '0.00',
      lines: out.filter((l) => inRange(new Date(`${l.date}T00:00:00Z`))),
      closingBalance: toMoneyString(running),
      outstandingOnInvoices: toMoneyString(await this.outstanding(customerId)),
    };
  }

  private assertLocation(user: AuthUser, locationId?: string): void {
    const scope = locationScope(user);
    if (!scope) return; // ADMIN and OPS_MANAGER work anywhere
    if (!locationId || !scope.includes(locationId)) {
      throw new AppError(ErrorCode.FORBIDDEN, 'You can only record payments at your own store.');
    }
  }

  /** Used by the daily job (slice 5): marks issued/part-paid invoices past their due date as OVERDUE. */
  async markOverdue(today: string = businessDate()): Promise<number> {
    const res = await this.prisma.invoice.updateMany({
      where: { status: { in: ['ISSUED', 'PART_PAID'] }, dueDate: { lt: bdToDate(today) } },
      data: { status: 'OVERDUE' },
    });
    return res.count;
  }
}
