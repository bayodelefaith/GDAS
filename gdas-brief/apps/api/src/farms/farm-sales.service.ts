import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  type CreateFarmSaleInput,
  type PriceFarmSaleInput,
  businessDate,
  dec,
  farmSaleTotals,
  round2,
  toMoneyString,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ReceivablesService } from '../receivables/receivables.service';
import { SequencesService } from '../settings/sequences.service';
import { assertFarmAccess, requireOverseer } from './farm-access';
import { ClosedPeriodService } from '../finance/closed-period.service';

type Db = Prisma.TransactionClient | PrismaService;

const INCLUDE = {
  farm: { select: { id: true, name: true, locationId: true } },
  customer: { select: { id: true, name: true } },
} satisfies Prisma.FarmSaleInclude;
type Row = Prisma.FarmSaleGetPayload<{ include: typeof INCLUDE }>;
type InvoiceBrief = {
  number: string;
  status: string;
  amount: Prisma.Decimal;
  amountPaid: Prisma.Decimal;
};

export interface SaleDetails {
  farmId: string;
  harvestId?: string | null;
  date: string;
  cropId?: string | null;
  productId?: string | null;
  qtySold: string;
  customerId?: string | undefined;
  buyerName?: string | undefined;
  marketDestination?: string | undefined;
  agentName?: string | undefined;
}

/**
 * Produce sold at the farm or in a market (docs/modules/farms.md §2). The farm manager records the event with no price; the
 * Admin or Operations Manager prices it, and the total and what is left after the agent and transport are worked out. A sale
 * made by allocating a harvest as a direct sale is created there, and cannot be cancelled on its own.
 */
