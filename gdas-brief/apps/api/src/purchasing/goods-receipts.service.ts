import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  Role,
  businessDate,
  costAdjustedAverage,
  dec,
  isOverReceipt,
  priceVariance,
  remainingPacks,
  round3,
  unitCostPerBase,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { FilesService } from '../files/files.service';
import { Prisma } from '../generated/prisma/client';
import { InventoryService } from '../inventory/inventory.service';
import { PiggeryIssuesService } from '../inventory/piggery-issues.service';
import { PrismaService } from '../prisma/prisma.service';
import { SequencesService } from '../settings/sequences.service';
import { SettingsService } from '../settings/settings.service';
import { canDo, receiptStatus, refusal, type PoStatusName } from './po-state';
import { AUTO_CATEGORY, AutoExpensesService } from '../finance/auto-expenses.service';
import { ClosedPeriodService } from '../finance/closed-period.service';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaService;
type Condition = 'OK' | 'SHORT' | 'DAMAGED' | 'WRONG_ITEM' | 'EXPIRED';

const MANAGERS: readonly string[] = [Role.ADMIN, Role.OPS_MANAGER];
const isManager = (u: Pick<AuthUser, 'role'>) => MANAGERS.includes(u.role);
/**
 * D42: the Sales Manager receives goods like an Operations Manager (prices, goods without an order, accepting more than was
 * ordered), but only at their own stores and never for the piggery. Callers check the store as well.
 */
const isReceiver = (u: Pick<AuthUser, 'role'>) => isManager(u) || u.role === Role.SALES_MANAGER;

const include = {
  vendor: { select: { id: true, name: true } },
  location: { select: { id: true, name: true } },
  po: { select: { id: true, number: true, revision: true, status: true } },
  lines: {
    orderBy: { lineNo: 'asc' as const },
    include: {
      product: { select: { id: true, sku: true, name: true, baseUom: true } },
      pack: { select: { id: true, name: true, unitsPerPack: true } },
    },
  },
} satisfies Prisma.GoodsReceiptInclude;
type GrnFull = Prisma.GoodsReceiptGetPayload<{ include: typeof include }>;

export interface GrnLineInput {
  poLineId?: string | undefined;
  productId?: string | undefined;
  packId?: string | undefined;
  qtyPacks: string;
  pricePerPack?: string | undefined;
  batchNo?: string | undefined;
  expiryDate?: string | undefined;
  condition: Condition;
  note?: string | undefined;
  photoFileIds: string[];
}
interface Header {
  vendorInvoiceNo?: string | null | undefined;
  deliveryNoteNo?: string | null | undefined;
  notes?: string | null | undefined;
  overReceiptReason?: string | null | undefined;
}

/**
 * Goods received notes (docs/modules/purchasing §3). Staff receive against an order and never see or type a price; Admin
 * and Ops can also receive without an order and confirm what the goods really cost. Nothing reaches stock until Post.
 */
