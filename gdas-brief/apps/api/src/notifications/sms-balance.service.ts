import { Inject, Injectable, Logger } from '@nestjs/common';
import { businessDate } from '@gdas/shared';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { NotificationsService } from './notifications.service';
import { SMS_PROVIDER, type SmsProvider } from './providers/providers';

/**
 * The daily SMS balance check (docs/modules/notifications §3, §4). When the balance is below `notifications.smsLowBalance`
 * every Admin is told, once a day, by the bell and by email. If the gateway cannot be reached the job fails, so the Jobs
 * screen shows it, rather than quietly concluding that all is well.
 */
@Injectable()
export class SmsBalanceService {
  private readonly logger = new Logger(SmsBalanceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
    @Inject(SMS_PROVIDER) private readonly sms: SmsProvider,
  ) {}

  async check(today: string = businessDate()): Promise<{
    balance: number | null;
    currency: string | null;
    threshold: number;
    low: boolean;
    announced: boolean;
  }> {
    const threshold = await this.settings.getNumber('notifications.smsLowBalance');
    // No SMS company is set up, or texts are off: there is no balance to check.
    if (await this.sms.problem())
      return { balance: null, currency: null, threshold, low: false, announced: false };
    const { balance, currency } = await this.sms.balance();
    const low = balance < threshold;
    if (!low) return { balance, currency, threshold, low, announced: false };

    const key = `sms_balance:${today}`;
    const first = await this.prisma.alertDispatch.createMany({
      data: [{ key }],
      skipDuplicates: true,
    });
    if (first.count === 0) return { balance, currency, threshold, low, announced: false };
    try {
      const admins = await this.prisma.user.findMany({
        where: { role: 'ADMIN', status: 'ACTIVE' },
        select: { id: true },
      });
      for (const a of admins)
        await this.notifications.notify(a.id, 'alert.sms_balance_low', {
          title: 'The SMS balance is low',
          body: `The SMS balance is ${balance} ${currency}, below the warning level of ${threshold}. Top up so messages keep going out.`,
          link: '/settings/messages',
          severity: 'WARNING',
          emailTemplate: 'alert.sms_balance_low',
          emailVars: { balance, currency, threshold },
        });
    } catch (e) {
      await this.prisma.alertDispatch.deleteMany({ where: { key } });
      this.logger.error(`Could not announce the low SMS balance: ${(e as Error).message}`);
      throw e;
    }
    return { balance, currency, threshold, low, announced: true };
  }
}
