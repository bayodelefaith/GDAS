import { Injectable, Logger } from '@nestjs/common';
import { Role, addBusinessDays, businessDate, formatBusinessDate } from '@gdas/shared';
import { bdToDate, dateToBd } from '../common/business-date';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

// TODO(GDAS): how many days may a farm sale wait for a price before the Admin and Operations Manager are reminded?
// docs/13 #5 suggests 2; it is the setting `farms.unpricedSaleAlertDays`.
const DEFAULT_DAYS = 2;

/**
 * Farm sales nobody has priced never become revenue (docs/13 #5). Once a day, the Admin and Operations Manager are told how
 * many have waited longer than `farms.unpricedSaleAlertDays`, and the oldest. One reminder per person per day.
 */
@Injectable()
export class UnpricedFarmSalesService {
  private readonly logger = new Logger(UnpricedFarmSalesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
  ) {}

  private async days(): Promise<number> {
    try {
      return await this.settings.getNumber('farms.unpricedSaleAlertDays');
    } catch {
      return DEFAULT_DAYS; // not seeded yet
    }
  }

  /** Sales still waiting for a price, dated on or before `cutoff`. */
  async waiting(cutoff: string) {
    return this.prisma.farmSale.findMany({
      where: { status: 'RECORDED', date: { lte: bdToDate(cutoff) } },
      orderBy: { date: 'asc' },
      select: { number: true, date: true, farm: { select: { name: true } } },
    });
  }

  async run(today: string = businessDate()) {
    const days = await this.days();
    const sales = await this.waiting(addBusinessDays(today, -days));
    if (sales.length === 0) return { waiting: 0, sent: 0 };
    const oldest = dateToBd(sales[0]!.date);
    const people = await this.prisma.user.findMany({
      where: { status: 'ACTIVE', role: { in: [Role.ADMIN, Role.OPS_MANAGER] } },
      select: { id: true },
    });
    let sent = 0;
    for (const p of people) {
      const key = `farm_sales_unpriced:${p.id}:${today}`;
      const claimed = await this.prisma.alertDispatch.createMany({
        data: [{ key }],
        skipDuplicates: true,
      });
      if (claimed.count === 0) continue;
      try {
        await this.notifications.notify(p.id, 'farm.sales_unpriced', {
          title: `${sales.length} farm sale${sales.length === 1 ? '' : 's'} waiting for a price`,
          body: [
            `Waiting more than ${days} day${days === 1 ? '' : 's'}; the oldest is from ${formatBusinessDate(oldest)}.`,
            ...sales
              .slice(0, 10)
              .map((s) => `- ${s.number}, ${s.farm.name}, ${formatBusinessDate(dateToBd(s.date))}`),
            ...(sales.length > 10 ? [`and ${sales.length - 10} more`] : []),
          ].join('\n'),
          link: '/farms/sales?status=RECORDED',
          entityType: 'FarmSale',
          severity: 'WARNING',
        });
        sent++;
      } catch (e) {
        await this.prisma.alertDispatch.deleteMany({ where: { key } });
        this.logger.error(
          `Could not send the unpriced farm sales reminder: ${(e as Error).message}`,
        );
      }
    }
    return { waiting: sales.length, sent };
  }
}
