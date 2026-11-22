import { Inject, Injectable } from '@nestjs/common';
import {
  AGING_BUCKETS,
  businessDate,
  dec,
  ErrorCode,
  formatBusinessDate,
  formatBusinessDateTime,
  formatNaira,
} from '@gdas/shared';
import { AppError } from '../common/app-error';
import { dateToBd } from '../common/business-date';
import { FILE_STORAGE, type FileStorage } from '../files/file-storage';
import { PrismaService } from '../prisma/prisma.service';
import { ReceivablesService } from '../receivables/receivables.service';
import { SettingsService } from '../settings/settings.service';

const METHOD_LABEL: Record<string, string> = {
  CASH: 'Cash',
  TRANSFER: 'Transfer',
  CARD: 'Card',
  CREDIT: 'Credit',
  CREDIT_NOTE: 'Credit note',
};
const AGING_LABEL: Record<string, string> = {
  CURRENT: 'Not yet due',
  D1_30: '1–30 days',
  D31_60: '31–60 days',
  D61_90: '61–90 days',
  D90_PLUS: 'Over 90 days',
};

/** "2" not "2.000"; produce weights keep their decimals ("2.345"). */
const trimQty = (q: { toString(): string }): string => {
  const s = dec(q.toString()).toFixed(3);
  return s.replace(/\.?0+$/, '');
};

/**
 * Builds the data each document template needs, already formatted for print. Nothing here reads cost, margin or profit
 * (docs/07 §4: receipts, invoices and statements never contain them).
 */
