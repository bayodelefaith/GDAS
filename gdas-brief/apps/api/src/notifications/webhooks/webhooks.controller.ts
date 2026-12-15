import { Body, Controller, Headers, HttpCode, Post, Query } from '@nestjs/common';
import { Public, RateLimit } from '../../auth/decorators';
import { WebhooksService } from './webhooks.service';

/**
 * Provider callbacks. Open to the internet by design (no session), so every call is checked inside the service and the
 * route is rate limited. CSRF is skipped for this prefix in `bootstrap.ts`.
 */
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  /** Amazon SNS posts SES events here, as text/plain JSON (parsed as text in `bootstrap.ts`). */
  @Public()
  @RateLimit({ limit: 600, windowSeconds: 60, by: 'ip', name: 'webhook-ses' })
  @Post('ses')
  @HttpCode(200)
  ses(@Body() body: unknown) {
    return this.webhooks.handleSes(body);
  }

  /** Brevo's email events. The secret may come as a bearer token, a header or `?token=`. */
  @Public()
  @RateLimit({ limit: 600, windowSeconds: 60, by: 'ip', name: 'webhook-brevo' })
  @Post('brevo')
  @HttpCode(200)
  brevo(
    @Body() body: unknown,
    @Headers('authorization') authorization: string | undefined,
    @Headers('x-webhook-secret') header: string | undefined,
    @Query('token') token: string | undefined,
  ) {
    const bearer = authorization?.replace(/^Bearer\s+/i, '');
    return this.webhooks.handleBrevo(bearer ?? header ?? token, body);
  }

  /** The SMS gateway's delivery reports. The secret may come as a header or as `?token=`. */
  @Public()
  @RateLimit({ limit: 600, windowSeconds: 60, by: 'ip', name: 'webhook-sms' })
  @Post('sms')
  @HttpCode(200)
  sms(
    @Body() body: Record<string, unknown>,
    @Headers('x-webhook-secret') header: string | undefined,
    @Query('token') token: string | undefined,
  ) {
    return this.webhooks.handleSms(header ?? token, body ?? {});
  }
}