@Injectable()
export class GoodsReceiptsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly inventory: InventoryService,
    private readonly sequences: SequencesService,
    private readonly settings: SettingsService,
    private readonly files: FilesService,
    private readonly piggery: PiggeryIssuesService,
    private readonly closed: ClosedPeriodService,
    private readonly autoExpenses: AutoExpensesService,
  ) {}

  // ------------------------------------------------------------------------------------------------ access

  private assertLocation(user: AuthUser, locationId: string | null): void {
    const scope = locationScope(user);
    if (!scope) return; // Admin and Ops
    if (!locationId || !scope.includes(locationId))
      throw new AppError(ErrorCode.FORBIDDEN, 'You can only receive goods at your own place.');
  }

  private async load(db: Db, id: string): Promise<GrnFull> {
    const grn = await db.goodsReceipt.findUnique({ where: { id }, include });
    if (!grn) throw new AppError(ErrorCode.NOT_FOUND, 'Goods received note not found.');
    return grn;
  }

  /** A note is seen by whoever may work at its place; a stranger gets "not found". */
  private async loadFor(user: AuthUser, id: string): Promise<GrnFull> {
    const grn = await this.load(this.prisma, id);
    const scope = locationScope(user);
    if (scope && (!grn.locationId || !scope.includes(grn.locationId)))
      throw new AppError(ErrorCode.NOT_FOUND, 'Goods received note not found.');
    return grn;
  }

  private assertOwnerOrManager(
    user: AuthUser,
    grn: { receivedById: string; locationId: string | null; toPiggery: boolean },
  ): void {
    const salesAtOwnStore =
      user.role === Role.SALES_MANAGER &&
      !grn.toPiggery &&
      grn.locationId !== null &&
      user.locationIds.includes(grn.locationId);
    if (!isManager(user) && !salesAtOwnStore && grn.receivedById !== user.id)
      throw new AppError(ErrorCode.NOT_FOUND, 'Goods received note not found.');
  }

  private view(grn: GrnFull) {
    return {
      id: grn.id,
      number: grn.number,
      status: grn.status,
      vendor: grn.vendor,
      location: grn.location,
      toPiggery: grn.toPiggery,
      po: grn.po
        ? { id: grn.po.id, number: grn.po.number, revision: grn.po.revision, status: grn.po.status }
        : null,
      receivedById: grn.receivedById,
      receivedAt: grn.receivedAt,
      businessDate: grn.businessDate ? dateToBd(grn.businessDate) : null,
      vendorInvoiceNo: grn.vendorInvoiceNo,
      deliveryNoteNo: grn.deliveryNoteNo,
      notes: grn.notes,
      overReceiptReason: grn.overReceiptReason,
      costConfirmed: grn.costConfirmed,
      version: grn.version,
      createdAt: grn.createdAt,
      lines: grn.lines.map((l) => ({
        id: l.id,
        lineNo: l.lineNo,
        poLineId: l.poLineId,
        product: l.product,
        pack: l.pack,
        qtyPacks: l.qtyPacks,
        qtyBase: l.qtyBase,
        batchNo: l.batchNo,
        expiryDate: l.expiryDate ? dateToBd(l.expiryDate) : null,
        condition: l.condition,
        note: l.note,
        photoFileIds: l.photoFileIds,
        // What the goods cost: a vendor price, removed for everyone who may not see it.
        unitCostPerBase: l.unitCostPerBase,
      })),
    };
  }

  // ------------------------------------------------------------------------------------------------ what is expected

  /** Orders that are on their way to a place the person works at, so a storekeeper can pick the one that has arrived. */
  async openOrders(user: AuthUser, q: { locationId?: string | undefined }) {
    const scope = locationScope(user);
    if (q.locationId) this.assertLocation(user, q.locationId);
    const rows = await this.prisma.purchaseOrder.findMany({
      where: {
        status: { in: ['SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED'] },
        ...(q.locationId
          ? { deliveryLocationId: q.locationId }
          : scope
            ? { deliveryLocationId: { in: scope } }
            : {}),
      },
      orderBy: [{ expectedDate: 'asc' }, { createdAt: 'asc' }],
      include: {
        vendor: { select: { id: true, name: true } },
        deliveryLocation: { select: { id: true, name: true } },
        lines: {
          orderBy: { lineNo: 'asc' },
          select: {
            id: true,
            lineNo: true,
            qtyPacks: true,
            qtyReceivedBase: true,
            product: { select: { id: true, name: true, tracksBatch: true, tracksExpiry: true } },
            pack: { select: { id: true, name: true, unitsPerPack: true } },
          },
        },
      },
    });
    return {
      items: rows.map((po) => ({
        id: po.id,
        number: po.number,
        revision: po.revision,
        status: po.status,
        vendor: po.vendor,
        deliveryLocation: po.deliveryLocation,
        deliverToPiggery: po.deliverToPiggery,
        expectedDate: po.expectedDate ? dateToBd(po.expectedDate) : null,
        promisedDate: po.promisedDate ? dateToBd(po.promisedDate) : null,
        lines: po.lines.map((l) => ({
          id: l.id,
          lineNo: l.lineNo,
          product: l.product,
          pack: l.pack,
          qtyPacks: l.qtyPacks,
          remainingPacks: remainingPacks({
            qtyPacks: l.qtyPacks.toString(),
            unitsPerPack: l.pack.unitsPerPack.toString(),
            receivedBase: l.qtyReceivedBase.toString(),
          }),
        })),
      })),
    };
  }

  // ------------------------------------------------------------------------------------------------ reading

  async list(
    user: AuthUser,
    q: {
      status?: string | undefined;
      poId?: string | undefined;
      vendorId?: string | undefined;
      locationId?: string | undefined;
      page: number;
      pageSize: number;
    },
  ) {
    const scope = locationScope(user);
    if (q.locationId) this.assertLocation(user, q.locationId);
    const where: Prisma.GoodsReceiptWhereInput = {
      ...(scope ? { locationId: { in: scope } } : {}),
      ...(q.locationId ? { locationId: q.locationId } : {}),
      ...(q.status ? { status: q.status as 'DRAFT' | 'POSTED' | 'CANCELLED' } : {}),
      ...(q.poId ? { poId: q.poId } : {}),
      ...(q.vendorId ? { vendorId: q.vendorId } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.goodsReceipt.count({ where }),
      this.prisma.goodsReceipt.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          vendor: { select: { id: true, name: true } },
          location: { select: { id: true, name: true } },
          po: { select: { id: true, number: true } },
          _count: { select: { lines: true } },
        },
      }),
    ]);
    return {
      items: rows.map((g) => ({
        id: g.id,
        number: g.number,
        status: g.status,
        vendor: g.vendor,
        location: g.location,
        toPiggery: g.toPiggery,
        po: g.po,
        receivedAt: g.receivedAt,
        lineCount: g._count.lines,
        costConfirmed: g.costConfirmed,
      })),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  async get(user: AuthUser, id: string) {
    return this.view(await this.loadFor(user, id));
  }

  // ------------------------------------------------------------------------------------------------ preparing lines

  /**
   * Checks what was typed against the order (or, with no order, against the catalogue) and works out base quantities.
   * Prices are never taken from a storekeeper: against an order they come from the order at Post; without one only an
   * Admin or Ops Manager can name them.
   */
  private async prepare(
    db: Db,
    user: AuthUser,
    ctx: { po: PoForReceipt | null; vendorId: string | null },
    lines: GrnLineInput[],
  ) {
    const manager = isReceiver(user);
    const packIds = lines.map((l) => l.packId).filter((x): x is string => Boolean(x));
    const extraPacks = await db.productPack.findMany({
      where: { id: { in: packIds } },
      include: { product: true },
    });
    const packById = new Map(extraPacks.map((p) => [p.id, p]));
    const today = businessDate();

    const out = [];
    for (const [i, l] of lines.entries()) {
      const where = `Line ${i + 1}`;
      let productId: string;
      let packId: string;
      let poLineId: string | null = null;
      let unitsPerPack: Prisma.Decimal;
      let product: { id: string; name: string; tracksBatch: boolean; tracksExpiry: boolean };
      if (ctx.po) {
        const pl = ctx.po.lines.find((x) => x.id === l.poLineId);
        if (!pl)
          throw new AppError(ErrorCode.VALIDATION_FAILED, `${where}: choose a line of the order.`);
        if ((l.productId && l.productId !== pl.productId) || (l.packId && l.packId !== pl.packId))
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            `${where}: that is not the item on the order line.`,
          );
        if (l.pricePerPack !== undefined)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            `${where}: the price comes from the order. Confirm the cost afterwards if the invoice differs.`,
          );
        productId = pl.productId;
        packId = pl.packId;
        poLineId = pl.id;
        unitsPerPack = pl.pack.unitsPerPack;
        product = pl.product;
      } else {
        if (!manager)
          throw new AppError(
            ErrorCode.FORBIDDEN,
            'Only an Admin, Operations or Sales Manager can receive goods without an order.',
          );
        if (!l.productId || !l.packId)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            `${where}: choose the item and its pack.`,
          );
        const pack = packById.get(l.packId);
        if (!pack || pack.productId !== l.productId)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            `${where}: that pack does not belong to that item.`,
          );
        if (!pack.isActive || !pack.product.isActive)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            `${where}: ${pack.product.name} is switched off.`,
          );
        if (l.pricePerPack === undefined && dec(l.qtyPacks).gt(0))
          throw new AppError(ErrorCode.VALIDATION_FAILED, `${where}: enter the price per pack.`);
        productId = pack.productId;
        packId = pack.id;
        unitsPerPack = pack.unitsPerPack;
        product = pack.product;
      }
      if (!manager && l.pricePerPack !== undefined)
        throw new AppError(
          ErrorCode.FORBIDDEN,
          'Only an Admin, Operations or Sales Manager enters prices.',
        );

      const qtyPacks = round3(l.qtyPacks);
      const qtyBase = round3(qtyPacks.times(unitsPerPack.toString()));
      if (qtyBase.lte(0) && (l.condition === 'OK' || !l.note?.trim()))
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          `${where}: if nothing arrived, say what happened (short, wrong item…) and add a note.`,
        );
      if (qtyBase.gt(0)) {
        if (product.tracksBatch && !l.batchNo?.trim())
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            `${where}: ${product.name} is batch tracked. Enter the batch number.`,
          );
        if (product.tracksExpiry && !l.expiryDate)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            `${where}: ${product.name} expires. Enter the expiry date.`,
          );
        if (!product.tracksBatch && (l.batchNo || l.expiryDate))
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            `${where}: ${product.name} does not track batches or expiry.`,
          );
        if (l.expiryDate && l.expiryDate < today && l.condition === 'OK')
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            `${where}: this has already expired. Mark it as Expired, or do not receive it.`,
          );
      }
      out.push({
        poLineId,
        productId,
        packId,
        qtyPacks: qtyPacks.toString(),
        qtyBase: qtyBase.toString(),
        batchNo: qtyBase.gt(0) ? (l.batchNo?.trim() ?? null) : null,
        expiryDate: qtyBase.gt(0) && l.expiryDate ? bdToDate(l.expiryDate) : null,
        unitCostPerBase:
          l.pricePerPack !== undefined
            ? unitCostPerBase(l.pricePerPack, unitsPerPack.toString())
            : null,
        condition: l.condition,
        note: l.note?.trim() || null,
        photoFileIds: l.photoFileIds,
      });
    }
    return out;
  }

  private async checkPhotos(fileIds: string[]): Promise<void> {
    if (fileIds.length === 0) return;
    const files = await this.prisma.fileObject.findMany({ where: { id: { in: fileIds } } });
    if (files.length !== new Set(fileIds).size)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'One of the photos does not exist.');
    if (files.some((f) => f.purpose !== 'grn-photo'))
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'Only photos taken for a goods received note can be attached here.',
      );
  }

  private async loadPoForReceipt(db: Db, poId: string): Promise<PoForReceipt> {
    const po = await db.purchaseOrder.findUnique({
      where: { id: poId },
      include: {
        vendor: { select: { id: true, name: true } },
        lines: {
          orderBy: { lineNo: 'asc' },
          include: {
            product: { select: { id: true, name: true, tracksBatch: true, tracksExpiry: true } },
            pack: { select: { id: true, unitsPerPack: true } },
          },
        },
      },
    });
    if (!po) throw new AppError(ErrorCode.NOT_FOUND, 'Purchase order not found.');
    return po;
  }

  // ------------------------------------------------------------------------------------------------ drafting

  async create(
    user: AuthUser,
    input: Header & {
      poId?: string | undefined;
      vendorId?: string | undefined;
      locationId?: string | undefined;
      toPiggery: boolean;
      lines: GrnLineInput[];
    },
  ) {
    let po: PoForReceipt | null = null;
    let vendorId: string;
    let locationId: string | null;
    let toPiggery: boolean;
    if (input.poId) {
      po = await this.loadPoForReceipt(this.prisma, input.poId);
      if (po.deliverToPiggery && !isManager(user))
        throw new AppError(
          ErrorCode.FORBIDDEN,
          'Only an Admin or Operations Manager receives goods for the piggery.',
        );
      if (!po.deliverToPiggery) this.assertLocation(user, po.deliveryLocationId);
      if (!canDo('receive', po.status as PoStatusName))
        throw new AppError(
          ErrorCode.INVALID_STATE,
          `Goods cannot be received against this order: ${refusal('receive', po.status as PoStatusName)}`,
        );
      vendorId = po.vendorId;
      locationId = po.deliverToPiggery ? null : po.deliveryLocationId;
      toPiggery = po.deliverToPiggery;
    } else {
      if (!isReceiver(user))
        throw new AppError(
          ErrorCode.FORBIDDEN,
          'Only an Admin, Operations or Sales Manager can receive goods without an order.',
        );
      if (!input.vendorId)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Choose the vendor the goods came from.');
      const v = await this.prisma.vendor.findUnique({ where: { id: input.vendorId } });
      if (!v) throw new AppError(ErrorCode.NOT_FOUND, 'Vendor not found.');
      if (input.toPiggery === Boolean(input.locationId))
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Choose either a place or the piggery.');
      if (input.toPiggery && !isManager(user))
        throw new AppError(
          ErrorCode.FORBIDDEN,
          'Only an Admin or Operations Manager receives goods for the piggery.',
        );
      if (input.locationId) this.assertLocation(user, input.locationId);
      if (input.locationId) {
        const loc = await this.prisma.location.findUnique({ where: { id: input.locationId } });
        if (!loc || !loc.isActive || loc.type === 'PIGGERY')
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'That is not a place goods can be received at.',
          );
      }
      vendorId = v.id;
      locationId = input.locationId ?? null;
      toPiggery = input.toPiggery;
    }
    for (const l of input.lines) await this.checkPhotos(l.photoFileIds);
    const lines = await this.prepare(this.prisma, user, { po, vendorId }, input.lines);

    const id = await this.prisma.$transaction(async (tx) => {
      const grn = await tx.goodsReceipt.create({
        data: {
          poId: po?.id ?? null,
          vendorId,
          locationId,
          toPiggery,
          receivedById: user.id,
          vendorInvoiceNo: input.vendorInvoiceNo ?? null,
          deliveryNoteNo: input.deliveryNoteNo ?? null,
          notes: input.notes ?? null,
          overReceiptReason: input.overReceiptReason ?? null,
          lines: { create: lines.map((l, i) => ({ lineNo: i + 1, ...l })) },
        },
        include: { lines: true },
      });
      for (const l of grn.lines)
        await this.files.attach(l.photoFileIds, 'GoodsReceiptLine', l.id, user, tx);
      await this.audit.record(
        {
          action: 'GRN_DRAFTED',
          entityType: 'GoodsReceipt',
          entityId: grn.id,
          after: { poId: po?.id ?? null, vendorId, lines: grn.lines.length },
        },
        tx,
      );
      return grn.id;
    });
    return this.get(user, id);
  }

  async update(
    user: AuthUser,
    id: string,
    input: Header & { version: number; lines?: GrnLineInput[] | undefined },
  ) {
    const before = await this.loadFor(user, id);
    this.assertOwnerOrManager(user, before);
    if (before.status !== 'DRAFT')
      throw new AppError(ErrorCode.INVALID_STATE, 'Only a draft can be changed.');
    let lines: Awaited<ReturnType<GoodsReceiptsService['prepare']>> | null = null;
    if (input.lines) {
      for (const l of input.lines) await this.checkPhotos(l.photoFileIds);
      const po = before.poId ? await this.loadPoForReceipt(this.prisma, before.poId) : null;
      lines = await this.prepare(
        this.prisma,
        user,
        { po, vendorId: before.vendor.id },
        input.lines,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.goodsReceipt.updateMany({
        where: { id, version: input.version, status: 'DRAFT' },
        data: {
          version: { increment: 1 },
          ...(input.vendorInvoiceNo !== undefined
            ? { vendorInvoiceNo: input.vendorInvoiceNo }
            : {}),
          ...(input.deliveryNoteNo !== undefined ? { deliveryNoteNo: input.deliveryNoteNo } : {}),
          ...(input.notes !== undefined ? { notes: input.notes } : {}),
          ...(input.overReceiptReason !== undefined
            ? { overReceiptReason: input.overReceiptReason }
            : {}),
        },
      });
      if (claimed.count === 0)
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Someone else changed this note while you were editing. Reload it and try again.',
        );
      if (lines) {
        await tx.goodsReceiptLine.deleteMany({ where: { grnId: id } });
        const created = await Promise.all(
          lines.map((l, i) =>
            tx.goodsReceiptLine.create({ data: { grnId: id, lineNo: i + 1, ...l } }),
          ),
        );
        for (const l of created)
          await this.files.attach(l.photoFileIds, 'GoodsReceiptLine', l.id, user, tx);
      }
      await this.audit.record(
        {
          action: 'GRN_UPDATED',
          entityType: 'GoodsReceipt',
          entityId: id,
          before: { lines: before.lines.length },
          after: { lines: lines?.length ?? before.lines.length },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  async cancel(user: AuthUser, id: string) {
    const grn = await this.loadFor(user, id);
    this.assertOwnerOrManager(user, grn);
    if (grn.status !== 'DRAFT')
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'Only a draft can be discarded. A posted note stays on record.',
      );
    await this.prisma.$transaction(async (tx) => {
      await tx.goodsReceipt.update({
        where: { id },
        data: { status: 'CANCELLED', version: { increment: 1 } },
      });
      await this.audit.record(
        {
          action: 'GRN_DISCARDED',
          entityType: 'GoodsReceipt',
          entityId: id,
          before: { status: 'DRAFT' },
          after: { status: 'CANCELLED' },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  // ------------------------------------------------------------------------------------------------ posting

  /**
   * Puts the goods into stock. In one transaction: batches are found or made, a PURCHASE_RECEIPT movement is written for each
   * line (cost = the order's price over the pack size, so the average cost moves), the order's received quantities go up,
   * and the order becomes partly or fully received. Nothing is half done.
   */
  async post(user: AuthUser, id: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "goods_receipts" WHERE "id" = ${id} FOR UPDATE`;
      const grn = await this.load(tx, id);
      this.assertOwnerOrManager(user, grn);
      if (grn.status !== 'DRAFT')
        throw new AppError(
          ErrorCode.INVALID_STATE,
          grn.status === 'POSTED' ? 'This note is already posted.' : 'This note was discarded.',
        );
      let po: PoForReceipt | null = null;
      if (grn.poId) {
        await tx.$queryRaw`SELECT "id" FROM "purchase_orders" WHERE "id" = ${grn.poId} FOR UPDATE`;
        po = await this.loadPoForReceipt(tx, grn.poId);
        if (!canDo('receive', po.status as PoStatusName))
          throw new AppError(
            ErrorCode.INVALID_STATE,
            `Goods cannot be received against this order: ${refusal('receive', po.status as PoStatusName)}`,
          );
        if (!grn.toPiggery) this.assertLocation(user, po.deliveryLocationId);
      } else if (isReceiver(user) && (isManager(user) || !grn.toPiggery)) {
        if (!grn.toPiggery) this.assertLocation(user, grn.locationId);
      } else {
        throw new AppError(
          ErrorCode.FORBIDDEN,
          'Only an Admin, Operations or Sales Manager can receive goods without an order.',
        );
      }

      // More than is still to come needs an Admin or Ops Manager and a reason.
      if (po) {
        const over: string[] = [];
        for (const pl of po.lines) {
          const receiving = grn.lines
            .filter((l) => l.poLineId === pl.id)
            .reduce((s, l) => s.plus(l.qtyPacks.toString()), dec(0));
          if (receiving.lte(0)) continue;
          const remaining = remainingPacks({
            qtyPacks: pl.qtyPacks.toString(),
            unitsPerPack: pl.pack.unitsPerPack.toString(),
            receivedBase: pl.qtyReceivedBase.toString(),
          });
          if (isOverReceipt({ receivingPacks: receiving.toString(), remainingPacks: remaining }))
            over.push(pl.product.name);
        }
        if (over.length > 0) {
          if (!isReceiver(user))
            throw new AppError(
              ErrorCode.FORBIDDEN,
              `More ${over.join(', ')} has arrived than was ordered. Ask the Operations Manager or Admin to accept it.`,
              { products: over },
            );
          if (!grn.overReceiptReason?.trim())
            throw new AppError(
              ErrorCode.VALIDATION_FAILED,
              `More ${over.join(', ')} has arrived than was ordered. Say why you are accepting it.`,
              { products: over },
            );
        }
      }

      const locationId = grn.toPiggery
        ? (await tx.location.findUniqueOrThrow({ where: { code: 'LOC-PIG-RECV' } })).id
        : grn.locationId!;
      const now = new Date();
      const toPiggery: { productId: string; batchId: string | null; qty: string }[] = [];
      for (const l of grn.lines) {
        const qtyBase = dec(l.qtyBase.toString());
        if (qtyBase.lte(0)) continue;
        const poLine = po?.lines.find((x) => x.id === l.poLineId) ?? null;
        let unitCost = l.unitCostPerBase?.toString() ?? null;
        if (poLine) {
          if (!poLine.unitPrice)
            throw new AppError(
              ErrorCode.INVALID_STATE,
              `${poLine.product.name} has no price on the order. Ask the Operations Manager.`,
            );
          unitCost = unitCostPerBase(
            poLine.unitPrice.toString(),
            poLine.pack.unitsPerPack.toString(),
          );
        }
        if (!unitCost)
          throw new AppError(ErrorCode.VALIDATION_FAILED, 'A cost is needed to receive this line.');

        let batchId: string | null = null;
        if (l.batchNo) {
          const existing = await tx.batch.findUnique({
            where: { productId_batchNo: { productId: l.productId, batchNo: l.batchNo } },
          });
          if (existing) {
            if (
              (existing.expiryDate ? dateToBd(existing.expiryDate) : null) !==
              (l.expiryDate ? dateToBd(l.expiryDate) : null)
            )
              throw new AppError(
                ErrorCode.VALIDATION_FAILED,
                `Batch ${l.batchNo} of ${l.product.name} already exists with a different expiry date.`,
              );
            batchId = existing.id;
          } else {
            batchId = (
              await tx.batch.create({
                data: {
                  productId: l.productId,
                  batchNo: l.batchNo,
                  expiryDate: l.expiryDate,
                  vendorId: grn.vendorId,
                  receivedAt: now,
                },
              })
            ).id;
          }
        }
        const movement = await this.inventory.post(tx, {
          type: 'PURCHASE_RECEIPT',
          productId: l.productId,
          locationId,
          batchId,
          qty: qtyBase.toString(),
          unitCost,
          refType: 'GoodsReceipt',
          refId: grn.id,
          refLineId: l.id,
          createdById: user.id,
        });
        await tx.goodsReceiptLine.update({
          where: { id: l.id },
          data: { batchId, unitCostPerBase: unitCost, movementId: movement.id },
        });
        toPiggery.push({ productId: l.productId, batchId, qty: qtyBase.toString() });
        if (poLine)
          await tx.purchaseOrderLine.update({
            where: { id: poLine.id },
            data: { qtyReceivedBase: { increment: qtyBase.toString() } },
          });
      }

      const number = await this.sequences.next(tx, 'grn');
      await tx.goodsReceipt.update({
        where: { id },
        data: {
          status: 'POSTED',
          number,
          receivedById: grn.receivedById,
          receivedAt: now,
          businessDate: bdToDate(businessDate(now)),
          version: { increment: 1 },
        },
      });
      // Goods bought for the piggery go straight on to it, and the cost is expensed to the piggery now.
      if (grn.toPiggery && toPiggery.length)
        await this.piggery.issueFromReceiving(tx, {
          receivingLocationId: locationId,
          grnNumber: number,
          user,
          lines: toPiggery,
        });

      let poStatus: string | null = null;
      if (po) {
        const fresh = await tx.purchaseOrderLine.findMany({
          where: { poId: po.id },
          include: { pack: { select: { unitsPerPack: true } } },
        });
        const state = receiptStatus(
          fresh.map((x) => ({
            qtyPacks: x.qtyPacks.toString(),
            unitsPerPack: x.pack.unitsPerPack.toString(),
            qtyReceivedBase: x.qtyReceivedBase.toString(),
          })),
        );
        if (state !== 'NONE') {
          poStatus = state === 'FULL' ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
          await tx.purchaseOrder.update({
            where: { id: po.id },
            data: { status: poStatus as PoStatusName, version: { increment: 1 } },
          });
        }
      }
      await this.audit.record(
        {
          action: 'GRN_POSTED',
          entityType: 'GoodsReceipt',
          entityId: id,
          after: {
            number,
            poId: grn.poId,
            poStatus,
            lines: grn.lines.length,
            problems: grn.lines
              .filter((l) => l.condition !== 'OK')
              .map((l) => ({ lineNo: l.lineNo, condition: l.condition })),
            overReceiptReason: grn.overReceiptReason ?? null,
          },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  // ------------------------------------------------------------------------------------------------ cost confirmation

  /**
   * The vendor's invoice says the goods cost something other than the order did. The difference is spread over what is
   * still on hand (the average cost moves); the part for goods already sold is a purchase price variance, recorded but
   * not added to stock value. The ledger is untouched: this is a change in value, not in quantity.
   */
  async confirmCost(
    user: AuthUser,
    id: string,
    input: { lines: { lineId: string; pricePerPack: string }[]; reason: string },
  ) {
    const tolerance = String(await this.settings.get('purchasing.priceVariancePct'));
    const variances: { lineId: string; pct: string; beyond: boolean }[] = [];
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "goods_receipts" WHERE "id" = ${id} FOR UPDATE`;
      const grn = await this.load(tx, id);
      if (grn.status !== 'POSTED')
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'Only a posted note can have its cost confirmed.',
        );
      if (grn.costConfirmed)
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'The cost of this note has already been confirmed.',
        );
      // The cost correction belongs to the month the goods were received in.
      if (grn.businessDate)
        await this.closed.assertOpen(
          dateToBd(grn.businessDate),
          user,
          { what: 'Receipt cost' },
          tx,
        );
      const locationId = grn.toPiggery
        ? (await tx.location.findUniqueOrThrow({ where: { code: 'LOC-PIG-RECV' } })).id
        : grn.locationId!;

      let unabsorbed = dec(0);
      for (const given of input.lines) {
        const line = grn.lines.find((l) => l.id === given.lineId);
        if (!line)
          throw new AppError(ErrorCode.VALIDATION_FAILED, 'One of the lines is not on this note.');
        if (!line.unitCostPerBase || dec(line.qtyBase.toString()).lte(0))
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            `${line.product.name} was not received, so it has no cost to confirm.`,
          );
        const oldCost = dec(line.unitCostPerBase.toString());
        const newCost = dec(unitCostPerBase(given.pricePerPack, line.pack.unitsPerPack.toString()));
        const v = priceVariance({
          agreed: oldCost.times(line.pack.unitsPerPack.toString()).toFixed(2),
          actual: given.pricePerPack,
          tolerance,
        });
        if (v) variances.push({ lineId: line.id, pct: v.pct, beyond: v.beyond });
        if (newCost.equals(oldCost)) continue;

        const [bal] = await tx.$queryRaw<{ qtyOnHand: Prisma.Decimal; avgCost: Prisma.Decimal }[]>`
          SELECT "qtyOnHand", "avgCost" FROM "stock_balances"
          WHERE "productId" = ${line.productId} AND "locationId" = ${locationId} FOR UPDATE`;
        const onHand = dec(bal?.qtyOnHand.toString() ?? '0');
        const avgBefore = dec(bal?.avgCost.toString() ?? '0');
        const received = dec(line.qtyBase.toString());
        const delta = newCost.minus(oldCost);
        const stillHere = onHand.gt(0) ? (onHand.lt(received) ? onHand : received) : dec(0);
        const onHandAmount = delta.times(stillHere).toDecimalPlaces(2);
        const variance = delta.times(received).toDecimalPlaces(2).minus(onHandAmount);
        unabsorbed = unabsorbed.plus(variance);

        const adjusted = costAdjustedAverage({
          qtyOnHand: onHand,
          avgCost: avgBefore,
          amount: onHandAmount,
        });
        const avgAfter = adjusted ? dec(adjusted.avgAfter) : avgBefore;
        if (adjusted)
          await tx.stockBalance.update({
            where: { productId_locationId: { productId: line.productId, locationId } },
            data: { avgCost: adjusted.avgAfter },
          });
        await tx.costAdjustment.create({
          data: {
            productId: line.productId,
            locationId,
            grnLineId: line.id,
            amount: onHandAmount.toString(),
            qtyOnHandAtAdjust: onHand.toString(),
            avgBefore: avgBefore.toString(),
            avgAfter: avgAfter.toString(),
            varianceAmount: variance.toString(),
            reason: input.reason,
            createdById: user.id,
          },
        });
        await tx.goodsReceiptLine.update({
          where: { id: line.id },
          data: { unitCostPerBase: newCost.toString() },
        });
      }
      // The part of a price difference that falls on goods still on the shelf goes into their average cost; the part on
      // goods already sold or moved can no longer, so it is booked as an expense once, in the receiving place's unit and
      // the month of the receipt (docs/13 #8). A saving (paying less) is not booked yet: decision D-4 in docs/13.
      const place = await tx.location.findUniqueOrThrow({
        where: { id: locationId },
        select: { unitId: true, name: true },
      });
      await this.autoExpenses.record(tx, {
        unitId: place.unitId,
        locationId,
        date: grn.businessDate ? dateToBd(grn.businessDate) : businessDate(),
        category: AUTO_CATEGORY.PRICE_VARIANCE,
        description: `${grn.number ?? 'Goods receipt'} at ${place.name}: paid more than the order price on goods already gone`,
        amount: unabsorbed,
        source: 'AUTO_STOCK',
        refType: 'GoodsReceipt',
        refId: grn.id,
        actorId: user.id,
      });
      await tx.goodsReceipt.update({
        where: { id },
        data: {
          costConfirmed: true,
          costConfirmedById: user.id,
          costConfirmedAt: new Date(),
          version: { increment: 1 },
        },
      });
      await this.audit.record(
        {
          action: 'GRN_COST_CONFIRMED',
          entityType: 'GoodsReceipt',
          entityId: id,
          after: { lines: input.lines.length, variances },
          reason: input.reason,
        },
        tx,
      );
    });
    return { ...(await this.get(user, id)), priceVariances: variances };
  }
}

type PoForReceipt = Prisma.PurchaseOrderGetPayload<{
  include: {
    vendor: { select: { id: true; name: true } };
    lines: {
      include: {
        product: { select: { id: true; name: true; tracksBatch: true; tracksExpiry: true } };
        pack: { select: { id: true; unitsPerPack: true } };
      };
    };
  };
}>;