@Injectable()
export class DocumentDataService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly receivables: ReceivablesService,
    @Inject(FILE_STORAGE) private readonly storage: FileStorage,
  ) {}

  private async setting<T>(key: string): Promise<T | null> {
    try {
      return (await this.settings.get<T>(key)) ?? null;
    } catch {
      return null; // a setting that has not been seeded yet is simply blank on the document
    }
  }

  /** Company header (settings `company.*`, docs/12 Q12). The logo is inlined so rendering never fetches a URL. */
  async company() {
    const [legalName, rcNumber, addresses, phones, email, logoFileId] = await Promise.all([
      this.setting<string>('company.legalName'),
      this.setting<string>('company.rcNumber'),
      this.setting<string[]>('company.addresses'),
      this.setting<string[]>('company.phones'),
      this.setting<string>('company.email'),
      this.setting<string>('company.logoFileId'),
    ]);
    let logo: string | null = null;
    if (logoFileId) {
      const f = await this.prisma.fileObject.findUnique({ where: { id: logoFileId } });
      if (f) {
        try {
          logo = `data:${f.mimeType};base64,${(await this.storage.get(f.key)).toString('base64')}`;
        } catch {
          logo = null; // a missing logo must never stop a receipt printing
        }
      }
    }
    return {
      legalName: legalName ?? 'Green Development and Agro-Allied Services Limited',
      rcNumber,
      addresses: addresses ?? [],
      phones: phones ?? [],
      email,
      logo,
    };
  }

  // ------------------------------------------------------------------ receipt

  async receipt(saleId: string, opts: { width: '58' | '80'; reprintNumber?: number }) {
    const sale = await this.prisma.sale.findUnique({
      where: { id: saleId },
      include: {
        lines: { orderBy: { lineNo: 'asc' } },
        payments: { orderBy: { createdAt: 'asc' } },
        customer: { select: { id: true, name: true } },
        location: { select: { name: true } },
      },
    });
    if (!sale || sale.status !== 'COMPLETED' || !sale.number || !sale.completedAt) {
      throw new AppError(ErrorCode.NOT_FOUND, 'Receipt not found.');
    }
    const cashier = await this.prisma.user.findUnique({
      where: { id: sale.cashierId },
      select: { name: true },
    });
    let credit: { amount: string; newBalance: string } | null = null;
    if (sale.creditAmount.gt(0) && sale.customerId) {
      credit = {
        amount: formatNaira(sale.creditAmount.toString()),
        newBalance: formatNaira((await this.receivables.outstanding(sale.customerId)).toString()),
      };
    }
    const narrow = opts.width === '58';
    return {
      width: opts.width,
      narrow,
      innerWidth: narrow ? 54 : 74,
      company: await this.company(),
      store: sale.location.name,
      number: sale.number,
      dateTime: formatBusinessDateTime(sale.completedAt),
      cashier: (cashier?.name ?? '').split(' ')[0] ?? '',
      customerName: sale.customer?.name ?? null,
      reprint: opts.reprintNumber !== undefined,
      reprintNumber: opts.reprintNumber ?? null,
      lines: sale.lines.map((l) => ({
        name: l.packName ? `${l.productName} (${l.packName})` : l.productName,
        qtyText: trimQty(l.qty),
        unitPrice: formatNaira(l.unitPrice.toString()),
        discount: l.discountAmount.gt(0) ? formatNaira(l.discountAmount.toString()) : null,
        total: formatNaira(l.lineTotal.toString()),
      })),
      subtotal: formatNaira(sale.subtotal.toString()),
      discountTotal: sale.discountTotal.gt(0) ? formatNaira(sale.discountTotal.toString()) : null,
      total: formatNaira(sale.total.toString()),
      payments: sale.payments.map((p) => ({
        label: METHOD_LABEL[p.method] ?? p.method,
        reference: p.reference,
        amount: formatNaira(p.amount.toString()),
      })),
      change: sale.changeGiven.gt(0) ? formatNaira(sale.changeGiven.toString()) : null,
      credit,
      returnsPolicy: await this.setting<string>('sales.returnsPolicyText'),
    };
  }

  // ------------------------------------------------------------------ payment receipt

  async paymentReceipt(paymentId: string) {
    const p = await this.prisma.customerPayment.findUnique({
      where: { id: paymentId },
      include: {
        customer: { select: { id: true, name: true } },
        allocations: { include: { invoice: { select: { number: true } } } },
      },
    });
    if (!p) throw new AppError(ErrorCode.NOT_FOUND, 'Payment not found.');
    return {
      company: await this.company(),
      number: p.number,
      date: formatBusinessDate(dateToBd(p.businessDate)),
      customer: { name: p.customer.name },
      method: METHOD_LABEL[p.method] ?? p.method,
      reference: p.reference,
      amount: formatNaira(p.amount.toString()),
      allocations: p.allocations.map((a) => ({
        invoice: a.invoice.number,
        amount: formatNaira(a.amount.toString()),
      })),
      onAccount: p.unallocated.gt(0) ? formatNaira(p.unallocated.toString()) : null,
      balance: formatNaira((await this.receivables.outstanding(p.customerId)).toString()),
    };
  }

  // ------------------------------------------------------------------ invoice

  async invoice(invoiceId: string) {
    const inv = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: { customer: { select: { name: true, phone: true, address: true } } },
    });
    if (!inv) throw new AppError(ErrorCode.NOT_FOUND, 'Invoice not found.');
    // A store credit invoice shows what was bought; other kinds will bring their own lines in their own phases.
    const sale = inv.saleId
      ? await this.prisma.sale.findUnique({
          where: { id: inv.saleId },
          include: { lines: { orderBy: { lineNo: 'asc' } } },
        })
      : null;
    return {
      company: await this.company(),
      number: inv.number,
      issueDate: formatBusinessDate(dateToBd(inv.issueDate)),
      dueDate: formatBusinessDate(dateToBd(inv.dueDate)),
      customer: inv.customer,
      lines: (sale?.lines ?? []).map((l) => ({
        name: l.packName ? `${l.productName} (${l.packName})` : l.productName,
        qtyText: trimQty(l.qty),
        unitPrice: formatNaira(l.unitPrice.toString()),
        total: formatNaira(l.lineTotal.toString()),
      })),
      amount: formatNaira(inv.amount.toString()),
      amountPaid: formatNaira(inv.amountPaid.toString()),
      balance: formatNaira(dec(inv.amount.toString()).minus(inv.amountPaid.toString())),
      bankDetails: await this.setting<string>('company.customerBankDetails'),
    };
  }

  // ------------------------------------------------------------------ statement

  async statement(customerId: string, from?: string, to?: string) {
    const [st, aging] = await Promise.all([
      this.receivables.statement(customerId, from, to),
      this.receivables.aging({ customerId }),
    ]);
    const row = aging.customers[0] as Record<string, unknown> | undefined;
    return {
      company: await this.company(),
      customer: st.customer,
      period:
        from || to
          ? `${from ? formatBusinessDate(from) : 'the start'} to ${to ? formatBusinessDate(to) : 'today'}`
          : 'All activity',
      printed: formatBusinessDate(businessDate()),
      opening: formatNaira(st.openingBalance),
      lines: st.lines.map((l) => ({
        date: formatBusinessDate(l.date),
        label: `${l.kind === 'INVOICE' ? 'Invoice' : l.kind === 'PAYMENT' ? 'Payment' : 'Written off'} ${l.reference}`,
        debit: dec(l.debit).gt(0) ? formatNaira(l.debit) : '',
        credit: dec(l.credit).gt(0) ? formatNaira(l.credit) : '',
        balance: formatNaira(l.balance),
      })),
      closing: formatNaira(st.closingBalance),
      aging: row
        ? AGING_BUCKETS.map((b) => ({
            label: AGING_LABEL[b] ?? b,
            amount: formatNaira(String(row[b] ?? '0')),
          }))
        : [],
    };
  }
}
