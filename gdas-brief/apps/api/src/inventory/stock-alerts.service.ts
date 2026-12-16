import { Injectable, Logger } from '@nestjs/common';
import { businessDate, dec, formatBusinessDate } from '@gdas/shared';
import { bdToDate, dateToBd } from '../common/business-date';
import type { Prisma } from '../generated/prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { AlertStateService } from './alert-state.service';

type ExpiryType = 'NEAR_EXPIRY_90' | 'NEAR_EXPIRY_30' | 'EXPIRED';
const EXPIRY_TYPES: ExpiryType[] = ['NEAR_EXPIRY_90', 'NEAR_EXPIRY_30', 'EXPIRED'];
/** The most lines one message lists; the rest is "and N more", so one bad day does not make an unreadable email. */
const MAX_LINES = 25;

const qtyText = (q: Prisma.Decimal | string) =>
  dec(q.toString())
    .toFixed(3)
    .replace(/\.?0+$/, '');
const daysBetween = (from: string, to: string) =>
  Math.round((bdToDate(to).getTime() - bdToDate(from).getTime()) / 86_400_000);

/**
 * Low-stock and expiry alerts (docs/05 §6 and §7, docs/modules/notifications §3). Low stock fires when a stock write
 * crosses the minimum (see `AlertStateService`); the 06:00 scans catch anything missed and raise the expiry alerts. None of
 * this sends anything by itself: `dispatchPending` tells people, once per alert, in a separate step.
 * Messages carry quantities only, never a cost or a price, so the same text is safe for every role that receives it.
 */
@Injectable()
export class StockAlertsService {
  private readonly logger = new Logger(StockAlertsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
    private readonly alertState: AlertStateService,
  ) {}

  // ------------------------------------------------------------------------------------------------ scans

  /** Re-checks every reorder setting against the stock. Fires missed alerts and resolves ones that no longer hold. */
  async lowStockScan(): Promise<{ checked: number; fired: number; resolved: number }> {
    const settings = await this.prisma.reorderSetting.findMany({
      where: { product: { isActive: true }, location: { isActive: true } },
      select: { productId: true, locationId: true, minLevel: true },
    });
    const balances = await this.prisma.stockBalance.findMany({
      where: { productId: { in: [...new Set(settings.map((s) => s.productId))] } },
      select: { productId: true, locationId: true, qtyOnHand: true },
    });
    const qty = new Map(balances.map((b) => [`${b.productId}|${b.locationId}`, b.qtyOnHand]));
    let fired = 0;
    let resolved = 0;
    for (const s of settings) {
      const r = await this.alertState.apply(
        this.prisma,
        s.productId,
        s.locationId,
        qty.get(`${s.productId}|${s.locationId}`) ?? '0',
        s.minLevel,
      );
      if (r === 'FIRED') fired++;
      if (r === 'RESOLVED') resolved++;
    }
    // An alert for a place or product that no longer has a reorder level, or is no longer active, has nothing to wait for.
    const live = new Set(settings.map((s) => `${s.productId}|${s.locationId}`));
    const open = await this.prisma.alertState.findMany({
      where: { type: 'LOW_STOCK', resolvedAt: null },
      select: { id: true, productId: true, locationId: true },
    });
    const stale = open.filter((a) => !live.has(`${a.productId}|${a.locationId}`)).map((a) => a.id);
    if (stale.length > 0) {
      await this.prisma.alertState.updateMany({
        where: { id: { in: stale } },
        data: { resolvedAt: new Date() },
      });
      resolved += stale.length;
    }
    return { checked: settings.length, fired, resolved };
  }

