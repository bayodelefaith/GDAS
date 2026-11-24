import { Injectable, Logger } from '@nestjs/common';
import { Role, businessDate, formatBusinessDate } from '@gdas/shared';
import { bdToDate } from '../common/business-date';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

const addDays = (bd: string, n: number): string => {
  const d = bdToDate(bd);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * The morning supply digest (docs/modules/supply.md §6). The supply officer hears what is due today and tomorrow and what is not
 * yet sourced; the Admin and Operations Manager hear what is waiting on them: collections with no price, trips with no cost and
 * delivered orders not yet invoiced. One message per person per day, and only when there is something to say.
 */
@Injectable()
export class SupplyDigestService {
  private readonly logger = new Logger(SupplyDigestService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private async claim(key: string): Promise<boolean> {
    const r = await this.prisma.alertDispatch.createMany({ data: [{ key }], skipDuplicates: true });
    return r.count === 1;
  }

  async run(today: string = businessDate()) {
    const tomorrow = addDays(today, 1);
    const open = ['ORDERED', 'SOURCED', 'DISPATCHED'] as const;
    const [dueToday, dueTomorrow, notSourced, unpriced, noTripCost, notInvoiced] =
      await Promise.all([
        this.prisma.supplyOrder.count({
          where: { status: { in: [...open] }, requiredDate: bdToDate(today) },
        }),
        this.prisma.supplyOrder.count({
          where: { status: { in: [...open] }, requiredDate: bdToDate(tomorrow) },
        }),
        this.prisma.supplyOrder.count({
          where: { status: 'ORDERED', requiredDate: { lte: bdToDate(tomorrow) } },
        }),
        this.prisma.supplySourcing.count({
          where: {
            purchasePricePerKg: null,
            source: { type: 'EXTERNAL' },
            line: { supplyOrder: { status: { not: 'CANCELLED' } } },
          },
        }),
        this.prisma.deliveryTrip.count({ where: { cost: null } }),
        this.prisma.supplyOrder.count({
          where: { status: 'DELIVERED', destinationType: 'EXTERNAL_BUYER' },
        }),
      ]);

    let told = 0;
    const officerLines = [
      dueToday ? `- ${dueToday} order${dueToday === 1 ? '' : 's'} due today` : null,
      dueTomorrow ? `- ${dueTomorrow} order${dueTomorrow === 1 ? '' : 's'} due tomorrow` : null,
      notSourced
        ? `- ${notSourced} order${notSourced === 1 ? '' : 's'} due by tomorrow and not yet sourced`
        : null,
    ].filter((x): x is string => x !== null);
    if (officerLines.length) {
      const officers = await this.prisma.user.findMany({
        where: { status: 'ACTIVE', role: Role.SUPPLY_OFFICER },
        select: { id: true, name: true },
      });
      for (const o of officers) {
        const key = `supply_digest:${o.id}:${today}`;
        if (!(await this.claim(key))) continue;
        try {
          await this.notifications.notify(o.id, 'supply.deliveries_due', {
            title: 'Supply orders to deal with',
            body: officerLines.join('\n'),
            link: '/supply/orders',
            severity: notSourced ? 'WARNING' : 'INFO',
            emailTemplate: 'supply.deliveries_due',
            emailVars: {
              name: o.name,
              date: formatBusinessDate(today),
              items: officerLines.join('\n'),
            },
          });
          told++;
        } catch (e) {
          await this.prisma.alertDispatch.deleteMany({ where: { key } });
          this.logger.error(`Could not send the supply digest to ${o.id}: ${(e as Error).message}`);
        }
      }
    }

    const managerLines = [
      unpriced ? `- ${unpriced} collection${unpriced === 1 ? '' : 's'} with no price yet` : null,
      noTripCost ? `- ${noTripCost} trip${noTripCost === 1 ? '' : 's'} with no cost yet` : null,
      notInvoiced
        ? `- ${notInvoiced} delivered order${notInvoiced === 1 ? '' : 's'} not yet invoiced`
        : null,
    ].filter((x): x is string => x !== null);
    if (managerLines.length) {
      const managers = await this.prisma.user.findMany({
        where: { status: 'ACTIVE', role: { in: [Role.ADMIN, Role.OPS_MANAGER] } },
        select: { id: true },
      });
      for (const m of managers) {
        const key = `supply_money_digest:${m.id}:${today}`;
        if (!(await this.claim(key))) continue;
        try {
          await this.notifications.notify(m.id, 'supply.to_do', {
            title: 'Supply: waiting on you',
            body: managerLines.join('\n'),
            link: '/supply/orders',
            severity: 'INFO',
          });
          told++;
        } catch (e) {
          await this.prisma.alertDispatch.deleteMany({ where: { key } });
          this.logger.error(`Could not send the supply digest to ${m.id}: ${(e as Error).message}`);
        }
      }
    }
    return { told, dueToday, dueTomorrow, notSourced, unpriced, noTripCost, notInvoiced };
  }
}
