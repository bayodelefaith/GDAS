import { Injectable } from '@nestjs/common';
import { ErrorCode, Role, dec, round2, toMoneyString } from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { InventoryService } from '../inventory/inventory.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SequencesService } from '../settings/sequences.service';

type Tx = Prisma.TransactionClient;

const include = {
  vendor: { select: { id: true, name: true } },
  location: { select: { id: true, name: true } },
  lines: {
    include: {
      product: { select: { id: true, sku: true, name: true, baseUom: true } },
      batch: { select: { id: true, batchNo: true, expiryDate: true } },
    },
  },
  creditNotes: { select: { id: true, amount: true, appliedAmount: true, createdAt: true } },
} satisfies Prisma.VendorReturnInclude;
type ReturnFull = Prisma.VendorReturnGetPayload<{ include: typeof include }>;

interface LineInput {
  productId: string;
  batchId?: string | undefined;
  qtyBase: string;
  unitCost?: string | undefined;
}

/**
 * Sending goods back to a vendor (docs/modules/purchasing §4). A manager drafts it and submits it; a different manager (or
 * an Admin) approves it, and approving is what takes the stock out and records the credit the vendor owes. The stock leaves
 * at its own cost; the credit is what the vendor agreed to give back, which an Admin or Ops Manager can change.
 */
