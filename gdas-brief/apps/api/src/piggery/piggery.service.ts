import { Injectable } from '@nestjs/common';
import {
  type CreatePigSaleInput,
  ErrorCode,
  type FinancePeriodQuery,
  type HeadcountInput,
  businessDate,
  dec,
  round2,
  toMoneyString,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { ClosedPeriodService } from '../finance/closed-period.service';
import { FinanceFiguresService, rangeOf } from '../finance/finance-figures.service';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ReceivablesService } from '../receivables/receivables.service';
import { SequencesService } from '../settings/sequences.service';

type Row = Prisma.PigSaleGetPayload<{ include: { customer: { select: { name: true } } } }>;

/**
 * The basic piggery record (version 1, docs/modules/finance.md §7, docs/11 D16): pig sales, a month-end headcount and a summary.
 * No animal tracking. The Admin has it in full and the Operations Manager may enter and view sales and see the totals. Feed and
 * drugs reach the piggery through "Issue to piggery" and show as expenses; payroll is allocated by employee unit.
 */
@Injectable()
export class PiggeryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: SequencesService,
    private readonly receivables: ReceivablesService,
    private readonly closed: ClosedPeriodService,
    private readonly figures: FinanceFiguresService,
  ) {}

  private async unit() {
    const u = await this.prisma.unit.findFirst({ where: { type: 'PIGGERY' } });
    if (!u) throw new AppError(ErrorCode.NOT_FOUND, 'The piggery unit is missing.');
    return u;
  }

  /** Paid so far = what was paid at the sale plus what was paid on its invoice. */
  private async view(s: Row) {
    const inv = s.invoiceId
      ? await this.prisma.invoice.findUnique({
          where: { id: s.invoiceId },
          select: { number: true, amount: true, amountPaid: true, status: true, dueDate: true },
        })
      : null;
    const paid = dec(s.amountPaid.toString()).plus(inv ? inv.amountPaid.toString() : 0);
    const owed = dec(s.amount.toString()).minus(paid);
    // A voided sale owes nothing and counts nowhere (docs/13 #16).
    const voided = s.status === 'VOIDED';
    const status = voided ? 'VOIDED' : owed.lte(0) ? 'PAID' : paid.gt(0) ? 'PART_PAID' : 'UNPAID';
    const { customer, ...rest } = s;
    return {
      ...rest,
      date: dateToBd(s.date),
      customerName: customer?.name ?? null,
      amountPaidTotal: toMoneyString(paid),
      balance: toMoneyString(voided || owed.lt(0) ? dec(0) : owed),
      status,
      invoice: inv
        ? { number: inv.number, status: inv.status, dueDate: dateToBd(inv.dueDate) }
        : null,
    };
  }

  async createSale(input: CreatePigSaleInput, user: AuthUser) {
    if (input.date > businessDate())
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'A sale cannot be dated in the future.');
    await this.closed.assertOpen(input.date, user);
    const unit = await this.unit();
    const amount = round2(dec(input.amount));
    const paidNow = round2(dec(input.amountPaidNow ?? input.amount));
    const credit = amount.minus(paidNow);

    return this.prisma
      .$transaction(async (tx) => {
        if (input.customerId) {
          const c = await tx.customer.findUnique({ where: { id: input.customerId } });
          if (!c) throw new AppError(ErrorCode.NOT_FOUND, 'Customer not found.');
          if (credit.gt(0)) {
            if (c.creditStatus !== 'APPROVED')
              throw new AppError(
                ErrorCode.FORBIDDEN,
                'This customer is not approved for credit. Take the full payment, or ask the Admin to approve credit.',
              );
            const owing = await this.receivables.outstanding(c.id, tx);
            if (owing.plus(credit).gt(dec(c.creditLimit.toString())))
              throw new AppError(
                ErrorCode.CREDIT_LIMIT_EXCEEDED,
                'That would take the customer over their credit limit.',
              );
          }
        } else if (credit.gt(0)) {
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'A sale on credit needs a registered customer.',
          );
        }
        const sale = await tx.pigSale.create({
          data: {
            number: await this.sequences.next(tx, 'pigSale'),
            date: bdToDate(input.date),
            customerId: input.customerId ?? null,
            buyerName: input.buyerName ?? null,
            pigsCount: input.pigsCount,
            totalWeightKg: input.totalWeightKg ?? null,
            amount: toMoneyString(amount),
            amountPaid: toMoneyString(paidNow),
            status: credit.gt(0) ? (paidNow.gt(0) ? 'PART_PAID' : 'UNPAID') : 'PAID',
            notes: input.notes ?? null,
            recordedById: user.id,
          },
        });
        let invoiceNumber: string | null = null;
        if (credit.gt(0)) {
          const inv = await this.receivables.issueInvoice(tx, {
            source: 'PIGGERY_SALE',
            customerId: input.customerId!,
            unitId: unit.id,
            pigSaleId: sale.id,
            amount: toMoneyString(credit),
            issueDate: input.date,
            createdById: user.id,
          });
          await tx.pigSale.update({ where: { id: sale.id }, data: { invoiceId: inv.id } });
          invoiceNumber = inv.number;
        }
        await this.audit.record(
          {
            action: 'PIG_SALE_RECORDED',
            entityType: 'PigSale',
            entityId: sale.id,
            actorId: user.id,
            before: null,
            after: {
              number: sale.number,
              pigs: input.pigsCount,
              amount: toMoneyString(amount),
              paidNow: toMoneyString(paidNow),
              credit: toMoneyString(credit),
              invoice: invoiceNumber,
            },
          },
          tx,
        );
        const fresh = await tx.pigSale.findUniqueOrThrow({
          where: { id: sale.id },
          include: { customer: { select: { name: true } } },
        });
        return fresh;
      })
      .then((r) => this.view(r));
  }

  async listSales(q: { from?: string; to?: string; status?: string }) {
    const rows = await this.prisma.pigSale.findMany({
      where: {
        ...(q.from || q.to
          ? {
              date: {
                ...(q.from ? { gte: bdToDate(q.from) } : {}),
                ...(q.to ? { lte: bdToDate(q.to) } : {}),
              },
            }
          : {}),
      },
      include: { customer: { select: { name: true } } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 500,
    });
    const views = await Promise.all(rows.map((r) => this.view(r)));
    return q.status ? views.filter((v) => v.status === q.status) : views;
  }

  async getSale(id: string) {
    const r = await this.prisma.pigSale.findUnique({
      where: { id },
      include: { customer: { select: { name: true } } },
    });
    if (!r) throw new AppError(ErrorCode.NOT_FOUND, 'Pig sale not found.');
    return this.view(r);
  }

  /**
   * The Admin voids a wrong pig sale (docs/13 #16), with a reason, as long as nothing has been paid on its invoice and its
   * month is open (or the Admin gives a reason for the closed month). Its invoice is cancelled with it. A voided sale
   * counts nowhere: not in revenue, cash or the piggery summary. Audited.
   */
  async voidSale(id: string, reason: string, user: AuthUser) {
    if (user.role !== 'ADMIN')
      throw new AppError(ErrorCode.FORBIDDEN, 'Only the Admin can void a pig sale.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "pig_sales" WHERE "id" = ${id} FOR UPDATE`;
      const sale = await tx.pigSale.findUnique({ where: { id } });
      if (!sale) throw new AppError(ErrorCode.NOT_FOUND, 'Pig sale not found.');
      if (sale.status === 'VOIDED')
        throw new AppError(ErrorCode.INVALID_STATE, 'This pig sale is already voided.');
      await this.closed.assertOpen(dateToBd(sale.date), user, { what: 'Pig sale void' }, tx);
      if (sale.invoiceId) {
        await tx.$queryRaw`SELECT "id" FROM "invoices" WHERE "id" = ${sale.invoiceId} FOR UPDATE`;
        const inv = await tx.invoice.findUniqueOrThrow({ where: { id: sale.invoiceId } });
        if (dec(inv.amountPaid.toString()).gt(0) || inv.status === 'WRITTEN_OFF')
          throw new AppError(
            ErrorCode.INVALID_STATE,
            `Money has been recorded against invoice ${inv.number}, so this sale cannot be voided.`,
          );
        if (inv.status !== 'CANCELLED')
          await tx.invoice.update({
            where: { id: inv.id },
            data: {
              status: 'CANCELLED',
              cancelledReason: `Pig sale ${sale.number} voided: ${reason}`,
              version: { increment: 1 },
            },
          });
      }
      const after = await tx.pigSale.update({
        where: { id },
        data: { status: 'VOIDED', voidedAt: new Date(), voidedById: user.id, voidReason: reason },
        include: { customer: { select: { name: true } } },
      });
      await this.audit.record(
        {
          action: 'PIG_SALE_VOIDED',
          entityType: 'PigSale',
          entityId: id,
          actorId: user.id,
          before: { status: sale.status, amount: sale.amount.toString() },
          after: { status: 'VOIDED', invoiceCancelled: Boolean(sale.invoiceId) },
          reason,
        },
        tx,
      );
      return this.view(after);
    });
  }

  // ------------------------------------------------------------------------------------------------ headcount

  async setHeadcount(input: HeadcountInput, user: AuthUser) {
    const unit = await this.unit();
    const month = bdToDate(`${input.month}-01`);
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.headcountSnapshot.findUnique({
        where: { unitId_month: { unitId: unit.id, month } },
      });
      const row = await tx.headcountSnapshot.upsert({
        where: { unitId_month: { unitId: unit.id, month } },
        create: { unitId: unit.id, month, count: input.count, note: input.note ?? null },
        update: { count: input.count, note: input.note ?? null },
      });
      await this.audit.record(
        {
          action: 'PIGGERY_HEADCOUNT_SET',
          entityType: 'HeadcountSnapshot',
          entityId: row.id,
          actorId: user.id,
          before: before ? { count: before.count } : null,
          after: { month: input.month, count: input.count },
        },
        tx,
      );
      return { id: row.id, month: input.month, count: row.count, note: row.note };
    });
  }

  async headcounts() {
    const unit = await this.unit();
    const rows = await this.prisma.headcountSnapshot.findMany({
      where: { unitId: unit.id },
      orderBy: { month: 'desc' },
      take: 36,
    });
    return rows.map((r) => ({
      id: r.id,
      month: dateToBd(r.month).slice(0, 7),
      count: r.count,
      note: r.note,
    }));
  }

  // ------------------------------------------------------------------------------------------------ summary

  /**
   * Revenue, pigs sold, expenses by category, the result, and what feed and drugs cost by month and item (from "Issue to
   * piggery"). The Operations Manager sees the totals too (docs/11 D20).
   */
  async summary(q: FinancePeriodQuery) {
    const unit = await this.unit();
    const range = rangeOf(q);
    const from = bdToDate(range.from);
    const to = bdToDate(range.to);
    const [pnls, sales, headcount, issues] = await Promise.all([
      this.figures.unitPnls(range),
      this.prisma.pigSale.aggregate({
        where: { status: { not: 'VOIDED' }, date: { gte: from, lte: to } },
        _sum: { pigsCount: true, totalWeightKg: true, amount: true },
        _count: true,
      }),
      this.prisma.headcountSnapshot.findFirst({
        where: { unitId: unit.id, month: { lte: to } },
        orderBy: { month: 'desc' },
      }),
      this.prisma.$queryRaw<
        { month: string; item: string; qty: string; cost: string }[]
      >(Prisma.sql`
        SELECT to_char(i."issuedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Africa/Lagos', 'YYYY-MM') AS month, p.name AS item,
               SUM(l.qty)::text AS qty, COALESCE(SUM(l."lineCost"), 0)::text AS cost
        FROM piggery_issue_lines l
        JOIN piggery_issues i ON i.id = l."issueId"
        JOIN products p ON p.id = l."productId"
        WHERE i.status = 'ISSUED'
          AND (i."issuedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Africa/Lagos')::date BETWEEN ${from} AND ${to}
        GROUP BY 1, 2 ORDER BY 1, 4 DESC`),
    ]);
    const pnl = pnls.find((p) => p.unitId === unit.id)!;
    return {
      period: range,
      pnl,
      sales: {
        count: sales._count,
        pigs: sales._sum.pigsCount ?? 0,
        weightKg: sales._sum.totalWeightKg?.toString() ?? null,
        amount: toMoneyString(dec((sales._sum.amount ?? 0).toString())),
      },
      headcount: headcount
        ? {
            month: dateToBd(headcount.month).slice(0, 7),
            count: headcount.count,
            note: headcount.note,
          }
        : null,
      feedAndDrugs: issues.map((r) => ({
        month: r.month,
        item: r.item,
        qty: dec(r.qty).toFixed(3),
        cost: toMoneyString(dec(r.cost)),
      })),
    };
  }
}
