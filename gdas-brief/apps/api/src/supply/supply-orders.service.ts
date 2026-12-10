import { Injectable } from '@nestjs/common';
import {
  type AddSourcingInput,
  type CreateSupplyOrderInput,
  ErrorCode,
  Role,
  type UpdateSupplyOrderInput,
  addBusinessDays,
  businessDate,
  checkCredit,
  dec,
  goodKg,
  isFullySourced,
  round2,
  round3,
  startOfBusinessWeek,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { CatalogueService } from '../catalogue/catalogue.service';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ReceivablesService } from '../receivables/receivables.service';
import { SequencesService } from '../settings/sequences.service';
import { orderResult } from './supply-result';

type Db = Prisma.TransactionClient | PrismaService;

const INCLUDE = {
  customer: { select: { id: true, name: true, creditStatus: true, creditLimit: true } },
  trips: {
    include: {
      trip: { select: { id: true, number: true, tripDate: true, vehicle: true, driverName: true } },
    },
  },
  waste: { orderBy: { at: 'asc' } },
  acceptance: true,
  lines: {
    orderBy: { createdAt: 'asc' },
    include: {
      product: { select: { id: true, name: true } },
      sourcings: {
        orderBy: { collectedAt: 'asc' },
        include: { source: { select: { id: true, name: true, type: true } } },
      },
    },
  },
} satisfies Prisma.SupplyOrderInclude;
type Full = Prisma.SupplyOrderGetPayload<{ include: typeof INCLUDE }>;

const isOverseer = (u: Pick<AuthUser, 'role'>) =>
  u.role === Role.ADMIN || u.role === Role.OPS_MANAGER;
const requireOverseer = (u: Pick<AuthUser, 'role'>, what: string) => {
  if (!isOverseer(u))
    throw new AppError(ErrorCode.FORBIDDEN, `Only the Admin or Operations Manager can ${what}.`);
};

/**
 * Supply orders and sourcing (docs/modules/supply.md §2, docs/05 §14). The supply officer creates orders, records what was
 * collected from which source, and sees kilograms only. The Admin and Operations Manager enter every price. Produce a farm set
 * aside for supply is taken from its allocation and costed at the farm's production cost.
 */
