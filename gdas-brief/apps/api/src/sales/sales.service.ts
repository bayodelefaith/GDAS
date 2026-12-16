import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  checkCredit,
  computeCart,
  confirmsRestrictedThemselves,
  dec,
  discountNeedsApproval,
  ErrorCode,
  isBelowCost,
  Role,
  round3,
  splitPayments,
  toMoneyString,
  ZERO,
  type DiscountInput,
} from '@gdas/shared';
import { ApprovalsService } from '../approvals/approvals.service';
import { AuditService } from '../audit/audit.service';
import { locationScope } from '../authz/abilities';
import { CatalogueService } from '../catalogue/catalogue.service';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { InventoryService } from '../inventory/inventory.service';
import { CustomerMessagesService } from '../notifications/customer-messages.service';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ReceivablesService } from '../receivables/receivables.service';
import { SequencesService } from '../settings/sequences.service';
import { SettingsService } from '../settings/settings.service';
import { ClosedPeriodService } from '../finance/closed-period.service';

type Tx = Prisma.TransactionClient;
type Db = PrismaService | Tx;

// D42: the Sales Manager steps in at their own stores like an Operations Manager (every path checks the store too).
const MANAGERS: readonly string[] = [Role.ADMIN, Role.OPS_MANAGER, Role.SALES_MANAGER];
const MAX_LINES = 200;

interface LineSpec {
  productId: string;
  packId?: string | undefined;
  qty: string;
  discount?: { kind: 'AMOUNT' | 'PCT'; value: string } | undefined;
  /** Set when the line comes from a prescription, so what was bought can be shown against what was prescribed. */
  prescriptionLineId?: string | undefined;
}

export interface SetLinesInput {
  lines: LineSpec[];
  billDiscount?: { kind: 'AMOUNT' | 'PCT'; value: string } | undefined;
}

const saleInclude = {
  lines: {
    orderBy: { lineNo: 'asc' as const },
    include: { product: { select: { isRestricted: true, type: true } } },
  },
  payments: true,
  customer: { select: { id: true, name: true, phone: true, creditStatus: true } },
  location: { select: { id: true, name: true, code: true } },
  // The advisory slip a cart was made from, so the till can say so.
  prescription: { select: { id: true, number: true } },
} satisfies Prisma.SaleInclude;
type SaleFull = Prisma.SaleGetPayload<{ include: typeof saleInclude }>;

