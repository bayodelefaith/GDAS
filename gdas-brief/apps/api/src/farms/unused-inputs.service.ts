import { Injectable, Logger } from '@nestjs/common';
import { ErrorCode, Role, addBusinessDays, businessDate, dec } from '@gdas/shared';
import { AppError } from '../common/app-error';
import { bdToDate, dateToBd } from '../common/business-date';
import type { AuthUser } from '../common/request-context';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { assertFarmAccess } from './farm-access';

// TODO(GDAS): after how many days without use should a farm be prompted to send an input back? docs/13 C5 leaves it to a
// setting; `farms.unusedInputDays` defaults to 14.
const DEFAULT_UNUSED_DAYS = 14;
const DEFAULT_EXPIRY_DAYS = 30;

export interface UnusedInput {
  productId: string;
  productName: string;
  baseUom: string;
  qtyOnHand: string;
  /** Why it is listed: not used for a while, close to expiry, or both. */
  reasons: ('NOT_USED' | 'EXPIRING')[];
  lastUsedOn: string | null;
  nearestExpiry: string | null;
  /** The latest requisition it came on with something left to send back; the "Return to store" button uses it. */
  requisition: { id: string; number: string; lineId: string; returnable: string } | null;
}

/**
 * Inputs sitting unused at a farm (docs/13 C5, docs/14 D14): stock the farm holds that came on a requisition and has not
 * been used for `farms.unusedInputDays`, and stock there expiring within `inventory.expiryWarnDays2` days. Each line points
 * at the requisition it can go back on. Quantities only. Once a week the farm manager is reminded in the app.
 */
@Injectable()
export class UnusedInputsService {
  private readonly logger = new Logger(UnusedInputsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
  ) {}

  private async num(key: string, fallback: number): Promise<number> {
    try {
      return await this.settings.getNumber(key);
    } catch {
      return fallback;
    }
  }

