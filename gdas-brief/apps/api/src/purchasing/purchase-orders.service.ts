import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  ErrorCode,
  Role,
  addBusinessDays,
  businessDate,
  dec,
  formatNaira,
  lineTotal,
  poPayment,
  poTotals,
  remainingPacks,
  splitFlagged,
  startOfBusinessWeek,
  toMoneyString,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { requiredApprover, gt } from '../approvals/approval-rules';
import { ApprovalsService } from '../approvals/approvals.service';
import { AbilityService } from '../authz/ability.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { inPoScope, isBuyer, isPoManager } from './po-scope';
import { Prisma } from '../generated/prisma/client';
import { FilesService } from '../files/files.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SequencesService } from '../settings/sequences.service';
import { SettingsService } from '../settings/settings.service';
import { type PoAction, type PoStatusName, canDo, poDisplayNumber, refusal } from './po-state';
import { lastPaid, maskPhone, orderTrail, priceHasRisen } from './po-detail';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaService;

/** Orders that are commitments to a vendor and not yet delivered: they count as stock "on order". */
export const OPEN_PO_STATUSES = [
  'PENDING_APPROVAL',
  'APPROVED',
  'SENT',
  'CONFIRMED',
  'PARTIALLY_RECEIVED',
] as const;

const include = {
  vendor: { select: { id: true, name: true, isActive: true } },
  deliveryLocation: { select: { id: true, name: true, code: true } },
  lines: {
    orderBy: { lineNo: 'asc' as const },
    include: {
      product: { select: { id: true, sku: true, name: true, baseUom: true } },
      pack: { select: { id: true, name: true, unitsPerPack: true } },
    },
  },
} satisfies Prisma.PurchaseOrderInclude;
type PoFull = Prisma.PurchaseOrderGetPayload<{ include: typeof include }>;

interface LineInput {
  productId: string;
  packId: string;
  qtyPacks: string;
  unitPrice?: string | undefined;
  note?: string | undefined;
}

