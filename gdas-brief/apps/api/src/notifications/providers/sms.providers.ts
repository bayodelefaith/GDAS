import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { PermanentSendError, type SmsMessage, type SmsProvider } from './providers';

/** Development: writes the message to the log and "sends" nothing. */
export class LogSmsProvider implements SmsProvider {
  private readonly logger = new Logger('LogSmsProvider');

  async send(m: SmsMessage): Promise<{ providerMessageId: string }> {
    this.logger.log(`SMS from ${m.senderId} to ${m.to}: ${m.text}`);
    return { providerMessageId: `log-${randomBytes(6).toString('hex')}` };
  }

  async balance(): Promise<{ balance: number; currency: string }> {
    return { balance: 9999, currency: 'LOG' };
  }
}

type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

/**
 * Termii (the Nigerian SMS gateway). Written from Termii's public API description and NOT yet run against a real account
 * (docs/PROGRESS.md "Needs GDAS input": the account and the "GDAS" sender ID). `fetch` is injectable for tests.
 */
export class TermiiSmsProvider implements SmsProvider {
  constructor(
    private readonly opts: { apiKey: string; baseUrl: string },
    private readonly fetchFn: FetchLike = fetch as unknown as FetchLike,
  ) {}

  private url(path: string): string {
    return `${this.opts.baseUrl.replace(/\/+$/, '')}${path}`;
  }

  async send(m: SmsMessage): Promise<{ providerMessageId: string }> {
    const res = await this.fetchFn(this.url('/api/sms/send'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: this.opts.apiKey,
        to: m.to.replace(/^\+/, ''), // Termii wants 2348031234567, without the plus
        from: m.senderId,
        sms: m.text,
        type: 'plain',
        channel: 'generic',
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      message_id?: string;
      message?: string;
      code?: string;
    };
    if (res.ok && (body.code === undefined || body.code === 'ok') && body.message_id) {
      return { providerMessageId: body.message_id };
    }
    const reason = `Termii ${res.status}: ${body.message ?? 'no reason given'}`;
    // A refused number or message will not improve; a bad key or Termii being down might.
    if (res.status === 400 || res.status === 422) throw new PermanentSendError(reason);
    throw new Error(reason);
  }

  async balance(): Promise<{ balance: number; currency: string }> {
    const res = await this.fetchFn(
      this.url(`/api/get-balance?api_key=${encodeURIComponent(this.opts.apiKey)}`),
    );
    const body = (await res.json().catch(() => ({}))) as {
      balance?: number | string;
      currency?: string;
    };
    if (!res.ok || body.balance === undefined)
      throw new Error(`Termii balance check failed (${res.status})`);
    return { balance: Number(body.balance), currency: body.currency ?? 'NGN' };
  }
}