@Injectable()
export class FarmSalesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: SequencesService,
    private readonly closed: ClosedPeriodService,
    private readonly receivables: ReceivablesService,
  ) {}

  /** The invoices raised for these sales (docs/13 #6): number, status and what is still owed. */
  private async invoicesFor(ids: string[], db: Db = this.prisma) {
    const rows = ids.length
      ? await db.invoice.findMany({
          where: { farmSaleId: { in: ids } },
          select: { farmSaleId: true, number: true, status: true, amount: true, amountPaid: true },
        })
      : [];
    return new Map(rows.map((i) => [i.farmSaleId!, i]));
  }

  private view(s: Row, invoices?: Map<string, InvoiceBrief>) {
    const { farm, customer, date, pricedAt, ...rest } = s;
    const inv = invoices?.get(s.id);
    return {
      ...rest,
      invoiceNumber: inv?.number ?? null,
      invoiceStatus: inv?.status ?? null,
      invoiceBalance: inv
        ? toMoneyString(dec(inv.amount.toString()).minus(inv.amountPaid.toString()))
        : null,
      date: dateToBd(date),
      pricedAt: pricedAt ? pricedAt.toISOString() : null,
      farmName: farm.name,
      customerName: customer?.name ?? null,
      /** Made by sharing out a harvest, so it stands or falls with that allocation. */
      fromHarvest: s.harvestId !== null,
    };
  }

  private async load(id: string, user: AuthUser, db: Db = this.prisma): Promise<Row> {
    const s = await db.farmSale.findUnique({ where: { id }, include: INCLUDE });
    if (!s) throw new AppError(ErrorCode.NOT_FOUND, 'Farm sale not found.');
    assertFarmAccess(user, s.farm);
    return s;
  }

  async list(
    q: {
      farmId?: string | undefined;
      harvestId?: string | undefined;
      status?: 'RECORDED' | 'PRICED' | 'CANCELLED' | undefined;
      from?: string | undefined;
      to?: string | undefined;
      page: number;
      pageSize: number;
    },
    user: AuthUser,
  ) {
    const scope = locationScope(user);
    const date: Prisma.DateTimeFilter = {};
    if (q.from) date.gte = bdToDate(q.from);
    if (q.to) date.lte = bdToDate(q.to);
    const where: Prisma.FarmSaleWhereInput = {
      ...(scope ? { farm: { locationId: { in: scope } } } : {}),
      ...(q.farmId ? { farmId: q.farmId } : {}),
      ...(q.harvestId ? { harvestId: q.harvestId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(Object.keys(date).length ? { date } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.farmSale.count({ where }),
      this.prisma.farmSale.findMany({
        where,
        include: INCLUDE,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    const invoices = await this.invoicesFor(rows.map((r) => r.id));
    return {
      items: rows.map((r) => this.view(r, invoices)),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  async get(id: string, user: AuthUser) {
    return this.view(await this.load(id, user), await this.invoicesFor([id]));
  }

  /** Writes the sale inside the caller's transaction. Used by a farm manager's record and by a direct-sale allocation. */
  async record(tx: Prisma.TransactionClient, d: SaleDetails, user: AuthUser): Promise<Row> {
    if (d.date > businessDate())
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'A sale cannot be dated in the future.');
    await this.closed.assertOpen(d.date, user, { what: 'Farm sale' }, tx);
    if (d.customerId) {
      const c = await tx.customer.findUnique({ where: { id: d.customerId } });
      if (!c?.isActive) throw new AppError(ErrorCode.NOT_FOUND, 'Customer not found.');
    }
    if (d.cropId && !(await tx.crop.findUnique({ where: { id: d.cropId } })))
      throw new AppError(ErrorCode.NOT_FOUND, 'Crop not found.');
    if (d.productId) {
      const p = await tx.product.findUnique({ where: { id: d.productId } });
      if (!p?.isActive) throw new AppError(ErrorCode.NOT_FOUND, 'Product not found.');
    }
    return tx.farmSale.create({
      data: {
        number: await this.sequences.next(tx, 'farmSale'),
        farmId: d.farmId,
        harvestId: d.harvestId ?? null,
        date: bdToDate(d.date),
        cropId: d.cropId ?? null,
        productId: d.productId ?? null,
        qtySold: d.qtySold,
        customerId: d.customerId ?? null,
        buyerName: d.buyerName ?? null,
        marketDestination: d.marketDestination ?? null,
        agentName: d.agentName ?? null,
        recordedById: user.id,
      },
      include: INCLUDE,
    });
  }

  /**
   * A sale not tied to a harvest (docs/13 #7): nothing checks it against what was produced, so only the Admin or
   * Operations Manager may record one, and they must say why. A sale from a harvest goes through the harvest's
   * share-out instead (the controller sends it there).
   */
  async create(input: CreateFarmSaleInput, user: AuthUser) {
    const farm = await this.prisma.farm.findUnique({ where: { id: input.farmId } });
    if (!farm?.isActive) throw new AppError(ErrorCode.NOT_FOUND, 'Farm not found.');
    assertFarmAccess(user, farm);
    if (user.role !== 'ADMIN' && user.role !== 'OPS_MANAGER')
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'Choose the harvest this produce came from, so the sale is checked against what is left.',
      );
    if (!input.reason || input.reason.trim().length < 5)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'Say why this sale is not from a recorded harvest.',
      );
    return this.prisma.$transaction(async (tx) => {
      const row = await this.record(tx, { ...input, qtySold: input.qtySold }, user);
      const view = this.view(row);
      await this.audit.record(
        {
          action: 'FARM_SALE_RECORDED',
          entityType: 'FarmSale',
          entityId: row.id,
          after: { ...view, withoutHarvest: true },
          reason: input.reason,
        },
        tx,
      );
      return view;
    });
  }

  /** The Admin or Operations Manager sets the price. Pricing again corrects it, until an invoice has been raised. */
  async price(id: string, input: PriceFarmSaleInput, user: AuthUser) {
    requireOverseer(user, 'price a farm sale');
    const before = await this.load(id, user);
    if (before.status === 'CANCELLED')
      throw new AppError(ErrorCode.INVALID_STATE, 'This sale was cancelled.');
    if (before.invoiceId)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'An invoice was raised for this sale, so its price cannot change.',
      );
    const totals = farmSaleTotals(
      before.qtySold.toString(),
      input.unitPrice,
      input.agentFee ?? 0,
      input.logisticsCost ?? 0,
    );
    // What the buyer paid at the sale; the rest is owed on an invoice (docs/13 #6).
    const total = dec(totals.total);
    const paid = round2(dec(input.amountPaid ?? totals.total));
    if (paid.gt(total))
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'The amount paid cannot be more than the total of the sale.',
      );
    const credit = total.minus(paid);
    return this.prisma.$transaction(async (tx) => {
      if (credit.gt(0)) {
        if (!before.customerId)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'Selling on credit needs a registered customer. Record the full payment, or record the sale against a customer.',
          );
        const c = await tx.customer.findUniqueOrThrow({ where: { id: before.customerId } });
        if (c.creditStatus !== 'APPROVED')
          throw new AppError(
            ErrorCode.FORBIDDEN,
            `${c.name} is not approved for credit. Record the full payment, or ask the Admin to approve credit.`,
          );
        const owing = await this.receivables.outstanding(c.id, tx);
        if (owing.plus(credit).gt(dec(c.creditLimit.toString())))
          throw new AppError(
            ErrorCode.CREDIT_LIMIT_EXCEEDED,
            `That would take ${c.name} over their credit limit.`,
          );
      }
      await this.closed.assertOpen(dateToBd(before.date), user, { what: 'Farm sale price' }, tx);
      const claimed = await tx.farmSale.updateMany({
        where: { id, status: before.status, invoiceId: null },
        data: {
          status: 'PRICED',
          unitPrice: input.unitPrice,
          total: totals.total,
          agentFee: input.agentFee ?? null,
          logisticsCost: input.logisticsCost ?? null,
          net: totals.net,
          amountPaid: toMoneyString(paid),
          paymentMethod: paid.gt(0) ? (input.paymentMethod ?? null) : null,
          pricedById: user.id,
          pricedAt: new Date(),
        },
      });
      if (claimed.count === 0)
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'This sale was just changed. Reload it and try again.',
        );
      if (credit.gt(0)) {
        const farm = await tx.farm.findUniqueOrThrow({ where: { id: before.farmId } });
        const inv = await this.receivables.issueInvoice(tx, {
          source: 'FARM_SALE',
          customerId: before.customerId!,
          unitId: farm.unitId,
          locationId: farm.locationId,
          farmSaleId: id,
          amount: toMoneyString(credit),
          issueDate: dateToBd(before.date),
          createdById: user.id,
        });
        await tx.farmSale.update({ where: { id }, data: { invoiceId: inv.id } });
      }
      const row = await tx.farmSale.findUniqueOrThrow({ where: { id }, include: INCLUDE });
      await this.audit.record(
        {
          action: 'FARM_SALE_PRICED',
          entityType: 'FarmSale',
          entityId: id,
          before: this.view(before),
          after: this.view(row),
        },
        tx,
      );
      return this.view(row, await this.invoicesFor([id], tx));
    });
  }

  async cancel(id: string, reason: string, user: AuthUser) {
    const before = await this.load(id, user);
    if (before.status === 'CANCELLED')
      throw new AppError(ErrorCode.INVALID_STATE, 'This sale is already cancelled.');
    if (before.harvestId)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'This sale came from sharing out a harvest, so it cannot be cancelled on its own.',
      );
    if (before.status === 'PRICED') requireOverseer(user, 'cancel a sale that has been priced');
    if (before.invoiceId)
      throw new AppError(ErrorCode.INVALID_STATE, 'An invoice was raised for this sale.');
    return this.prisma.$transaction(async (tx) => {
      await this.closed.assertOpen(dateToBd(before.date), user, { what: 'Farm sale cancel' }, tx);
      const claimed = await tx.farmSale.updateMany({
        where: { id, status: before.status },
        data: { status: 'CANCELLED' },
      });
      if (claimed.count === 0)
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'This sale was just changed. Reload it and try again.',
        );
      await this.audit.record(
        {
          action: 'FARM_SALE_CANCELLED',
          entityType: 'FarmSale',
          entityId: id,
          before: { status: before.status },
          after: { status: 'CANCELLED' },
          reason,
        },
        tx,
      );
      return this.view(await this.load(id, user, tx));
    });
  }
}
