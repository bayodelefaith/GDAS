import { Injectable, Logger } from '@nestjs/common';
import { Role, businessDate, daysBetween, formatBusinessDate, nextServiceDue } from '@gdas/shared';
import { bdToDate, dateToBd } from '../common/business-date';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

/**
 * The morning farm digest (docs/modules/farms.md §4): to each farm's manager, the tasks due today or late, and the equipment
 * whose service is due. One email per person per farm per day: a second run, or two workers, tells nobody twice. Whether the
 * email goes at all is the person's own notification choice. Activities only, no money.
 */
@Injectable()
export class FarmDigestService {
  private readonly logger = new Logger(FarmDigestService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async run(today: string = businessDate()) {
    const farms = await this.prisma.farm.findMany({
      where: { isActive: true },
      select: { id: true, name: true, locationId: true, managerUserId: true },
    });
    let sent = 0;
    let farmsWithWork = 0;
    for (const farm of farms) {
      const [tasks, equipment] = await Promise.all([
        this.prisma.farmTask.findMany({
          where: { farmId: farm.id, status: 'OPEN', dueDate: { lte: bdToDate(today) } },
          orderBy: { dueDate: 'asc' },
        }),
        this.prisma.equipment.findMany({
          where: {
            farmId: farm.id,
            status: { not: 'RETIRED' },
            serviceIntervalDays: { not: null },
          },
        }),
      ]);
      const service = equipment
        .map((e) => ({
          name: e.name,
          due: nextServiceDue(
            e.lastServicedAt ? dateToBd(e.lastServicedAt) : null,
            e.serviceIntervalDays,
          ),
        }))
        .filter((e): e is { name: string; due: string } => e.due !== null && e.due <= today);
      if (tasks.length === 0 && service.length === 0) continue;
      farmsWithWork++;

      const late = tasks.filter((t) => dateToBd(t.dueDate) < today).length;
      const lines = [
        ...tasks.map((t) => {
          const due = dateToBd(t.dueDate);
          const days = daysBetween(due, today);
          return `- ${t.title}${days > 0 ? ` (${days} day${days === 1 ? '' : 's'} late)` : ' (today)'}`;
        }),
        ...service.map((e) => {
          const days = daysBetween(e.due, today);
          return `- Service ${e.name}${days > 0 ? ` (${days} day${days === 1 ? '' : 's'} late)` : ' (today)'}`;
        }),
      ];
      const recipients = await this.recipients(farm);
      for (const userId of recipients) {
        const key = `farm_digest:${farm.id}:${userId}:${today}`;
        const claimed = await this.prisma.alertDispatch.createMany({
          data: [{ key }],
          skipDuplicates: true,
        });
        if (claimed.count === 0) continue;
        try {
          const user = await this.prisma.user.findUnique({
            where: { id: userId },
            select: { name: true },
          });
          await this.notifications.notify(userId, 'task.farm_digest', {
            title: `${farm.name}: ${tasks.length + service.length} thing${tasks.length + service.length === 1 ? '' : 's'} to do`,
            body: lines.join('\n'),
            link: '/farms/calendar',
            entityType: 'Farm',
            entityId: farm.id,
            severity: late > 0 ? 'WARNING' : 'INFO',
            emailTemplate: 'task.farm_digest',
            emailVars: {
              name: user?.name ?? '',
              farm: farm.name,
              date: formatBusinessDate(today),
              count: tasks.length + service.length,
              late,
              items: lines.join('\n'),
            },
          });
          sent++;
        } catch (e) {
          await this.prisma.alertDispatch.deleteMany({ where: { key } });
          this.logger.error(
            `Could not send the farm digest for ${farm.name}: ${(e as Error).message}`,
          );
        }
      }
    }
    return { farms: farmsWithWork, told: sent };
  }

  /** The farm's named manager; failing that, every farm manager assigned to its store. */
  private async recipients(farm: {
    locationId: string;
    managerUserId: string | null;
  }): Promise<string[]> {
    if (farm.managerUserId) {
      const m = await this.prisma.user.findUnique({
        where: { id: farm.managerUserId },
        select: { status: true },
      });
      if (m?.status === 'ACTIVE') return [farm.managerUserId];
    }
    const users = await this.prisma.user.findMany({
      where: {
        status: 'ACTIVE',
        role: Role.FARM_MANAGER,
        locations: { some: { locationId: farm.locationId } },
      },
      select: { id: true },
    });
    return users.map((u) => u.id);
  }
}
