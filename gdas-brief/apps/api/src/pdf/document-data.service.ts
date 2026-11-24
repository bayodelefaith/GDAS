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
import { poDisplayNumber } from '../purchasing/po-state';
import { SettingsService } from '../settings/settings.service';
import { type LineSnapshot, describeLine } from '../advisory/prescription-text';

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