  /**
   * One alert per threshold per batch per place. A batch is given the most urgent threshold that applies today, so a lot
   * that arrives with three weeks left raises the 30-day alert, not both. Once expired, the earlier warnings are closed.
   * Alerts for a batch that is used up are closed too.
   */
  async expiryScan(today: string = businessDate()) {
    const [warn1, warn2] = [
      await this.settings.getNumber('inventory.expiryWarnDays1'),
      await this.settings.getNumber('inventory.expiryWarnDays2'),
    ];
    const rows = await this.prisma.batchBalance.findMany({
      where: {
        qty: { gt: 0 },
        batch: {
          expiryDate: { not: null, lte: bdToDate(addDays(today, Math.max(warn1, warn2))) },
          product: { isActive: true },
        },
      },
      select: {
        batchId: true,
        locationId: true,
        batch: { select: { productId: true, expiryDate: true } },
      },
    });
    const fired: Record<ExpiryType, number> = { NEAR_EXPIRY_90: 0, NEAR_EXPIRY_30: 0, EXPIRED: 0 };
    for (const r of rows) {
      const days = daysBetween(today, dateToBd(r.batch.expiryDate!));
      const type: ExpiryType | null =
        days < 0
          ? 'EXPIRED'
          : days <= Math.min(warn1, warn2)
            ? 'NEAR_EXPIRY_30'
            : days <= Math.max(warn1, warn2)
              ? 'NEAR_EXPIRY_90'
              : null;
      if (!type) continue;
      const res = await this.prisma.alertState.createMany({
        data: [
          { type, productId: r.batch.productId, locationId: r.locationId, batchId: r.batchId },
        ],
        skipDuplicates: true,
      });
      fired[type] += res.count;
      if (type === 'EXPIRED')
        await this.prisma.alertState.updateMany({
          where: {
            batchId: r.batchId,
            locationId: r.locationId,
            type: { in: ['NEAR_EXPIRY_90', 'NEAR_EXPIRY_30'] },
            resolvedAt: null,
          },
          data: { resolvedAt: new Date() },
        });
    }
    const open = await this.prisma.alertState.findMany({
      where: { type: { in: EXPIRY_TYPES }, resolvedAt: null, batchId: { not: null } },
      select: { id: true, batchId: true, locationId: true },
    });
    let resolved = 0;
    if (open.length > 0) {
      const left = await this.prisma.batchBalance.findMany({
        where: { batchId: { in: [...new Set(open.map((o) => o.batchId!))] }, qty: { gt: 0 } },
        select: { batchId: true, locationId: true },
      });
      const have = new Set(left.map((l) => `${l.batchId}|${l.locationId}`));
      const done = open.filter((o) => !have.has(`${o.batchId}|${o.locationId}`)).map((o) => o.id);
      if (done.length > 0) {
        await this.prisma.alertState.updateMany({
          where: { id: { in: done } },
          data: { resolvedAt: new Date() },
        });
        resolved = done.length;
      }
    }
    return { checked: rows.length, fired, resolved };
  }

  // ------------------------------------------------------------------------------------------------ telling people

