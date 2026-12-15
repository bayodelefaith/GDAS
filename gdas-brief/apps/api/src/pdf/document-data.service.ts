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
import { decryptField } from '../common/field-crypto';
import { APP_ENV } from '../config/app-config.module';
import type { Env } from '../config/env';
import { FILE_STORAGE, type FileStorage } from '../files/file-storage';
import { PrismaService } from '../prisma/prisma.service';
import { ReceivablesService } from '../receivables/receivables.service';
import { poDisplayNumber } from '../purchasing/po-state';
import { SettingsService } from '../settings/settings.service';
import { type LineSnapshot, describeLine } from '../advisory/prescription-text';
import { DEFAULT_LOGO } from './default-logo';

const METHOD_LABEL: Record<string, string> = {
  CASH: 'Cash',
  TRANSFER: 'Transfer',
  CARD: 'Card',
  CREDIT: 'Credit',
  CREDIT_NOTE: 'Credit note',
};
const CONDITION_LABEL: Record<string, string> = {
  OK: 'Good',
  SHORT: 'Short',
  DAMAGED: 'Damaged',
  WRONG_ITEM: 'Wrong item',
  EXPIRED: 'Expired',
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
    @Inject(APP_ENV) private readonly env: Env,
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
    // An uploaded logo wins; without one (or if it cannot be read) the bundled GDAS logo is used.
    let logo: string = DEFAULT_LOGO;
    if (logoFileId) {
      const f = await this.prisma.fileObject.findUnique({ where: { id: logoFileId } });
      if (f) {
        try {
          logo = `data:${f.mimeType};base64,${(await this.storage.get(f.key)).toString('base64')}`;
        } catch {
          logo = DEFAULT_LOGO; // a missing logo must never stop a receipt printing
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
        location: { select: { name: true, address: true, phone: true } },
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
      // The store's own address and phone, when the Admin has filled them in (Settings, Locations).
      storeAddress: sale.location.address,
      storePhone: sale.location.phone,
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
    const supplyLines = inv.supplyOrderId
      ? await this.prisma.supplyOrderLine.findMany({
          where: { supplyOrderId: inv.supplyOrderId, qtyAcceptedKg: { gt: 0 } },
          include: { product: { select: { name: true } } },
          orderBy: { createdAt: 'asc' },
        })
      : [];
    return {
      company: await this.company(),
      number: inv.number,
      issueDate: formatBusinessDate(dateToBd(inv.issueDate)),
      dueDate: formatBusinessDate(dateToBd(inv.dueDate)),
      customer: inv.customer,
      lines: [
        ...(sale?.lines ?? []).map((l) => ({
          name: l.packName ? `${l.productName} (${l.packName})` : l.productName,
          qtyText: trimQty(l.qty),
          unitPrice: formatNaira(l.unitPrice.toString()),
          total: formatNaira(l.lineTotal.toString()),
        })),
        // A supply invoice is for the kilograms the buyer accepted, at the price per kilogram.
        ...supplyLines.map((l) => ({
          name: l.product.name,
          qtyText: `${trimQty(l.qtyAcceptedKg!)} kg`,
          unitPrice: formatNaira((l.pricePerKg ?? 0).toString()),
          total: formatNaira((l.lineTotal ?? 0).toString()),
        })),
      ],
      amount: formatNaira(inv.amount.toString()),
      amountPaid: formatNaira(inv.amountPaid.toString()),
      balance: formatNaira(dec(inv.amount.toString()).minus(inv.amountPaid.toString())),
      bankDetails: await this.setting<string>('company.customerBankDetails'),
    };
  }

  // ------------------------------------------------------------------ supply delivery note

  /** What was delivered to the buyer and who received it. It carries no prices: it is for the buyer and the driver. */
  async deliveryNote(orderId: string) {
    const o = await this.prisma.supplyOrder.findUnique({
      where: { id: orderId },
      include: {
        customer: { select: { name: true, address: true } },
        acceptance: true,
        lines: { orderBy: { createdAt: 'asc' }, include: { product: { select: { name: true } } } },
        trips: { include: { trip: { select: { vehicle: true, driverName: true } } }, take: 1 },
      },
    });
    if (!o?.acceptance) throw new AppError(ErrorCode.NOT_FOUND, 'Delivery note not found.');
    const store = o.destinationLocationId
      ? await this.prisma.location.findUnique({
          where: { id: o.destinationLocationId },
          select: { name: true, address: true },
        })
      : null;
    const trip = o.trips[0]?.trip;
    return {
      company: await this.company(),
      number: o.number,
      buyer: o.customer?.name ?? store?.name ?? '',
      address: o.deliveryAddress ?? o.customer?.address ?? store?.address ?? null,
      deliveredOn: formatBusinessDateTime(o.acceptance.deliveredAt),
      vehicle: trip?.vehicle ?? null,
      driver: trip?.driverName ?? null,
      lines: o.lines
        .filter((l) => l.qtyDeliveredKg)
        .map((l, i) => ({
          lineNo: i + 1,
          name: l.product.name,
          delivered: trimQty(l.qtyDeliveredKg!),
          rejected: trimQty(l.qtyRejectedKg ?? 0),
          accepted: trimQty(l.qtyAcceptedKg ?? 0),
        })),
      notes: o.acceptance.notes,
      receivedBy: o.acceptance.receivedByName,
      receivedByPhone: o.acceptance.receivedByPhone,
    };
  }

  // ------------------------------------------------------------------ supply order

  /**
   * A supply order on paper: each item with what was ordered, sent and accepted, and, with `withMoney` (the Admin and the
   * Operations Manager only, docs/11 D13), the price and amount. To an outside buyer that is the agreed price per kg; to
   * one of our own stores it is the value at cost the stock moved at (docs/11 D15), which is not revenue.
   */
  async supplyOrder(orderId: string, withMoney: boolean) {
    const o = await this.prisma.supplyOrder.findUnique({
      where: { id: orderId },
      include: {
        customer: { select: { name: true, address: true } },
        acceptance: { select: { deliveredAt: true } },
        lines: { orderBy: { createdAt: 'asc' }, include: { product: { select: { name: true } } } },
      },
    });
    if (!o) throw new AppError(ErrorCode.NOT_FOUND, 'Supply order not found.');
    const ownStore = o.destinationType === 'OWN_STORE';
    const store = o.destinationLocationId
      ? await this.prisma.location.findUnique({
          where: { id: o.destinationLocationId },
          select: { name: true, address: true },
        })
      : null;
    // To our own store the stock went by transfer, at cost: that is its value.
    const costOf = new Map<string, string>();
    if (withMoney && ownStore && o.transferId)
      for (const l of await this.prisma.transferLine.findMany({
        where: { transferId: o.transferId },
        select: { productId: true, unitCost: true },
      }))
        if (l.unitCost) costOf.set(l.productId, l.unitCost.toString());
    let total = dec(0);
    const lines = o.lines.map((l, i) => {
      const supplied = l.qtyAcceptedKg ?? l.qtyDeliveredKg ?? l.qtyDispatchedKg;
      const perKg = ownStore
        ? (costOf.get(l.productId) ?? null)
        : (l.pricePerKg?.toString() ?? null);
      const amount = ownStore
        ? perKg
          ? dec(perKg).times(dec(supplied.toString()))
          : null
        : l.lineTotal
          ? dec(l.lineTotal.toString())
          : perKg
            ? dec(perKg).times(dec(supplied.toString()))
            : null;
      if (amount) total = total.plus(amount);
      return {
        lineNo: i + 1,
        name: l.product.name,
        ordered: trimQty(l.qtyRequestedKg),
        sent: trimQty(l.qtyDispatchedKg),
        accepted: l.qtyAcceptedKg ? trimQty(l.qtyAcceptedKg) : '—',
        ...(withMoney
          ? {
              perKg: perKg ? formatNaira(perKg) : '—',
              amount: amount ? formatNaira(amount.toFixed(2)) : '—',
            }
          : {}),
      };
    });
    const status = o.status.charAt(0) + o.status.slice(1).toLowerCase();
    return {
      company: await this.company(),
      number: o.number,
      orderedOn: formatBusinessDate(dateToBd(o.orderDate)),
      destination: o.customer?.name ?? store?.name ?? '',
      ownStore,
      address: o.deliveryAddress ?? o.customer?.address ?? store?.address ?? null,
      status,
      deliveredOn: o.acceptance ? formatBusinessDateTime(o.acceptance.deliveredAt) : null,
      withMoney,
      ...(withMoney
        ? {
            priceHead: ownStore ? 'Cost per kg' : 'Price per kg',
            amountHead: ownStore ? 'Value at cost' : 'Amount',
          }
        : {}),
      lines,
      total: withMoney ? formatNaira(total.toFixed(2)) : null,
      totals: {
        ordered: trimQty(
          o.lines.reduce((a, l) => a.plus(dec(l.qtyRequestedKg.toString())), dec(0)),
        ),
        sent: trimQty(o.lines.reduce((a, l) => a.plus(dec(l.qtyDispatchedKg.toString())), dec(0))),
      },
    };
  }

  // ------------------------------------------------------------------ payslip

  /**
   * A payslip for one payroll line, formatted for print, with the password that protects the PDF. Money here is the employee's
   * own pay, and the PDF is encrypted before it is stored or sent (docs/modules/payroll.md section 8).
   */
  async payslip(lineId: string) {
    const line = await this.prisma.payrollLine.findUnique({
      where: { id: lineId },
      include: { run: true, employee: { include: { unit: { select: { name: true } } } } },
    });
    if (!line) throw new AppError(ErrorCode.NOT_FOUND, 'Payslip not found.');
    const e = line.employee;
    if (!e.payslipPasswordEnc)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'This employee has no payslip password. Set one first.',
      );
    const password = decryptField(e.payslipPasswordEnc, this.env.FIELD_ENCRYPTION_KEY);
    const year = dateToBd(line.run.payDate).slice(0, 4);
    const ytd = await this.prisma.payrollLine.aggregate({
      where: {
        employeeId: e.id,
        run: {
          status: { in: ['APPROVED', 'PARTIALLY_PAID', 'PAID', 'LOCKED'] },
          payDate: { gte: new Date(`${year}-01-01T00:00:00Z`), lte: line.run.payDate },
        },
      },
      _sum: { gross: true, paye: true, pensionEmployee: true },
    });
    const advances = await this.prisma.advance.aggregate({
      where: { employeeId: e.id, status: 'ACTIVE' },
      _sum: { balance: true },
    });
    const n = (v: { toString(): string } | null | undefined) => formatNaira((v ?? 0).toString());
    const row = (label: string, v: { toString(): string }) =>
      dec(v.toString()).isZero() ? null : { label, amount: n(v), note: null as string | null };
    const other = Array.isArray(line.otherDeductions)
      ? (line.otherDeductions as { reason: string; amount: string }[]).map((d) => ({
          label: 'Other deduction',
          amount: n(d.amount),
          note: d.reason as string | null,
        }))
      : [];
    const earnings = [
      row('Basic', line.basic),
      row('Allowances', line.allowances),
      row('Overtime', line.overtime),
      row('Bonus and commission', line.bonus),
      row('Other earnings', line.otherEarnings),
    ].filter((r) => r !== null);
    const deductions = [
      row('PAYE (tax)', line.paye),
      row('Pension (employee)', line.pensionEmployee),
      row('NHF', line.nhf),
      row('NHIS', line.nhis),
      row('Absence', line.absenceDeduction),
      row('Advance repayment', line.advanceRecovery),
    ]
      .filter((r) => r !== null)
      .concat(other);
    const totalDeductions = dec(line.paye.toString())
      .plus(line.pensionEmployee.toString())
      .plus(line.nhf.toString())
      .plus(line.nhis.toString())
      .plus(line.absenceDeduction.toString())
      .plus(line.advanceRecovery.toString())
      .plus(line.otherDeductionsTotal.toString());
    const owed = advances._sum.balance;
    return {
      password,
      name: `Payslip ${e.staffCode} ${dateToBd(line.run.periodStart)}.pdf`,
      html: {
        company: await this.company(),
        period: `${formatBusinessDate(dateToBd(line.run.periodStart))} to ${formatBusinessDate(dateToBd(line.run.periodEnd))}`,
        payDate: formatBusinessDate(dateToBd(line.run.payDate)),
        employee: {
          fullName: e.fullName,
          staffCode: e.staffCode,
          designation: e.designation,
          unit: e.unit.name,
        },
        earnings,
        gross: n(line.gross),
        deductions,
        totalDeductions: formatNaira(totalDeductions.toFixed(2)),
        netPay: n(line.netPay),
        hasBroughtForward: !dec(line.broughtForward.toString()).isZero(),
        broughtForward: n(line.broughtForward),
        salaryDue: n(line.salaryDue),
        amountPaid: n(line.amountPaid),
        balanceRetained: n(line.balanceRetained),
        advanceBalance: owed && !dec(owed.toString()).isZero() ? n(owed) : null,
        year,
        ytd: {
          gross: n(ytd._sum.gross),
          paye: n(ytd._sum.paye),
          pension: n(ytd._sum.pensionEmployee),
        },
      },
    };
  }

  // ------------------------------------------------------------------ weekly summary and month-end pack

  /** A stored summary (weekly or month-end), turned into print-ready tables. Money and quantities are formatted here. */
  async summaryPack(kind: 'WEEKLY_SUMMARY' | 'MONTH_END_PACK', id: string) {
    const content =
      kind === 'WEEKLY_SUMMARY'
        ? (
            await this.prisma.weeklySummaryRun.findUnique({
              where: { id },
              select: { content: true },
            })
          )?.content
        : (await this.prisma.monthEndPack.findUnique({ where: { id }, select: { content: true } }))
            ?.content;
    if (!content) throw new AppError(ErrorCode.NOT_FOUND, 'Summary not found.');
    type Cell = string | number | null;
    const c = content as unknown as {
      title: string;
      subtitle: string;
      highlights: { label: string; value: string }[];
      sections: {
        title: string;
        columns: { key: string; label: string; type: string }[];
        rows: Record<string, Cell>[];
        totals?: Record<string, Cell>;
        note?: string;
      }[];
    };
    const show = (v: Cell | undefined, type: string): string => {
      if (v === null || v === undefined || v === '') return '';
      if (type === 'money' && !Number.isNaN(Number(v))) return formatNaira(String(v));
      if (type === 'percent' && !Number.isNaN(Number(v))) return `${v}%`;
      if (type === 'qty' && !Number.isNaN(Number(v))) return trimQty(dec(String(v)));
      return String(v);
    };
    const right = (t: string) => ['money', 'qty', 'percent', 'int'].includes(t);
    const look = (v: string) => (/^-?\d+(\.\d+)?$/.test(v) ? formatNaira(v) : v);
    return {
      name: `${c.title} ${c.subtitle.replace(/^[^:]*:\s*/, '').slice(0, 40)}.pdf`,
      html: {
        company: await this.company(),
        title: c.title,
        subtitle: c.subtitle,
        highlights: c.highlights.map((h) => ({ label: h.label, value: look(h.value) })),
        sections: c.sections.map((s) => ({
          title: s.title,
          note: s.note ?? null,
          columns: s.columns.map((col) => ({ label: col.label, right: right(col.type) })),
          rows: s.rows.map((r) => ({
            cells: s.columns.map((col) => ({
              text: show(r[col.key], col.type),
              right: right(col.type),
            })),
          })),
          totals: s.totals
            ? s.columns.map((col) => ({
                text: show(s.totals![col.key], col.type),
                right: right(col.type),
              }))
            : null,
        })),
      },
    };
  }

  // ------------------------------------------------------------------ purchase order

  async purchaseOrder(poId: string) {
    const po = await this.prisma.purchaseOrder.findUnique({
      where: { id: poId },
      include: {
        vendor: true,
        deliveryLocation: { select: { name: true, address: true } },
        lines: {
          orderBy: { lineNo: 'asc' },
          include: { product: { select: { name: true } }, pack: { select: { name: true } } },
        },
      },
    });
    if (!po) throw new AppError(ErrorCode.NOT_FOUND, 'Purchase order not found.');
    const approver = po.approvedById
      ? await this.prisma.user.findUnique({
          where: { id: po.approvedById },
          select: { name: true },
        })
      : null;
    const terms = [
      po.vendor.paymentTermsText,
      !po.vendor.paymentTermsText && po.vendor.paymentTermsDays > 0
        ? `${po.vendor.paymentTermsDays} days`
        : null,
    ].find(Boolean);
    return {
      company: await this.company(),
      number: poDisplayNumber(po.number, po.revision),
      revised: po.revision > 0,
      orderDate: formatBusinessDate(dateToBd(po.orderDate)),
      expectedDate: po.expectedDate ? formatBusinessDate(dateToBd(po.expectedDate)) : null,
      vendor: {
        name: po.vendor.name,
        address: po.vendor.address,
        contact: po.vendor.contactPerson,
      },
      deliverTo: po.deliverToPiggery
        ? 'GDAS piggery'
        : [po.deliveryLocation?.name, po.deliveryLocation?.address].filter(Boolean).join(', '),
      paymentTerms: terms ?? null,
      lines: po.lines.map((l) => ({
        lineNo: l.lineNo,
        name: l.product.name,
        pack: l.pack.name,
        qty: trimQty(l.qtyPacks),
        unitPrice: l.unitPrice ? formatNaira(l.unitPrice.toString()) : '',
        total: l.lineTotal ? formatNaira(l.lineTotal.toString()) : '',
        note: l.note,
      })),
      total: formatNaira(po.total.toString()),
      notes: po.notes,
      approvedBy: approver?.name ?? 'GDAS',
      approvedOn: po.approvedAt ? formatBusinessDate(dateToBd(po.approvedAt)) : null,
    };
  }

  // ------------------------------------------------------------------ goods received note (never any price)

  async goodsReceived(grnId: string) {
    const grn = await this.prisma.goodsReceipt.findUnique({
      where: { id: grnId },
      include: {
        vendor: { select: { name: true } },
        location: { select: { name: true } },
        po: { select: { number: true, revision: true } },
        lines: {
          orderBy: { lineNo: 'asc' },
          include: { product: { select: { name: true } }, pack: { select: { name: true } } },
        },
      },
    });
    if (!grn || grn.status !== 'POSTED')
      throw new AppError(ErrorCode.NOT_FOUND, 'Goods received note not found.');
    const by = await this.prisma.user.findUnique({
      where: { id: grn.receivedById },
      select: { name: true },
    });
    return {
      company: await this.company(),
      number: grn.number,
      receivedOn: grn.receivedAt ? formatBusinessDate(dateToBd(grn.receivedAt)) : '',
      receivedAt: grn.toPiggery ? 'GDAS piggery' : (grn.location?.name ?? ''),
      vendor: grn.vendor.name,
      order: grn.po ? poDisplayNumber(grn.po.number, grn.po.revision) : null,
      deliveryNoteNo: grn.deliveryNoteNo,
      vendorInvoiceNo: grn.vendorInvoiceNo,
      receivedBy: by?.name ?? '',
      lines: grn.lines.map((l) => ({
        lineNo: l.lineNo,
        name: l.product.name,
        pack: l.pack.name,
        qty: trimQty(l.qtyPacks),
        batchNo: l.batchNo ?? '',
        expiry: l.expiryDate ? formatBusinessDate(dateToBd(l.expiryDate)) : '',
        condition: CONDITION_LABEL[l.condition] ?? l.condition,
        note: l.note,
      })),
      notes: grn.notes,
      overReceiptReason: grn.overReceiptReason,
    };
  }

  // ------------------------------------------------------------------ prescription

  /**
   * An issued prescription as the customer receives it. Built from the snapshot stored on each line, so it prints the same
   * words whatever is later done to the knowledge base. It carries no prices.
   */
  async prescription(id: string) {
    const p = await this.prisma.prescription.findUnique({
      where: { id },
      include: {
        lines: { orderBy: { sortOrder: 'asc' } },
        consultation: {
          include: {
            customer: { select: { name: true } },
            location: { select: { name: true } },
            crop: { select: { name: true } },
            stage: { select: { name: true } },
            species: { select: { name: true } },
            animalClass: { select: { name: true } },
            confirmedProblem: { select: { name: true } },
          },
        },
      },
    });
    if (!p || p.status !== 'ISSUED' || !p.number || !p.issuedAt)
      throw new AppError(ErrorCode.NOT_FOUND, 'Prescription not found.');
    const c = p.consultation;
    const advisor = await this.prisma.user.findUnique({
      where: { id: p.issuedById ?? p.createdById },
      select: { name: true },
    });
    const SIZE_UNIT: Record<string, string> = { HA: 'ha', ACRE: 'acres', M2: 'm²', PLOT: 'plots' };
    const details: { label: string; value: string }[] =
      c.subject === 'CROP'
        ? [
            { label: 'Crop', value: c.crop?.name ?? '' },
            ...(c.stage ? [{ label: 'Stage', value: c.stage.name }] : []),
            ...(c.varietyText ? [{ label: 'Variety', value: c.varietyText }] : []),
            ...(c.farmSize
              ? [
                  {
                    label: 'Farm size',
                    value: `${trimQty(c.farmSize)} ${SIZE_UNIT[c.farmSizeUom ?? ''] ?? ''}`.trim(),
                  },
                ]
              : []),
          ]
        : [
            { label: 'Animals', value: c.species?.name ?? '' },
            ...(c.animalClass ? [{ label: 'Class', value: c.animalClass.name }] : []),
            ...(c.animalCount ? [{ label: 'Number', value: String(c.animalCount) }] : []),
            ...(c.avgWeightKg
              ? [{ label: 'Average weight', value: `${trimQty(c.avgWeightKg)} kg` }]
              : []),
            ...(c.ageText ? [{ label: 'Age', value: c.ageText }] : []),
          ];
    const lines = p.lines.map((l, i) => {
      const snap = l.doseSnapshot as unknown as LineSnapshot & {
        protocol: { isDemo?: boolean };
        product: { name: string };
        pack: { name: string } | null;
      };
      const warnings = (l.warnings as unknown as { severity: string; message: string }[]) ?? [];
      return {
        no: i + 1,
        name: snap.product.name,
        demo: Boolean(snap.protocol.isDemo),
        doseText: describeLine(snap, l.rounds, l.packsToBuy),
        instructions: l.instructions,
        cautions: warnings.filter((w) => w.severity !== 'INFO').map((w) => w.message),
      };
    });
    return {
      company: await this.company(),
      number: p.number,
      issuedOn: formatBusinessDate(dateToBd(p.issuedAt)),
      store: c.location.name,
      customer: c.customer?.name ?? '',
      advisor: advisor?.name ?? '',
      details,
      problem: c.confirmedProblem?.name ?? '',
      lines,
      followUp: p.followUpDate ? formatBusinessDate(dateToBd(p.followUpDate)) : null,
      notes: p.notes,
      safetyStatement: p.safetyStatement,
      animalSafetyStatement: p.animalSafetyStatement,
      demo: lines.some((l) => l.demo),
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