@Injectable()
export class VendorReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly inventory: InventoryService,
    private readonly sequences: SequencesService,
    private readonly notifications: NotificationsService,
  ) {}

  private view(r: ReturnFull) {
    return {
      id: r.id,
      number: r.number,
      status: r.status,
      vendor: r.vendor,
      location: r.location,
      grnId: r.grnId,
      reason: r.reason,
      creditAmount: r.creditAmount ? toMoneyString(r.creditAmount.toString()) : null,
      createdById: r.createdById,
      approvedById: r.approvedById,
      approvedAt: r.approvedAt,
      completedAt: r.completedAt,
      version: r.version,
      createdAt: r.createdAt,
      lines: r.lines.map((l) => ({
        id: l.id,
        product: l.product,
        batch: l.batch,
        qtyBase: l.qtyBase,
        unitCost: l.unitCost,
      })),
      creditNotes: r.creditNotes.map((c) => ({
        id: c.id,
        amount: toMoneyString(c.amount.toString()),
        appliedAmount: toMoneyString(c.appliedAmount.toString()),
        createdAt: c.createdAt,
      })),
    };
  }

  private async load(
    db: Prisma.TransactionClient | PrismaService,
    id: string,
  ): Promise<ReturnFull> {
    const r = await db.vendorReturn.findUnique({ where: { id }, include });
    if (!r) throw new AppError(ErrorCode.NOT_FOUND, 'Vendor return not found.');
    return r;
  }

  async list(q: {
    status?: string | undefined;
    vendorId?: string | undefined;
    page: number;
    pageSize: number;
  }) {
    const where: Prisma.VendorReturnWhereInput = {
      ...(q.status ? { status: q.status as ReturnFull['status'] } : {}),
      ...(q.vendorId ? { vendorId: q.vendorId } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.vendorReturn.count({ where }),
      this.prisma.vendorReturn.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include,
      }),
    ]);
    return { items: rows.map((r) => this.view(r)), page: q.page, pageSize: q.pageSize, total };
  }

  async get(id: string) {
    return this.view(await this.load(this.prisma, id));
  }

  async create(
    user: AuthUser,
    input: {
      vendorId: string;
      grnId?: string | undefined;
      locationId: string;
      reason: string;
      lines: LineInput[];
    },
  ) {
    const vendor = await this.prisma.vendor.findUnique({ where: { id: input.vendorId } });
    if (!vendor) throw new AppError(ErrorCode.NOT_FOUND, 'Vendor not found.');
    const location = await this.prisma.location.findUnique({ where: { id: input.locationId } });
    if (!location || !location.isActive || location.type === 'PIGGERY')
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'That is not a place stock can be returned from.',
      );

    let grn: Prisma.GoodsReceiptGetPayload<{ include: { lines: true } }> | null = null;
    if (input.grnId) {
      grn = await this.prisma.goodsReceipt.findUnique({
        where: { id: input.grnId },
        include: { lines: true },
      });
      if (!grn || grn.status !== 'POSTED')
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Choose a posted goods received note.');
      if (grn.vendorId !== vendor.id)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'That note is from a different vendor.');
    }
    const lines: {
      productId: string;
      batchId: string | null;
      qtyBase: string;
      unitCost: string | null;
    }[] = [];
    for (const l of input.lines) {
      const product = await this.prisma.product.findUnique({ where: { id: l.productId } });
      if (!product) throw new AppError(ErrorCode.NOT_FOUND, 'One of the products does not exist.');
      if (l.batchId) {
        const batch = await this.prisma.batch.findUnique({ where: { id: l.batchId } });
        if (!batch || batch.productId !== l.productId)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            `That batch does not belong to ${product.name}.`,
          );
      }
      // By default the vendor is credited what the goods cost on the note they came in on.
      const fromNote = grn?.lines.find(
        (g) =>
          g.productId === l.productId &&
          (!l.batchId || g.batchId === l.batchId) &&
          g.unitCostPerBase,
      );
      lines.push({
        productId: l.productId,
        batchId: l.batchId ?? null,
        qtyBase: l.qtyBase,
        unitCost: l.unitCost ?? fromNote?.unitCostPerBase?.toString() ?? null,
      });
    }
    const id = await this.prisma.$transaction(async (tx) => {
      const r = await tx.vendorReturn.create({
        data: {
          vendorId: vendor.id,
          grnId: grn?.id ?? null,
          locationId: location.id,
          reason: input.reason,
          createdById: user.id,
          lines: { create: lines },
        },
      });
      await this.audit.record(
        {
          action: 'VENDOR_RETURN_DRAFTED',
          entityType: 'VendorReturn',
          entityId: r.id,
          after: { vendorId: vendor.id, lines: lines.length },
          reason: input.reason,
        },
        tx,
      );
      return r.id;
    });
    return this.get(id);
  }

  private async lock(tx: Tx, id: string): Promise<ReturnFull> {
    await tx.$queryRaw`SELECT "id" FROM "vendor_returns" WHERE "id" = ${id} FOR UPDATE`;
    return this.load(tx, id);
  }

  async submit(user: AuthUser, id: string) {
    await this.prisma.$transaction(async (tx) => {
      const r = await this.lock(tx, id);
      if (r.status !== 'DRAFT')
        throw new AppError(ErrorCode.INVALID_STATE, 'This return has already been submitted.');
      const number = await this.sequences.next(tx, 'vendorReturn');
      await tx.vendorReturn.update({
        where: { id },
        data: { status: 'PENDING_APPROVAL', number, version: { increment: 1 } },
      });
      const approvers = await tx.user.findMany({
        where: { status: 'ACTIVE', role: { in: ['ADMIN', 'OPS_MANAGER'] }, id: { not: user.id } },
        select: { id: true },
      });
      for (const a of approvers)
        await this.notifications.inApp(
          {
            userId: a.id,
            type: 'approval.requested',
            title: 'Vendor return to approve',
            body: `${user.name} asked to return goods to ${r.vendor.name} (${number}).`,
            link: `/purchasing/returns/${id}`,
            entityType: 'VendorReturn',
            entityId: id,
            severity: 'INFO',
          },
          tx,
        );
      await this.audit.record(
        {
          action: 'VENDOR_RETURN_SUBMITTED',
          entityType: 'VendorReturn',
          entityId: id,
          before: { status: 'DRAFT' },
          after: { status: 'PENDING_APPROVAL', number },
        },
        tx,
      );
    });
    return this.get(id);
  }

  /**
   * Approving does it: the stock goes out (the oldest batch first unless a batch was named), and the credit note is made.
   * Everything is one transaction, so a return that runs out of stock half way leaves nothing behind.
   */
  async approve(
    user: AuthUser,
    id: string,
    input: { creditAmount?: string | undefined; note?: string | undefined },
  ) {
    await this.prisma.$transaction(async (tx) => {
      const r = await this.lock(tx, id);
      if (r.status !== 'PENDING_APPROVAL')
        throw new AppError(ErrorCode.INVALID_STATE, 'This return is not waiting for approval.');
      if (r.createdById === user.id && user.role !== Role.ADMIN)
        throw new AppError(
          ErrorCode.FORBIDDEN,
          'You cannot approve your own return. Ask another manager or the Admin.',
        );

      let costBasis = dec(0);
      let credit = dec(0);
      for (const l of r.lines) {
        const movements = await this.inventory.issue(tx, {
          type: 'RETURN_TO_VENDOR',
          productId: l.productId,
          locationId: r.locationId,
          qty: l.qtyBase.toString(),
          batchId: l.batchId,
          refType: 'VendorReturn',
          refId: r.id,
          refLineId: l.id,
          reason: r.reason,
          createdById: user.id,
        });
        const out = movements.reduce((s, m) => s.plus(m.totalCost.toString()), dec(0));
        costBasis = costBasis.plus(out);
        credit = credit.plus(
          l.unitCost ? round2(dec(l.qtyBase.toString()).times(l.unitCost.toString())) : out,
        );
        await tx.vendorReturnLine.update({
          where: { id: l.id },
          data: { movementId: movements[0]?.id ?? null },
        });
      }
      const amount = input.creditAmount !== undefined ? round2(input.creditAmount) : credit;
      await tx.vendorReturn.update({
        where: { id },
        data: {
          status: 'COMPLETED',
          creditAmount: amount.toString(),
          approvedById: user.id,
          approvedAt: new Date(),
          completedAt: new Date(),
          version: { increment: 1 },
        },
      });
      if (amount.gt(0))
        await tx.vendorCreditNote.create({
          data: {
            vendorId: r.vendorId,
            vendorReturnId: r.id,
            amount: amount.toString(),
            note: input.note ?? `Return ${r.number}`,
            createdById: user.id,
          },
        });
      await this.audit.record(
        {
          action: 'VENDOR_RETURN_COMPLETED',
          entityType: 'VendorReturn',
          entityId: id,
          before: { status: 'PENDING_APPROVAL' },
          after: {
            status: 'COMPLETED',
            creditAmount: amount.toString(),
            creditEdited: input.creditAmount !== undefined,
            stockCostOut: costBasis.toString(),
          },
        },
        tx,
      );
    });
    return this.get(id);
  }

  async reject(user: AuthUser, id: string, note: string) {
    await this.prisma.$transaction(async (tx) => {
      const r = await this.lock(tx, id);
      if (r.status !== 'PENDING_APPROVAL')
        throw new AppError(ErrorCode.INVALID_STATE, 'This return is not waiting for approval.');
      await tx.vendorReturn.update({
        where: { id },
        data: { status: 'DRAFT', version: { increment: 1 } },
      });
      await this.notifications.inApp(
        {
          userId: r.createdById,
          type: 'approval.decided',
          title: 'Vendor return not approved',
          body: `${user.name} did not approve ${r.number}: ${note}`,
          link: `/purchasing/returns/${id}`,
          entityType: 'VendorReturn',
          entityId: id,
          severity: 'INFO',
        },
        tx,
      );
      await this.audit.record(
        {
          action: 'VENDOR_RETURN_REJECTED',
          entityType: 'VendorReturn',
          entityId: id,
          before: { status: 'PENDING_APPROVAL' },
          after: { status: 'DRAFT' },
          reason: note,
        },
        tx,
      );
    });
    return this.get(id);
  }

  async cancel(id: string) {
    await this.prisma.$transaction(async (tx) => {
      const r = await this.lock(tx, id);
      if (r.status !== 'DRAFT' && r.status !== 'PENDING_APPROVAL')
        throw new AppError(ErrorCode.INVALID_STATE, 'A completed return cannot be cancelled.');
      await tx.vendorReturn.update({
        where: { id },
        data: { status: 'CANCELLED', version: { increment: 1 } },
      });
      await this.audit.record(
        {
          action: 'VENDOR_RETURN_CANCELLED',
          entityType: 'VendorReturn',
          entityId: id,
          before: { status: r.status },
          after: { status: 'CANCELLED' },
        },
        tx,
      );
    });
    return this.get(id);
  }
}
