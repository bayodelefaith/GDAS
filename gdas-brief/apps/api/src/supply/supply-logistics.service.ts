import { Injectable } from '@nestjs/common';
import {
  type CreateTripInput,
  type DeliveryInput,
  type MoneyDecimal,
  ErrorCode,
  Role,
  allocateTripCost,
  dec,
  round2,
  round3,
  round4,
  wasteAboveAlert,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import { type AuthUser, entryTime } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { InventoryService } from '../inventory/inventory.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SequencesService } from '../settings/sequences.service';
import { SettingsService } from '../settings/settings.service';
import { lineUnitCosts, orderResult } from './supply-result';
import { SupplyOrdersService } from './supply-orders.service';

type Tx = Prisma.TransactionClient;

const HOLDING_CODE = 'LOC-SUP-HOLD';
const ORDER = {
  lines: { include: { sourcings: true }, orderBy: { createdAt: 'asc' } },
  trips: true,
  waste: true,
} satisfies Prisma.SupplyOrderInclude;
type OrderFull = Prisma.SupplyOrderGetPayload<{ include: typeof ORDER }>;

const isOverseer = (u: Pick<AuthUser, 'role'>) =>
  u.role === Role.ADMIN || u.role === Role.OPS_MANAGER;
const requireOverseer = (u: Pick<AuthUser, 'role'>, what: string) => {
  if (!isOverseer(u))
    throw new AppError(ErrorCode.FORBIDDEN, `Only the Admin or Operations Manager can ${what}.`);
};

/**
 * Getting produce to the buyer (docs/modules/supply.md §2, §3): holding overnight, trips and the sharing of their cost, waste on
 * the road, delivery and acceptance, and an order to our own store arriving there as a transfer at cost. The supply officer works
 * in kilograms; the cost of a trip and the cost an own store receives produce at are entered or changed only by the Admin and
 * Operations Manager.
 */
@Injectable()
export class SupplyLogisticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly inventory: InventoryService,
    private readonly sequences: SequencesService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly orders: SupplyOrdersService,
  ) {}

  // ------------------------------------------------------------------------------------------------ helpers

  private async lock(tx: Tx, orderId: string): Promise<OrderFull> {
    await tx.$queryRaw`SELECT "id" FROM "supply_orders" WHERE "id" = ${orderId} FOR UPDATE`;
    const o = await tx.supplyOrder.findUnique({ where: { id: orderId }, include: ORDER });
    if (!o) throw new AppError(ErrorCode.NOT_FOUND, 'Supply order not found.');
    return o;
  }

  private async holdingId(tx: Tx): Promise<string> {
    const l = await tx.location.findUnique({ where: { code: HOLDING_CODE } });
    if (!l) throw new AppError(ErrorCode.INVALID_STATE, 'The supply holding place is not set up.');
    return l.id;
  }

  /** Kilograms of a line sitting in the holding place now, from the ledger. */
  private async held(tx: Tx, lineId: string, holding: string): Promise<MoneyDecimal> {
    const r = await tx.stockMovement.aggregate({
      where: { refType: 'SupplyOrderLine', refId: lineId, locationId: holding },
      _sum: { qty: true },
    });
    return dec((r._sum.qty ?? 0).toString());
  }

  private async checkPhotos(ids: string[], tx: Tx | PrismaService) {
    if (ids.length === 0) return;
    const n = await tx.fileObject.count({ where: { id: { in: ids } } });
    if (n !== new Set(ids).size)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'One of the photos was not found. Upload it first.',
      );
  }

  /** Tells the Admin and Operations Manager once when an order's waste goes over the alert level. */
  private async wasteAlert(orderId: string) {
    const o = await this.prisma.supplyOrder.findUniqueOrThrow({
      where: { id: orderId },
      include: ORDER,
    });
    const r = orderResult(o);
    const level = String(await this.settings.get('supply.wasteAlertPct'));
    if (!wasteAboveAlert(r.wastePct, level)) return;
    const key = `supply_waste:${orderId}`;
    const claimed = await this.prisma.alertDispatch.createMany({
      data: [{ key }],
      skipDuplicates: true,
    });
    if (claimed.count === 0) return;
    const people = await this.prisma.user.findMany({
      where: { status: 'ACTIVE', role: { in: ['ADMIN', 'OPS_MANAGER'] } },
      select: { id: true },
    });
    for (const p of people)
      await this.notifications.notify(p.id, 'supply.waste_alert', {
        title: `Waste on supply order ${o.number}`,
        body: `${r.wastePct}% of what was collected for ${o.number} (${r.wasteKg} kg) was lost, above the ${dec(level).times(100).toFixed(0)}% alert level.`,
        link: `/supply/orders/${orderId}`,
        entityType: 'SupplyOrder',
        entityId: orderId,
        severity: 'WARNING',
      });
  }

  // ------------------------------------------------------------------------------------------------ holding

  async hold(orderId: string, input: { lines: { lineId: string; kg: string }[] }, user: AuthUser) {
    await this.prisma.$transaction(async (tx) => {
      const order = await this.lock(tx, orderId);
      if (!['ORDERED', 'SOURCED', 'DISPATCHED'].includes(order.status))
        throw new AppError(ErrorCode.INVALID_STATE, 'Produce cannot be held for this order.');
      const holding = await this.holdingId(tx);
      for (const l of input.lines) {
        const line = order.lines.find((x) => x.id === l.lineId);
        if (!line)
          throw new AppError(ErrorCode.VALIDATION_FAILED, 'One of the lines is not on this order.');
        const inHolding = await this.held(tx, line.id, holding);
        const free = dec(line.qtySourcedKg.toString())
          .minus(line.qtyDispatchedKg.toString())
          .minus(inHolding.toString());
        if (dec(l.kg).gt(free))
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            `Only ${free.toFixed(3)} kg of this line can still be put in holding.`,
          );
        // At what it cost to collect, per good kilogram, as far as prices are known.
        const good = line.sourcings.reduce(
          (a, s) => a.plus(s.qtyCollectedKg.toString()).minus(s.wasteAtPickupKg.toString()),
          dec(0),
        );
        const cost = line.sourcings.reduce(
          (a, s) => a.plus(s.totalPurchaseCost?.toString() ?? 0),
          dec(0),
        );
        await this.inventory.post(tx, {
          type: 'SUPPLY_RECEIPT',
          productId: line.productId,
          locationId: holding,
          qty: round3(l.kg).toFixed(3),
          unitCost: good.gt(0) ? round4(cost.div(good)).toFixed(4) : '0.0000',
          refType: 'SupplyOrderLine',
          refId: line.id,
          reason: `Held overnight for ${order.number}`,
          createdById: user.id,
        });
      }
      await this.audit.record(
        {
          action: 'SUPPLY_HELD',
          entityType: 'SupplyOrder',
          entityId: orderId,
          after: input.lines,
        },
        tx,
      );
    });
    return this.orders.get(orderId);
  }

  // ------------------------------------------------------------------------------------------------ trips

  private tripView(
    t: Prisma.DeliveryTripGetPayload<{
      include: { orders: { include: { supplyOrder: { select: { number: true } } } } };
    }>,
  ) {
    const { orders, tripDate, ...rest } = t;
    return {
      ...rest,
      tripDate: dateToBd(tripDate),
      orders: orders.map(({ supplyOrder, ...o }) => ({ ...o, orderNumber: supplyOrder.number })),
    };
  }
  private readonly tripInclude = {
    orders: { include: { supplyOrder: { select: { number: true } } } },
  } as const;

  async listTrips(q: {
    from?: string | undefined;
    to?: string | undefined;
    page: number;
    pageSize: number;
  }) {
    const date: Prisma.DateTimeFilter = {};
    if (q.from) date.gte = bdToDate(q.from);
    if (q.to) date.lte = bdToDate(q.to);
    const where: Prisma.DeliveryTripWhereInput = Object.keys(date).length ? { tripDate: date } : {};
    const [total, rows] = await Promise.all([
      this.prisma.deliveryTrip.count({ where }),
      this.prisma.deliveryTrip.findMany({
        where,
        include: this.tripInclude,
        orderBy: [{ tripDate: 'desc' }, { createdAt: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return { items: rows.map((r) => this.tripView(r)), page: q.page, pageSize: q.pageSize, total };
  }

  async getTrip(id: string) {
    const t = await this.prisma.deliveryTrip.findUnique({
      where: { id },
      include: this.tripInclude,
    });
    if (!t) throw new AppError(ErrorCode.NOT_FOUND, 'Trip not found.');
    return this.tripView(t);
  }

  /** A trip leaves with what it carries: dispatching it takes produce out of holding where it was held. */
  async createTrip(input: CreateTripInput, user: AuthUser) {
    await this.checkPhotos(input.receiptFileIds, this.prisma);
    if (input.tripDate > dateToBd(new Date(Date.now() + 86_400_000)))
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'A trip cannot be dated that far ahead.');
    const id = await this.prisma.$transaction(async (tx) => {
      const holding = await this.holdingId(tx);
      const trip = await tx.deliveryTrip.create({
        data: {
          number: await this.sequences.next(tx, 'trip'),
          tripDate: bdToDate(input.tripDate),
          vehicle: input.vehicle ?? null,
          driverName: input.driverName ?? null,
          routeNote: input.routeNote ?? null,
          distanceKm: input.distanceKm ?? null,
          departedAt: entryTime(),
          receiptFileIds: input.receiptFileIds,
          recordedById: user.id,
        },
      });
      // Orders are taken in a fixed order so two trips loading the same orders cannot wait on each other.
      const sorted = [...input.orders].sort((a, b) =>
        a.supplyOrderId.localeCompare(b.supplyOrderId),
      );
      for (const o of sorted) {
        const order = await this.lock(tx, o.supplyOrderId);
        if (order.status !== 'SOURCED' && order.status !== 'DISPATCHED')
          throw new AppError(
            ErrorCode.INVALID_STATE,
            `Order ${order.number} is not ready to go out. It must be sourced first.`,
          );
        let total = dec(0);
        for (const l of o.lines) {
          const line = order.lines.find((x) => x.id === l.lineId);
          if (!line)
            throw new AppError(
              ErrorCode.VALIDATION_FAILED,
              'One of the lines is not on that order.',
            );
          const inHolding = await this.held(tx, line.id, holding);
          const kg = round3(l.kg);
          const uncommitted = dec(line.qtySourcedKg.toString()).minus(
            line.qtyDispatchedKg.toString(),
          );
          if (l.fromHolding) {
            if (kg.gt(inHolding))
              throw new AppError(
                ErrorCode.VALIDATION_FAILED,
                `Only ${inHolding.toFixed(3)} kg is in holding for that line.`,
              );
            await this.inventory.issue(tx, {
              type: 'TRANSFER_OUT',
              productId: line.productId,
              locationId: holding,
              qty: kg.toFixed(3),
              refType: 'SupplyOrderLine',
              refId: line.id,
              reason: `Dispatched on trip ${trip.number}`,
              createdById: user.id,
            });
          } else if (kg.gt(uncommitted.minus(inHolding)))
            throw new AppError(
              ErrorCode.VALIDATION_FAILED,
              `Only ${uncommitted.minus(inHolding).toFixed(3)} kg of that line is ready to go out.`,
            );
          await tx.supplyOrderLine.update({
            where: { id: line.id },
            data: { qtyDispatchedKg: { increment: kg.toFixed(3) } },
          });
          total = total.plus(kg);
        }
        await tx.tripOrder.create({
          data: { tripId: trip.id, supplyOrderId: order.id, dispatchedKg: total.toFixed(3) },
        });
        if (order.status === 'SOURCED')
          await tx.supplyOrder.update({
            where: { id: order.id },
            data: { status: 'DISPATCHED', version: { increment: 1 } },
          });
      }
      await this.audit.record(
        {
          action: 'SUPPLY_TRIP_DISPATCHED',
          entityType: 'DeliveryTrip',
          entityId: trip.id,
          after: { number: trip.number, orders: input.orders.length },
        },
        tx,
      );
      return trip.id;
    });
    return this.getTrip(id);
  }

  async updateTrip(
    id: string,
    input: {
      vehicle?: string | null | undefined;
      driverName?: string | null | undefined;
      routeNote?: string | null | undefined;
      distanceKm?: string | null | undefined;
      arrivedAt?: string | null | undefined;
      receiptFileIds?: string[] | undefined;
    },
  ) {
    const before = await this.prisma.deliveryTrip.findUnique({ where: { id } });
    if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Trip not found.');
    if (input.receiptFileIds) await this.checkPhotos(input.receiptFileIds, this.prisma);
    await this.prisma.$transaction(async (tx) => {
      await tx.deliveryTrip.update({
        where: { id },
        data: {
          ...(input.vehicle !== undefined ? { vehicle: input.vehicle } : {}),
          ...(input.driverName !== undefined ? { driverName: input.driverName } : {}),
          ...(input.routeNote !== undefined ? { routeNote: input.routeNote } : {}),
          ...(input.distanceKm !== undefined ? { distanceKm: input.distanceKm } : {}),
          ...(input.arrivedAt !== undefined
            ? { arrivedAt: input.arrivedAt ? new Date(input.arrivedAt) : null }
            : {}),
          ...(input.receiptFileIds ? { receiptFileIds: input.receiptFileIds } : {}),
        },
      });
      await this.audit.record(
        { action: 'SUPPLY_TRIP_UPDATED', entityType: 'DeliveryTrip', entityId: id, after: input },
        tx,
      );
    });
    return this.getTrip(id);
  }

  /** What the trip cost and how it is shared over its orders, by weight, equally or by amounts given. */
  async setTripCost(
    id: string,
    input: {
      cost: string;
      allocationBasis: 'WEIGHT' | 'EQUAL' | 'MANUAL';
      manual?: { supplyOrderId: string; amount: string }[] | undefined;
    },
    user: AuthUser,
  ) {
    requireOverseer(user, 'enter what a trip cost');
    const trip = await this.prisma.deliveryTrip.findUnique({
      where: { id },
      include: { orders: true },
    });
    if (!trip) throw new AppError(ErrorCode.NOT_FOUND, 'Trip not found.');
    for (const m of input.manual ?? [])
      if (!trip.orders.some((o) => o.supplyOrderId === m.supplyOrderId))
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'One of the orders is not on this trip.');
    let shares: { id: string; allocated: string }[];
    try {
      shares = allocateTripCost(
        input.cost,
        trip.orders.map((o) => ({
          id: o.supplyOrderId,
          dispatchedKg: o.dispatchedKg.toString(),
          manual: input.manual?.find((m) => m.supplyOrderId === o.supplyOrderId)?.amount ?? 0,
        })),
        input.allocationBasis,
      );
    } catch (e) {
      throw new AppError(ErrorCode.VALIDATION_FAILED, (e as Error).message);
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.deliveryTrip.update({
        where: { id },
        data: { cost: round2(input.cost).toFixed(2), allocationBasis: input.allocationBasis },
      });
      for (const s of shares)
        await tx.tripOrder.update({
          where: { tripId_supplyOrderId: { tripId: id, supplyOrderId: s.id } },
          data: { allocatedCost: s.allocated },
        });
      await this.audit.record(
        {
          action: 'SUPPLY_TRIP_COST_SET',
          entityType: 'DeliveryTrip',
          entityId: id,
          before: { cost: trip.cost?.toString() ?? null, allocationBasis: trip.allocationBasis },
          after: { cost: input.cost, allocationBasis: input.allocationBasis, shares },
        },
        tx,
      );
    });
    return this.getTrip(id);
  }

  // ------------------------------------------------------------------------------------------------ waste

  async recordWaste(
    orderId: string,
    input: {
      lineId: string;
      stage: 'TRANSIT' | 'HOLDING';
      qtyKg: string;
      reason: string;
      photoFileIds: string[];
    },
    user: AuthUser,
  ) {
    await this.checkPhotos(input.photoFileIds, this.prisma);
    await this.prisma.$transaction(async (tx) => {
      const order = await this.lock(tx, orderId);
      const line = order.lines.find((l) => l.id === input.lineId);
      if (!line) throw new AppError(ErrorCode.VALIDATION_FAILED, 'That line is not on this order.');
      const kg = round3(input.qtyKg);
      if (input.stage === 'TRANSIT') {
        if (order.status !== 'DISPATCHED')
          throw new AppError(
            ErrorCode.INVALID_STATE,
            'Waste on the road is recorded while the order is out.',
          );
        const lost = order.waste
          .filter((w) => w.supplyOrderLineId === line.id && w.stage === 'TRANSIT')
          .reduce((a, w) => a.plus(w.qtyKg.toString()), dec(0));
        if (kg.gt(dec(line.qtyDispatchedKg.toString()).minus(lost)))
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'That is more than was sent out on this line.',
          );
      } else {
        if (['DELIVERED', 'INVOICED', 'PAID', 'CANCELLED'].includes(order.status))
          throw new AppError(
            ErrorCode.INVALID_STATE,
            'This order has already been delivered or closed.',
          );
        const holding = await this.holdingId(tx);
        const inHolding = await this.held(tx, line.id, holding);
        if (kg.gt(inHolding))
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            `Only ${inHolding.toFixed(3)} kg is in holding for that line.`,
          );
        await this.inventory.issue(tx, {
          type: 'WASTE',
          productId: line.productId,
          locationId: holding,
          qty: kg.toFixed(3),
          refType: 'SupplyOrderLine',
          refId: line.id,
          reason: `Holding waste: ${input.reason}`,
          createdById: user.id,
        });
      }
      await tx.supplyWaste.create({
        data: {
          supplyOrderId: orderId,
          supplyOrderLineId: line.id,
          stage: input.stage,
          qtyKg: kg.toFixed(3),
          reason: input.reason,
          photoFileIds: input.photoFileIds,
          recordedById: user.id,
        },
      });
      await this.audit.record(
        {
          action: 'SUPPLY_WASTE_RECORDED',
          entityType: 'SupplyOrder',
          entityId: orderId,
          after: { lineId: line.id, stage: input.stage, qtyKg: kg.toFixed(3) },
          reason: input.reason,
        },
        tx,
      );
    });
    await this.wasteAlert(orderId);
    return this.orders.get(orderId);
  }

  // ------------------------------------------------------------------------------------------------ delivery and acceptance

  async recordDelivery(orderId: string, input: DeliveryInput, user: AuthUser) {
    if (input.signatureFileId) await this.checkPhotos([input.signatureFileId], this.prisma);
    if (input.photoFileIds?.length) await this.checkPhotos(input.photoFileIds, this.prisma);
    await this.prisma.$transaction(async (tx) => {
      const order = await this.lock(tx, orderId);
      if (order.status !== 'DISPATCHED')
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'Only an order that is out for delivery can be delivered.',
        );
      const given = new Map(input.lines.map((l) => [l.lineId, l]));
      for (const id of given.keys())
        if (!order.lines.some((l) => l.id === id))
          throw new AppError(ErrorCode.VALIDATION_FAILED, 'One of the lines is not on this order.');
      const missing = order.lines.filter(
        (l) => dec(l.qtyDispatchedKg.toString()).gt(0) && !given.has(l.id),
      );
      if (missing.length)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'Say how much of every line was delivered.',
        );

      for (const line of order.lines) {
        const g = given.get(line.id);
        if (!g) continue;
        const delivered = round3(g.qtyDeliveredKg);
        const rejected = round3(g.qtyRejectedKg);
        const lost = order.waste
          .filter((w) => w.supplyOrderLineId === line.id && w.stage === 'TRANSIT')
          .reduce((a, w) => a.plus(w.qtyKg.toString()), dec(0));
        if (delivered.gt(dec(line.qtyDispatchedKg.toString()).minus(lost)))
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'More was delivered than was sent out less what was lost on the road.',
          );
        if (rejected.gt(delivered))
          throw new AppError(ErrorCode.VALIDATION_FAILED, 'More was rejected than was delivered.');
        const accepted = delivered.minus(rejected);
        await tx.supplyOrderLine.update({
          where: { id: line.id },
          data: {
            qtyDeliveredKg: delivered.toFixed(3),
            qtyRejectedKg: rejected.toFixed(3),
            qtyAcceptedKg: accepted.toFixed(3),
            lineTotal: line.pricePerKg
              ? round2(accepted.times(line.pricePerKg.toString())).toFixed(2)
              : null,
          },
        });
        if (rejected.gt(0))
          await tx.supplyWaste.create({
            data: {
              supplyOrderId: orderId,
              supplyOrderLineId: line.id,
              stage: 'DELIVERY_REJECT',
              qtyKg: rejected.toFixed(3),
              reason: input.notes ?? 'Rejected by the buyer',
              photoFileIds: [],
              recordedById: user.id,
            },
          });
      }
      await tx.deliveryAcceptance.create({
        data: {
          supplyOrderId: orderId,
          deliveredAt: input.deliveredAt ? new Date(input.deliveredAt) : entryTime(),
          receivedByName: input.receivedByName,
          receivedByPhone: input.receivedByPhone ?? null,
          signatureFileId: input.signatureFileId ?? null,
          photoFileIds: input.photoFileIds ?? [],
          notes: input.notes ?? null,
          recordedById: user.id,
        },
      });
      await tx.supplyOrder.update({
        where: { id: orderId },
        data: { status: 'DELIVERED', version: { increment: 1 } },
      });

      // An order to our own store arrives there as a transfer, at the cost per kilogram accepted.
      let transferId: string | null = null;
      if (order.destinationType === 'OWN_STORE') {
        const fresh = await tx.supplyOrder.findUniqueOrThrow({
          where: { id: orderId },
          include: ORDER,
        });
        const costs = lineUnitCosts(fresh);
        const lines = fresh.lines.filter(
          (l) => l.qtyAcceptedKg && dec(l.qtyAcceptedKg.toString()).gt(0),
        );
        if (lines.length) {
          const holding = await this.holdingId(tx);
          const t = await tx.transfer.create({
            data: {
              number: await this.sequences.next(tx, 'transfer'),
              fromLocationId: holding,
              toLocationId: order.destinationLocationId!,
              status: 'DISPATCHED',
              kind: 'SUPPLY_TO_STORE',
              supplyOrderId: orderId,
              requestedById: user.id,
              dispatchedById: user.id,
              dispatchedAt: entryTime(),
              notes: `Supply order ${order.number}`,
              lines: {
                create: lines.map((l) => ({
                  productId: l.productId,
                  qtyRequested: l.qtyAcceptedKg!.toString(),
                  qtySent: l.qtyAcceptedKg!.toString(),
                  unitCost: costs.get(l.id) ?? '0.0000',
                })),
              },
            },
          });
          transferId = t.id;
          await tx.supplyOrder.update({ where: { id: orderId }, data: { transferId } });
        }
      }
      await this.audit.record(
        {
          action: 'SUPPLY_DELIVERED',
          entityType: 'SupplyOrder',
          entityId: orderId,
          before: { status: 'DISPATCHED' },
          after: {
            status: 'DELIVERED',
            receivedBy: input.receivedByName,
            storeTransferId: transferId,
          },
        },
        tx,
      );
    });
    await this.wasteAlert(orderId);
    return this.orders.get(orderId);
  }

  /** Admin or Operations Manager: the cost per kilogram an own store receives the produce at, until the store has received it. */
  async setStoreCost(
    orderId: string,
    input: { lines: { lineId: string; unitCost: string }[]; reason: string },
    user: AuthUser,
  ) {
    requireOverseer(user, 'set the cost of produce going to a store');
    await this.prisma.$transaction(async (tx) => {
      const order = await this.lock(tx, orderId);
      if (!order.transferId)
        throw new AppError(ErrorCode.INVALID_STATE, 'This order has no delivery to a store.');
      await tx.$queryRaw`SELECT "id" FROM "transfers" WHERE "id" = ${order.transferId} FOR UPDATE`;
      const t = await tx.transfer.findUniqueOrThrow({
        where: { id: order.transferId },
        include: { lines: true },
      });
      if (t.status !== 'DISPATCHED')
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'The store has already received this produce, so its cost can no longer be changed.',
        );
      for (const l of input.lines) {
        const line = order.lines.find((x) => x.id === l.lineId);
        const tl = line && t.lines.find((x) => x.productId === line.productId);
        if (!tl)
          throw new AppError(
            ErrorCode.VALIDATION_FAILED,
            'One of the lines is not part of this delivery.',
          );
        await tx.transferLine.update({ where: { id: tl.id }, data: { unitCost: l.unitCost } });
      }
      await this.audit.record(
        {
          action: 'SUPPLY_STORE_COST_SET',
          entityType: 'SupplyOrder',
          entityId: orderId,
          before: t.lines.map((l) => ({
            productId: l.productId,
            unitCost: l.unitCost?.toString() ?? null,
          })),
          after: input.lines,
          reason: input.reason,
        },
        tx,
      );
    });
    return this.orders.get(orderId);
  }
}
