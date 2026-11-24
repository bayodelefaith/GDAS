import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  businessDate,
  dec,
  formatNaira,
  invoiceDueDate,
  daysPastDue,
  round2,
  threeWayMatch,
  toMoneyString,
  vendorInvoiceBalance,
  vendorInvoiceStatus,
  type InvoicedLine,
  type MatchResult,
  type ReceivedLine,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { FilesService } from '../files/files.service';
import { Prisma } from '../generated/prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaService;

const include = {
  vendor: { select: { id: true, name: true } },
  lines: {
    orderBy: { lineNo: 'asc' as const },
    include: {
      product: { select: { id: true, name: true } },
      pack: { select: { id: true, name: true } },
    },
  },
  pos: { include: { po: { select: { id: true, number: true } } } },
  grns: { include: { grn: { select: { id: true, number: true } } } },
} satisfies Prisma.VendorInvoiceInclude;
type InvoiceFull = Prisma.VendorInvoiceGetPayload<{ include: typeof include }>;

interface LineInput {
  productId: string;
  packId: string;
  qtyPacks: string;
  unitPrice: string;
}

/** Variances need a person's eyes: the status, in one place. */
export const NEEDS_ACKNOWLEDGEMENT = ['PRICE_VARIANCE', 'QTY_VARIANCE'];

/**
 * Vendor invoices (docs/modules/purchasing §5). Recording one runs the three-way match: the invoice against what was
 * received and the price that was agreed. A variance alerts Admin and Ops; the invoice can still be paid, but only by
 * someone who says they know (see payments).
 */
