import { Injectable } from '@nestjs/common';
import { ErrorCode, Role, addBusinessDays, businessDate, dec, suggestOrder } from '@gdas/shared';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import { bdToDate } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { OPEN_PO_STATUSES, PurchaseOrdersService } from './purchase-orders.service';
import { VendorsService } from './vendors.service';

// D42: the Sales Manager buys for their stores, so sees reorder prices and picks vendors there (stores are checked too).
const MANAGERS: readonly string[] = [Role.ADMIN, Role.OPS_MANAGER, Role.SALES_MANAGER];
const OUTBOUND = ['SALE', 'FARM_USE', 'ISSUE_TO_PIGGERY'] as const;

/** What to order (docs/05 §6): items at or below their minimum, with a suggested quantity worked out by `suggestOrder`. */
@Injectable()
export class ReorderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly vendors: VendorsService,
    private readonly orders: PurchaseOrdersService,
  ) {}

  private scope(user: AuthUser, locationId?: string): string[] | null {
    const scope = locationScope(user);
    if (locationId && scope && !scope.includes(locationId))
      throw new AppError(ErrorCode.FORBIDDEN, 'You can only look at your own store.');
    return locationId ? [locationId] : scope;
  }

  async list(user: AuthUser, q: { locationId?: string | undefined }) {
    const manager = MANAGERS.includes(user.role);
    const locations = this.scope(user, q.locationId);
    const lookback = Number(await this.settings.get('inventory.reorderLookbackDays'));
    const defaultCover = Number(await this.settings.get('inventory.defaultCoverDays'));
    const defaultLead = Number(await this.settings.get('inventory.defaultLeadTimeDays'));

    const settings = await this.prisma.reorderSetting.findMany({
      where: {
        ...(locations ? { locationId: { in: locations } } : {}),
        product: { isActive: true },
        location: { isActive: true },
      },
      include: {
        product: { select: { id: true, sku: true, name: true, baseUom: true } },
        location: { select: { id: true, name: true } },
      },
    });
    if (settings.length === 0) return { items: [] };

    const productIds = [...new Set(settings.map((s) => s.productId))];
    const locationIds = [...new Set(settings.map((s) => s.locationId))];
    const balances = await this.prisma.stockBalance.findMany({
      where: { productId: { in: productIds }, locationId: { in: locationIds } },
    });
    const onHand = new Map(balances.map((b) => [`${b.productId}|${b.locationId}`, b.qtyOnHand]));
    const low = settings.filter((s) =>
      (onHand.get(`${s.productId}|${s.locationId}`) ?? dec(0)).lte(s.minLevel),
    );
    if (low.length === 0) return { items: [] };

    const lowProducts = [...new Set(low.map((s) => s.productId))];
    const lowLocations = [...new Set(low.map((s) => s.locationId))];
    const from = bdToDate(addBusinessDays(businessDate(), -lookback));
    const sold = await this.prisma.stockMovement.groupBy({
      by: ['productId', 'locationId'],
      where: {
        type: { in: [...OUTBOUND] },
        businessDate: { gte: from },
        productId: { in: lowProducts },
        locationId: { in: lowLocations },
      },
      _sum: { qty: true },
    });
    const soldMap = new Map(
      sold.map((r) => [`${r.productId}|${r.locationId}`, dec(r._sum.qty?.toString() ?? '0').neg()]),
    );

    const openLines = await this.prisma.purchaseOrderLine.findMany({
      where: {
        productId: { in: lowProducts },
        po: { status: { in: [...OPEN_PO_STATUSES] }, deliveryLocationId: { in: lowLocations } },
      },
      include: {
        po: { select: { deliveryLocationId: true } },
        pack: { select: { unitsPerPack: true } },
      },
    });
    const onOrder = new Map<string, ReturnType<typeof dec>>();
    for (const l of openLines) {
      const left = dec(l.qtyPacks.toString())
        .times(l.pack.unitsPerPack.toString())
        .minus(l.qtyReceivedBase.toString());
      if (left.lte(0)) continue;
      const k = `${l.productId}|${l.po.deliveryLocationId}`;
      onOrder.set(k, (onOrder.get(k) ?? dec(0)).plus(left));
    }

    const listings = await this.prisma.vendorProduct.findMany({
      where: { productId: { in: lowProducts }, isActive: true, vendor: { isActive: true } },
      include: {
        vendor: { select: { id: true, name: true } },
        pack: { select: { id: true, name: true, unitsPerPack: true, isPurchasable: true } },
      },
      orderBy: [{ isPreferred: 'desc' }, { rank: 'asc' }],
    });
    const prices = await this.vendors.currentPrices(listings.map((l) => l.id));
    const best = new Map<string, (typeof listings)[number]>();
    for (const l of listings)
      if (!best.has(l.productId) && l.pack.isPurchasable) best.set(l.productId, l);
    // A product nobody lists yet still needs a pack to count in; its smallest purchasable pack will do.
    const fallbackPacks = await this.prisma.productPack.findMany({
      where: {
        productId: { in: lowProducts.filter((p) => !best.has(p)) },
        isPurchasable: true,
        isActive: true,
      },
      orderBy: { unitsPerPack: 'asc' },
    });
    const fallback = new Map<string, (typeof fallbackPacks)[number]>();
    for (const p of fallbackPacks) if (!fallback.has(p.productId)) fallback.set(p.productId, p);

    const items = low.map((s) => {
      const k = `${s.productId}|${s.locationId}`;
      const listing = best.get(s.productId);
      const pack = listing?.pack ?? fallback.get(s.productId) ?? null;
      const qtyOnHand = onHand.get(k) ?? dec(0);
      const open = onOrder.get(k) ?? dec(0);
      const suggestion = pack
        ? suggestOrder({
            soldInLookback: soldMap.get(k) ?? dec(0),
            lookbackDays: lookback,
            leadTimeDays: listing?.leadTimeDays ?? defaultLead,
            coverDays: s.coverDays ?? defaultCover,
            qtyOnHand,
            qtyOnOpenPos: open,
            reorderQtyBase: s.reorderQty,
            unitsPerPack: pack.unitsPerPack,
            minOrderPacks: listing?.minOrderQty ?? null,
          })
        : null;
      const price = listing ? prices.get(listing.id)?.price : undefined;
      return {
        productId: s.productId,
        sku: s.product.sku,
        name: s.product.name,
        baseUom: s.product.baseUom,
        locationId: s.locationId,
        locationName: s.location.name,
        qtyOnHand: qtyOnHand.toString(),
        minLevel: s.minLevel.toString(),
        qtyOnOpenPos: open.toString(),
        pack: pack
          ? { id: pack.id, name: pack.name, unitsPerPack: pack.unitsPerPack.toString() }
          : null,
        suggestion: suggestion
          ? {
              packs: suggestion.packs,
              qtyBase: suggestion.qtyBase,
              avgDailySales: suggestion.avgDailySales,
            }
          : null,
        // Who supplies it, and at what price, is for the people who place orders.
        ...(manager
          ? {
              vendor: listing ? { id: listing.vendor.id, name: listing.vendor.name } : null,
              price: price?.toString() ?? null,
            }
          : { hasVendor: Boolean(listing) }),
      };
    });
    items.sort(
      (a, b) => a.locationName.localeCompare(b.locationName) || a.name.localeCompare(b.name),
    );
    return { items };
  }

  /**
   * Turns reorder lines into draft orders, one per vendor and delivery place. A line without a vendor (none preferred and
   * none chosen) is reported back, not guessed at. Attendants never choose the vendor: the preferred one is used.
   */
  async draftOrders(
    user: AuthUser,
    input: {
      items: {
        productId: string;
        locationId: string;
        packId?: string | undefined;
        vendorId?: string | undefined;
        qtyPacks: string;
      }[];
    },
  ) {
    const manager = MANAGERS.includes(user.role);
    for (const i of input.items) this.scope(user, i.locationId);
    if (!manager && input.items.some((i) => i.vendorId))
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'Only an Admin, Operations or Sales Manager chooses the vendor.',
      );

    const preferred = await this.prisma.vendorProduct.findMany({
      where: {
        productId: { in: input.items.map((i) => i.productId) },
        isPreferred: true,
        isActive: true,
        vendor: { isActive: true },
      },
    });
    const prefByProduct = new Map(preferred.map((p) => [p.productId, p]));

    const groups = new Map<
      string,
      {
        vendorId: string;
        locationId: string;
        lines: { productId: string; packId: string; qtyPacks: string }[];
      }
    >();
    const skipped: { productId: string; locationId: string; reason: string }[] = [];
    for (const i of input.items) {
      const pref = prefByProduct.get(i.productId);
      const vendorId = i.vendorId ?? pref?.vendorId;
      const packId = i.packId ?? pref?.packId;
      if (!vendorId || !packId) {
        skipped.push({
          productId: i.productId,
          locationId: i.locationId,
          reason: 'No vendor is chosen for this item.',
        });
        continue;
      }
      const key = `${vendorId}|${i.locationId}`;
      const g = groups.get(key) ?? { vendorId, locationId: i.locationId, lines: [] };
      const same = g.lines.find((l) => l.productId === i.productId && l.packId === packId);
      if (same) same.qtyPacks = dec(same.qtyPacks).plus(i.qtyPacks).toString();
      else g.lines.push({ productId: i.productId, packId, qtyPacks: i.qtyPacks });
      groups.set(key, g);
    }
    const orders = await this.orders.createDrafts(user, [...groups.values()]);
    return { orders, skipped };
  }
}
