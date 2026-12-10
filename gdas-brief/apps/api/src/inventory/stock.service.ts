import { Injectable } from '@nestjs/common';
import {
  ErrorCode,
  FieldClass,
  businessDate,
  canSeeFieldClass,
  packBreakdown,
  round2,
  stockAlertLevel,
} from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { locationScope } from '../authz/abilities';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { ReferralsService } from './referrals.service';

const day = (s: string) => new Date(`${s}T00:00:00.000Z`);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const HIDDEN_LOCATION_TYPES = ['PIGGERY'] as never[];

export interface StockQuery {
  locationId?: string;
  categoryId?: string;
  lowOnly?: boolean;
  status?: 'OK' | 'LOW' | 'OUT_SOON' | 'ATTENTION';
  q?: string;
  expiringWithinDays?: number;
  page: number;
  pageSize: number;
}

@Injectable()
export class StockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly referrals: ReferralsService,
  ) {}

  /** Locations the caller may look at. Hidden internal locations never appear. Throws if they ask for one outside their scope. */
  async visibleLocationIds(user: AuthUser, requested?: string): Promise<string[]> {
    const scope = locationScope(user);
    if (requested && scope && !scope.includes(requested))
      throw new AppError(ErrorCode.FORBIDDEN, 'You cannot view stock at that location.');
    const rows = await this.prisma.location.findMany({
      where: {
        isActive: true,
        NOT: { type: { in: HIDDEN_LOCATION_TYPES } },
        ...(requested ? { id: requested } : scope ? { id: { in: scope } } : {}),
      },
      select: { id: true },
    });
    if (requested && rows.length === 0)
      throw new AppError(ErrorCode.NOT_FOUND, 'Location not found.');
    return rows.map((r) => r.id);
  }

  /** Stock on hand with friendly pack text and status chips (docs/modules/inventory section 2). */
  async list(user: AuthUser, q: StockQuery) {
    const locationIds = await this.visibleLocationIds(user, q.locationId);
    const today = day(businessDate());
    const [warn1, warn2] = [
      await this.settings.getNumber('inventory.expiryWarnDays1'),
      await this.settings.getNumber('inventory.expiryWarnDays2'),
    ];

    const productWhere: Prisma.ProductWhereInput = {
      type: { not: 'SERVICE' },
      ...(q.categoryId ? { categoryId: q.categoryId } : {}),
      ...(q.q
        ? {
            OR: [
              { name: { contains: q.q, mode: 'insensitive' } },
              { sku: { contains: q.q, mode: 'insensitive' } },
              { barcode: q.q },
              { brand: { contains: q.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    type Row = {
      productId: string;
      locationId: string;
      qty: Prisma.Decimal;
      avg: Prisma.Decimal;
      minLevel: Prisma.Decimal | null;
    };
    let rows: Row[];

    if (q.lowOnly) {
      // Low stock is defined by reorder settings, so start from them (a product with no balance row at all can be low).
      const settings = await this.prisma.reorderSetting.findMany({
        where: { locationId: { in: locationIds }, product: { ...productWhere, isActive: true } },
      });
      const balances = await this.prisma.stockBalance.findMany({
        where: {
          locationId: { in: locationIds },
          productId: { in: settings.map((s) => s.productId) },
        },
      });
      const bal = new Map(balances.map((b) => [`${b.productId}|${b.locationId}`, b]));
      rows = settings
        .map((s) => {
          const b = bal.get(`${s.productId}|${s.locationId}`);
          return {
            productId: s.productId,
            locationId: s.locationId,
            qty: b?.qtyOnHand ?? new Prisma.Decimal(0),
            avg: b?.avgCost ?? new Prisma.Decimal(0),
            minLevel: s.minLevel,
          };
        })
        .filter((r) => r.qty.lte(r.minLevel!));
    } else {
      const balances = await this.prisma.stockBalance.findMany({
        where: { locationId: { in: locationIds }, qtyOnHand: { not: 0 }, product: productWhere },
      });
      const settings = await this.prisma.reorderSetting.findMany({
        where: {
          locationId: { in: locationIds },
          productId: { in: balances.map((b) => b.productId) },
        },
      });
      const min = new Map(settings.map((s) => [`${s.productId}|${s.locationId}`, s.minLevel]));
      rows = balances.map((b) => ({
        productId: b.productId,
        locationId: b.locationId,
        qty: b.qtyOnHand,
        avg: b.avgCost,
        minLevel: min.get(`${b.productId}|${b.locationId}`) ?? null,
      }));
      // Something with a reorder level and none left still belongs on the list: it is the most urgent thing on it.
      const have = new Set(rows.map((r) => `${r.productId}|${r.locationId}`));
      const wanted = await this.prisma.reorderSetting.findMany({
        where: {
          locationId: { in: locationIds },
          product: { ...productWhere, isActive: true },
        },
      });
      for (const s of wanted)
        if (!have.has(`${s.productId}|${s.locationId}`))
          rows.push({
            productId: s.productId,
            locationId: s.locationId,
            qty: new Prisma.Decimal(0),
            avg: new Prisma.Decimal(0),
            minLevel: s.minLevel,
          });
    }
    let fraction = '0.5';
    try {
      fraction = String(await this.settings.getNumber('inventory.outSoonFraction'));
    } catch {
      /* not seeded: the default in docs/12 (Q29) */
    }

    const productIds = [...new Set(rows.map((r) => r.productId))];
    const [products, locations, batchBalances] = await Promise.all([
      this.prisma.product.findMany({
        where: { id: { in: productIds } },
        include: { category: true, packs: { where: { isActive: true } } },
      }),
      this.prisma.location.findMany({
        where: { id: { in: locationIds } },
        select: { id: true, name: true, code: true },
      }),
      this.prisma.batchBalance.findMany({
        where: {
          locationId: { in: locationIds },
          qty: { gt: 0 },
          batch: { productId: { in: productIds } },
        },
        include: { batch: true },
      }),
    ]);
    const prod = new Map(products.map((p) => [p.id, p]));
    const loc = new Map(locations.map((l) => [l.id, l]));
    const batchesBy = new Map<string, typeof batchBalances>();
    for (const b of batchBalances) {
      const k = `${b.batch.productId}|${b.locationId}`;
      batchesBy.set(k, [...(batchesBy.get(k) ?? []), b]);
    }

    let items = rows
      .filter((r) => prod.has(r.productId) && loc.has(r.locationId))
      .map((r) => {
        const p = prod.get(r.productId)!;
        const bs = batchesBy.get(`${r.productId}|${r.locationId}`) ?? [];
        const expired = bs.filter((b) => b.batch.expiryDate && b.batch.expiryDate < today);
        const near = bs.filter(
          (b) =>
            b.batch.expiryDate &&
            b.batch.expiryDate >= today &&
            b.batch.expiryDate <= addDays(today, warn1),
        );
        const nearest =
          bs
            .map((b) => b.batch.expiryDate)
            .filter((d): d is Date => !!d)
            .sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
        return {
          productId: p.id,
          sku: p.sku,
          name: p.name,
          category: p.category.name,
          categoryKind: p.category.kind,
          baseUom: p.baseUom,
          locationId: r.locationId,
          locationName: loc.get(r.locationId)!.name,
          qtyOnHand: r.qty,
          packBreakdown: packBreakdown(
            r.qty.toString(),
            p.packs.map((k) => ({ name: k.name, unitsPerPack: k.unitsPerPack.toString() })),
            p.baseUom.toLowerCase(),
          ),
          minLevel: r.minLevel,
          isLow: r.minLevel !== null && r.qty.lte(r.minLevel),
          // How worried to be: out, out soon, low, or null when it is fine or no reorder level is set (the status chip).
          level: stockAlertLevel({
            qty: r.qty.toString(),
            minLevel: r.minLevel === null ? null : r.minLevel.toString(),
            outSoonFraction: fraction,
          }),
          expiredBatchCount: expired.length,
          nearExpiryBatchCount: near.length,
          expiringWithin30Days: nearest
            ? nearest <= addDays(today, warn2) && nearest >= today
            : false,
          nearestExpiry: nearest,
          hasBlockedBatch: bs.some((b) => b.batch.isBlocked),
          // Cost fields: removed from the response for roles that may not see COST.
          avgCost: r.avg,
          stockValue: round2(r.qty.times(r.avg).toString()).toFixed(2),
        };
      });

    if (q.expiringWithinDays !== undefined) {
      const limit = addDays(today, q.expiringWithinDays);
      items = items.filter((i) => i.nearestExpiry && i.nearestExpiry <= limit);
    }
    // What the status tiles count: everything that matches the other filters, whichever status is chosen.
    const counts = {
      all: items.length,
      ok: items.filter((i) => i.level === null).length,
      low: items.filter((i) => i.level === 'LOW').length,
      outSoon: items.filter((i) => i.level === 'OUT_SOON' || i.level === 'OUT').length,
      // Products whose nearest batch expires within the second warning window (30 days by default): "Expiring in 30 days".
      expiring: items.filter((i) => i.expiringWithin30Days).length,
    };
    if (q.status === 'OK') items = items.filter((i) => i.level === null);
    else if (q.status === 'LOW') items = items.filter((i) => i.level === 'LOW');
    else if (q.status === 'OUT_SOON')
      items = items.filter((i) => i.level === 'OUT_SOON' || i.level === 'OUT');
    else if (q.status === 'ATTENTION') items = items.filter((i) => i.level !== null);
    items.sort(
      (a, b) => a.name.localeCompare(b.name) || a.locationName.localeCompare(b.locationName),
    );
    const total = items.length;
    const page = items.slice((q.page - 1) * q.pageSize, q.page * q.pageSize);

    // For the rows on this page only: the selling price, and what the other stores have. Quantities and selling prices: never cost.
    const pageProducts = [...new Set(page.map((i) => i.productId))];
    const pageLocations = [...new Set(page.map((i) => i.locationId))];
    const [elsewhere, prices, onTheWay] = await Promise.all([
      this.prisma.stockBalance.findMany({
        where: {
          productId: { in: pageProducts },
          qtyOnHand: { gt: 0 },
          location: { type: 'STORE', isActive: true },
        },
        include: { location: { select: { name: true } } },
        orderBy: { qtyOnHand: 'desc' },
      }),
      this.prisma.productPrice.findMany({
        where: {
          productId: { in: pageProducts },
          packId: null,
          effectiveFrom: { lte: new Date() },
        },
        orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
      }),
      // Stock sent by a transfer and not yet received: it has left one place and not reached the other.
      this.prisma.transferLine.findMany({
        where: {
          productId: { in: pageProducts },
          qtySent: { gt: 0 },
          transfer: {
            status: 'DISPATCHED',
            OR: [
              { fromLocationId: { in: pageLocations } },
              { toLocationId: { in: pageLocations } },
            ],
          },
        },
        select: {
          productId: true,
          qtySent: true,
          transfer: { select: { fromLocationId: true, toLocationId: true } },
        },
      }),
    ]);
    const transit = (
      productId: string,
      locationId: string,
      end: 'fromLocationId' | 'toLocationId',
    ) =>
      onTheWay
        .filter((l) => l.productId === productId && l.transfer[end] === locationId)
        .reduce((sum, l) => sum.plus(l.qtySent ?? 0), new Prisma.Decimal(0))
        .toString();
    const priceOf = new Map<string, string>();
    for (const p of prices)
      if (!priceOf.has(p.productId)) priceOf.set(p.productId, p.sellingPrice.toString());
    return {
      items: page.map((i) => ({
        ...i,
        sellingPrice: priceOf.get(i.productId) ?? null,
        /** Quantities on transfers that were sent and not yet received, coming here and leaving here. */
        onTheWayIn: transit(i.productId, i.locationId, 'toLocationId'),
        onTheWayOut: transit(i.productId, i.locationId, 'fromLocationId'),
        otherStores: elsewhere
          .filter((o) => o.productId === i.productId && o.locationId !== i.locationId)
          .map((o) => ({ locationName: o.location.name, qtyOnHand: o.qtyOnHand.toString() })),
      })),
      page: q.page,
      pageSize: q.pageSize,
      total,
      counts,
    };
  }

  /**
   * "Where else is it?" (docs/13 C1, C4): for each product, the quantity at every active store, central store and farm,
   * with the nearest expiry, plus produce harvested at a farm and not yet shared out. Open to every role whatever its own
   * location scope, because it carries quantities only: never a cost or a value. Places with none are left out.
   *
   * Produce has no link to a crop, so a harvest is shown for a produce item when the crop's name appears in the item's
   * name ("Tomato" for "Tomatoes, fresh").
   */
  async whereElse(productIds: string[]) {
    const products = await this.prisma.product.findMany({
      where: { id: { in: productIds }, isActive: true },
      select: { id: true, name: true, baseUom: true, type: true },
    });
    const held = await this.referrals.heldBy(products.map((p) => p.id));
    const [balances, batchRows, harvests] = await Promise.all([
      this.prisma.stockBalance.findMany({
        where: {
          productId: { in: products.map((p) => p.id) },
          qtyOnHand: { gt: 0 },
          location: { isActive: true, type: { in: ['STORE', 'CENTRAL', 'FARM'] } },
        },
        select: {
          productId: true,
          qtyOnHand: true,
          locationId: true,
          location: { select: { name: true, type: true } },
        },
        orderBy: { qtyOnHand: 'desc' },
      }),
      this.prisma.batchBalance.findMany({
        where: {
          batch: { productId: { in: products.map((p) => p.id) }, expiryDate: { not: null } },
          qty: { gt: 0 },
        },
        select: { locationId: true, batch: { select: { productId: true, expiryDate: true } } },
      }),
      products.some((p) => p.type === 'PRODUCE')
        ? this.prisma.harvest.findMany({
            where: { cropCycle: { farm: { isActive: true } } },
            orderBy: { date: 'desc' },
            take: 200,
            select: {
              id: true,
              number: true,
              date: true,
              marketableQty: true,
              allocations: { select: { qty: true } },
              cropCycle: {
                select: {
                  crop: { select: { name: true } },
                  farm: { select: { name: true, locationId: true } },
                },
              },
            },
          })
        : Promise.resolve([]),
    ]);
    const nearest = (productId: string, locationId: string) => {
      const dates = batchRows
        .filter((b) => b.batch.productId === productId && b.locationId === locationId)
        .map((b) => b.batch.expiryDate!)
        .sort((a, c) => a.getTime() - c.getTime());
      return dates[0] ? dateToBd(dates[0]) : null;
    };
    return {
      items: products.map((p) => ({
        productId: p.id,
        name: p.name,
        baseUom: p.baseUom,
        places: balances
          .filter((b) => b.productId === p.id)
          .map((b) => ({
            locationId: b.locationId,
            locationName: b.location.name,
            type: b.location.type,
            qtyOnHand: b.qtyOnHand.toString(),
            /** Kept there for referred customers (docs/13 C3); a note, not a lock. */
            heldForCustomers: (
              held.get(`${b.locationId}|${p.id}`) ?? new Prisma.Decimal(0)
            ).toString(),
            nearestExpiry: nearest(p.id, b.locationId),
          })),
        harvests:
          p.type !== 'PRODUCE'
            ? []
            : harvests
                .filter((h) => p.name.toLowerCase().includes(h.cropCycle.crop.name.toLowerCase()))
                .map((h) => ({
                  harvestId: h.id,
                  number: h.number,
                  date: dateToBd(h.date),
                  farmName: h.cropCycle.farm.name,
                  locationId: h.cropCycle.farm.locationId,
                  cropName: h.cropCycle.crop.name,
                  remaining: h.allocations
                    .reduce((a, x) => a.minus(x.qty), new Prisma.Decimal(h.marketableQty))
                    .toFixed(3),
                }))
                .filter((h) => new Prisma.Decimal(h.remaining).gt(0)),
      })),
    };
  }

  /** Product stock card: balances per location with batches. */
  async productLocations(user: AuthUser, productId: string) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      include: { category: true, packs: { where: { isActive: true } } },
    });
    if (!product) throw new AppError(ErrorCode.NOT_FOUND, 'Product not found.');
    const locationIds = await this.visibleLocationIds(user);
    const [balances, batchRows, locations, settings] = await Promise.all([
      this.prisma.stockBalance.findMany({ where: { productId, locationId: { in: locationIds } } }),
      this.prisma.batchBalance.findMany({
        where: { locationId: { in: locationIds }, batch: { productId } },
        include: { batch: true },
      }),
      this.prisma.location.findMany({
        where: { id: { in: locationIds } },
        select: { id: true, name: true, code: true },
      }),
      this.prisma.reorderSetting.findMany({
        where: { productId, locationId: { in: locationIds } },
      }),
    ]);
    const today = day(businessDate());
    const packs = product.packs.map((k) => ({
      name: k.name,
      unitsPerPack: k.unitsPerPack.toString(),
    }));
    return {
      product: {
        id: product.id,
        sku: product.sku,
        name: product.name,
        baseUom: product.baseUom,
        tracksBatch: product.tracksBatch,
        category: product.category.name,
      },
      locations: locations
        .map((l) => {
          const b = balances.find((x) => x.locationId === l.id);
          const qty = b?.qtyOnHand ?? new Prisma.Decimal(0);
          const min = settings.find((s) => s.locationId === l.id)?.minLevel ?? null;
          return {
            locationId: l.id,
            locationName: l.name,
            qtyOnHand: qty,
            packBreakdown: packBreakdown(qty.toString(), packs, product.baseUom.toLowerCase()),
            minLevel: min,
            isLow: min !== null && qty.lte(min),
            avgCost: b?.avgCost ?? new Prisma.Decimal(0),
            stockValue: round2(qty.times(b?.avgCost ?? 0).toString()).toFixed(2),
            batches: batchRows
              .filter((x) => x.locationId === l.id && !x.qty.isZero())
              .sort(
                (a, c) =>
                  (a.batch.expiryDate?.getTime() ?? Infinity) -
                  (c.batch.expiryDate?.getTime() ?? Infinity),
              )
              .map((x) => ({
                batchId: x.batchId,
                batchNo: x.batch.batchNo,
                expiryDate: x.batch.expiryDate,
                qty: x.qty,
                isBlocked: x.batch.isBlocked,
                blockedReason: x.batch.blockedReason,
                isExpired: !!x.batch.expiryDate && x.batch.expiryDate < today,
              })),
          };
        })
        .filter((l) => !l.qtyOnHand.isZero() || l.minLevel !== null),
    };
  }

  async movements(
    user: AuthUser,
    productId: string,
    q: { locationId?: string; from?: Date; to?: Date; page: number; pageSize: number },
  ) {
    const locationIds = await this.visibleLocationIds(user, q.locationId);
    const where: Prisma.StockMovementWhereInput = {
      productId,
      locationId: { in: locationIds },
      ...(q.from || q.to
        ? { at: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.stockMovement.count({ where }),
      this.prisma.stockMovement.findMany({
        where,
        orderBy: [{ at: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        include: { batch: { select: { batchNo: true } }, location: { select: { name: true } } },
      }),
    ]);
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.createdById))] } },
      select: { id: true, name: true },
    });
    const nameOf = new Map(users.map((u) => [u.id, u.name]));
    return {
      items: rows.map(({ batch, location, ...m }) => ({
        ...m,
        batchNo: batch?.batchNo ?? null,
        locationName: location.name,
        createdByName: nameOf.get(m.createdById) ?? null,
      })),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  /**
   * The newest stock movements at the places this person sees, newest first: what moved, by how much, why and who.
   * Quantities only: no unit cost or value, so it is safe for every role that may read stock.
   */
  async recentMovements(user: AuthUser, q: { locationId?: string; limit: number }) {
    const locationIds = await this.visibleLocationIds(user, q.locationId);
    const rows = await this.prisma.stockMovement.findMany({
      where: { locationId: { in: locationIds } },
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: q.limit,
      select: {
        id: true,
        at: true,
        type: true,
        qty: true,
        refType: true,
        refId: true,
        reason: true,
        reversalOfId: true,
        createdById: true,
        product: { select: { id: true, name: true, baseUom: true } },
        location: { select: { name: true } },
      },
    });
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.createdById))] } },
      select: { id: true, name: true },
    });
    const nameOf = new Map(users.map((u) => [u.id, u.name]));
    return {
      items: rows.map((r) => ({
        id: r.id,
        at: r.at,
        type: r.type,
        qty: r.qty.toString(),
        isReversal: r.reversalOfId !== null,
        reason: r.reason,
        productId: r.product.id,
        productName: r.product.name,
        baseUom: r.product.baseUom,
        locationName: r.location.name,
        createdByName: nameOf.get(r.createdById) ?? null,
      })),
    };
  }

  // ------------------------------------------------------------------ batches

  async listBatches(
    user: AuthUser,
    q: {
      productId?: string;
      locationId?: string;
      expiringWithinDays?: number;
      expired?: boolean;
      blocked?: boolean;
      page: number;
      pageSize: number;
    },
  ) {
    const locationIds = await this.visibleLocationIds(user, q.locationId);
    const today = day(businessDate());
    const where: Prisma.BatchBalanceWhereInput = {
      locationId: { in: locationIds },
      qty: { gt: 0 },
      batch: {
        ...(q.productId ? { productId: q.productId } : {}),
        ...(q.blocked ? { isBlocked: true } : {}),
        ...(q.expired
          ? { expiryDate: { lt: today } }
          : q.expiringWithinDays !== undefined
            ? { expiryDate: { gte: today, lte: addDays(today, q.expiringWithinDays) } }
            : {}),
      },
    };
    const [total, rows] = await Promise.all([
      this.prisma.batchBalance.count({ where }),
      this.prisma.batchBalance.findMany({
        where,
        include: {
          batch: { include: { product: { select: { id: true, sku: true, name: true } } } },
          location: { select: { name: true } },
        },
        orderBy: [{ batch: { expiryDate: 'asc' } }],
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
      }),
    ]);
    return {
      items: rows.map((r) => ({
        batchId: r.batchId,
        batchNo: r.batch.batchNo,
        product: r.batch.product,
        locationId: r.locationId,
        locationName: r.location.name,
        qty: r.qty,
        expiryDate: r.batch.expiryDate,
        isBlocked: r.batch.isBlocked,
        blockedReason: r.batch.blockedReason,
        isExpired: !!r.batch.expiryDate && r.batch.expiryDate < today,
      })),
      page: q.page,
      pageSize: q.pageSize,
      total,
    };
  }

  async setBatchBlocked(batchId: string, blocked: boolean, reason: string) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.batch.findUnique({
        where: { id: batchId },
        include: { product: { select: { name: true } } },
      });
      if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Batch not found.');
      if (before.isBlocked === blocked)
        throw new AppError(
          ErrorCode.INVALID_STATE,
          blocked ? 'This batch is already blocked.' : 'This batch is not blocked.',
        );
      const after = await tx.batch.update({
        where: { id: batchId },
        data: { isBlocked: blocked, blockedReason: blocked ? reason : null },
      });
      await this.audit.record(
        {
          action: blocked ? 'BATCH_BLOCKED' : 'BATCH_UNBLOCKED',
          entityType: 'Batch',
          entityId: batchId,
          before: { isBlocked: before.isBlocked, blockedReason: before.blockedReason },
          after: { isBlocked: after.isBlocked, blockedReason: after.blockedReason },
          reason,
        },
        tx,
      );
      return after;
    });
  }

  // ------------------------------------------------------------------ valuation (ADMIN and OPS only: COST class)

  async valuation(user: AuthUser, q: { locationId?: string; asOf?: string }) {
    if (!canSeeFieldClass(user.role, FieldClass.COST))
      throw new AppError(ErrorCode.FORBIDDEN, 'You do not have permission to see stock value.');
    const locationIds = await this.visibleLocationIds(user, q.locationId);
    const asOf = q.asOf ? new Date(`${q.asOf}T23:59:59.999+01:00`) : new Date();
    // The last movement at or before the date carries the balance and average cost as they were then.
    const rows = await this.prisma.$queryRaw<
      {
        productId: string;
        locationId: string;
        balanceAfter: Prisma.Decimal;
        avgCostAfter: Prisma.Decimal;
      }[]
    >`
      SELECT DISTINCT ON ("productId", "locationId") "productId", "locationId", "balanceAfter", "avgCostAfter"
      FROM "stock_movements"
      WHERE "locationId" = ANY(${locationIds}) AND "at" <= ${asOf}
      ORDER BY "productId", "locationId", "at" DESC, "id" DESC`;
    const products = await this.prisma.product.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.productId))] } },
      select: { id: true, category: { select: { name: true } } },
    });
    const catOf = new Map(products.map((p) => [p.id, p.category.name]));
    const locations = await this.prisma.location.findMany({
      where: { id: { in: locationIds } },
      select: { id: true, name: true },
    });
    const locName = new Map(locations.map((l) => [l.id, l.name]));

    const byLocation = new Map<string, Prisma.Decimal>();
    const byCategory = new Map<string, Prisma.Decimal>();
    let total = new Prisma.Decimal(0);
    for (const r of rows) {
      if (r.balanceAfter.lte(0)) continue;
      const v = new Prisma.Decimal(
        round2(r.balanceAfter.times(r.avgCostAfter).toString()).toFixed(2),
      );
      total = total.plus(v);
      byLocation.set(r.locationId, (byLocation.get(r.locationId) ?? new Prisma.Decimal(0)).plus(v));
      const c = catOf.get(r.productId) ?? 'Unknown';
      byCategory.set(c, (byCategory.get(c) ?? new Prisma.Decimal(0)).plus(v));
    }
    return {
      asOf: q.asOf ?? businessDate(),
      valuation: {
        total: total.toFixed(2),
        byLocation: [...byLocation]
          .map(([id, v]) => ({
            locationId: id,
            locationName: locName.get(id) ?? id,
            value: v.toFixed(2),
          }))
          .sort((a, b) => a.locationName.localeCompare(b.locationName)),
        byCategory: [...byCategory]
          .map(([name, v]) => ({ category: name, value: v.toFixed(2) }))
          .sort((a, b) => a.category.localeCompare(b.category)),
      },
    };
  }
}