@Injectable()
export class VendorInvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly files: FilesService,
    private readonly notifications: NotificationsService,
  ) {}

  // ------------------------------------------------------------------------------------------------ views

  /** What it looks like today: the stored status moves to OVERDUE on its own once the due date passes. */
  private effectiveStatus(i: {
    status: string;
    amount: Prisma.Decimal;
    amountPaid: Prisma.Decimal;
    writtenOffAmount: Prisma.Decimal;
    dueDate: Date;
  }): string {
    if (i.status === 'CANCELLED' || i.status === 'WRITTEN_OFF') return i.status;
    return vendorInvoiceStatus({
      amount: i.amount.toString(),
      amountPaid: i.amountPaid.toString(),
      writtenOff: i.writtenOffAmount.toString(),
      dueDate: dateToBd(i.dueDate),
      today: businessDate(),
    });
  }

  view(i: InvoiceFull) {
    const balance = ['CANCELLED', 'WRITTEN_OFF'].includes(i.status)
      ? '0.00'
      : vendorInvoiceBalance({
          amount: i.amount.toString(),
          amountPaid: i.amountPaid.toString(),
          writtenOff: i.writtenOffAmount.toString(),
        });
    const due = dateToBd(i.dueDate);
    return {
      id: i.id,
      vendor: i.vendor,
      invoiceNo: i.invoiceNo,
      invoiceDate: dateToBd(i.invoiceDate),
      dueDate: due,
      amount: toMoneyString(i.amount.toString()),
      vatAmount: i.vatAmount ? toMoneyString(i.vatAmount.toString()) : null,
      whtAmount: i.whtAmount ? toMoneyString(i.whtAmount.toString()) : null,
      amountPaid: toMoneyString(i.amountPaid.toString()),
      writtenOffAmount: toMoneyString(i.writtenOffAmount.toString()),
      balance,
      status: this.effectiveStatus(i),
      daysPastDue: dec(balance).gt(0) ? daysPastDue(due, businessDate()) : 0,
      matchStatus: i.matchStatus,
      matchDetail: i.matchDetail,
      varianceAcknowledgedAt: i.varianceAcknowledgedAt,
      fileId: i.fileId,
      notes: i.notes,
      cancelReason: i.cancelReason,
      writeOffReason: i.writeOffReason,
      version: i.version,
      createdAt: i.createdAt,
      lines: i.lines.map((l) => ({
        lineNo: l.lineNo,
        product: l.product,
        pack: l.pack,
        qtyPacks: l.qtyPacks,
        unitPrice: toMoneyString(l.unitPrice.toString()),
      })),
      orders: i.pos.map((p) => p.po),
      receipts: i.grns.map((g) => g.grn),
    };
  }

  private async load(db: Db, id: string): Promise<InvoiceFull> {
    const inv = await db.vendorInvoice.findUnique({ where: { id }, include });
    if (!inv) throw new AppError(ErrorCode.NOT_FOUND, 'Vendor invoice not found.');
    return inv;
  }

  async list(q: {
    vendorId?: string | undefined;
    status?: string | undefined;
    matchStatus?: string | undefined;
    openOnly?: string | undefined;
    page: number;
    pageSize: number;
  }) {
    const where: Prisma.VendorInvoiceWhereInput = {
      ...(q.vendorId ? { vendorId: q.vendorId } : {}),
      ...(q.matchStatus ? { matchStatus: q.matchStatus as InvoiceFull['matchStatus'] } : {}),
      ...(q.openOnly === 'true' ? { status: { in: ['UNPAID', 'PART_PAID', 'OVERDUE'] } } : {}),
    };
    // OVERDUE is worked out from the due date, so it is filtered after the rows are read.
    const wantsDerived =
      q.status === 'OVERDUE' || q.status === 'UNPAID' || q.status === 'PART_PAID';
    if (q.status && !wantsDerived) where.status = q.status as InvoiceFull['status'];
    if (wantsDerived) where.status = { in: ['UNPAID', 'PART_PAID', 'OVERDUE'] };
    const rows = await this.prisma.vendorInvoice.findMany({
      where,
      orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
      include,
    });
    const views = rows
      .map((r) => this.view(r))
      .filter((v) => !wantsDerived || v.status === q.status);
    const start = (q.page - 1) * q.pageSize;
    return {
      items: views.slice(start, start + q.pageSize),
      page: q.page,
      pageSize: q.pageSize,
      total: views.length,
    };
  }

  async get(id: string) {
    return this.view(await this.load(this.prisma, id));
  }

  // ------------------------------------------------------------------------------------------------ matching

  /** What arrived, and the price that was agreed for it, from the receipts (or the orders) the invoice points at. */
  private async receivedFor(db: Db, grnIds: string[], poIds: string[]): Promise<ReceivedLine[]> {
    const out: ReceivedLine[] = [];
    if (grnIds.length > 0) {
      const grns = await db.goodsReceipt.findMany({
        where: { id: { in: grnIds }, status: 'POSTED' },
        include: {
          lines: {
            include: {
              pack: { select: { unitsPerPack: true } },
              poLine: { select: { unitPrice: true } },
            },
          },
        },
      });
      for (const g of grns)
        for (const l of g.lines) {
          if (dec(l.qtyPacks.toString()).lte(0)) continue;
          // The agreed price is the order's; with no order it is what was entered when the goods came in.
          const agreed = l.poLine?.unitPrice
            ? l.poLine.unitPrice.toString()
            : l.unitCostPerBase
              ? dec(l.unitCostPerBase.toString()).times(l.pack.unitsPerPack.toString()).toString()
              : null;
          if (agreed === null) continue;
          out.push({
            productId: l.productId,
            packId: l.packId,
            qtyPacks: l.qtyPacks.toString(),
            agreedPricePerPack: agreed,
          });
        }
      return out;
    }
    if (poIds.length > 0) {
      const pos = await db.purchaseOrder.findMany({
        where: { id: { in: poIds } },
        include: { lines: { include: { pack: { select: { unitsPerPack: true } } } } },
      });
      for (const po of pos)
        for (const l of po.lines) {
          const got = dec(l.qtyReceivedBase.toString()).div(l.pack.unitsPerPack.toString());
          if (got.lte(0) || !l.unitPrice) continue;
          out.push({
            productId: l.productId,
            packId: l.packId,
            qtyPacks: got.toString(),
            agreedPricePerPack: l.unitPrice.toString(),
          });
        }
    }
    return out;
  }

  private async runMatch(
    db: Db,
    inv: { amount: Prisma.Decimal | string; vatAmount: Prisma.Decimal | string | null },
    lines: InvoicedLine[],
    grnIds: string[],
    poIds: string[],
  ): Promise<MatchResult> {
    const tolerance = String(await this.settings.get('purchasing.priceVariancePct', undefined, db));
    const goods = dec(inv.amount.toString()).minus(inv.vatAmount ? inv.vatAmount.toString() : '0');
    return threeWayMatch({
      goodsAmount: goods,
      ...(lines.length > 0 ? { invoiced: lines } : {}),
      received: await this.receivedFor(db, grnIds, poIds),
      tolerance,
    });
  }

  private async alertVariance(
    db: Db,
    inv: { id: string; invoiceNo: string; vendorName: string },
    m: MatchResult,
    actorId: string,
  ) {
    if (!NEEDS_ACKNOWLEDGEMENT.includes(m.status)) return;
    const people = await db.user.findMany({
      where: { status: 'ACTIVE', role: { in: ['ADMIN', 'OPS_MANAGER'] }, id: { not: actorId } },
      select: { id: true },
    });
    for (const p of people)
      await this.notifications.inApp(
        {
          userId: p.id,
          type: 'alert.invoice_variance',
          title: 'A vendor invoice does not match',
          body: `Invoice ${inv.invoiceNo} from ${inv.vendorName} has a ${m.status === 'QTY_VARIANCE' ? 'quantity' : 'price'} difference from what was ordered and received.`,
          link: `/purchasing/invoices/${inv.id}`,
          entityType: 'VendorInvoice',
          entityId: inv.id,
          severity: 'WARNING',
        },
        db,
      );
  }

  // ------------------------------------------------------------------------------------------------ recording

  async create(
    user: AuthUser,
    input: {
      vendorId: string;
      invoiceNo: string;
      invoiceDate: string;
      dueDate?: string | undefined;
      amount: string;
      vatAmount?: string | undefined;
      whtAmount?: string | undefined;
      poIds: string[];
      grnIds: string[];
      fileId?: string | undefined;
      notes?: string | undefined;
      lines?: LineInput[] | undefined;
    },
  ) {
    const vendor = await this.prisma.vendor.findUnique({ where: { id: input.vendorId } });
    if (!vendor) throw new AppError(ErrorCode.NOT_FOUND, 'Vendor not found.');
    const invoiceNo = input.invoiceNo.trim();
    const dup = await this.prisma.vendorInvoice.findFirst({
      where: { vendorId: vendor.id, invoiceNo: { equals: invoiceNo, mode: 'insensitive' } },
      select: { id: true },
    });
    if (dup)
      throw new AppError(
        ErrorCode.DUPLICATE,
        `Invoice ${invoiceNo} from ${vendor.name} is already recorded.`,
        {
          existingInvoiceId: dup.id,
        },
      );

    const amount = round2(input.amount);
    const vat = input.vatAmount !== undefined ? round2(input.vatAmount) : null;
    if (vat && vat.gt(amount))
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'The VAT cannot be more than the invoice total.',
      );
    const goods = amount.minus(vat ?? 0);
    const dueDate = input.dueDate ?? invoiceDueDate(input.invoiceDate, vendor.paymentTermsDays);
    if (dueDate < input.invoiceDate)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'The due date cannot be before the invoice date.',
      );

    if (input.lines && input.lines.length > 0) {
      const sum = input.lines.reduce(
        (s, l) => s.plus(round2(dec(l.qtyPacks).times(l.unitPrice))),
        dec(0),
      );
      if (!round2(sum).equals(goods))
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          `The lines add up to ${formatNaira(round2(sum).toFixed(2))} but the invoice total without VAT is ${formatNaira(goods.toFixed(2))}.`,
        );
      const packs = await this.prisma.productPack.findMany({
        where: { id: { in: input.lines.map((l) => l.packId) } },
      });
      const byId = new Map(packs.map((p) => [p.id, p]));
      for (const l of input.lines) {
        const p = byId.get(l.packId);
        if (!p || p.productId !== l.productId)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'One of the lines has a pack that does not belong to its item.',
          );
      }
    }

    const pos = input.poIds.length
      ? await this.prisma.purchaseOrder.findMany({
          where: { id: { in: input.poIds } },
          select: { id: true, vendorId: true, status: true },
        })
      : [];
    if (pos.length !== new Set(input.poIds).size)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'One of the orders does not exist.');
    if (pos.some((p) => p.vendorId !== vendor.id))
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'One of the orders is from a different vendor.',
      );
    const grns = input.grnIds.length
      ? await this.prisma.goodsReceipt.findMany({
          where: { id: { in: input.grnIds } },
          select: { id: true, vendorId: true, status: true },
        })
      : [];
    if (grns.length !== new Set(input.grnIds).size)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'One of the goods received notes does not exist.',
      );
    if (grns.some((g) => g.vendorId !== vendor.id))
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'One of the goods received notes is from a different vendor.',
      );
    if (grns.some((g) => g.status !== 'POSTED'))
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'Only posted goods received notes can be matched.',
      );
    if (input.fileId) await this.checkFile(input.fileId);

    const id = await this.prisma.$transaction(async (tx) => {
      const lines: InvoicedLine[] = (input.lines ?? []).map((l) => ({
        productId: l.productId,
        packId: l.packId,
        qtyPacks: l.qtyPacks,
        unitPrice: l.unitPrice,
      }));
      const match = await this.runMatch(
        tx,
        { amount: amount.toString(), vatAmount: vat ? vat.toString() : null },
        lines,
        input.grnIds,
        input.poIds,
      );
      const inv = await tx.vendorInvoice.create({
        data: {
          vendorId: vendor.id,
          invoiceNo,
          invoiceDate: bdToDate(input.invoiceDate),
          dueDate: bdToDate(dueDate),
          amount: amount.toString(),
          vatAmount: vat?.toString() ?? null,
          whtAmount: input.whtAmount !== undefined ? round2(input.whtAmount).toString() : null,
          status: vendorInvoiceStatus({
            amount: amount.toString(),
            amountPaid: '0',
            writtenOff: '0',
            dueDate,
            today: businessDate(),
          }),
          matchStatus: match.status,
          matchDetail: match as unknown as Prisma.InputJsonValue,
          fileId: input.fileId ?? null,
          notes: input.notes ?? null,
          enteredById: user.id,
          lines: {
            create: (input.lines ?? []).map((l, i) => ({
              lineNo: i + 1,
              productId: l.productId,
              packId: l.packId,
              qtyPacks: l.qtyPacks,
              unitPrice: l.unitPrice,
            })),
          },
          pos: { create: input.poIds.map((poId) => ({ poId })) },
          grns: { create: input.grnIds.map((grnId) => ({ grnId })) },
        },
      });
      if (input.fileId) await this.files.attach([input.fileId], 'VendorInvoice', inv.id, user, tx);
      await this.audit.record(
        {
          action: 'VENDOR_INVOICE_RECORDED',
          entityType: 'VendorInvoice',
          entityId: inv.id,
          after: {
            vendorId: vendor.id,
            invoiceNo,
            amount: amount.toString(),
            matchStatus: match.status,
            dueDate,
          },
        },
        tx,
      );
      await this.alertVariance(
        tx,
        { id: inv.id, invoiceNo, vendorName: vendor.name },
        match,
        user.id,
      );
      return inv.id;
    });
    return this.get(id);
  }

  private async checkFile(fileId: string): Promise<void> {
    const f = await this.prisma.fileObject.findUnique({ where: { id: fileId } });
    if (!f) throw new AppError(ErrorCode.VALIDATION_FAILED, 'The attached file does not exist.');
    if (f.purpose !== 'vendor-invoice')
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'Attach the scanned invoice as a vendor invoice file.',
      );
  }

  // ------------------------------------------------------------------------------------------------ editing

  async update(
    user: AuthUser,
    id: string,
    input: {
      version: number;
      dueDate?: string | undefined;
      vatAmount?: string | null | undefined;
      whtAmount?: string | null | undefined;
      notes?: string | null | undefined;
      fileId?: string | null | undefined;
    },
  ) {
    if (input.fileId) await this.checkFile(input.fileId);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "vendor_invoices" WHERE "id" = ${id} FOR UPDATE`;
      const before = await this.load(tx, id);
      if (before.status === 'CANCELLED' || before.status === 'WRITTEN_OFF')
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'A cancelled or written-off invoice cannot be changed.',
        );
      if (before.version !== input.version)
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Someone else changed this invoice while you were editing. Reload it and try again.',
        );
      const vat =
        input.vatAmount === undefined
          ? before.vatAmount
          : input.vatAmount === null
            ? null
            : round2(input.vatAmount);
      if (vat && dec(vat.toString()).gt(before.amount.toString()))
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'The VAT cannot be more than the invoice total.',
        );
      const due = input.dueDate ?? dateToBd(before.dueDate);
      if (due < dateToBd(before.invoiceDate))
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'The due date cannot be before the invoice date.',
        );
      const data: Prisma.VendorInvoiceUncheckedUpdateInput = {
        version: { increment: 1 },
        dueDate: bdToDate(due),
        ...(input.vatAmount !== undefined ? { vatAmount: vat ? vat.toString() : null } : {}),
        ...(input.whtAmount !== undefined
          ? { whtAmount: input.whtAmount === null ? null : round2(input.whtAmount).toString() }
          : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...(input.fileId !== undefined ? { fileId: input.fileId } : {}),
      };
      await tx.vendorInvoice.update({ where: { id }, data });
      if (input.fileId) await this.files.attach([input.fileId], 'VendorInvoice', id, user, tx);
      await this.audit.record(
        {
          action: 'VENDOR_INVOICE_UPDATED',
          entityType: 'VendorInvoice',
          entityId: id,
          before: {
            dueDate: dateToBd(before.dueDate),
            vatAmount: before.vatAmount?.toString() ?? null,
          },
          after: { dueDate: due, vatAmount: vat?.toString() ?? null },
        },
        tx,
      );
    });
    // The VAT changes what the goods came to, so the match is run again.
    return this.rematch(user, id);
  }

  /** Runs the three-way match again with the receipts and prices as they are now (for example after a cost was confirmed). */
  async rematch(user: AuthUser, id: string) {
    await this.prisma.$transaction(async (tx) => {
      const inv = await this.load(tx, id);
      if (inv.status === 'CANCELLED' || inv.status === 'WRITTEN_OFF')
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'A cancelled or written-off invoice is not matched.',
        );
      const match = await this.runMatch(
        tx,
        inv,
        inv.lines.map((l) => ({
          productId: l.productId,
          packId: l.packId,
          qtyPacks: l.qtyPacks.toString(),
          unitPrice: l.unitPrice.toString(),
        })),
        inv.grns.map((g) => g.grnId),
        inv.pos.map((p) => p.poId),
      );
      const changed = match.status !== inv.matchStatus;
      await tx.vendorInvoice.update({
        where: { id },
        data: {
          matchStatus: match.status,
          matchDetail: match as unknown as Prisma.InputJsonValue,
          // A match that is now clean needs no acknowledgement; a new problem needs a new one.
          ...(changed ? { varianceAcknowledgedById: null, varianceAcknowledgedAt: null } : {}),
        },
      });
      await this.audit.record(
        {
          action: 'VENDOR_INVOICE_MATCHED',
          entityType: 'VendorInvoice',
          entityId: id,
          before: { matchStatus: inv.matchStatus },
          after: { matchStatus: match.status, expected: match.expected },
        },
        tx,
      );
      if (changed)
        await this.alertVariance(
          tx,
          { id, invoiceNo: inv.invoiceNo, vendorName: inv.vendor.name },
          match,
          user.id,
        );
    });
    return this.get(id);
  }

  // ------------------------------------------------------------------------------------------------ ending an invoice

  async cancel(id: string, reason: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "vendor_invoices" WHERE "id" = ${id} FOR UPDATE`;
      const inv = await this.load(tx, id);
      if (inv.status === 'CANCELLED' || inv.status === 'WRITTEN_OFF')
        throw new AppError(ErrorCode.INVALID_STATE, 'This invoice is already closed.');
      if (dec(inv.amountPaid.toString()).gt(0))
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'Payments or credit notes have been applied to this invoice, so it cannot be cancelled.',
        );
      await tx.vendorInvoice.update({
        where: { id },
        data: {
          status: 'CANCELLED',
          cancelReason: reason,
          cancelledAt: new Date(),
          version: { increment: 1 },
        },
      });
      await this.audit.record(
        {
          action: 'VENDOR_INVOICE_CANCELLED',
          entityType: 'VendorInvoice',
          entityId: id,
          before: { status: inv.status },
          after: { status: 'CANCELLED' },
          reason,
        },
        tx,
      );
    });
    return this.get(id);
  }

  /** Writes off what is still owed (Admin only): the vendor has forgiven it or it was never really owed. */
  async writeOff(id: string, reason: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "vendor_invoices" WHERE "id" = ${id} FOR UPDATE`;
      const inv = await this.load(tx, id);
      if (inv.status === 'CANCELLED' || inv.status === 'WRITTEN_OFF')
        throw new AppError(ErrorCode.INVALID_STATE, 'This invoice is already closed.');
      const left = dec(
        vendorInvoiceBalance({
          amount: inv.amount.toString(),
          amountPaid: inv.amountPaid.toString(),
          writtenOff: inv.writtenOffAmount.toString(),
        }),
      );
      if (left.lte(0))
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'There is nothing left to write off: this invoice is paid.',
        );
      await tx.vendorInvoice.update({
        where: { id },
        data: {
          status: 'WRITTEN_OFF',
          writtenOffAmount: { increment: left.toString() },
          writeOffReason: reason,
          writtenOffAt: new Date(),
          version: { increment: 1 },
        },
      });
      await this.audit.record(
        {
          action: 'VENDOR_INVOICE_WRITTEN_OFF',
          entityType: 'VendorInvoice',
          entityId: id,
          before: { status: inv.status, balance: left.toFixed(2) },
          after: { status: 'WRITTEN_OFF', writtenOff: left.toFixed(2) },
          reason,
        },
        tx,
      );
    });
    return this.get(id);
  }
}