/** "16 bags", "1 bottle", "2.5 kg", "3 items": how much is left, in words a cashier reads. */
function stockWords(qty: Prisma.Decimal | ReturnType<typeof dec>, uom: string): string {
  const n = qty.toFixed(3).replace(/\.?0+$/, '');
  const unit = uom.toLowerCase();
  if (['kg', 'g', 'l', 'ml'].includes(unit)) return `${n} ${unit}`;
  if (unit === 'each') return `${n} ${n === '1' ? 'item' : 'items'}`;
  if (n === '1') return `1 ${unit}`;
  return `${n} ${unit === 'bunch' ? 'bunches' : `${unit}s`}`;
}
@Injectable()
export class SalesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly sequences: SequencesService,
    private readonly inventory: InventoryService,
    private readonly catalogue: CatalogueService,
    private readonly approvals: ApprovalsService,
    private readonly receivables: ReceivablesService,
    private readonly messages: CustomerMessagesService,
    private readonly closed: ClosedPeriodService,
  ) {}

  // ------------------------------------------------------------------ access and loading

  private assertLocation(user: AuthUser, locationId: string): void {
    const scope = locationScope(user);
    if (scope && !scope.includes(locationId)) {
      throw new AppError(ErrorCode.FORBIDDEN, 'You can only work at your own store.');
    }
  }

  /** Only the cashier edits a cart; an Operations Manager or Admin may step in. */
  private assertCashier(user: AuthUser, sale: { cashierId: string }): void {
    if (sale.cashierId !== user.id && !MANAGERS.includes(user.role)) {
      throw new AppError(ErrorCode.FORBIDDEN, 'This sale belongs to another cashier.');
    }
  }

  private async lockAndLoad(tx: Tx, id: string): Promise<SaleFull> {
    await tx.$queryRaw`SELECT "id" FROM "sales" WHERE "id" = ${id} FOR UPDATE`;
    const sale = await tx.sale.findUnique({ where: { id }, include: saleInclude });
    if (!sale) throw new AppError(ErrorCode.NOT_FOUND, 'Sale not found.');
    return sale;
  }

  private async requireOpenShift(tx: Tx, user: AuthUser, locationId: string) {
    const shift = await tx.shift.findFirst({
      where: { userId: user.id, locationId, status: 'OPEN' },
    });
    if (!shift) {
      throw new AppError(ErrorCode.INVALID_STATE, 'Open a shift at this store before selling.', {
        needsShift: true,
      });
    }
    return shift;
  }

  // ------------------------------------------------------------------ pricing helpers

  /** The default sale pack of a product, when it has one. */
  private defaultPack<
    P extends { id: string; isDefaultSale: boolean; isSellable: boolean; isActive: boolean },
  >(packs: P[]): P | undefined {
    return packs.find((p) => p.isDefaultSale && p.isSellable && p.isActive);
  }

  private priceOf(
    prices: Awaited<ReturnType<CatalogueService['currentPrices']>>,
    productId: string,
    packId: string | null,
  ): Prisma.Decimal | undefined {
    return prices.get(productId)?.get(packId)?.sellingPrice;
  }

  private fingerprint(
    customerId: string | null,
    total: string,
    lines: {
      productId: string;
      packId: string | null;
      qty: Prisma.Decimal;
      unitPrice: Prisma.Decimal;
      discountAmount: Prisma.Decimal;
    }[],
  ): string {
    return createHash('sha256')
      .update(
        JSON.stringify([
          customerId,
          total,
          lines.map((l) => [
            l.productId,
            l.packId,
            l.qty.toString(),
            l.unitPrice.toString(),
            l.discountAmount.toString(),
          ]),
        ]),
      )
      .digest('hex');
  }

  private fingerprintOf(sale: SaleFull): string {
    return this.fingerprint(sale.customerId, sale.total.toString(), sale.lines);
  }

  // ------------------------------------------------------------------ create / cart

  async create(
    user: AuthUser,
    input: { locationId: string; customerId?: string; prescriptionId?: string; heldLabel?: string },
  ) {
    this.assertLocation(user, input.locationId);
    const id = await this.prisma.$transaction(async (tx) => {
      const location = await tx.location.findUnique({ where: { id: input.locationId } });
      if (!location || location.type !== 'STORE') {
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Sales are made at a store.');
      }
      const shift = await this.requireOpenShift(tx, user, input.locationId);
      if (input.customerId) await this.assertCustomer(tx, input.customerId);
      const sale = await tx.sale.create({
        data: {
          locationId: input.locationId,
          shiftId: shift.id,
          cashierId: user.id,
          customerId: input.customerId ?? null,
          prescriptionId: input.prescriptionId ?? null,
          heldLabel: input.heldLabel ?? null,
        },
      });
      await this.audit.record(
        { action: 'SALE_CREATED', entityType: 'Sale', entityId: sale.id, after: sale },
        tx,
      );
      return sale.id;
    });
    return this.get(user, id);
  }

  private async assertCustomer(db: Db, customerId: string): Promise<void> {
    const c = await db.customer.findUnique({ where: { id: customerId } });
    if (!c || !c.isActive) throw new AppError(ErrorCode.NOT_FOUND, 'Customer not found.');
  }

  async setCustomer(user: AuthUser, id: string, customerId: string | null) {
    await this.prisma.$transaction(async (tx) => {
      const sale = await this.lockAndLoad(tx, id);
      this.assertLocation(user, sale.locationId);
      this.assertCashier(user, sale);
      if (sale.status !== 'HELD')
        throw new AppError(ErrorCode.INVALID_STATE, 'This sale is no longer open.');
      if (customerId) await this.assertCustomer(tx, customerId);
      await tx.sale.update({ where: { id }, data: { customerId, version: { increment: 1 } } });
      // Approvals were for a different customer; ask again if still needed.
      await this.approvals.cancelForEntity(tx, 'Sale', id);
      await this.audit.record(
        {
          action: 'SALE_CUSTOMER_SET',
          entityType: 'Sale',
          entityId: id,
          before: { customerId: sale.customerId },
          after: { customerId },
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  async setLabel(user: AuthUser, id: string, heldLabel: string) {
    const sale = await this.prisma.sale.findUnique({ where: { id } });
    if (!sale) throw new AppError(ErrorCode.NOT_FOUND, 'Sale not found.');
    this.assertLocation(user, sale.locationId);
    this.assertCashier(user, sale);
    if (sale.status !== 'HELD')
      throw new AppError(ErrorCode.INVALID_STATE, 'This sale is no longer open.');
    await this.prisma.sale.update({ where: { id }, data: { heldLabel: heldLabel || null } });
    return this.get(user, id);
  }

  /** Replaces the whole cart: every line is priced at today's price and the totals are recalculated. */
  async setLines(user: AuthUser, id: string, input: SetLinesInput) {
    await this.prisma.$transaction(async (tx) => {
      const sale = await this.lockAndLoad(tx, id);
      this.assertLocation(user, sale.locationId);
      this.assertCashier(user, sale);
      if (sale.status !== 'HELD')
        throw new AppError(ErrorCode.INVALID_STATE, 'This sale is no longer open.');
      await this.writeLines(tx, sale, input);
      await this.approvals.cancelForEntity(tx, 'Sale', id);
    });
    return this.get(user, id);
  }

  /** Reprices a held cart at today's prices (used when a price changed while the cart was parked). */
  async reprice(user: AuthUser, id: string) {
    await this.prisma.$transaction(async (tx) => {
      const sale = await this.lockAndLoad(tx, id);
      this.assertLocation(user, sale.locationId);
      this.assertCashier(user, sale);
      if (sale.status !== 'HELD')
        throw new AppError(ErrorCode.INVALID_STATE, 'This sale is no longer open.');
      const input: SetLinesInput = {
        lines: sale.lines.map((l) => ({
          productId: l.productId,
          packId: l.packId ?? undefined,
          qty: l.qty.toString(),
          prescriptionLineId: l.prescriptionLineId ?? undefined,
          discount:
            l.discountKind && l.discountValue
              ? { kind: l.discountKind as 'AMOUNT' | 'PCT', value: l.discountValue.toString() }
              : undefined,
        })),
        billDiscount: (sale.billDiscount as SetLinesInput['billDiscount']) ?? undefined,
      };
      await this.writeLines(tx, sale, input);
      await this.approvals.cancelForEntity(tx, 'Sale', id);
    });
    return this.get(user, id);
  }

  private async writeLines(tx: Tx, sale: SaleFull, input: SetLinesInput): Promise<void> {
    // The same product and pack added twice is one line with the quantities added up.
    // A cart made from a prescription keeps each line linked to it, even when the till rebuilds the whole cart.
    const linked = new Map<string, string>();
    if (sale.prescriptionId) {
      const rx = await tx.prescriptionLine.findMany({
        where: { prescriptionId: sale.prescriptionId },
        select: { id: true, productId: true },
      });
      for (const r of rx) linked.set(r.productId, r.id);
    }
    const merged = new Map<string, LineSpec>();
    for (const l of input.lines.map((x) => ({
      ...x,
      prescriptionLineId: x.prescriptionLineId ?? linked.get(x.productId),
    }))) {
      const key = `${l.productId}|${l.packId ?? ''}`;
      const prev = merged.get(key);
      merged.set(
        key,
        prev ? { ...prev, qty: round3(dec(prev.qty).plus(l.qty)).toFixed(3) } : { ...l },
      );
    }
    const specs = [...merged.values()];
    if (specs.length > MAX_LINES) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        `A sale can have at most ${MAX_LINES} lines.`,
      );
    }

    if (specs.length === 0) {
      await tx.saleLine.deleteMany({ where: { saleId: sale.id } });
      await tx.sale.update({
        where: { id: sale.id },
        data: {
          subtotal: 0,
          discountTotal: 0,
          total: 0,
          billDiscount: Prisma.JsonNull,
          version: { increment: 1 },
        },
      });
      return;
    }

    const productIds = [...new Set(specs.map((s) => s.productId))];
    const products = await tx.product.findMany({
      where: { id: { in: productIds } },
      include: { packs: true },
    });
    const prices = await this.catalogue.currentPrices(productIds, new Date(), tx);
    const balances = await tx.stockBalance.findMany({
      where: { locationId: sale.locationId, productId: { in: productIds } },
      select: { productId: true, avgCost: true, qtyOnHand: true },
    });
    const avgCost = new Map(balances.map((b) => [b.productId, b.avgCost]));
    const onHand = new Map(balances.map((b) => [b.productId, b.qtyOnHand.toString()]));

    const resolved = specs.map((s) => {
      const product = products.find((p) => p.id === s.productId);
      if (!product || !product.isActive)
        throw new AppError(ErrorCode.NOT_FOUND, 'A product in the cart was not found.');
      if (!product.sellAtStore) {
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          `${product.name} is not sold at the stores.`,
        );
      }
      let pack = s.packId
        ? product.packs.find((p) => p.id === s.packId)
        : this.defaultPack(product.packs);
      if (s.packId && (!pack || !pack.isSellable || !pack.isActive)) {
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          `That pack of ${product.name} cannot be sold.`,
        );
      }
      const qty = dec(s.qty);
      if (!product.allowDecimalQty && !qty.isInteger()) {
        throw new AppError(ErrorCode.VALIDATION_FAILED, `${product.name} is sold in whole units.`);
      }
      let price = this.priceOf(prices, product.id, pack?.id ?? null);
      if (price === undefined && pack && !s.packId) {
        pack = undefined; // no price on the default pack: fall back to the base unit price
        price = this.priceOf(prices, product.id, null);
      }
      if (price === undefined) {
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          `${product.name} has no selling price yet.`,
        );
      }
      const qtyBase = round3(qty.times(pack ? pack.unitsPerPack.toString() : 1));
      return { s, product, pack, qty, qtyBase, price };
    });

    // The cart can never hold more than the store has: checked as each item goes in, not only at payment.
    // All packs of a product count together, in its base unit. Services carry no stock.
    const wanted = new Map<string, { name: string; uom: string; qty: Prisma.Decimal }>();
    for (const r of resolved) {
      if (r.product.type === 'SERVICE') continue;
      const prev = wanted.get(r.product.id);
      wanted.set(r.product.id, {
        name: r.product.name,
        uom: r.product.baseUom,
        qty: prev ? prev.qty.plus(r.qtyBase) : dec(r.qtyBase.toString()),
      });
    }
    for (const [productId, w] of wanted) {
      const available = dec(onHand.get(productId) ?? '0');
      if (w.qty.gt(available)) {
        throw new AppError(
          ErrorCode.INSUFFICIENT_STOCK,
          available.lte(0)
            ? `${w.name} is out of stock at this store.`
            : `Only ${stockWords(available, w.uom)} of ${w.name} left at this store.`,
          { productId, available: available.toFixed(3), requested: w.qty.toFixed(3) },
        );
      }
    }

    let priced;
    try {
      priced = computeCart(
        resolved.map((r) => ({
          qty: r.qty,
          unitPrice: r.price.toString(),
          discount: r.s.discount as DiscountInput | undefined,
        })),
        input.billDiscount as DiscountInput | undefined,
      );
    } catch (e) {
      if (e instanceof RangeError) throw new AppError(ErrorCode.VALIDATION_FAILED, e.message);
      throw e;
    }

    await tx.saleLine.deleteMany({ where: { saleId: sale.id } });
    await tx.saleLine.createMany({
      data: resolved.map((r, i) => {
        const p = priced.lines[i]!;
        const cost = avgCost.get(r.product.id);
        return {
          saleId: sale.id,
          lineNo: i + 1,
          productId: r.product.id,
          productName: r.product.name,
          packId: r.pack?.id ?? null,
          packName: r.pack?.name ?? null,
          qty: r.qty.toFixed(3),
          qtyBase: r.qtyBase.toFixed(3),
          unitPrice: r.price.toString(),
          discountKind: r.s.discount?.kind ?? null,
          discountValue: r.s.discount ? r.s.discount.value : null,
          discountAmount: p.discountAmount.toFixed(2),
          lineTotal: p.net.toFixed(2),
          prescriptionLineId: r.s.prescriptionLineId ?? null,
          belowCost:
            r.product.type !== 'SERVICE' &&
            Boolean(cost) &&
            isBelowCost({ lineNet: p.net, qtyBase: r.qtyBase, avgCost: cost!.toString() }),
        };
      }),
    });
    await tx.sale.update({
      where: { id: sale.id },
      data: {
        subtotal: priced.subtotal.toFixed(2),
        discountTotal: priced.discountTotal.toFixed(2),
        total: priced.total.toFixed(2),
        billDiscount: input.billDiscount
          ? (input.billDiscount as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        version: { increment: 1 },
      },
    });
  }

  // ------------------------------------------------------------------ reading

  /** What this cart still needs before it can be completed. Never reveals costs. */
  private async requirements(db: Db, sale: SaleFull) {
    const cashier = await db.user.findUnique({
      where: { id: sale.cashierId },
      select: { role: true, discountLimitPct: true },
    });
    const isManager = cashier ? MANAGERS.includes(cashier.role) : false;
    const limit =
      cashier?.discountLimitPct?.toString() ??
      String(await this.settings.get('sales.attendantDiscountLimitPct', undefined, db));
    const overLimit =
      !isManager &&
      sale.lines.length > 0 &&
      discountNeedsApproval({
        discountTotal: sale.discountTotal.toString(),
        subtotal: sale.subtotal.toString(),
        limitPct: limit,
      });
    const belowCost = !isManager && sale.lines.some((l) => l.belowCost);
    return {
      needsDiscountApproval: overLimit || belowCost,
      needsRestrictedApproval:
        // D44: store staff and managers sell restricted products without the Admin's confirmation.
        !confirmsRestrictedThemselves(cashier?.role) &&
        sale.lines.some((l) => l.product.isRestricted),
    };
  }

  private async approvalState(db: Db, sale: SaleFull) {
    const rows = await db.approvalRequest.findMany({
      where: { entityType: 'Sale', entityId: sale.id },
      orderBy: { createdAt: 'desc' },
    });
    const fp = this.fingerprintOf(sale);
    const latest = new Map<string, (typeof rows)[number]>();
    for (const r of rows) if (!latest.has(r.type)) latest.set(r.type, r);
    return [...latest.values()].map((r) => ({
      id: r.id,
      type: r.type,
      status: r.status,
      // An approval only counts for the cart it was given for.
      validForCart:
        r.status === 'APPROVED' && (r.payload as { fingerprint?: string })?.fingerprint === fp,
      amount: r.amount,
    }));
  }

  private async view(db: Db, sale: SaleFull) {
    const [requirements, approvals] = await Promise.all([
      this.requirements(db, sale),
      this.approvalState(db, sale),
    ]);
    let priceChanges: { lineNo: number; productName: string; was: string; now: string }[] = [];
    if (sale.status === 'HELD' && sale.lines.length > 0) {
      const prices = await this.catalogue.currentPrices(
        [...new Set(sale.lines.map((l) => l.productId))],
        new Date(),
        db,
      );
      priceChanges = sale.lines.flatMap((l) => {
        const now = this.priceOf(prices, l.productId, l.packId);
        return now !== undefined && !now.equals(l.unitPrice)
          ? [
              {
                lineNo: l.lineNo,
                productName: l.productName,
                was: l.unitPrice.toString(),
                now: now.toString(),
              },
            ]
          : [];
      });
    }
    const approved = (type: string) => approvals.some((a) => a.type === type && a.validForCart);

    // What has already come back on a completed sale.
    const returnedQty = new Map<string, string>();
    let returns: {
      id: string;
      number: string | null;
      status: string;
      refundAmount: Prisma.Decimal;
      refundMethod: string;
    }[] = [];
    if (sale.status === 'COMPLETED') {
      const sums = await db.saleReturnLine.groupBy({
        by: ['saleLineId'],
        where: { saleLineId: { in: sale.lines.map((l) => l.id) }, return: { status: 'COMPLETED' } },
        _sum: { qty: true },
      });
      for (const s of sums) returnedQty.set(s.saleLineId, (s._sum.qty ?? 0).toString());
      returns = await db.saleReturn.findMany({
        where: { saleId: sale.id },
        select: { id: true, number: true, status: true, refundAmount: true, refundMethod: true },
        orderBy: { createdAt: 'asc' },
      });
    }

    const lines = sale.lines.map(({ product: _product, belowCost, ...l }) => ({
      ...l,
      // Attendants see only that a manager must approve, never the cost behind it.
      needsManagerApproval: belowCost,
      returnedQty: returnedQty.get(l.id) ?? '0',
    }));
    return {
      ...sale,
      // How many cart lines came from the advisory slip (the till's "Advisory slip ADV-0918 added 2 items" banner).
      itemsFromSlip: sale.lines.filter((l) => l.prescriptionLineId !== null).length,
      lines,
      returns,
      requirements: {
        ...requirements,
        discountApproved: approved('DISCOUNT'),
        restrictedApproved: approved('RESTRICTED_PRODUCT'),
      },
      approvals,
      priceChanges,
    };
  }

  async get(user: AuthUser, id: string) {
    const sale = await this.prisma.sale.findUnique({ where: { id }, include: saleInclude });
    if (!sale) throw new AppError(ErrorCode.NOT_FOUND, 'Sale not found.');
    this.assertLocation(user, sale.locationId);
    return this.view(this.prisma, sale);
  }

  async held(user: AuthUser, locationId?: string) {
    const scope = locationScope(user);
    if (locationId) this.assertLocation(user, locationId);
    const rows = await this.prisma.sale.findMany({
      where: {
        status: 'HELD',
        ...(locationId ? { locationId } : scope ? { locationId: { in: scope } } : {}),
        // An attendant sees their own parked carts; managers see everyone's.
        ...(MANAGERS.includes(user.role) ? {} : { cashierId: user.id }),
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
      include: {
        customer: { select: { id: true, name: true } },
        _count: { select: { lines: true } },
      },
    });
    return { items: rows };
  }

  async list(
    user: AuthUser,
    q: {
      locationId?: string;
      from?: string;
      to?: string;
      cashierId?: string;
      customerId?: string;
      status?: string;
      page: number;
      pageSize: number;
    },
  ) {
    const scope = locationScope(user);
    if (q.locationId) this.assertLocation(user, q.locationId);
    const where: Prisma.SaleWhereInput = {
      ...(q.locationId ? { locationId: q.locationId } : scope ? { locationId: { in: scope } } : {}),
      ...(q.status ? { status: q.status as never } : {}),
      ...(q.cashierId ? { cashierId: q.cashierId } : {}),
      ...(q.customerId ? { customerId: q.customerId } : {}),
      ...(q.from || q.to
        ? {
            businessDate: {
              ...(q.from ? { gte: bdToDate(q.from) } : {}),
              ...(q.to ? { lte: bdToDate(q.to) } : {}),
            },
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.sale.count({ where }),
      this.prisma.sale.findMany({
        where,
        orderBy: [{ completedAt: 'desc' }, { createdAt: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { customer: { select: { id: true, name: true } } },
      }),
    ]);
    return { items: rows, page: q.page, pageSize: q.pageSize, total };
  }

  // ------------------------------------------------------------------ approvals

  /**
   * Asks a manager to approve what is in the cart now (docs/03 §3). An approval is tied to a fingerprint of the cart:
   * change anything afterwards and it no longer counts. With `approver` the manager types their PIN on the spot;
   * with `requestRemote` the request waits in the approvals inbox.
   */
  async requestApproval(
    user: AuthUser,
    id: string,
    input: {
      type: 'DISCOUNT' | 'RESTRICTED_PRODUCT' | 'CREDIT_EXCEPTION';
      approver?: { identifier: string; pin: string } | undefined;
      requestRemote?: boolean | undefined;
      note?: string | undefined;
      creditAmount?: string | undefined;
    },
  ) {
    const request = await this.prisma.$transaction(async (tx) => {
      const sale = await this.lockAndLoad(tx, id);
      this.assertLocation(user, sale.locationId);
      this.assertCashier(user, sale);
      if (sale.status !== 'HELD')
        throw new AppError(ErrorCode.INVALID_STATE, 'This sale is no longer open.');
      if (sale.lines.length === 0)
        throw new AppError(ErrorCode.INVALID_STATE, 'Add something to the cart first.');
      const needs = await this.requirements(tx, sale);
      const fingerprint = this.fingerprintOf(sale);

      let amount: string;
      let summary: string;
      let payload: Record<string, unknown> = {
        fingerprint,
        locationId: sale.locationId,
        note: input.note ?? null,
      };
      if (input.type === 'DISCOUNT') {
        if (!needs.needsDiscountApproval) {
          throw new AppError(
            ErrorCode.INVALID_STATE,
            'This sale does not need a discount approval.',
          );
        }
        amount = sale.discountTotal.toString();
        summary = `Discount of ₦${toMoneyString(amount)} on a ₦${toMoneyString(sale.subtotal.toString())} sale`;
      } else if (input.type === 'RESTRICTED_PRODUCT') {
        if (!needs.needsRestrictedApproval) {
          throw new AppError(ErrorCode.INVALID_STATE, 'This sale has no restricted products.');
        }
        amount = sale.total.toString();
        summary = `Sale containing restricted products (₦${toMoneyString(sale.total.toString())})`;
      } else {
        if (!sale.customerId) {
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'Choose the customer before asking for a credit exception.',
          );
        }
        if (!input.creditAmount) {
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'Say how much of the sale is going on credit.',
          );
        }
        const customer = await tx.customer.findUniqueOrThrow({ where: { id: sale.customerId } });
        const outstanding = await this.receivables.outstanding(customer.id, tx);
        const check = checkCredit({
          creditStatus: customer.creditStatus,
          creditLimit: customer.creditLimit.toString(),
          outstanding,
          creditPortion: input.creditAmount,
        });
        if (check.ok || check.reason !== 'OVER_LIMIT') {
          throw new AppError(
            ErrorCode.INVALID_STATE,
            check.ok
              ? 'This credit amount is within the limit.'
              : 'An exception only covers going over the limit, not unapproved or paused credit.',
          );
        }
        amount = check.amountOver.toFixed(2);
        payload = { ...payload, creditAmount: input.creditAmount, customerId: customer.id };
        summary = `${customer.name} is ₦${amount} over their credit limit on this sale`;
      }
      const req = await this.approvals.request(
        {
          type: input.type,
          entityType: 'Sale',
          entityId: id,
          amount,
          payload,
          summary,
          locationId: sale.locationId,
        },
        user,
        tx,
      );
      await this.audit.record(
        {
          action: 'SALE_APPROVAL_REQUESTED',
          entityType: 'Sale',
          entityId: id,
          after: { type: input.type, approvalId: req.id, amount },
          reason: input.note ?? null,
        },
        tx,
      );
      return { id: req.id, status: req.status };
    });

    // On-the-spot approval runs in its own transaction, after the request is safely stored. An Admin's own request is
    // already approved.
    if (input.approver && request.status === 'PENDING') {
      await this.approvals.decide(user, request.id, 'APPROVED', {
        ...(input.note ? { note: input.note } : {}),
        approver: input.approver,
      });
    }
    return this.get(user, id);
  }

  /** An APPROVED request of this type that was given for exactly this cart (and covers `minAmount`, when set). */
  private async approvedFor(
    tx: Tx,
    sale: SaleFull,
    type: 'DISCOUNT' | 'RESTRICTED_PRODUCT' | 'CREDIT_EXCEPTION',
    minAmount?: string,
  ) {
    const fp = this.fingerprintOf(sale);
    const rows = await tx.approvalRequest.findMany({
      where: { entityType: 'Sale', entityId: sale.id, type, status: 'APPROVED' },
      orderBy: { decidedAt: 'desc' },
    });
    return rows.find(
      (r) =>
        (r.payload as { fingerprint?: string })?.fingerprint === fp &&
        (minAmount === undefined || (r.amount !== null && r.amount.gte(minAmount))),
    );
  }

  // ------------------------------------------------------------------ void

  async void(user: AuthUser, id: string, reason: string) {
    await this.prisma.$transaction(async (tx) => {
      const sale = await this.lockAndLoad(tx, id);
      this.assertLocation(user, sale.locationId);
      this.assertCashier(user, sale);
      if (sale.status !== 'HELD') {
        throw new AppError(
          ErrorCode.INVALID_STATE,
          sale.status === 'COMPLETED'
            ? 'A completed sale cannot be voided. Use a return.'
            : 'This sale is already voided.',
        );
      }
      await tx.sale.update({
        where: { id },
        data: {
          status: 'VOIDED',
          voidedAt: new Date(),
          voidedById: user.id,
          voidReason: reason,
          version: { increment: 1 },
        },
      });
      await this.approvals.cancelForEntity(tx, 'Sale', id);
      await this.audit.record(
        {
          action: 'SALE_VOIDED',
          entityType: 'Sale',
          entityId: id,
          before: { status: 'HELD' },
          after: { status: 'VOIDED' },
          reason,
        },
        tx,
      );
    });
    return this.get(user, id);
  }

  // ------------------------------------------------------------------ complete

  /**
   * Completes a sale in one transaction (docs/modules/sales-pos §2). Safe to repeat: a sale that is already completed
   * is returned as it is, and the route's Idempotency-Key replays the stored response on a retry.
   */
  async complete(
    user: AuthUser,
    id: string,
    input: {
      payments: {
        method: 'CASH' | 'TRANSFER' | 'CARD' | 'CREDIT';
        amount: string;
        reference?: string | undefined;
      }[];
      emailReceipt?: boolean | undefined;
    },
    idempotencyKey?: string,
  ) {
    let justCompleted = false;
    await this.prisma
      .$transaction(
        async (tx) => {
          const sale = await this.lockAndLoad(tx, id);
          this.assertLocation(user, sale.locationId);
          this.assertCashier(user, sale);
          if (sale.status === 'COMPLETED') return; // a retry: nothing more to do
          if (sale.status === 'VOIDED')
            throw new AppError(ErrorCode.INVALID_STATE, 'This sale was voided.');

          const shift = await tx.shift.findUniqueOrThrow({ where: { id: sale.shiftId } });
          if (shift.status !== 'OPEN') {
            throw new AppError(ErrorCode.INVALID_STATE, 'The shift for this sale is closed.');
          }
          await this.closed.assertOpen(dateToBd(shift.businessDate), user, { what: 'Sale' }, tx);
          if (sale.lines.length === 0)
            throw new AppError(ErrorCode.VALIDATION_FAILED, 'The cart is empty.');
          if (sale.total.lte(0)) {
            throw new AppError(ErrorCode.VALIDATION_FAILED, 'A sale for zero cannot be completed.');
          }
          if (sale.prescriptionId) {
            // A prescription held for an Admin's confirmation, or cancelled, cannot be sold against (docs/05 §11.5).
            const rx = await tx.prescription.findUnique({
              where: { id: sale.prescriptionId },
              select: { status: true },
            });
            if (rx?.status === 'AWAITING_CONFIRMATION')
              throw new AppError(
                ErrorCode.APPROVAL_REQUIRED,
                'The Admin has to confirm the prescription before it can be sold.',
                { type: 'RESTRICTED_PRODUCT' },
              );
            if (rx?.status !== 'ISSUED')
              throw new AppError(
                ErrorCode.INVALID_STATE,
                'The prescription for this cart is not issued, so it cannot be sold against.',
              );
          }

          // 1. Prices must be the ones the customer was shown.
          const prices = await this.catalogue.currentPrices(
            [...new Set(sale.lines.map((l) => l.productId))],
            new Date(),
            tx,
          );
          const changes = sale.lines.flatMap((l) => {
            const now = this.priceOf(prices, l.productId, l.packId);
            return now !== undefined && !now.equals(l.unitPrice)
              ? [
                  {
                    lineNo: l.lineNo,
                    productName: l.productName,
                    was: l.unitPrice.toString(),
                    now: now.toString(),
                  },
                ]
              : [];
          });
          if (changes.length > 0) {
            throw new AppError(
              ErrorCode.INVALID_STATE,
              'Some prices changed since they were added. Reprice the cart and check the total.',
              {
                priceChanges: changes,
              },
            );
          }

          // 2. Approvals for what is in this exact cart. Cost is re-checked now, as the average may have moved.
          const balances = await tx.stockBalance.findMany({
            where: {
              locationId: sale.locationId,
              productId: { in: sale.lines.map((l) => l.productId) },
            },
            select: { productId: true, avgCost: true },
          });
          const cost = new Map(balances.map((b) => [b.productId, b.avgCost]));
          const belowCostNow = sale.lines.some(
            (l) =>
              l.product.type !== 'SERVICE' &&
              isBelowCost({
                lineNet: l.lineTotal,
                qtyBase: l.qtyBase,
                avgCost: (cost.get(l.productId) ?? ZERO).toString(),
              }),
          );
          const live = {
            ...sale,
            lines: sale.lines.map((l) => ({ ...l, belowCost: l.belowCost || belowCostNow })),
          } as SaleFull;
          const needs = await this.requirements(tx, belowCostNow ? live : sale);
          const approvalIds: { discount?: string } = {};
          if (needs.needsDiscountApproval) {
            const a = await this.approvedFor(tx, sale, 'DISCOUNT');
            if (!a) {
              throw new AppError(
                ErrorCode.APPROVAL_REQUIRED,
                'A manager must approve this discount before the sale can be completed.',
                {
                  type: 'DISCOUNT',
                },
              );
            }
            approvalIds.discount = a.id;
          }
          if (needs.needsRestrictedApproval) {
            const a = await this.approvedFor(tx, sale, 'RESTRICTED_PRODUCT');
            if (!a) {
              throw new AppError(
                ErrorCode.APPROVAL_REQUIRED,
                'The Admin must confirm the sale of restricted products.',
                {
                  type: 'RESTRICTED_PRODUCT',
                },
              );
            }
          }

          // 3. Payments.
          let split;
          try {
            split = splitPayments(sale.total.toString(), input.payments);
          } catch (e) {
            if (e instanceof RangeError) throw new AppError(ErrorCode.VALIDATION_FAILED, e.message);
            throw e;
          }

          // 4. Credit: approved customer, within what is available, or an approved one-off exception.
          let creditException:
            { approvalId: string; approvedById: string | null; amountOver: string } | undefined;
          if (split.creditAmount.gt(0)) {
            if (!sale.customerId) {
              throw new AppError(
                ErrorCode.VALIDATION_FAILED,
                'Choose the customer before selling on credit.',
              );
            }
            await tx.$queryRaw`SELECT "id" FROM "customers" WHERE "id" = ${sale.customerId} FOR UPDATE`;
            const customer = await tx.customer.findUniqueOrThrow({
              where: { id: sale.customerId },
            });
            const outstanding = await this.receivables.outstanding(customer.id, tx);
            const check = checkCredit({
              creditStatus: customer.creditStatus,
              creditLimit: customer.creditLimit.toString(),
              outstanding,
              creditPortion: split.creditAmount,
            });
            if (!check.ok) {
              const exception =
                check.reason === 'OVER_LIMIT'
                  ? await this.approvedFor(
                      tx,
                      sale,
                      'CREDIT_EXCEPTION',
                      check.amountOver.toFixed(2),
                    )
                  : undefined;
              if (!exception) {
                throw new AppError(
                  ErrorCode.CREDIT_LIMIT_EXCEEDED,
                  check.reason === 'PAUSED'
                    ? 'Credit is paused for this customer.'
                    : check.reason === 'NOT_APPROVED'
                      ? 'This customer is not approved for credit.'
                      : "This is more than the customer's available credit.",
                  {
                    reason: check.reason,
                    available: check.available.toFixed(2),
                    amountOver: check.amountOver.toFixed(2),
                  },
                );
              }
              creditException = {
                approvalId: exception.id,
                approvedById: exception.decidedById,
                amountOver: check.amountOver.toFixed(2),
              };
            }
          }

          // 5. Stock, first-expiry-first-out. Lines are taken in product order so two sales never wait on each other
          //    in opposite directions. A short line is noted and the rest are tried, so the cashier sees every shortage.
          const bd = dateToBd(shift.businessDate);
          const shortages: {
            productId: string;
            productName: string;
            required: string;
            available: string;
          }[] = [];
          const lineResults = new Map<
            string,
            { cost: Prisma.Decimal; unitCost: Prisma.Decimal; batches: Map<string, Prisma.Decimal> }
          >();
          const ordered = [...sale.lines].sort((a, b) =>
            a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : a.lineNo - b.lineNo,
          );
          let n = 0;
          for (const line of ordered) {
            if (line.product.type === 'SERVICE') continue;
            const sp = `sale_line_${(n += 1)}`;
            await tx.$executeRawUnsafe(`SAVEPOINT ${sp}`);
            try {
              const movements = await this.inventory.issue(tx, {
                type: 'SALE',
                productId: line.productId,
                locationId: sale.locationId,
                qty: line.qtyBase.toString(),
                refType: 'Sale',
                refId: sale.id,
                refLineId: line.id,
                createdById: user.id,
                businessDate: bdToDate(bd),
              });
              const batches = new Map<string, Prisma.Decimal>();
              let total = new Prisma.Decimal(0);
              for (const m of movements) {
                total = total.plus(m.qty.abs().times(m.unitCost));
                if (m.batchId)
                  batches.set(
                    m.batchId,
                    (batches.get(m.batchId) ?? new Prisma.Decimal(0)).plus(m.qty.abs()),
                  );
              }
              lineResults.set(line.id, {
                cost: total.toDecimalPlaces(2),
                unitCost: total.div(line.qtyBase).toDecimalPlaces(4),
                batches,
              });
              await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${sp}`);
            } catch (e) {
              await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${sp}`);
              if (e instanceof AppError && e.code === ErrorCode.INSUFFICIENT_STOCK) {
                const bal = await tx.stockBalance.findUnique({
                  where: {
                    productId_locationId: {
                      productId: line.productId,
                      locationId: sale.locationId,
                    },
                  },
                  select: { qtyOnHand: true },
                });
                shortages.push({
                  productId: line.productId,
                  productName: line.productName,
                  required: line.qtyBase.toString(),
                  available: (bal?.qtyOnHand ?? ZERO).toString(),
                });
                await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${sp}`);
                continue;
              }
              throw e;
            }
          }
          if (shortages.length > 0) {
            throw new AppError(
              ErrorCode.INSUFFICIENT_STOCK,
              `Not enough stock for: ${shortages.map((s) => s.productName).join(', ')}.`,
              { items: shortages },
            );
          }

          // 6. Snapshot cost on the lines and link the batches.
          for (const line of sale.lines) {
            const r = lineResults.get(line.id);
            if (!r) continue;
            await tx.saleLine.update({
              where: { id: line.id },
              data: {
                unitCost: r.unitCost.toString(),
                lineCost: r.cost.toString(),
                discountApprovalId: approvalIds.discount ?? null,
              },
            });
            for (const [batchId, qtyBase] of r.batches) {
              await tx.saleLineBatch.create({
                data: { saleLineId: line.id, batchId, qtyBase: qtyBase.toString() },
              });
            }
          }

          // 7. Number, payments, credit invoice, status.
          const location = await tx.location.findUniqueOrThrow({ where: { id: sale.locationId } });
          const number = await this.sequences.next(tx, `receipt.${location.code}`);
          await tx.salePayment.createMany({
            data: split.rows.map((r) => ({
              saleId: sale.id,
              method: r.method,
              amount: r.amount,
              reference: r.reference ?? null,
            })),
          });
          if (split.creditAmount.gt(0)) {
            await this.receivables.issueInvoice(tx, {
              source: 'STORE_CREDIT_SALE',
              customerId: sale.customerId!,
              unitId: location.unitId,
              locationId: sale.locationId,
              saleId: sale.id,
              amount: split.creditAmount.toFixed(2),
              issueDate: bd,
              createdById: user.id,
            });
          }
          if (creditException) {
            await tx.creditException.create({
              data: {
                customerId: sale.customerId!,
                saleId: sale.id,
                amountOverLimit: creditException.amountOver,
                approvalRequestId: creditException.approvalId,
                approvedById: creditException.approvedById,
              },
            });
          }
          const done = await tx.sale.update({
            where: { id: sale.id },
            data: {
              status: 'COMPLETED',
              number,
              completedAt: new Date(),
              businessDate: bdToDate(bd),
              paidNow: split.paidNow.toFixed(2),
              creditAmount: split.creditAmount.toFixed(2),
              changeGiven: split.change.toFixed(2),
              idempotencyKey: idempotencyKey ?? null,
              version: { increment: 1 },
            },
          });
          await this.audit.record(
            {
              action: 'SALE_COMPLETED',
              entityType: 'Sale',
              entityId: sale.id,
              before: { status: 'HELD' },
              after: {
                number: done.number,
                total: done.total,
                discountTotal: done.discountTotal,
                paidNow: done.paidNow,
                creditAmount: done.creditAmount,
                customerId: done.customerId,
                payments: split.rows,
                creditException: creditException ?? null,
              },
            },
            tx,
          );
          justCompleted = true;
        },
        // A sale touches many rows under locks; give it room on a busy machine.
        { maxWait: 15_000, timeout: 60_000 },
      )
      .catch((e: unknown) => {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
          throw new AppError(
            ErrorCode.DUPLICATE,
            'That Idempotency-Key was already used for a different sale.',
          );
        }
        throw e;
      });
    // Only the request that actually completed the sale sends anything; a retry of a finished sale sends nothing again.
    // The customer has already paid, so whatever goes wrong here is logged inside and never reaches the cashier.
    if (justCompleted) {
      await this.messages.afterSaleCompleted(id, { emailReceipt: input.emailReceipt });
    }
    return this.get(user, id);
  }
}