const isManager = isPoManager;
const plusDays = (bd: string, days: number): string =>
  new Date(Date.parse(`${bd}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * Purchase orders (docs/modules/purchasing §2, docs/05 §13). Attendants draft quantities only; Admin and Ops price,
 * approve and send, within the ₦200,000 threshold (above it, Admin only). Approving never sends.
 */
/** Statuses behind the list's quick filter and the summary. */
const STAGES = {
  NEEDS_ACTION: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED'],
  SENT: ['SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED'],
  RECEIVED: ['RECEIVED', 'CLOSED'],
} as const satisfies Record<string, readonly PoStatusName[]>;
/** An order is open until it is fully received, closed or cancelled. */
const OPEN_STATUSES = [...STAGES.NEEDS_ACTION, ...STAGES.SENT] as const;

@Injectable()
export class PurchaseOrdersService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly sequences: SequencesService,
    private readonly approvals: ApprovalsService,
    private readonly abilities: AbilityService,
    private readonly notifications: NotificationsService,
    private readonly files: FilesService,
  ) {}

  onModuleInit(): void {
    this.approvals.register('PO', {
      onApproved: async (tx, req, by) => {
        const approver = await tx.user.findUniqueOrThrow({
          where: { id: by },
          select: { id: true, name: true, role: true },
        });
        const delegations = await this.abilities.activeDelegations(by);
        await this.approveCore(
          tx,
          req.entityId,
          { ...approver, role: approver.role as Role },
          delegations,
        );
      },
      // Rejected or withdrawn: back to a draft, so the person who made it can change it and ask again.
      onRejected: (tx, req) => this.reopen(tx, req.entityId, 'PO_REJECTED'),
      onCancelled: (tx, req) => this.reopen(tx, req.entityId, 'PO_APPROVAL_WITHDRAWN'),
    });
  }

  // ------------------------------------------------------------------------------------------------ helpers

  private async threshold(db: Db = this.prisma): Promise<string> {
    return String(await this.settings.get('purchasing.poApprovalThreshold', undefined, db));
  }

  private assertLocation(user: AuthUser, locationId: string): void {
    const scope = locationScope(user);
    if (scope && !scope.includes(locationId))
      throw new AppError(ErrorCode.FORBIDDEN, 'You can only order for your own store.');
  }

  private assertCan(action: PoAction, po: { status: string }): void {
    if (!canDo(action, po.status as PoStatusName))
      throw new AppError(ErrorCode.INVALID_STATE, refusal(action, po.status as PoStatusName));
  }

  private assertMine(
    user: AuthUser,
    po: { createdById: string; deliveryLocationId: string | null; deliverToPiggery: boolean },
  ): void {
    if (!inPoScope(user, po)) throw new AppError(ErrorCode.NOT_FOUND, 'Purchase order not found.');
  }

  private async lock(tx: Tx, id: string): Promise<PoFull> {
    await tx.$queryRaw`SELECT "id" FROM "purchase_orders" WHERE "id" = ${id} FOR UPDATE`;
    const po = await tx.purchaseOrder.findUnique({ where: { id }, include });
    if (!po) throw new AppError(ErrorCode.NOT_FOUND, 'Purchase order not found.');
    return po;
  }

  /** Anyone may see their own; Admin and Ops see all. A stranger gets "not found", not "forbidden". */
  private async load(user: AuthUser, id: string): Promise<PoFull> {
    const po = await this.prisma.purchaseOrder.findUnique({ where: { id }, include });
    if (!po) throw new AppError(ErrorCode.NOT_FOUND, 'Purchase order not found.');
    this.assertMine(user, po);
    return po;
  }

  /**
   * What only the Admin and Operations Manager get on the order screen: the price last paid for each line (and whether today's has
   * risen), the limit and when it took effect, who it will be sent to, and the history. Prices and contact details: never built
   * for anyone else.
   */
  private async managerExtras(po: PoFull) {
    const [limit, tolerance, last, trail, vendor] = await Promise.all([
      this.settings.getRow('purchasing.poApprovalThreshold'),
      this.settings.get('purchasing.priceVariancePct').then(String, () => '0.0200'),
      lastPaid(
        this.prisma,
        po.vendorId,
        po.lines.map((l) => ({ productId: l.productId, packId: l.packId })),
      ),
      orderTrail(this.prisma, po.id),
      this.prisma.vendor.findUnique({
        where: { id: po.vendorId },
        select: { emails: true, phones: true },
      }),
    ]);
    return {
      tolerance,
      last,
      approvalLimit: limit
        ? {
            amount: toMoneyString(String(limit.value)),
            effectiveFrom: dateToBd(limit.effectiveFrom),
          }
        : null,
      trail: trail.map((t) => ({ at: t.at, actor: t.actor, text: t.text })),
      sendTo: {
        email: vendor?.emails[0] ?? null,
        sms: vendor?.phones[0] ? maskPhone(vendor.phones[0]) : null,
      },
    };
  }

  private async view(po: PoFull, user: AuthUser) {
    // A buyer (Admin, Operations or Sales Manager) gets the limit, last prices, recipients and history; payment and LPOs
    // (D41) only the Admin and Operations Manager.
    const manager = isBuyer(user);
    const threshold = manager ? await this.threshold() : null;
    const extras = manager ? await this.managerExtras(po) : null;
    const creator = await this.prisma.user.findUnique({
      where: { id: po.createdById },
      select: { name: true },
    });
    const open = manager
      ? await this.prisma.approvalRequest.findFirst({
          where: { entityType: 'PurchaseOrder', entityId: po.id, status: 'PENDING' },
          select: { id: true },
        })
      : null;
    const money = isManager(user) ? await this.paymentAndLpos(po) : null;
    return {
      id: po.id,
      number: po.number,
      displayNumber: poDisplayNumber(po.number, po.revision),
      revision: po.revision,
      status: po.status,
      vendor: po.vendor,
      deliveryLocation: po.deliveryLocation,
      deliverToPiggery: po.deliverToPiggery,
      orderDate: dateToBd(po.orderDate),
      expectedDate: po.expectedDate ? dateToBd(po.expectedDate) : null,
      promisedDate: po.promisedDate ? dateToBd(po.promisedDate) : null,
      notes: po.notes,
      subtotal: toMoneyString(po.subtotal.toString()),
      total: toMoneyString(po.total.toString()),
      splitFlagged: po.splitFlagged,
      version: po.version,
      createdById: po.createdById,
      createdByName: creator?.name ?? null,
      approvedById: po.approvedById,
      approvedAt: po.approvedAt,
      sentAt: po.sentAt,
      confirmedAt: po.confirmedAt,
      cancelledAt: po.cancelledAt,
      cancelReason: po.cancelReason,
      createdAt: po.createdAt,
      unpricedLines: po.lines.filter((l) => l.unitPrice === null).length,
      lines: po.lines.map((l) => ({
        id: l.id,
        lineNo: l.lineNo,
        product: l.product,
        pack: l.pack,
        qtyPacks: l.qtyPacks,
        unitPrice: l.unitPrice ? toMoneyString(l.unitPrice.toString()) : null,
        lineTotal: l.lineTotal ? toMoneyString(l.lineTotal.toString()) : null,
        ...(extras
          ? (() => {
              const lp = extras.last.get(`${l.productId}|${l.packId}`);
              return {
                lastPaid: lp?.price ?? null,
                lastPaidOn: lp?.on ?? null,
                priceRise:
                  l.unitPrice !== null && lp !== undefined
                    ? priceHasRisen(l.unitPrice.toString(), lp.price, extras.tolerance)
                    : false,
              };
            })()
          : {}),
        qtyReceivedBase: l.qtyReceivedBase,
        qtyReceivedPacks: toQty(dec(l.qtyReceivedBase).div(l.pack.unitsPerPack.toString())),
        note: l.note,
      })),
      // Managers only: whether this order is above what an Operations Manager may approve and send.
      ...(manager
        ? {
            needsAdmin: po.lines.length > 0 && gt(po.total.toString(), threshold!),
            openApprovalId: open?.id ?? null,
            approvalLimit: extras!.approvalLimit,
            trail: extras!.trail,
            sendTo: extras!.sendTo,
            ...(money ? { lpos: money.lpos, payment: money.payment } : {}),
          }
        : {}),
    };
  }

  /**
   * D41, Admin and Operations Manager only: the signed LPOs kept on the order, and how far it has been paid, from the vendor's
   * bills entered against it.
   */
  private async paymentAndLpos(po: PoFull) {
    const [files, links] = await Promise.all([
      this.prisma.fileObject.findMany({
        where: { entityType: 'PurchaseOrder', entityId: po.id, purpose: 'lpo' },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.vendorInvoicePo.findMany({
        where: { poId: po.id },
        include: {
          invoice: {
            include: { _count: { select: { pos: true } } },
          },
        },
      }),
    ]);
    const uploaders = await this.prisma.user.findMany({
      where: { id: { in: files.map((f) => f.uploadedById).filter((x): x is string => !!x) } },
      select: { id: true, name: true },
    });
    const bills = links.map((l) => l.invoice);
    return {
      lpos: files.map((f) => ({
        id: f.id,
        name: f.originalName,
        mimeType: f.mimeType,
        uploadedAt: f.createdAt,
        uploadedByName: uploaders.find((u) => u.id === f.uploadedById)?.name ?? null,
      })),
      payment: {
        ...poPayment(
          po.total.toString(),
          bills.map((b) => ({
            amount: b.amount.toString(),
            amountPaid: b.amountPaid.toString(),
            writtenOffAmount: b.writtenOffAmount.toString(),
            cancelled: b.status === 'CANCELLED',
          })),
        ),
        bills: bills
          .sort((a, b) => a.invoiceDate.getTime() - b.invoiceDate.getTime())
          .map((b) => ({
            id: b.id,
            invoiceNo: b.invoiceNo,
            invoiceDate: dateToBd(b.invoiceDate),
            dueDate: dateToBd(b.dueDate),
            amount: toMoneyString(b.amount.toString()),
            amountPaid: toMoneyString(b.amountPaid.toString()),
            status: b.status,
            /** The bill also covers other orders, so its amounts are not this order's alone. */
            sharedWithOtherOrders: b._count.pos > 1,
          })),
      },
    };
  }

  // ------------------------------------------------------------------------------------------------ LPO (D41)

  /** Keeps a signed LPO (uploaded first through /files, purpose `lpo`) on the order. Admin and Operations Manager. */
  async attachLpo(user: AuthUser, id: string, fileId: string) {
    const po = await this.load(user, id);
    if (po.status === 'CANCELLED')
      throw new AppError(ErrorCode.INVALID_STATE, 'This order is cancelled.');
    const file = await this.prisma.fileObject.findUnique({ where: { id: fileId } });
    if (!file || file.purpose !== 'lpo')
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Upload the LPO as an LPO file first.');
    await this.prisma.$transaction(async (tx) => {
      await this.files.attach([fileId], 'PurchaseOrder', id, user, tx);
      await this.audit.record(
        {
          action: 'PO_LPO_ATTACHED',
          entityType: 'PurchaseOrder',
          entityId: id,
          after: { fileId, name: file.originalName },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  /** Takes a wrongly uploaded LPO off the order. The file is kept (unattached) and the removal is in the audit log. */
  async removeLpo(user: AuthUser, id: string, fileId: string) {
    await this.load(user, id);
    const file = await this.prisma.fileObject.findFirst({
      where: { id: fileId, entityType: 'PurchaseOrder', entityId: id, purpose: 'lpo' },
    });
    if (!file) throw new AppError(ErrorCode.NOT_FOUND, 'That LPO is not on this order.');
    await this.prisma.$transaction(async (tx) => {
      await tx.fileObject.update({
        where: { id: fileId },
        data: { entityType: null, entityId: null },
      });
      await this.audit.record(
        {
          action: 'PO_LPO_REMOVED',
          entityType: 'PurchaseOrder',
          entityId: id,
          before: { fileId, name: file.originalName },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  /** Vendor's current price for each (product, pack), from the price list. Missing means the vendor does not list it. */
  private async listedPrices(
    db: Db,
    vendorId: string,
    keys: { productId: string; packId: string }[],
  ): Promise<Map<string, { price: Prisma.Decimal; leadTimeDays: number | null }>> {
    const listings = await db.vendorProduct.findMany({
      where: {
        vendorId,
        isActive: true,
        OR: keys.map((k) => ({ productId: k.productId, packId: k.packId })),
      },
      include: { prices: { orderBy: { effectiveFrom: 'desc' } } },
    });
    const today = bdToDate(businessDate());
    const out = new Map<string, { price: Prisma.Decimal; leadTimeDays: number | null }>();
    for (const l of listings) {
      const current = l.prices.find((p) => p.effectiveFrom <= today);
      if (current)
        out.set(`${l.productId}|${l.packId}`, {
          price: current.price,
          leadTimeDays: l.leadTimeDays,
        });
    }
    return out;
  }

  private async checkLines(db: Db, lines: LineInput[]): Promise<void> {
    const packs = await db.productPack.findMany({
      where: { id: { in: lines.map((l) => l.packId) } },
      include: { product: { select: { id: true, name: true, isActive: true } } },
    });
    const byId = new Map(packs.map((p) => [p.id, p]));
    for (const l of lines) {
      const pack = byId.get(l.packId);
      if (!pack || pack.productId !== l.productId)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'One of the items has a pack that does not belong to it.',
        );
      if (!pack.isActive || !pack.product.isActive)
        throw new AppError(ErrorCode.VALIDATION_FAILED, `${pack.product.name} is switched off.`);
      if (!pack.isPurchasable)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          `${pack.product.name} (${pack.name}) is not a pack you can buy.`,
        );
    }
  }

  private async checkDelivery(
    db: Db,
    user: AuthUser,
    d: { deliveryLocationId?: string | null | undefined; deliverToPiggery?: boolean | undefined },
  ): Promise<void> {
    if (d.deliverToPiggery) {
      if (!isManager(user))
        throw new AppError(
          ErrorCode.FORBIDDEN,
          'Only an Admin or Operations Manager can order for the piggery.',
        );
      if (d.deliveryLocationId)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'Choose either a delivery place or the piggery, not both.',
        );
      return;
    }
    if (!d.deliveryLocationId)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'Choose where the goods should be delivered.',
      );
    this.assertLocation(user, d.deliveryLocationId);
    const loc = await db.location.findUnique({ where: { id: d.deliveryLocationId } });
    if (!loc || !loc.isActive || loc.type === 'PIGGERY')
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'That is not a place goods can be delivered to.',
      );
  }

  /** Fills any line that has no price from the vendor's list and works out line totals and the order total. */
  private async priceAndTotal<
    T extends {
      productId: string;
      packId: string;
      qtyPacks: string;
      unitPrice?: string | null | undefined;
    },
  >(db: Db, vendorId: string, lines: T[], fillFromList: boolean) {
    const listed = fillFromList ? await this.listedPrices(db, vendorId, lines) : new Map();
    const priced = lines.map((l) => {
      const unitPrice =
        l.unitPrice ?? listed.get(`${l.productId}|${l.packId}`)?.price.toString() ?? null;
      return { ...l, unitPrice };
    });
    const t = poTotals(priced.map((l) => ({ qtyPacks: l.qtyPacks, unitPrice: l.unitPrice })));
    return {
      lines: priced.map((l) => ({
        ...l,
        lineTotal: l.unitPrice === null ? null : lineTotal(l.qtyPacks, l.unitPrice),
      })),
      subtotal: t.subtotal,
      total: t.total,
      priced: t.priced,
      leadTimes: listed,
    };
  }

  private snapshot(po: PoFull) {
    return {
      revision: po.revision,
      expectedDate: po.expectedDate ? dateToBd(po.expectedDate) : null,
      subtotal: po.subtotal.toString(),
      total: po.total.toString(),
      lines: po.lines.map((l) => ({
        lineNo: l.lineNo,
        productId: l.productId,
        productName: l.product.name,
        packId: l.packId,
        packName: l.pack.name,
        qtyPacks: l.qtyPacks.toString(),
        unitPrice: l.unitPrice?.toString() ?? null,
        lineTotal: l.lineTotal?.toString() ?? null,
        qtyReceivedBase: l.qtyReceivedBase.toString(),
      })),
    };
  }

  private auditShape(po: PoFull) {
    return {
      number: po.number,
      status: po.status,
      total: po.total.toString(),
      lines: po.lines.length,
    };
  }

  // ------------------------------------------------------------------------------------------------ reading

  async list(
    user: AuthUser,
    q: {
      status?: string | undefined;
      vendorId?: string | undefined;
      locationId?: string | undefined;
      payment?: 'OWED' | 'NOT_BILLED' | 'UNPAID' | 'PART_PAID' | 'PAID' | undefined;
      q?: string | undefined;
      stage?: 'NEEDS_ACTION' | 'SENT' | 'RECEIVED' | undefined;
      page: number;
      pageSize: number;
    },
  ) {
    if (q.payment && !isManager(user))
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'Only the Admin or Operations Manager can filter orders by payment.',
      );
    const where: Prisma.PurchaseOrderWhereInput = {
      ...(isManager(user)
        ? {}
        : user.role === Role.SALES_MANAGER
          ? // D42: orders to their stores, and their own.
            {
              OR: [
                { deliveryLocationId: { in: user.locationIds }, deliverToPiggery: false },
                { createdById: user.id },
              ],
            }
          : { createdById: user.id }),
      // Under AND so a status filter narrows the payment filter instead of replacing its "committed orders" condition.
      AND: [
        ...(q.payment ? [await this.paymentWhere(q.payment)] : []),
        ...(q.stage ? [{ status: { in: [...STAGES[q.stage]] } }] : []),
        ...(q.q
          ? [
              {
                OR: [
                  { number: { contains: q.q, mode: 'insensitive' as const } },
                  { vendor: { name: { contains: q.q, mode: 'insensitive' as const } } },
                ],
              },
            ]
          : []),
      ],
      ...(q.status ? { status: q.status as PoStatusName } : {}),
      ...(q.vendorId ? { vendorId: q.vendorId } : {}),
      ...(q.locationId ? { deliveryLocationId: q.locationId } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.purchaseOrder.count({ where }),
      this.prisma.purchaseOrder.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: {
          vendor: { select: { id: true, name: true } },
          deliveryLocation: { select: { id: true, name: true } },
          _count: { select: { lines: true } },
        },
      }),
    ]);
    const extra = isManager(user) ? await this.listMoney(rows.map((r) => r.id)) : null;
    return {
      items: rows.map((po) => ({
        ...(extra
          ? {
              paymentStatus: poPayment(po.total.toString(), extra.bills.get(po.id) ?? []).status,
              lpoCount: extra.lpos.get(po.id) ?? 0,
            }
          : {}),
        id: po.id,
        number: po.number,
        displayNumber: poDisplayNumber(po.number, po.revision),
        status: po.status,
        vendor: po.vendor,
        deliveryLocation: po.deliveryLocation,
        deliverToPiggery: po.deliverToPiggery,
        orderDate: dateToBd(po.orderDate),
        expectedDate: po.expectedDate ? dateToBd(po.expectedDate) : null,
        total: toMoneyString(po.total.toString()),
        lineCount: po._count.lines,
        splitFlagged: po.splitFlagged,
        createdById: po.createdById,
      })),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  /**
   * The four figures above the order list (templates/purchasing.html), for the Admin and Operations Manager: open
   * orders and their value, approved orders nobody has sent, deliveries past their expected date, and vendor bills
   * falling due by the end of this business week (overdue ones included).
   */
  async summary(user: AuthUser) {
    const today = businessDate();
    const weekEnd = addBusinessDays(startOfBusinessWeek(today), 6);
    // A Sales Manager sees the figures for orders to their own stores, and no vendor bills (payables stay Admin/Ops, D42).
    const manager = isPoManager(user);
    const mine: Prisma.PurchaseOrderWhereInput = manager
      ? {}
      : {
          OR: [
            { deliverToPiggery: false, deliveryLocationId: { in: user.locationIds } },
            { createdById: user.id },
          ],
        };
    const open = { ...mine, status: { in: [...OPEN_STATUSES] } };
    const withVendor = { ...mine, status: { in: [...STAGES.SENT] } };
    const [limit, openAgg, approved, late, bills] = await Promise.all([
      this.threshold(),
      this.prisma.purchaseOrder.aggregate({
        where: open,
        _count: { _all: true },
        _sum: { total: true },
      }),
      this.prisma.purchaseOrder.count({ where: { ...mine, status: 'APPROVED' } }),
      this.prisma.purchaseOrder.findMany({
        where: { ...withVendor, expectedDate: { lt: bdToDate(today) } },
        orderBy: { expectedDate: 'asc' },
        select: { expectedDate: true, vendor: { select: { name: true } } },
      }),
      manager
        ? this.prisma.vendorInvoice.findMany({
            where: {
              status: { in: ['UNPAID', 'PART_PAID', 'OVERDUE'] },
              dueDate: { lte: bdToDate(weekEnd) },
            },
            select: { amount: true, amountPaid: true, writtenOffAmount: true },
          })
        : Promise.resolve([]),
    ]);
    const oldest = late[0];
    const daysLate = oldest?.expectedDate
      ? Math.round((bdToDate(today).getTime() - oldest.expectedDate.getTime()) / 86_400_000)
      : 0;
    const due = bills.reduce(
      (s, b) =>
        s.plus(
          dec(b.amount.toString())
            .minus(b.amountPaid.toString())
            .minus(b.writtenOffAmount.toString()),
        ),
      dec(0),
    );
    return {
      /** Orders up to this amount: Operations Manager or Admin; above it: Admin only (D21). */
      approvalLimit: toMoneyString(limit),
      open: {
        count: openAgg._count._all,
        total: toMoneyString((openAgg._sum.total ?? 0).toString()),
      },
      approvedNotSent: approved,
      late: {
        count: late.length,
        oldest: oldest ? { vendor: oldest.vendor.name, daysLate } : null,
      },
      ...(manager
        ? {
            payablesDue: {
              count: bills.length,
              total: toMoneyString(due.toString()),
              weekEnds: weekEnd,
            },
          }
        : {}),
    };
  }

  /**
   * D41: the orders in a payment state. Only orders committed to the vendor (approved onwards, not cancelled) have one. The
   * state is worked out from the bills on each order exactly as on the order screen (`poPayment`).
   */
  private async paymentWhere(
    filter: 'OWED' | 'NOT_BILLED' | 'UNPAID' | 'PART_PAID' | 'PAID',
  ): Promise<Prisma.PurchaseOrderWhereInput> {
    const committed: Prisma.PurchaseOrderWhereInput = {
      status: { in: ['APPROVED', 'SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'] },
    };
    const rows = await this.prisma.$queryRaw<
      { poId: string; total: string; billed: string; paid: string; writtenOff: string }[]
    >`
      SELECT po.id AS "poId", po.total::text AS total,
             SUM(vi.amount)::text AS billed, SUM(vi."amountPaid")::text AS paid,
             SUM(vi."writtenOffAmount")::text AS "writtenOff"
      FROM purchase_orders po
      JOIN vendor_invoice_pos vip ON vip."poId" = po.id
      JOIN vendor_invoices vi ON vi.id = vip."invoiceId" AND vi.status <> 'CANCELLED'
      GROUP BY po.id, po.total`;
    const status = new Map(
      rows.map((r) => [
        r.poId,
        poPayment(r.total, [
          {
            amount: r.billed,
            amountPaid: r.paid,
            writtenOffAmount: r.writtenOff,
            cancelled: false,
          },
        ]).status,
      ]),
    );
    const billed = [...status.keys()];
    const having = (wanted: string[]) =>
      [...status.entries()].filter(([, v]) => wanted.includes(v)).map(([k]) => k);
    switch (filter) {
      case 'NOT_BILLED':
        return { ...committed, id: { notIn: billed } };
      case 'OWED':
        return {
          ...committed,
          OR: [{ id: { notIn: billed } }, { id: { in: having(['UNPAID', 'PART_PAID']) } }],
        };
      default:
        return { ...committed, id: { in: having([filter]) } };
    }
  }

  /** For the order list (managers): each order's bills and how many LPOs it has, in two queries. */
  private async listMoney(ids: string[]) {
    const [links, files] = await Promise.all([
      this.prisma.vendorInvoicePo.findMany({
        where: { poId: { in: ids } },
        include: {
          invoice: {
            select: { amount: true, amountPaid: true, writtenOffAmount: true, status: true },
          },
        },
      }),
      this.prisma.fileObject.groupBy({
        by: ['entityId'],
        where: { entityType: 'PurchaseOrder', entityId: { in: ids }, purpose: 'lpo' },
        _count: true,
      }),
    ]);
    const bills = new Map<string, Parameters<typeof poPayment>[1][number][]>();
    for (const l of links) {
      const list = bills.get(l.poId) ?? [];
      list.push({
        amount: l.invoice.amount.toString(),
        amountPaid: l.invoice.amountPaid.toString(),
        writtenOffAmount: l.invoice.writtenOffAmount.toString(),
        cancelled: l.invoice.status === 'CANCELLED',
      });
      bills.set(l.poId, list);
    }
    return {
      bills,
      lpos: new Map(files.map((f) => [f.entityId!, f._count])),
    };
  }

  async get(user: AuthUser, id: string) {
    return this.view(await this.load(user, id), user);
  }

  async revisions(user: AuthUser, id: string) {
    await this.load(user, id);
    const rows = await this.prisma.poRevision.findMany({
      where: { poId: id },
      orderBy: { revision: 'desc' },
    });
    return { items: rows };
  }

  // ------------------------------------------------------------------------------------------------ creating

  async create(
    user: AuthUser,
    input: {
      vendorId: string;
      deliveryLocationId?: string | undefined;
      deliverToPiggery: boolean;
      expectedDate?: string | undefined;
      notes?: string | undefined;
      lines: LineInput[];
      lpoFileIds?: string[] | undefined;
    },
  ) {
    const manager = isBuyer(user);
    if (!manager && input.lines.some((l) => l.unitPrice !== undefined))
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'Only an Admin, Operations or Sales Manager sets prices.',
      );
    const lpoIds = [...new Set(input.lpoFileIds ?? [])];
    if (lpoIds.length) {
      if (!isManager(user))
        throw new AppError(
          ErrorCode.FORBIDDEN,
          'Only an Admin or Operations Manager keeps an LPO on an order.',
        );
      const n = await this.prisma.fileObject.count({
        where: { id: { in: lpoIds }, purpose: 'lpo' },
      });
      if (n !== lpoIds.length)
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Upload the LPO as an LPO file first.');
    }
    const vendor = await this.prisma.vendor.findUnique({ where: { id: input.vendorId } });
    if (!vendor) throw new AppError(ErrorCode.NOT_FOUND, 'Vendor not found.');
    if (!vendor.isActive)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'This vendor is deactivated, so it cannot be sent new orders.',
      );
    await this.checkDelivery(this.prisma, user, input);
    await this.checkLines(this.prisma, input.lines);

    const id = await this.prisma.$transaction(async (tx) => {
      const priced = await this.priceAndTotal(tx, vendor.id, input.lines, manager);
      const number = await this.sequences.next(tx, 'purchaseOrder');
      const today = businessDate();
      const lead = Math.max(...[...priced.leadTimes.values()].map((v) => v.leadTimeDays ?? 0), 0);
      const defaultLead = Number(
        await this.settings.get('inventory.defaultLeadTimeDays', undefined, tx),
      );
      const expected = input.expectedDate ?? plusDays(today, lead > 0 ? lead : defaultLead);
      const po = await tx.purchaseOrder.create({
        data: {
          number,
          vendorId: vendor.id,
          deliveryLocationId: input.deliverToPiggery ? null : (input.deliveryLocationId ?? null),
          deliverToPiggery: input.deliverToPiggery,
          orderDate: bdToDate(today),
          expectedDate: bdToDate(expected),
          notes: input.notes ?? null,
          subtotal: priced.subtotal,
          total: priced.total,
          createdById: user.id,
          lines: {
            create: priced.lines.map((l, i) => ({
              lineNo: i + 1,
              productId: l.productId,
              packId: l.packId,
              qtyPacks: l.qtyPacks,
              unitPrice: l.unitPrice,
              lineTotal: l.lineTotal,
              note: l.note ?? null,
            })),
          },
        },
        include,
      });
      await this.audit.record(
        {
          action: 'PO_CREATED',
          entityType: 'PurchaseOrder',
          entityId: po.id,
          after: this.auditShape(po),
        },
        tx,
      );
      if (lpoIds.length) {
        await this.files.attach(lpoIds, 'PurchaseOrder', po.id, user, tx);
        await this.audit.record(
          {
            action: 'PO_LPO_ATTACHED',
            entityType: 'PurchaseOrder',
            entityId: po.id,
            after: { fileIds: lpoIds },
          },
          tx,
        );
      }
      return po.id;
    });
    return this.get(user, id);
  }

  // ------------------------------------------------------------------------------------------------ editing a draft

  async update(
    user: AuthUser,
    id: string,
    input: {
      version: number;
      deliveryLocationId?: string | null | undefined;
      deliverToPiggery?: boolean | undefined;
      expectedDate?: string | null | undefined;
      notes?: string | null | undefined;
      lines?: LineInput[] | undefined;
    },
  ) {
    const manager = isBuyer(user);
    if (!manager && input.lines?.some((l) => l.unitPrice !== undefined))
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'Only an Admin, Operations or Sales Manager sets prices.',
      );
    await this.prisma.$transaction(async (tx) => {
      const po = await this.lock(tx, id);
      this.assertMine(user, po);
      this.assertCan('edit', po);
      if (po.version !== input.version)
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Someone else changed this order while you were editing. Reload it and try again.',
        );
      const piggery = input.deliverToPiggery ?? po.deliverToPiggery;
      const location =
        input.deliveryLocationId === undefined ? po.deliveryLocationId : input.deliveryLocationId;
      if (input.deliveryLocationId !== undefined || input.deliverToPiggery !== undefined)
        await this.checkDelivery(tx, user, {
          deliveryLocationId: piggery ? undefined : location,
          deliverToPiggery: piggery,
        });
      if (input.lines) await this.checkLines(tx, input.lines);

      const data: Prisma.PurchaseOrderUncheckedUpdateInput = {
        version: { increment: 1 },
        ...(input.deliveryLocationId !== undefined || input.deliverToPiggery !== undefined
          ? { deliverToPiggery: piggery, deliveryLocationId: piggery ? null : location }
          : {}),
        ...(input.expectedDate !== undefined
          ? { expectedDate: input.expectedDate ? bdToDate(input.expectedDate) : null }
          : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
      };
      if (input.lines) {
        const priced = await this.priceAndTotal(tx, po.vendorId, input.lines, manager);
        await tx.purchaseOrderLine.deleteMany({ where: { poId: id } });
        await tx.purchaseOrderLine.createMany({
          data: priced.lines.map((l, i) => ({
            poId: id,
            lineNo: i + 1,
            productId: l.productId,
            packId: l.packId,
            qtyPacks: l.qtyPacks,
            unitPrice: l.unitPrice,
            lineTotal: l.lineTotal,
            note: l.note ?? null,
          })),
        });
        data.subtotal = priced.subtotal;
        data.total = priced.total;
      }
      await tx.purchaseOrder.update({ where: { id }, data });
      const after = await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include });
      await this.audit.record(
        {
          action: 'PO_UPDATED',
          entityType: 'PurchaseOrder',
          entityId: id,
          before: this.auditShape(po),
          after: this.auditShape(after),
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  /** Admin or Ops fill in prices, from the vendor's list (`fillFromList`) or by hand, on a draft or an order waiting for approval. */
  async setPrices(
    user: AuthUser,
    id: string,
    input: {
      prices?: { lineNo: number; unitPrice: string }[] | undefined;
      fillFromList?: boolean | undefined;
    },
  ) {
    await this.prisma.$transaction(async (tx) => {
      const po = await this.lock(tx, id);
      if (po.status !== 'DRAFT' && po.status !== 'PENDING_APPROVAL')
        throw new AppError(ErrorCode.INVALID_STATE, refusal('edit', po.status as PoStatusName));
      const manual = new Map((input.prices ?? []).map((p) => [p.lineNo, p.unitPrice]));
      for (const n of manual.keys())
        if (!po.lines.some((l) => l.lineNo === n))
          throw new AppError(ErrorCode.VALIDATION_FAILED, `There is no line ${n} on this order.`);
      const lines = po.lines.map((l) => ({
        productId: l.productId,
        packId: l.packId,
        qtyPacks: l.qtyPacks.toString(),
        unitPrice: manual.get(l.lineNo) ?? l.unitPrice?.toString() ?? null,
        lineNo: l.lineNo,
      }));
      const priced = await this.priceAndTotal(tx, po.vendorId, lines, input.fillFromList ?? false);
      for (const [i, l] of priced.lines.entries())
        await tx.purchaseOrderLine.update({
          where: { poId_lineNo: { poId: id, lineNo: lines[i]!.lineNo } },
          data: { unitPrice: l.unitPrice, lineTotal: l.lineTotal },
        });
      await tx.purchaseOrder.update({
        where: { id },
        data: { subtotal: priced.subtotal, total: priced.total, version: { increment: 1 } },
      });
      await this.audit.record(
        {
          action: 'PO_PRICED',
          entityType: 'PurchaseOrder',
          entityId: id,
          before: { total: po.total.toString() },
          after: { total: priced.total, priced: priced.priced },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  // ------------------------------------------------------------------------------------------------ approval

  async submit(user: AuthUser, id: string) {
    await this.prisma.$transaction(async (tx) => {
      const po = await this.lock(tx, id);
      this.assertMine(user, po);
      this.assertCan('submit', po);
      this.assertReady(po);
      await tx.purchaseOrder.update({
        where: { id },
        data: { status: 'PENDING_APPROVAL', version: { increment: 1 } },
      });
      const priced = po.lines.every((l) => l.unitPrice !== null);
      await this.approvals.request(
        {
          type: 'PO',
          entityType: 'PurchaseOrder',
          entityId: id,
          amount: priced ? po.total.toString() : null,
          payload: { poNumber: po.number, vendor: po.vendor.name },
          summary: `Purchase order ${po.number} to ${po.vendor.name}`,
          // Null for the piggery: those stay with the Admin and Operations Manager.
          locationId: po.deliverToPiggery ? null : po.deliveryLocationId,
        },
        user,
        tx,
      );
      await this.audit.record(
        {
          action: 'PO_SUBMITTED',
          entityType: 'PurchaseOrder',
          entityId: id,
          before: { status: 'DRAFT' },
          after: { status: 'PENDING_APPROVAL' },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  private assertReady(po: PoFull): void {
    if (po.lines.length === 0)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Add at least one item first.');
    if (!po.deliverToPiggery && !po.deliveryLocationId)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'Choose where the goods should be delivered.',
      );
    if (!po.vendor.isActive)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'This vendor is deactivated, so it cannot be sent new orders.',
      );
  }

  async approve(user: AuthUser, id: string) {
    const delegations = await this.abilities.activeDelegations(user.id);
    await this.prisma.$transaction(async (tx) => {
      // A Sales Manager approves only orders for their own stores (D42); the inbox path checks the same through its places.
      const scoped = await tx.purchaseOrder.findUnique({
        where: { id },
        select: { createdById: true, deliveryLocationId: true, deliverToPiggery: true },
      });
      if (!scoped) throw new AppError(ErrorCode.NOT_FOUND, 'Purchase order not found.');
      this.assertMine(user, scoped);
      await this.approveCore(tx, id, user, delegations);
      await this.approvals.cancelForEntity(tx, 'PurchaseOrder', id);
    });
    return this.get(user, id);
  }

  /**
   * Approves an order: fills missing prices from the vendor's list, refuses if any line is still unpriced, applies the
   * threshold, runs the split check, and locks the lines. Approving never sends. Runs for both the Approve button and the
   * approvals inbox, so the rules cannot differ between them.
   */
  private async approveCore(
    tx: Tx,
    id: string,
    approver: { id: string; name: string; role: Role },
    delegations: { fromRole: Role; poLimit: Prisma.Decimal | string | null }[],
  ): Promise<void> {
    const po = await this.lock(tx, id);
    this.assertCan('approve', po);
    this.assertReady(po);

    const priced = await this.priceAndTotal(
      tx,
      po.vendorId,
      po.lines.map((l) => ({
        productId: l.productId,
        packId: l.packId,
        qtyPacks: l.qtyPacks.toString(),
        unitPrice: l.unitPrice?.toString() ?? null,
      })),
      true,
    );
    const missing = po.lines.filter((_, i) => priced.lines[i]!.unitPrice === null);
    if (missing.length > 0)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        `Set a price for ${missing.map((l) => l.product.name).join(', ')} before approving.`,
        { lineNos: missing.map((l) => l.lineNo) },
      );

    const threshold = await this.threshold(tx);
    this.assertWithinAuthority('approve', priced.total, threshold, approver, delegations);

    const others = await tx.purchaseOrder.findMany({
      // Only orders that are approved or beyond count: a draft is a thought, not a commitment, and may never be sent.
      // That makes the order that pushes the day over the limit the one that is flagged (P1).
      where: {
        vendorId: po.vendorId,
        orderDate: po.orderDate,
        id: { not: id },
        status: {
          in: ['APPROVED', 'SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'],
        },
      },
      select: { total: true },
    });
    const flagged = splitFlagged({
      thisTotal: priced.total,
      otherTotals: others.map((o) => o.total.toString()),
      threshold,
    });

    for (const [i, l] of priced.lines.entries())
      await tx.purchaseOrderLine.update({
        where: { poId_lineNo: { poId: id, lineNo: po.lines[i]!.lineNo } },
        data: { unitPrice: l.unitPrice, lineTotal: l.lineTotal },
      });
    await tx.purchaseOrder.update({
      where: { id },
      data: {
        status: 'APPROVED',
        subtotal: priced.subtotal,
        total: priced.total,
        approvedById: approver.id,
        approvedAt: new Date(),
        splitFlagged: flagged,
        version: { increment: 1 },
      },
    });
    await this.audit.record(
      {
        action: 'PO_APPROVED',
        entityType: 'PurchaseOrder',
        entityId: id,
        before: { status: po.status, total: po.total.toString() },
        after: { status: 'APPROVED', total: priced.total, splitFlagged: flagged },
      },
      tx,
    );
    if (flagged)
      await this.notifications.inAppToAdmins(
        {
          type: 'alert.po_split',
          title: 'Orders to one vendor add up to more than the limit',
          body: `${po.number} to ${po.vendor.name} is ${formatNaira(priced.total)} on its own, but today's orders to this vendor together are more than ${formatNaira(threshold)}.`,
          link: `/purchasing/orders/${id}`,
          entityType: 'PurchaseOrder',
          entityId: id,
          severity: 'WARNING',
        },
        tx,
      );
    if (po.createdById !== approver.id)
      await this.notifications.inApp(
        {
          userId: po.createdById,
          type: 'approval.decided',
          title: 'Purchase order approved',
          body: `${po.number} to ${po.vendor.name} was approved by ${approver.name}.`,
          link: `/purchasing/orders/${id}`,
          entityType: 'PurchaseOrder',
          entityId: id,
          severity: 'INFO',
        },
        tx,
      );
  }

  /**
   * Above the threshold only an Admin acts (or someone the Admin has delegated to, up to their limit). The one place this
   * rule lives for approving, amending and cancelling.
   */
  /** For other purchasing services (Send) that apply the same threshold rule. */
  async assertCanAct(
    what: 'approve' | 'amend' | 'cancel' | 'send',
    user: AuthUser,
    total: string,
    db: Db = this.prisma,
  ): Promise<void> {
    this.assertWithinAuthority(
      what,
      total,
      await this.threshold(db),
      user,
      await this.abilities.activeDelegations(user.id),
    );
  }

  private assertWithinAuthority(
    what: 'approve' | 'amend' | 'cancel' | 'send',
    total: string,
    threshold: string,
    actor: { role: Role },
    delegations: { fromRole: Role; poLimit: Prisma.Decimal | string | null }[],
  ): void {
    if (requiredApprover('PO', total, { po: threshold, expense: '0' }) !== 'ADMIN') return;
    if (actor.role === Role.ADMIN) return;
    const delegated = delegations.some(
      (d) => d.fromRole === Role.ADMIN && (d.poLimit === null || !gt(total, d.poLimit.toString())),
    );
    if (delegated) return;
    throw new AppError(
      ErrorCode.THRESHOLD_EXCEEDED,
      `This order is ${formatNaira(total)}, which is above the ${formatNaira(threshold)} an Operations or Sales Manager can ${what}. An Admin must do it.`,
      { total, threshold },
    );
  }

  /** Back to a draft after a rejection or a withdrawn request. */
  private async reopen(tx: Tx, id: string, action: string): Promise<void> {
    const po = await tx.purchaseOrder.findUnique({ where: { id } });
    if (!po || po.status !== 'PENDING_APPROVAL') return;
    await tx.purchaseOrder.update({
      where: { id },
      data: { status: 'DRAFT', version: { increment: 1 } },
    });
    await this.audit.record(
      {
        action,
        entityType: 'PurchaseOrder',
        entityId: id,
        before: { status: 'PENDING_APPROVAL' },
        after: { status: 'DRAFT' },
      },
      tx,
    );
  }

  // ------------------------------------------------------------------------------------------------ cancel, confirm, amend

  async cancel(user: AuthUser, id: string, reason: string) {
    const delegations = await this.abilities.activeDelegations(user.id);
    const result = await this.prisma.$transaction(async (tx) => {
      const po = await this.lock(tx, id);
      this.assertMine(user, po);
      this.assertCan('cancel', po);
      const committed = ['APPROVED', 'SENT', 'CONFIRMED'].includes(po.status);
      if (committed)
        this.assertWithinAuthority(
          'cancel',
          po.total.toString(),
          await this.threshold(tx),
          user,
          delegations,
        );
      if (!isBuyer(user) && po.status !== 'DRAFT' && po.status !== 'PENDING_APPROVAL')
        throw new AppError(
          ErrorCode.FORBIDDEN,
          'Only an Admin, Operations or Sales Manager can cancel an order that has been approved.',
        );
      await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: 'CANCELLED',
          cancelledById: user.id,
          cancelledAt: new Date(),
          cancelReason: reason,
          version: { increment: 1 },
        },
      });
      await this.approvals.cancelForEntity(tx, 'PurchaseOrder', id);
      await this.audit.record(
        {
          action: 'PO_CANCELLED',
          entityType: 'PurchaseOrder',
          entityId: id,
          before: { status: po.status },
          after: { status: 'CANCELLED' },
          reason,
        },
        tx,
      );
      return { wasWithVendor: po.status === 'SENT' || po.status === 'CONFIRMED' };
    });
    return { ...(await this.get(user, id)), vendorShouldBeTold: result.wasWithVendor };
  }

  async confirm(user: AuthUser, id: string, input: { promisedDate?: string | undefined }) {
    await this.prisma.$transaction(async (tx) => {
      const po = await this.lock(tx, id);
      this.assertCan('confirm', po);
      if (input.promisedDate && input.promisedDate < dateToBd(po.orderDate))
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'The promised date cannot be before the order date.',
        );
      await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: 'CONFIRMED',
          confirmedAt: new Date(),
          confirmedById: user.id,
          promisedDate: input.promisedDate ? bdToDate(input.promisedDate) : po.promisedDate,
          version: { increment: 1 },
        },
      });
      await this.audit.record(
        {
          action: 'PO_CONFIRMED',
          entityType: 'PurchaseOrder',
          entityId: id,
          before: { status: 'SENT' },
          after: { status: 'CONFIRMED', promisedDate: input.promisedDate ?? null },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  /**
   * Changes an order that has gone out (docs/05 §13): the old state is kept as a revision, the revision number goes up,
   * and the order must be approved and sent again. Nothing already received can be taken away.
   */
  async amend(
    user: AuthUser,
    id: string,
    input: {
      version: number;
      lines: LineInput[];
      expectedDate?: string | null | undefined;
      reason: string;
    },
  ) {
    const delegations = await this.abilities.activeDelegations(user.id);
    await this.prisma.$transaction(async (tx) => {
      const po = await this.lock(tx, id);
      // The version first: if someone else amended it a moment ago, "someone else changed this" is the useful answer.
      if (po.version !== input.version)
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Someone else changed this order while you were editing. Reload it and try again.',
        );
      this.assertCan('amend', po);
      const threshold = await this.threshold(tx);
      this.assertWithinAuthority('amend', po.total.toString(), threshold, user, delegations);
      await this.checkLines(tx, input.lines);

      // Receipts stay: a line that has been delivered against cannot be removed or cut below what arrived.
      const packs = await tx.productPack.findMany({
        where: { id: { in: input.lines.map((l) => l.packId) } },
        select: { id: true, unitsPerPack: true },
      });
      const unitsOf = new Map(packs.map((p) => [p.id, p.unitsPerPack]));
      for (const old of po.lines) {
        if (old.qtyReceivedBase.lte(0)) continue;
        const kept = input.lines.find(
          (l) => l.productId === old.productId && l.packId === old.packId,
        );
        if (!kept)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            `${old.product.name} has already been received, so it cannot be removed.`,
          );
        if (
          dec(kept.qtyPacks)
            .times(unitsOf.get(kept.packId)!.toString())
            .lt(old.qtyReceivedBase.toString())
        )
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            `${old.product.name}: more than that has already been received.`,
          );
      }

      const carried = input.lines.map((l) => {
        const was = po.lines.find((o) => o.productId === l.productId && o.packId === l.packId);
        return { ...l, unitPrice: l.unitPrice ?? was?.unitPrice?.toString() };
      });
      const priced = await this.priceAndTotal(tx, po.vendorId, carried, true);
      const missing = priced.lines.filter((l) => l.unitPrice === null);
      if (missing.length > 0)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'Every item needs a price. Enter the missing ones.',
        );

      // Above the threshold an Operations Manager's change is a request: an Admin approves it before it can be sent.
      const needsAdmin =
        requiredApprover('PO', priced.total, { po: threshold, expense: '0' }) === 'ADMIN' &&
        user.role !== Role.ADMIN &&
        !delegations.some(
          (d) =>
            d.fromRole === Role.ADMIN &&
            (d.poLimit === null || !gt(priced.total, d.poLimit.toString())),
        );

      await tx.poRevision.create({
        data: {
          poId: id,
          revision: po.revision,
          snapshot: this.snapshot(po),
          changedById: user.id,
          reason: input.reason,
        },
      });
      await tx.purchaseOrderLine.deleteMany({ where: { poId: id } });
      await tx.purchaseOrderLine.createMany({
        data: priced.lines.map((l, i) => {
          const was = po.lines.find((o) => o.productId === l.productId && o.packId === l.packId);
          return {
            poId: id,
            lineNo: i + 1,
            productId: l.productId,
            packId: l.packId,
            qtyPacks: l.qtyPacks,
            unitPrice: l.unitPrice,
            lineTotal: l.lineTotal,
            qtyReceivedBase: was?.qtyReceivedBase ?? 0,
            note: l.note ?? null,
          };
        }),
      });
      await tx.purchaseOrder.update({
        where: { id },
        data: {
          revision: { increment: 1 },
          status: needsAdmin ? 'PENDING_APPROVAL' : 'APPROVED',
          subtotal: priced.subtotal,
          total: priced.total,
          ...(input.expectedDate !== undefined
            ? { expectedDate: input.expectedDate ? bdToDate(input.expectedDate) : null }
            : {}),
          pdfFileId: null,
          approvedById: needsAdmin ? null : user.id,
          approvedAt: needsAdmin ? null : new Date(),
          version: { increment: 1 },
        },
      });
      if (needsAdmin)
        await this.approvals.request(
          {
            type: 'PO',
            entityType: 'PurchaseOrder',
            entityId: id,
            amount: priced.total,
            payload: { poNumber: po.number, vendor: po.vendor.name, revision: po.revision + 1 },
            summary: `Amended purchase order ${po.number}/R${po.revision + 1} to ${po.vendor.name}`,
            locationId: po.deliverToPiggery ? null : po.deliveryLocationId,
          },
          user,
          tx,
        );
      await this.audit.record(
        {
          action: 'PO_AMENDED',
          entityType: 'PurchaseOrder',
          entityId: id,
          before: { revision: po.revision, total: po.total.toString(), status: po.status },
          after: {
            revision: po.revision + 1,
            total: priced.total,
            status: needsAdmin ? 'PENDING_APPROVAL' : 'APPROVED',
          },
          reason: input.reason,
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  /**
   * Finishes an order. A fully delivered one is simply closed. One that is only partly delivered is "closed short": the rest
   * is no longer expected, and the reason is kept.
   */
  async close(user: AuthUser, id: string, input: { reason?: string | undefined }) {
    await this.prisma.$transaction(async (tx) => {
      const po = await this.lock(tx, id);
      this.assertCan('close', po);
      const short = po.status === 'PARTIALLY_RECEIVED';
      if (short && !input.reason?.trim())
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'Say why the rest of the order will not come (the vendor could not supply it, for example).',
        );
      const outstanding = po.lines
        .map((l) => ({
          product: l.product.name,
          packs: remainingPacks({
            qtyPacks: l.qtyPacks.toString(),
            unitsPerPack: l.pack.unitsPerPack.toString(),
            receivedBase: l.qtyReceivedBase.toString(),
          }),
        }))
        .filter((l) => dec(l.packs).gt(0));
      await tx.purchaseOrder.update({
        where: { id },
        data: { status: 'CLOSED', version: { increment: 1 } },
      });
      await this.audit.record(
        {
          action: short ? 'PO_CLOSED_SHORT' : 'PO_CLOSED',
          entityType: 'PurchaseOrder',
          entityId: id,
          before: { status: po.status },
          after: { status: 'CLOSED', outstanding: short ? outstanding : [] },
          reason: input.reason ?? null,
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  // ------------------------------------------------------------------------------------------------ from the reorder list

  /** One draft per vendor and delivery place. Called by the reorder list; prices are filled in only for Admin and Ops. */
  async createDrafts(
    user: AuthUser,
    groups: { vendorId: string; locationId: string; lines: LineInput[] }[],
  ): Promise<
    { id: string; number: string; vendorId: string; locationId: string; lineCount: number }[]
  > {
    const out: {
      id: string;
      number: string;
      vendorId: string;
      locationId: string;
      lineCount: number;
    }[] = [];
    for (const g of groups) {
      const po = await this.create(user, {
        vendorId: g.vendorId,
        deliveryLocationId: g.locationId,
        deliverToPiggery: false,
        lines: g.lines,
      });
      out.push({
        id: po.id,
        number: po.number,
        vendorId: g.vendorId,
        locationId: g.locationId,
        lineCount: g.lines.length,
      });
    }
    return out;
  }
}

const toQty = (d: ReturnType<typeof dec>): string => d.toDecimalPlaces(3).toString();
