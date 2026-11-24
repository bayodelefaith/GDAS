import { Injectable } from '@nestjs/common';
import {
  AGING_BUCKETS,
  ErrorCode,
  agingBucket,
  businessDate,
  dec,
  toMoneyString,
  vendorInvoiceBalance,
  type AgingBucket,
} from '@gdas/shared';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import { PrismaService } from '../prisma/prisma.service';

type Dec = ReturnType<typeof dec>;
const empty = (): Record<AgingBucket, Dec> => ({
  CURRENT: dec(0),
  D1_30: dec(0),
  D31_60: dec(0),
  D61_90: dec(0),
  D90_PLUS: dec(0),
});

/** What the business owes its vendors: how old it is, and a statement per vendor (docs/modules/purchasing §5). */
@Injectable()
export class PayablesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Open invoices by how overdue they are, per vendor. Not yet due counts as current. Money paid on account or credit not yet
   * used is shown beside each vendor, so what is really owed can be seen.
   */
  async aging(q: { vendorId?: string | undefined }) {
    const today = businessDate();
    const invoices = await this.prisma.vendorInvoice.findMany({
      where: {
        status: { in: ['UNPAID', 'PART_PAID', 'OVERDUE'] },
        ...(q.vendorId ? { vendorId: q.vendorId } : {}),
      },
      include: { vendor: { select: { id: true, name: true } } },
    });
    const perVendor = new Map<
      string,
      { vendor: { id: string; name: string }; buckets: Record<AgingBucket, Dec> }
    >();
    const totals = empty();
    for (const i of invoices) {
      const balance = dec(
        vendorInvoiceBalance({
          amount: i.amount.toString(),
          amountPaid: i.amountPaid.toString(),
          writtenOff: i.writtenOffAmount.toString(),
        }),
      );
      if (balance.lte(0)) continue;
      const bucket = agingBucket(dateToBd(i.dueDate), today);
      const row = perVendor.get(i.vendorId) ?? { vendor: i.vendor, buckets: empty() };
      row.buckets[bucket] = row.buckets[bucket].plus(balance);
      perVendor.set(i.vendorId, row);
      totals[bucket] = totals[bucket].plus(balance);
    }
    const ids = [...perVendor.keys()];
    const [onAccount, unusedCredit] = await Promise.all([
      this.prisma.vendorPayment.groupBy({
        by: ['vendorId'],
        where: { vendorId: { in: ids } },
        _sum: { unallocated: true },
      }),
      this.prisma.$queryRaw<{ vendorId: string; unused: { toString(): string } | null }[]>`
        SELECT "vendorId", SUM("amount" - "appliedAmount") AS "unused" FROM "vendor_credit_notes"
        WHERE "vendorId" = ANY(${ids}) GROUP BY "vendorId"`,
    ]);
    const paidOnAccount = new Map(
      onAccount.map((r) => [r.vendorId, dec(r._sum.unallocated?.toString() ?? '0')]),
    );
    const credit = new Map(unusedCredit.map((r) => [r.vendorId, dec(r.unused?.toString() ?? '0')]));
    const fmt = (b: Record<AgingBucket, Dec>) => ({
      ...Object.fromEntries(AGING_BUCKETS.map((k) => [k, toMoneyString(b[k].toString())])),
      total: toMoneyString(AGING_BUCKETS.reduce((s, k) => s.plus(b[k]), dec(0)).toString()),
    });
    return {
      asOf: today,
      totals: fmt(totals),
      vendors: [...perVendor.values()]
        .map((r) => ({
          vendor: r.vendor,
          ...fmt(r.buckets),
          paidOnAccount: toMoneyString((paidOnAccount.get(r.vendor.id) ?? dec(0)).toString()),
          unusedCredit: toMoneyString((credit.get(r.vendor.id) ?? dec(0)).toString()),
        }))
        .sort((a, b) => Number(b.total) - Number(a.total)),
    };
  }

  /**
   * Everything between GDAS and one vendor, oldest first, with a running balance: invoices add to what is owed; payments,
   * credit notes and write-offs take away. A negative balance means the vendor owes GDAS. Orders and receipts are listed for
   * reference; they carry no balance of their own.
   */
  async statement(vendorId: string, from?: string, to?: string) {
    const vendor = await this.prisma.vendor.findUnique({
      where: { id: vendorId },
      select: { id: true, name: true, paymentTermsDays: true, paymentTermsText: true },
    });
    if (!vendor) throw new AppError(ErrorCode.NOT_FOUND, 'Vendor not found.');
    const [invoices, payments, notes, orders, receipts] = await Promise.all([
      this.prisma.vendorInvoice.findMany({ where: { vendorId, status: { not: 'CANCELLED' } } }),
      this.prisma.vendorPayment.findMany({ where: { vendorId } }),
      this.prisma.vendorCreditNote.findMany({ where: { vendorId } }),
      this.prisma.purchaseOrder.findMany({
        where: {
          vendorId,
          status: { notIn: ['DRAFT', 'CANCELLED'] },
          ...(from || to ? { orderDate: range(from, to) } : {}),
        },
        orderBy: { orderDate: 'asc' },
        select: {
          id: true,
          number: true,
          revision: true,
          status: true,
          orderDate: true,
          total: true,
        },
      }),
      this.prisma.goodsReceipt.findMany({
        where: {
          vendorId,
          status: 'POSTED',
          ...(from || to ? { businessDate: range(from, to) } : {}),
        },
        orderBy: { businessDate: 'asc' },
        select: { id: true, number: true, businessDate: true, po: { select: { number: true } } },
      }),
    ]);

    type Line = {
      date: string;
      kind: 'INVOICE' | 'PAYMENT' | 'CREDIT_NOTE' | 'WRITE_OFF';
      reference: string;
      owed: string;
      paid: string;
      sort: number;
    };
    const lines: Line[] = [];
    const add = (
      date: string,
      kind: Line['kind'],
      reference: string,
      owed: Dec,
      paid: Dec,
      sort: number,
    ) =>
      lines.push({
        date,
        kind,
        reference,
        owed: toMoneyString(owed.toString()),
        paid: toMoneyString(paid.toString()),
        sort,
      });
    for (const i of invoices) {
      add(dateToBd(i.invoiceDate), 'INVOICE', i.invoiceNo, dec(i.amount.toString()), dec(0), 0);
      if (dec(i.writtenOffAmount.toString()).gt(0) && i.writtenOffAt)
        add(
          dateToBd(i.writtenOffAt),
          'WRITE_OFF',
          i.invoiceNo,
          dec(0),
          dec(i.writtenOffAmount.toString()),
          3,
        );
    }
    for (const p of payments)
      add(dateToBd(p.paidAt), 'PAYMENT', p.number, dec(0), dec(p.amount.toString()), 1);
    for (const c of notes)
      add(
        dateToBd(c.createdAt),
        'CREDIT_NOTE',
        c.note ?? 'Credit note',
        dec(0),
        dec(c.amount.toString()),
        2,
      );
    lines.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.sort - b.sort));

    let running = dec(0);
    const withBalance = lines.map(({ sort: _s, ...l }) => {
      running = running.plus(l.owed).minus(l.paid);
      return { ...l, balance: toMoneyString(running.toString()) };
    });
    const before = from ? withBalance.filter((l) => l.date < from) : [];
    const inPeriod = withBalance.filter((l) => (!from || l.date >= from) && (!to || l.date <= to));
    const open = invoices.filter((i) => ['UNPAID', 'PART_PAID', 'OVERDUE'].includes(i.status));
    const today = businessDate();
    return {
      vendor,
      openingBalance: before.length > 0 ? before[before.length - 1]!.balance : '0.00',
      lines: inPeriod,
      closingBalance: toMoneyString(running.toString()),
      openInvoices: open.length,
      overdue: toMoneyString(
        open
          .filter((i) => dateToBd(i.dueDate) < today)
          .reduce(
            (s, i) =>
              s.plus(
                vendorInvoiceBalance({
                  amount: i.amount.toString(),
                  amountPaid: i.amountPaid.toString(),
                  writtenOff: i.writtenOffAmount.toString(),
                }),
              ),
            dec(0),
          )
          .toString(),
      ),
      orders: orders.map((o) => ({
        id: o.id,
        number: o.revision > 0 ? `${o.number}/R${o.revision}` : o.number,
        status: o.status,
        orderDate: dateToBd(o.orderDate),
        total: toMoneyString(o.total.toString()),
      })),
      receipts: receipts.map((r) => ({
        id: r.id,
        number: r.number,
        receivedOn: r.businessDate ? dateToBd(r.businessDate) : null,
        order: r.po?.number ?? null,
      })),
    };
  }

  /** For the daily job (slice 6): open invoices past their due date become OVERDUE in the stored status too. */
  async markOverdue(today: string = businessDate()): Promise<number> {
    const res = await this.prisma.vendorInvoice.updateMany({
      where: { status: { in: ['UNPAID', 'PART_PAID'] }, dueDate: { lt: bdToDate(today) } },
      data: { status: 'OVERDUE' },
    });
    return res.count;
  }
}

const range = (from?: string, to?: string) => ({
  ...(from ? { gte: bdToDate(from) } : {}),
  ...(to ? { lte: bdToDate(to) } : {}),
});