  async forFarm(farmId: string, user: AuthUser | null, today: string = businessDate()) {
    const farm = await this.prisma.farm.findUnique({ where: { id: farmId } });
    if (!farm) throw new AppError(ErrorCode.NOT_FOUND, 'Farm not found.');
    if (user) assertFarmAccess(user, farm);
    const [unusedDays, expiryDays] = await Promise.all([
      this.num('farms.unusedInputDays', DEFAULT_UNUSED_DAYS),
      this.num('inventory.expiryWarnDays2', DEFAULT_EXPIRY_DAYS),
    ]);
    const quietSince = bdToDate(addBusinessDays(today, -unusedDays));
    const expiryBy = bdToDate(addBusinessDays(today, expiryDays));
    const loc = farm.locationId;

    const balances = await this.prisma.stockBalance.findMany({
      where: { locationId: loc, qtyOnHand: { gt: 0 }, product: { type: { not: 'PRODUCE' } } },
      select: {
        productId: true,
        qtyOnHand: true,
        product: { select: { name: true, baseUom: true } },
      },
    });
    if (balances.length === 0)
      return { farmId, unusedDays, expiryDays, items: [] as UnusedInput[] };
    const ids = balances.map((b) => b.productId);
    const [lastUse, firstIn, expiring, reqLines] = await Promise.all([
      this.prisma.stockMovement.groupBy({
        by: ['productId'],
        where: { locationId: loc, productId: { in: ids }, type: 'FARM_USE' },
        _max: { businessDate: true },
      }),
      this.prisma.stockMovement.groupBy({
        by: ['productId'],
        where: { locationId: loc, productId: { in: ids }, type: 'TRANSFER_IN' },
        _max: { businessDate: true },
      }),
      this.prisma.batchBalance.findMany({
        where: {
          locationId: loc,
          qty: { gt: 0 },
          batch: { productId: { in: ids }, expiryDate: { not: null, lte: expiryBy } },
        },
        select: { batch: { select: { productId: true, expiryDate: true } } },
      }),
      this.prisma.requisitionLine.findMany({
        where: {
          productId: { in: ids },
          qtyIssued: { gt: 0 },
          requisition: {
            requestingLocationId: loc,
            status: { in: ['PARTIALLY_ISSUED', 'ISSUED'] },
          },
        },
        select: {
          id: true,
          productId: true,
          qtyIssued: true,
          requisition: { select: { id: true, number: true, createdAt: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    const returning = reqLines.length
      ? await this.prisma.transferLine.findMany({
          where: {
            transfer: {
              kind: 'REQUISITION_RETURN',
              status: { not: 'CANCELLED' },
              requisitionId: { in: [...new Set(reqLines.map((l) => l.requisition.id))] },
            },
          },
          select: {
            productId: true,
            qtyRequested: true,
            qtySent: true,
            qtyReceived: true,
            transfer: { select: { requisitionId: true } },
          },
        })
      : [];
    const backFor = (requisitionId: string, productId: string) =>
      returning
        .filter((r) => r.transfer.requisitionId === requisitionId && r.productId === productId)
        .reduce(
          (a, r) => a.plus((r.qtyReceived ?? r.qtySent ?? r.qtyRequested).toString()),
          dec(0),
        );

    const items: UnusedInput[] = [];
    for (const b of balances) {
      const used =
        lastUse.find((x) => x._max && x.productId === b.productId)?._max.businessDate ?? null;
      const arrived = firstIn.find((x) => x.productId === b.productId)?._max.businessDate ?? null;
      const line = reqLines
        .map((l) => ({
          l,
          returnable: dec(l.qtyIssued.toString()).minus(backFor(l.requisition.id, l.productId)),
        }))
        .find((x) => x.l.productId === b.productId && x.returnable.gt(0));
      const exp = expiring
        .filter((e) => e.batch.productId === b.productId)
        .map((e) => e.batch.expiryDate!)
        .sort((x, y) => x.getTime() - y.getTime())[0];
      const reasons: UnusedInput['reasons'] = [];
      // Not used for a while: it came on a requisition, arrived before the quiet period, and nothing was used since.
      if (line && arrived && arrived <= quietSince && (!used || used <= quietSince))
        reasons.push('NOT_USED');
      if (exp) reasons.push('EXPIRING');
      if (reasons.length === 0) continue;
      items.push({
        productId: b.productId,
        productName: b.product.name,
        baseUom: b.product.baseUom,
        qtyOnHand: b.qtyOnHand.toString(),
        reasons,
        lastUsedOn: used ? dateToBd(used) : null,
        nearestExpiry: exp ? dateToBd(exp) : null,
        requisition: line
          ? {
              id: line.l.requisition.id,
              number: line.l.requisition.number,
              lineId: line.l.id,
              returnable: (line.returnable.lt(b.qtyOnHand.toString())
                ? line.returnable
                : dec(b.qtyOnHand.toString())
              ).toFixed(3),
            }
          : null,
      });
    }
    items.sort((a, b) => (a.nearestExpiry ?? '9999').localeCompare(b.nearestExpiry ?? '9999'));
    return { farmId, unusedDays, expiryDays, items };
  }

  /** Mondays: each farm's manager is told, in the app, what is sitting unused or close to expiry. Once a week each. */
  async runWeekly(today: string = businessDate()) {
    const farms = await this.prisma.farm.findMany({
      where: { isActive: true },
      select: { id: true, name: true, locationId: true, managerUserId: true },
    });
    let sent = 0;
    for (const farm of farms) {
      const { items } = await this.forFarm(farm.id, null, today);
      if (items.length === 0) continue;
      const people = farm.managerUserId
        ? [farm.managerUserId]
        : (
            await this.prisma.user.findMany({
              where: {
                status: 'ACTIVE',
                role: Role.FARM_MANAGER,
                locations: { some: { locationId: farm.locationId } },
              },
              select: { id: true },
            })
          ).map((u) => u.id);
      for (const userId of people) {
        const key = `farm_unused_inputs:${farm.id}:${userId}:${today}`;
        const claimed = await this.prisma.alertDispatch.createMany({
          data: [{ key }],
          skipDuplicates: true,
        });
        if (claimed.count === 0) continue;
        try {
          await this.notifications.notify(userId, 'farm.unused_inputs', {
            title: `${farm.name}: ${items.length} input${items.length === 1 ? '' : 's'} to use or send back`,
            body: items
              .slice(0, 10)
              .map(
                (i) =>
                  `- ${i.productName}: ${i.qtyOnHand} ${i.baseUom.toLowerCase()}${
                    i.reasons.includes('EXPIRING') ? `, expires ${i.nearestExpiry}` : ''
                  }${i.reasons.includes('NOT_USED') ? ', not used lately' : ''}`,
              )
              .join('\n'),
            link: '/farms',
            entityType: 'Farm',
            entityId: farm.id,
            severity: items.some((i) => i.reasons.includes('EXPIRING')) ? 'WARNING' : 'INFO',
          });
          sent++;
        } catch (e) {
          await this.prisma.alertDispatch.deleteMany({ where: { key } });
          this.logger.error(
            `Could not send the unused inputs reminder for ${farm.name}: ${(e as Error).message}`,
          );
        }
      }
    }
    return { sent };
  }
}
