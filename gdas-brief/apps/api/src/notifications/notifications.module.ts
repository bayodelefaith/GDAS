import { Global, Module } from '@nestjs/common';
import { APP_ENV } from '../config/app-config.module';
import type { Env } from '../config/env';
import { CustomerMessagesController } from './customer-messages.controller';
import { CustomerMessagesService } from './customer-messages.service';
import { MessageDeliveryService } from './message-delivery.service';
import { MessagesLogController } from './messages-log.controller';
import { MessagesLogService } from './messages-log.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { BrevoEmailProvider } from './providers/brevo-email.provider';
import { EMAIL_PROVIDER, SMS_PROVIDER } from './providers/providers';
import { SesEmailProvider } from './providers/ses-email.provider';
import { LogSmsProvider, TermiiSmsProvider } from './providers/sms.providers';
import { SmtpEmailProvider } from './providers/smtp-email.provider';
import { SmsBalanceService } from './sms-balance.service';
import { TemplatesController } from './templates.controller';
import { TemplatesService } from './templates.service';
import { WebhooksController } from './webhooks/webhooks.controller';
import { WebhooksService } from './webhooks/webhooks.service';

/**
 * Notifications. The API queues messages; the worker (which adds `EmailProcessor` and `SmsProcessor`) delivers them.
 * Which email and SMS provider runs is chosen by `EMAIL_PROVIDER` and `SMS_PROVIDER` (the config refuses to start in
 * production with the development ones).
 */
@Global()
@Module({
  controllers: [
    NotificationsController,
    CustomerMessagesController,
    TemplatesController,
    MessagesLogController,
    WebhooksController,
  ],
  providers: [
    NotificationsService,
    MessageDeliveryService,
    CustomerMessagesService,
    TemplatesService,
    MessagesLogService,
    WebhooksService,
    SmsBalanceService,
    {
      provide: EMAIL_PROVIDER,
      inject: [APP_ENV],
      useFactory: (env: Env) =>
        env.EMAIL_PROVIDER === 'brevo'
          ? new BrevoEmailProvider(env.EMAIL_FROM, env.BREVO_API_KEY!)
          : env.EMAIL_PROVIDER === 'ses'
            ? SesEmailProvider.create({
                from: env.EMAIL_FROM,
                region: env.SES_REGION!,
                accessKeyId: env.SES_ACCESS_KEY_ID!,
                secretAccessKey: env.SES_SECRET_ACCESS_KEY!,
              })
            : SmtpEmailProvider.create({
                from: env.EMAIL_FROM,
                host: env.SMTP_HOST!,
                port: env.SMTP_PORT!,
              }),
    },
    {
      provide: SMS_PROVIDER,
      inject: [APP_ENV],
      useFactory: (env: Env) =>
        env.SMS_PROVIDER === 'termii'
          ? new TermiiSmsProvider({ apiKey: env.TERMII_API_KEY!, baseUrl: env.TERMII_BASE_URL! })
          : new LogSmsProvider(),
    },
  ],
  exports: [
    NotificationsService,
    MessageDeliveryService,
    CustomerMessagesService,
    SmsBalanceService,
    EMAIL_PROVIDER,
    SMS_PROVIDER,
  ],
})
export class NotificationsModule {}