@Injectable()
export class SupplyOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: SequencesService,
    private readonly catalogue: CatalogueService,
    private readonly receivables: ReceivablesService,
  ) {}

  // ------------------------------------------------------------------------------------------------ views

  private goodOf(s: { qtyCollectedKg: Prisma.Decimal; wasteAtPickupKg: Prisma.Decimal }) {
    return goodKg(s.qtyCollectedKg.toString(), s.wasteAtPickupKg.toString());
  }

  private view(o: Full) {
    const { customer, lines, orderDate, requiredDate, trips, acceptance, ...rest } = o;
    const purchaseCost = lines
      .flatMap((l) => l.sourcings)
      .reduce((a, s) => a.plus(s.totalPurchaseCost ?? 0), dec(0));
    return {
      ...rest,
      orderDate: dateToBd(orderDate),
      requiredDate: requiredDate ? dateToBd(requiredDate) : null,
      customerName: customer?.name ?? null,
      lines: lines.map((l) => {
        const { product, sourcings, ...r } = l;
        return {
          ...r,
          productName: product.name,
          sourcings: sourcings.map((s) => {
            const { source, collectedAt, ...x } = s;
            return {
              ...x,
              collectedAt: dateToBd(collectedAt),
              sourceName: source.name,
              sourceType: source.type,
              goodKg: this.goodOf(s),
            };
          }),
        };
      }),
      trips: trips.map(({ trip, ...t }) => ({
        ...t,
        tripNumber: trip.number,
        tripDate: dateToBd(trip.tripDate),
        vehicle: trip.vehicle,
        driverName: trip.driverName,
      })),
      acceptance: acceptance
        ? { ...acceptance, deliveredAt: acceptance.deliveredAt.toISOString() }
        : null,
      /** Money: removed for everyone but the Admin and Operations Manager. */
      purchaseCost: purchaseCost.toFixed(2),
      result: orderResult({ ...o, lines, trips }),
    };
  }

  private async load(id: string, db: Db = this.prisma): Promise<Full> {
    const o = await db.supplyOrder.findUnique({ where: { id }, include: INCLUDE });
    if (!o) throw new AppError(ErrorCode.NOT_FOUND, 'Supply order not found.');
    return o;
  }

  async list(q: {
    status?: string | undefined;
    customerId?: string | undefined;
    destinationType?: 'EXTERNAL_BUYER' | 'OWN_STORE' | undefined;
    from?: string | undefined;
    to?: string | undefined;
    page: number;
    pageSize: number;
  }) {
    const date: Prisma.DateTimeFilter = {};
    if (q.from) date.gte = bdToDate(q.from);
    if (q.to) date.lte = bdToDate(q.to);
    const where: Prisma.SupplyOrderWhereInput = {
      ...(q.status ? { status: q.status as Full['status'] } : {}),
      ...(q.customerId ? { customerId: q.customerId } : {}),
      ...(q.destinationType ? { destinationType: q.destinationType } : {}),
      ...(Object.keys(date).length ? { orderDate: date } : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.supplyOrder.count({ where }),
      this.prisma.supplyOrder.findMany({
        where,
        include: INCLUDE,
        orderBy: [{ orderDate: 'desc' }, { createdAt: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return { items: rows.map((r) => this.view(r)), page: q.page, pageSize: q.pageSize, total };
  }

  async get(id: string) {
    return this.view(await this.load(id));
  }

  /**
   * The four figures above the supply board (templates/supply.html), quantities only: orders due today or tomorrow (to
   * our stores and to buyers), produce accepted this business week, the produce still to find for open orders (with
   * the line that is short soonest), and waste this week against last week as a share of what was collected.
   */
  async summary() {
    const today = businessDate();
    const tomorrow = addBusinessDays(today, 1);
    const week = startOfBusinessWeek(today);
    const lastWeek = addBusinessDays(week, -7);
    const between = (from: string, days: number) => ({
      gte: bdToDate(from),
      lt: bdToDate(addBusinessDays(from, days)),
    });
    const open = { status: { in: ['ORDERED', 'SOURCED', 'DISPATCHED'] as Full['status'][] } };
    const wasteShare = async (from: string) => {
      const [collected, later] = await Promise.all([
        this.prisma.supplySourcing.aggregate({
          where: {
            collectedAt: between(from, 7),
            line: { supplyOrder: { status: { not: 'CANCELLED' } } },
          },
          _sum: { qtyCollectedKg: true, wasteAtPickupKg: true },
        }),
        this.prisma.supplyWaste.aggregate({
          where: { at: between(from, 7) },
          _sum: { qtyKg: true },
        }),
      ]);
      const got = dec(String(collected._sum.qtyCollectedKg ?? 0));
      if (got.isZero()) return null;
      const lost = dec(String(collected._sum.wasteAtPickupKg ?? 0)).plus(
        String(later._sum.qtyKg ?? 0),
      );
      return lost.div(got).times(100).toDecimalPlaces(1).toFixed(1);
    };
    const [due, delivered, unsourced, wasteNow, wasteBefore] = await Promise.all([
      this.prisma.supplyOrder.groupBy({
        by: ['destinationType'],
        where: { ...open, requiredDate: { gte: bdToDate(today), lte: bdToDate(tomorrow) } },
        _count: { _all: true },
      }),
      this.prisma.supplyOrderLine.findMany({
        where: { supplyOrder: { acceptance: { is: { deliveredAt: between(week, 7) } } } },
        select: { supplyOrderId: true, qtyAcceptedKg: true },
      }),
      this.prisma.supplyOrderLine.findMany({
        where: { supplyOrder: { status: 'ORDERED' } },
        select: {
          qtyRequestedKg: true,
          qtySourcedKg: true,
          product: { select: { name: true } },
          supplyOrder: { select: { requiredDate: true } },
        },
      }),
      wasteShare(week),
      wasteShare(lastWeek),
    ]);
    const dueTo = (t: string) => due.find((d) => d.destinationType === t)?._count._all ?? 0;
    const short = unsourced
      .map((l) => ({
        kg: dec(l.qtyRequestedKg.toString()).minus(l.qtySourcedKg.toString()),
        product: l.product.name,
        requiredDate: l.supplyOrder.requiredDate ? dateToBd(l.supplyOrder.requiredDate) : null,
      }))
      .filter((l) => l.kg.gt(0))
      .sort((a, b) => (a.requiredDate ?? '9999').localeCompare(b.requiredDate ?? '9999'));
    return {
      dueSoon: {
        count: dueTo('OWN_STORE') + dueTo('EXTERNAL_BUYER'),
        toOwnStores: dueTo('OWN_STORE'),
        toBuyers: dueTo('EXTERNAL_BUYER'),
      },
      deliveredThisWeek: {
        kg: round3(
          delivered.reduce((s, l) => s.plus(l.qtyAcceptedKg?.toString() ?? 0), dec(0)),
        ).toString(),
        orders: new Set(delivered.map((l) => l.supplyOrderId)).size,
      },
      sourcingGap: {
        kg: round3(short.reduce((s, l) => s.plus(l.kg), dec(0))).toString(),
        first: short[0]
          ? {
              product: short[0].product,
              kg: round3(short[0].kg).toString(),
              requiredDate: short[0].requiredDate,
            }
          : null,
      },
      waste: { pct: wasteNow, lastWeekPct: wasteBefore },
    };
  }

  /** What farms have set aside for supply and nobody has taken yet: quantities only. */
  async availableFromFarms() {
    const rows = await this.prisma.harvestAllocation.findMany({
      where: { destination: 'SUPPLY', supplySourcingId: null },
      orderBy: { createdAt: 'asc' },
    });
    if (rows.length === 0) return { items: [] };
    const harvests = await this.prisma.harvest.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.harvestId))] } },
      include: {
        cropCycle: {
          select: { crop: { select: { name: true } }, farm: { select: { name: true } } },
        },
      },
    });
    return {
      items: rows.map((a) => {
        const h = harvests.find((x) => x.id === a.harvestId)!;
        return {
          allocationId: a.id,
          harvestId: a.harvestId,
          harvestNumber: h.number,
          harvestDate: dateToBd(h.date),
          farmName: h.cropCycle.farm.name,
          cropName: h.cropCycle.crop.name,
          qtyKg: a.qty.toString(),
        };
      }),
    };
  }

  // ------------------------------------------------------------------------------------------------ orders

  /**
   * Can this buyer be supplied on credit for about this much? The estimate uses the last price per kilogram charged to the
   * buyer for that produce, otherwise the produce's current store price. Only the Admin and Operations Manager are shown the
   * figures; the supply officer is told "credit OK" or "credit hold".
   */
  private async creditEstimate(
    customerId: string,
    lines: { productId: string; qtyRequestedKg: string }[],
    db: Db,
  ) {
    const customer = await db.customer.findUniqueOrThrow({ where: { id: customerId } });
    const productIds = lines.map((l) => l.productId);
    const prior = await db.supplyOrderLine.findMany({
      where: {
        productId: { in: productIds },
        pricePerKg: { not: null },
        supplyOrder: { customerId },
      },
      orderBy: { createdAt: 'desc' },
      select: { productId: true, pricePerKg: true },
    });
    const store = await this.catalogue.currentPrices(productIds, new Date(), db);
    let estimate = dec(0);
    for (const l of lines) {
      const last = prior.find((p) => p.productId === l.productId)?.pricePerKg;
      const perUnit = store.get(l.productId)?.get(null)?.sellingPrice;
      const price = last ?? perUnit ?? dec(0);
      estimate = estimate.plus(round3(l.qtyRequestedKg).times(price.toString()));
    }
    const outstanding = await this.receivables.outstanding(customerId, db);
    const check = checkCredit({
      creditStatus: customer.creditStatus,
      creditLimit: customer.creditLimit.toString(),
      outstanding,
      // A buyer with no credit pays cash: nothing to check against a limit.
      creditPortion: customer.creditStatus === 'CASH_ONLY' ? 0 : round2(estimate),
    });
    // A paused buyer is on hold even for a small order.
    const held = customer.creditStatus === 'PAUSED' ? true : !check.ok;
    return { held, estimate: round2(estimate).toFixed(2), creditStatus: customer.creditStatus };
  }

  async create(input: CreateSupplyOrderInput, user: AuthUser) {
    if (input.overrideCreditHold) requireOverseer(user, 'override a credit hold');
    if (input.requiredDate && input.requiredDate < businessDate())
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'The required date cannot be in the past.');

    const products = await this.prisma.product.findMany({
      where: { id: { in: input.lines.map((l) => l.productId) } },
    });
    for (const l of input.lines) {
      const p = products.find((x) => x.id === l.productId);
      if (!p?.isActive || p.type !== 'PRODUCE')
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'Only produce can be put on a supply order.',
        );
    }
    if (input.destinationType === 'EXTERNAL_BUYER') {
      const c = await this.prisma.customer.findUnique({ where: { id: input.customerId! } });
      if (!c?.isActive || !c.isSupplyBuyer)
        throw new AppError(
          ErrorCode.NOT_FOUND,
          'Buyer not found. Mark the customer as a supply buyer first.',
        );
    } else {
      const loc = await this.prisma.location.findUnique({
        where: { id: input.destinationLocationId! },
      });
      if (!loc?.isActive || loc.type !== 'STORE')
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Choose one of the stores.');
    }

    return this.prisma.$transaction(async (tx) => {
      let credit: Awaited<ReturnType<SupplyOrdersService['creditEstimate']>> | null = null;
      if (input.destinationType === 'EXTERNAL_BUYER') {
        await tx.$queryRaw`SELECT "id" FROM "customers" WHERE "id" = ${input.customerId} FOR UPDATE`;
        credit = await this.creditEstimate(input.customerId!, input.lines, tx);
        if (credit.held && !input.overrideCreditHold)
          throw new AppError(
            ErrorCode.INVALID_STATE,
            isOverseer(user)
              ? `Credit hold: about ₦${credit.estimate} would take this buyer over their credit limit (or their credit is paused). Create it again with the hold overridden if you are sure.`
              : 'Credit hold. Ask the Admin before taking this order.',
            { creditHold: true },
          );
      }
      const row = await tx.supplyOrder.create({
        data: {
          number: await this.sequences.next(tx, 'supplyOrder'),
          destinationType: input.destinationType,
          customerId: input.customerId ?? null,
          destinationLocationId: input.destinationLocationId ?? null,
          orderDate: bdToDate(businessDate()),
          requiredDate: input.requiredDate ? bdToDate(input.requiredDate) : null,
          deliveryAddress: input.deliveryAddress ?? null,
          instructions: input.instructions ?? null,
          createdById: user.id,
          lines: {
            create: input.lines.map((l) => ({
              productId: l.productId,
              qtyRequestedKg: l.qtyRequestedKg,
            })),
          },
        },
        include: INCLUDE,
      });
      await this.audit.record(
        {
          action: 'SUPPLY_ORDER_CREATED',
          entityType: 'SupplyOrder',
          entityId: row.id,
          after: {
            number: row.number,
            destinationType: row.destinationType,
            lines: input.lines.length,
            creditHoldOverridden: Boolean(credit?.held && input.overrideCreditHold),
          },
          ...(credit?.held && input.overrideCreditHold ? { reason: 'Credit hold overridden' } : {}),
        },
        tx,
      );
      return { ...this.view(row), creditCheck: credit ? (credit.held ? 'HOLD' : 'OK') : null };
    });
  }

  async update(id: string, input: UpdateSupplyOrderInput) {
    const before = await this.load(id);
    if (before.status !== 'ORDERED' && before.status !== 'SOURCED')
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'An order that has been dispatched or finished cannot be changed.',
      );
    if (before.version !== input.version)
      throw new AppError(
        ErrorCode.VERSION_CONFLICT,
        'Someone else changed this order. Reload it and try again.',
        { currentVersion: before.version },
      );
    if (input.requiredDate && input.requiredDate < businessDate())
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'The required date cannot be in the past.');
    if (input.lines && before.lines.some((l) => l.sourcings.length))
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'Produce has already been collected for this order. Remove the collections before changing what was asked for.',
      );
    if (input.lines) {
      const products = await this.prisma.product.findMany({
        where: { id: { in: input.lines.map((l) => l.productId) } },
      });
      for (const l of input.lines) {
        const p = products.find((x) => x.id === l.productId);
        if (!p?.isActive || p.type !== 'PRODUCE')
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'Only produce can be put on a supply order.',
          );
      }
      if (new Set(input.lines.map((l) => l.productId)).size !== input.lines.length)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'Each produce item can be on the order only once.',
        );
    }
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.supplyOrder.updateMany({
        where: { id, version: before.version, status: before.status },
        data: {
          version: { increment: 1 },
          ...(input.requiredDate !== undefined
            ? { requiredDate: input.requiredDate ? bdToDate(input.requiredDate) : null }
            : {}),
          ...(input.deliveryAddress !== undefined
            ? { deliveryAddress: input.deliveryAddress }
            : {}),
          ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
          ...(input.lines ? { status: 'ORDERED' } : {}),
        },
      });
      if (claimed.count === 0)
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Someone else changed this order. Reload it and try again.',
        );
      if (input.lines) {
        await tx.supplyOrderLine.deleteMany({ where: { supplyOrderId: id } });
        await tx.supplyOrderLine.createMany({
          data: input.lines.map((l) => ({
            supplyOrderId: id,
            productId: l.productId,
            qtyRequestedKg: l.qtyRequestedKg,
          })),
        });
      }
      const row = await this.load(id, tx);
      await this.audit.record(
        {
          action: 'SUPPLY_ORDER_UPDATED',
          entityType: 'SupplyOrder',
          entityId: id,
          before: {
            requiredDate: before.requiredDate ? dateToBd(before.requiredDate) : null,
            lines: before.lines.length,
          },
          after: {
            requiredDate: row.requiredDate ? dateToBd(row.requiredDate) : null,
            lines: row.lines.length,
          },
        },
        tx,
      );
      return this.view(row);
    });
  }

  /** Before it is dispatched. Collected produce goes back to its farm's list of what is available. */
  async cancel(id: string, input: { version: number; reason: string }) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "supply_orders" WHERE "id" = ${id} FOR UPDATE`;
      const before = await this.load(id, tx);
      if (before.status !== 'ORDERED' && before.status !== 'SOURCED')
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'Only an order that has not been dispatched can be cancelled.',
        );
      if (before.version !== input.version)
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Someone else changed this order. Reload it and try again.',
          { currentVersion: before.version },
        );
      const sourcingIds = before.lines.flatMap((l) => l.sourcings.map((s) => s.id));
      if (sourcingIds.length)
        await tx.harvestAllocation.updateMany({
          where: { supplySourcingId: { in: sourcingIds } },
          data: { supplySourcingId: null },
        });
      await tx.supplyOrder.update({
        where: { id },
        data: { status: 'CANCELLED', cancelledReason: input.reason, version: { increment: 1 } },
      });
      await this.audit.record(
        {
          action: 'SUPPLY_ORDER_CANCELLED',
          entityType: 'SupplyOrder',
          entityId: id,
          before: { status: before.status },
          after: { status: 'CANCELLED', releasedFarmProduce: sourcingIds.length },
          reason: input.reason,
        },
        tx,
      );
      return this.view(await this.load(id, tx));
    });
  }

  // ------------------------------------------------------------------------------------------------ sourcing

  private async refresh(tx: Prisma.TransactionClient, orderId: string, manual = false) {
    const o = await this.load(orderId, tx);
    for (const l of o.lines) {
      const good = l.sourcings.reduce((a, s) => a.plus(this.goodOf(s)), dec(0));
      const sourced = round3(good).toFixed(3);
      if (l.qtySourcedKg.toString() !== dec(sourced).toString())
        await tx.supplyOrderLine.update({ where: { id: l.id }, data: { qtySourcedKg: sourced } });
    }
    const fresh = await this.load(orderId, tx);
    const full = fresh.lines.every((l) =>
      isFullySourced(l.qtyRequestedKg.toString(), l.qtySourcedKg.toString()),
    );
    const any = fresh.lines.some((l) => l.sourcings.length > 0);
    const target = full || (manual && any) ? 'SOURCED' : 'ORDERED';
    if (fresh.status !== target)
      await tx.supplyOrder.update({ where: { id: orderId }, data: { status: target } });
    return this.load(orderId, tx);
  }

  async addSourcing(orderId: string, lineId: string, input: AddSourcingInput, user: AuthUser) {
    if (input.purchasePricePerKg) requireOverseer(user, 'enter what was paid for produce');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "supply_orders" WHERE "id" = ${orderId} FOR UPDATE`;
      const order = await this.load(orderId, tx);
      if (order.status !== 'ORDERED' && order.status !== 'SOURCED')
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'Produce can only be added to an order that has not been dispatched.',
        );
      const line = order.lines.find((l) => l.id === lineId);
      if (!line) throw new AppError(ErrorCode.NOT_FOUND, 'That line is not on this order.');
      if (input.collectedAt > businessDate())
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'A collection cannot be dated in the future.',
        );
      if (input.photoFileIds.length) {
        const n = await tx.fileObject.count({ where: { id: { in: input.photoFileIds } } });
        if (n !== new Set(input.photoFileIds).size)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'One of the photos was not found. Upload it first.',
          );
      }

      let sourceId = input.sourceId!;
      let collected = input.qtyCollectedKg ?? '0';
      let price: string | null = input.purchasePricePerKg ?? null;
      let harvestId: string | null = null;
      let allocationId: string | null = null;
      let paymentStatus: 'UNPAID' | 'NOT_APPLICABLE' = 'UNPAID';

      if (input.harvestAllocationId) {
        const alloc = await tx.harvestAllocation.findUnique({
          where: { id: input.harvestAllocationId },
        });
        if (!alloc || alloc.destination !== 'SUPPLY')
          throw new AppError(ErrorCode.NOT_FOUND, 'That produce was not set aside for supply.');
        if (alloc.supplySourcingId)
          throw new AppError(ErrorCode.INVALID_STATE, 'That produce is already on a supply order.');
        const harvest = await tx.harvest.findUniqueOrThrow({
          where: { id: alloc.harvestId },
          include: { cropCycle: { include: { farm: true } } },
        });
        const src = await tx.supplySource.findFirst({
          where: { type: 'OWN_FARM', unitId: harvest.cropCycle.farm.unitId },
        });
        if (!src)
          throw new AppError(
            ErrorCode.INVALID_STATE,
            'This farm is not set up as a supply source.',
          );
        sourceId = src.id;
        collected = alloc.qty.toString();
        price = alloc.unitCost ? alloc.unitCost.toString() : '0';
        harvestId = alloc.harvestId;
        allocationId = alloc.id;
        paymentStatus = 'NOT_APPLICABLE';
      } else {
        const src = await tx.supplySource.findUnique({ where: { id: sourceId } });
        if (!src?.isActive) throw new AppError(ErrorCode.NOT_FOUND, 'Source not found.');
        if (src.type === 'OWN_FARM')
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'Produce from our own farms comes from what the farm set aside for supply.',
          );
      }
      const waste = dec(input.wasteAtPickupKg);
      if (waste.gt(collected))
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'The waste at pickup cannot be more than was collected.',
        );

      const row = await tx.supplySourcing.create({
        data: {
          supplyOrderLineId: lineId,
          sourceId,
          harvestId,
          collectedAt: bdToDate(input.collectedAt),
          qtyCollectedKg: collected,
          qtyWeighedKg: input.qtyWeighedKg ?? collected,
          grade: input.grade ?? null,
          wasteAtPickupKg: input.wasteAtPickupKg,
          purchasePricePerKg: price,
          totalPurchaseCost:
            price !== null ? round2(round3(collected).times(price)).toFixed(2) : null,
          paymentStatus,
          photoFileIds: input.photoFileIds,
          recordedById: user.id,
        },
      });
      if (allocationId)
        await tx.harvestAllocation.update({
          where: { id: allocationId },
          data: { supplySourcingId: row.id },
        });
      const fresh = await this.refresh(tx, orderId);
      await this.audit.record(
        {
          action: 'SUPPLY_SOURCING_ADDED',
          entityType: 'SupplyOrder',
          entityId: orderId,
          after: {
            sourcingId: row.id,
            sourceId,
            collectedKg: collected,
            wasteAtPickupKg: input.wasteAtPickupKg,
            fromHarvest: harvestId,
            status: fresh.status,
          },
        },
        tx,
      );
      return this.view(fresh);
    });
  }

  /** A collection recorded by mistake, before the order goes out. A farm's produce goes back to what is available. */
  async removeSourcing(sourcingId: string, reason: string) {
    const s = await this.prisma.supplySourcing.findUnique({
      where: { id: sourcingId },
      include: { line: true, paymentAllocations: { select: { id: true } } },
    });
    if (!s) throw new AppError(ErrorCode.NOT_FOUND, 'Collection not found.');
    const orderId = s.line.supplyOrderId;
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "supply_orders" WHERE "id" = ${orderId} FOR UPDATE`;
      const order = await this.load(orderId, tx);
      if (order.status !== 'ORDERED' && order.status !== 'SOURCED')
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'A collection cannot be removed once the order has been dispatched.',
        );
      if (
        s.paymentAllocations.length ||
        (s.paymentStatus !== 'UNPAID' && s.paymentStatus !== 'NOT_APPLICABLE')
      )
        throw new AppError(ErrorCode.INVALID_STATE, 'This source has already been paid for it.');
      await tx.harvestAllocation.updateMany({
        where: { supplySourcingId: sourcingId },
        data: { supplySourcingId: null },
      });
      await tx.supplySourcing.delete({ where: { id: sourcingId } });
      const fresh = await this.refresh(tx, orderId);
      await this.audit.record(
        {
          action: 'SUPPLY_SOURCING_REMOVED',
          entityType: 'SupplyOrder',
          entityId: orderId,
          before: { sourcingId, collectedKg: s.qtyCollectedKg.toString(), sourceId: s.sourceId },
          after: { status: fresh.status },
          reason,
        },
        tx,
      );
      return this.view(fresh);
    });
  }

  /** The officer says sourcing is done, even if it fell short of what was asked for. */
  async completeSourcing(orderId: string, version: number) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "supply_orders" WHERE "id" = ${orderId} FOR UPDATE`;
      const order = await this.load(orderId, tx);
      if (order.status !== 'ORDERED' && order.status !== 'SOURCED')
        throw new AppError(ErrorCode.INVALID_STATE, 'This order has already gone out.');
      if (order.version !== version)
        throw new AppError(
          ErrorCode.VERSION_CONFLICT,
          'Someone else changed this order. Reload it and try again.',
          { currentVersion: order.version },
        );
      if (!order.lines.some((l) => l.sourcings.length))
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'Nothing has been collected for this order yet.',
        );
      const fresh = await this.refresh(tx, orderId, true);
      await tx.supplyOrder.update({ where: { id: orderId }, data: { version: { increment: 1 } } });
      await this.audit.record(
        {
          action: 'SUPPLY_SOURCING_COMPLETED',
          entityType: 'SupplyOrder',
          entityId: orderId,
          before: { status: order.status },
          after: { status: fresh.status },
        },
        tx,
      );
      return this.view(await this.load(orderId, tx));
    });
  }

  /** Admin or Operations Manager: what was paid per kilogram. The cost is kilograms collected times the price. */
  async setPurchasePrice(sourcingId: string, price: string, user: AuthUser) {
    requireOverseer(user, 'enter what was paid for produce');
    const s = await this.prisma.supplySourcing.findUnique({
      where: { id: sourcingId },
      include: { line: true, paymentAllocations: { select: { id: true } } },
    });
    if (!s) throw new AppError(ErrorCode.NOT_FOUND, 'Collection not found.');
    if (s.paymentAllocations.length)
      throw new AppError(
        ErrorCode.INVALID_STATE,
        'This source has already been paid for it, so the price cannot change.',
      );
    const order = await this.load(s.line.supplyOrderId);
    if (order.status === 'CANCELLED')
      throw new AppError(ErrorCode.INVALID_STATE, 'This order was cancelled.');
    const total = round2(round3(s.qtyCollectedKg.toString()).times(price)).toFixed(2);
    return this.prisma.$transaction(async (tx) => {
      await tx.supplySourcing.update({
        where: { id: sourcingId },
        data: { purchasePricePerKg: price, totalPurchaseCost: total },
      });
      await this.audit.record(
        {
          action: 'SUPPLY_PURCHASE_PRICE_SET',
          entityType: 'SupplySourcing',
          entityId: sourcingId,
          before: {
            purchasePricePerKg: s.purchasePricePerKg?.toString() ?? null,
            totalPurchaseCost: s.totalPurchaseCost?.toString() ?? null,
          },
          after: { purchasePricePerKg: price, totalPurchaseCost: total },
        },
        tx,
      );
      return this.view(await this.load(order.id, tx));
    });
  }

  /** Admin or Operations Manager: what the buyer pays per kilogram, per line. The line total follows once the delivery is accepted. */
  async setPrices(
    orderId: string,
    input: { lines: { lineId: string; pricePerKg: string }[] },
    user: AuthUser,
  ) {
    requireOverseer(user, 'set the price a buyer pays');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "supply_orders" WHERE "id" = ${orderId} FOR UPDATE`;
      const order = await this.load(orderId, tx);
      if (order.destinationType !== 'EXTERNAL_BUYER')
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'An order to our own store has no selling price.',
        );
      if (['INVOICED', 'PAID', 'CANCELLED'].includes(order.status))
        throw new AppError(
          ErrorCode.INVALID_STATE,
          order.status === 'CANCELLED'
            ? 'This order was cancelled.'
            : 'This order has been invoiced, so its prices cannot change.',
        );
      for (const l of input.lines)
        if (!order.lines.some((x) => x.id === l.lineId))
          throw new AppError(ErrorCode.VALIDATION_FAILED, 'One of the lines is not on this order.');
      const before = order.lines.map((l) => ({
        lineId: l.id,
        pricePerKg: l.pricePerKg?.toString() ?? null,
      }));
      for (const l of input.lines) {
        const line = order.lines.find((x) => x.id === l.lineId)!;
        await tx.supplyOrderLine.update({
          where: { id: l.lineId },
          data: {
            pricePerKg: l.pricePerKg,
            lineTotal: line.qtyAcceptedKg
              ? round2(round3(line.qtyAcceptedKg.toString()).times(l.pricePerKg)).toFixed(2)
              : null,
          },
        });
      }
      await this.audit.record(
        {
          action: 'SUPPLY_PRICES_SET',
          entityType: 'SupplyOrder',
          entityId: orderId,
          before,
          after: input.lines,
        },
        tx,
      );
      return this.view(await this.load(orderId, tx));
    });
  }
}