  /** Everyone who should hear about stock at a place: Admin and Operations Manager, and the staff (and Sales Manager) who work there. */
  private async recipientsFor(locationId: string): Promise<string[]> {
    const users = await this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        OR: [
          { role: { in: ['ADMIN', 'OPS_MANAGER'] } },
          {
            role: { in: ['STORE_ATTENDANT', 'FARM_MANAGER', 'SALES_MANAGER'] },
            locations: { some: { locationId } },
          },
        ],
      },
      select: { id: true },
    });
    return users.map((u) => u.id);
  }

  /**
   * Tells people about alerts that have fired and not yet been announced. Each alert is claimed first, so two workers (or
   * two overlapping runs) never announce it twice; if telling fails the claim is released and the next run tries again.
   * Low stock is one message per product and place; expiry is one message per kind and place, listing every batch.
   */
  async dispatchPending(): Promise<{ lowStock: number; expiry: number }> {
    const pending = await this.prisma.alertState.findMany({
      where: { notifiedAt: null, resolvedAt: null },
      orderBy: { firedAt: 'asc' },
      take: 500,
    });
    let lowStock = 0;
    let expiry = 0;
    const groups = new Map<string, typeof pending>();
    for (const a of pending) {
      const key = a.type === 'LOW_STOCK' ? `LOW|${a.id}` : `${a.type}|${a.locationId}`;
      groups.set(key, [...(groups.get(key) ?? []), a]);
    }
    for (const alerts of groups.values()) {
      const now = new Date();
      // Claim and read back in one statement: exactly the rows this run changed. Reading back by `notifiedAt = now`
      // let two runs in the same millisecond both take the alert and tell everyone twice.
      const mine = await this.prisma.alertState.updateManyAndReturn({
        where: { id: { in: alerts.map((a) => a.id) }, notifiedAt: null, resolvedAt: null },
        data: { notifiedAt: now },
      });
      if (mine.length === 0) continue;
      try {
        if (mine[0]!.type === 'LOW_STOCK') {
          await this.tellLowStock(mine[0]!);
          lowStock++;
        } else {
          await this.tellExpiry(mine);
          expiry++;
        }
      } catch (e) {
        this.logger.error(`Could not announce stock alert(s): ${(e as Error).message}`);
        await this.prisma.alertState.updateMany({
          where: { id: { in: mine.map((m) => m.id) }, notifiedAt: now },
          data: { notifiedAt: null },
        });
      }
    }
    return { lowStock, expiry };
  }

  private async tellLowStock(a: { productId: string; locationId: string }): Promise<void> {
    const [product, location, balance, setting] = await Promise.all([
      this.prisma.product.findUniqueOrThrow({
        where: { id: a.productId },
        select: { name: true, baseUom: true },
      }),
      this.prisma.location.findUniqueOrThrow({
        where: { id: a.locationId },
        select: { name: true },
      }),
      this.prisma.stockBalance.findUnique({
        where: { productId_locationId: { productId: a.productId, locationId: a.locationId } },
        select: { qtyOnHand: true },
      }),
      this.prisma.reorderSetting.findUnique({
        where: { productId_locationId: { productId: a.productId, locationId: a.locationId } },
        select: { minLevel: true },
      }),
    ]);
    const qty = qtyText(balance?.qtyOnHand ?? '0');
    const min = qtyText(setting?.minLevel ?? '0');
    const unit = product.baseUom.toLowerCase();
    for (const userId of await this.recipientsFor(a.locationId)) {
      await this.notifications.notify(userId, 'alert.low_stock', {
        title: `Low stock: ${product.name}`,
        body: `${product.name} at ${location.name} is down to ${qty} ${unit} (minimum ${min}).`,
        link: `/inventory/products/${a.productId}`,
        entityType: 'Product',
        entityId: a.productId,
        severity: 'WARNING',
        emailTemplate: 'alert.low_stock',
        emailVars: { product: product.name, location: location.name, qty, unit, min },
      });
    }
  }

  private async tellExpiry(
    alerts: { type: string; productId: string; locationId: string; batchId: string | null }[],
  ): Promise<void> {
    const type = alerts[0]!.type as ExpiryType;
    const locationId = alerts[0]!.locationId;
    const [location, warn1, warn2] = [
      await this.prisma.location.findUniqueOrThrow({
        where: { id: locationId },
        select: { name: true },
      }),
      await this.settings.getNumber('inventory.expiryWarnDays1'),
      await this.settings.getNumber('inventory.expiryWarnDays2'),
    ];
    const batches = await this.prisma.batchBalance.findMany({
      where: { batchId: { in: alerts.map((a) => a.batchId!) }, locationId },
      select: {
        qty: true,
        batch: {
          select: {
            batchNo: true,
            expiryDate: true,
            product: { select: { name: true, baseUom: true } },
          },
        },
      },
      orderBy: { batch: { expiryDate: 'asc' } },
    });
    if (batches.length === 0) return;
    const lines = batches.map(
      (b) =>
        `• ${b.batch.product.name}, batch ${b.batch.batchNo}: ${qtyText(b.qty)} ${b.batch.product.baseUom.toLowerCase()}, ${
          type === 'EXPIRED' ? 'expired' : 'expires'
        } ${formatBusinessDate(dateToBd(b.batch.expiryDate!))}`,
    );
    const shown = lines.slice(0, MAX_LINES);
    if (lines.length > MAX_LINES) shown.push(`…and ${lines.length - MAX_LINES} more.`);
    const items = shown.join('\n');
    const n = batches.length;
    const window =
      type === 'NEAR_EXPIRY_30'
        ? `${Math.min(warn1, warn2)} days`
        : `${Math.max(warn1, warn2)} days`;
    const title =
      type === 'EXPIRED'
        ? `${n} batch${n === 1 ? ' has' : 'es have'} expired at ${location.name}`
        : `${n} batch${n === 1 ? '' : 'es'} will expire within ${window} at ${location.name}`;
    const notifyType = type === 'EXPIRED' ? 'alert.expired' : 'alert.expiry';
    for (const userId of await this.recipientsFor(locationId)) {
      await this.notifications.notify(userId, notifyType, {
        title,
        body: items,
        link: '/inventory',
        entityType: 'Location',
        entityId: locationId,
        severity: type === 'EXPIRED' ? 'CRITICAL' : 'WARNING',
        emailTemplate: notifyType,
        emailVars: { location: location.name, count: n, window, items },
      });
    }
  }
}

function addDays(bd: string, n: number): string {
  const d = bdToDate(bd);
  d.setUTCDate(d.getUTCDate() + n);
  return dateToBd(d);
}
