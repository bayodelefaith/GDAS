import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { PermanentSendError, type SmsGateway, type SmsMessage } from './providers';

type GatewayMessage = SmsMessage & { senderId: string };

/** Development: writes the message to the log and "sends" nothing. */
export class LogSmsProvider implements SmsGateway {
  private readonly logger = new Logger('LogSmsProvider');

  async send(m: GatewayMessage): Promise<{ providerMessageId: string }> {
    this.logger.log(`SMS from ${m.senderId} to ${m.to}: ${m.text}`);
    return { providerMessageId: `log-${randomBytes(6).toString('hex')}` };
  }

  async balance(): Promise<{ balance: number; currency: string }> {
    return { balance: 9999, currency: 'LOG' };
  }
}

type FetchLike = (
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

/**
 * The wording in plain SMS characters. One character outside them (₦, a curly quote) turns the whole text into the long form,
 * which holds 70 characters a page instead of 160 and costs more, and some networks show ₦ as a question mark. Names with
 * marks, such as Ọlá, are left as they are: `unicode` then says the long form is needed.
 */
export function smsText(text: string): { text: string; unicode: boolean } {
  const plain = text
    .replace(/₦\s?/g, 'N')
    .replace(/[‘’‛]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/\u00a0/g, ' ');
  return { text: plain, unicode: !GSM.test(plain) };
}
/** The GSM 03.38 alphabet and its extension table. */
const GSM =
  /^[@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&'()*+,\-./0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà^{}\\[~\]|€]*$/;

/** Long enough for a slow gateway; without a limit a stuck connection would hold up every text behind it. */
const TIMEOUT_MS = 30_000;

/**
 * BulkSMSNigeria, the company GDAS uses (D45). Written from its public API v2 description (bulksmsnigeria.com/api) and not
 * yet run against a real account. `fetch` is injectable for tests.
 */
export class BulkSmsNigeriaProvider implements SmsGateway {
  constructor(
    private readonly opts: { apiKey: string; callbackUrl?: string | undefined },
    private readonly fetchFn: FetchLike = fetch as unknown as FetchLike,
  ) {}

  private call(path: string, body?: unknown) {
    return this.fetchFn(`https://www.bulksmsnigeria.com/api/v2${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${this.opts.apiKey}`,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }

  async send(m: GatewayMessage): Promise<{ providerMessageId: string }> {
    const { text, unicode } = smsText(m.text);
    const res = await this.call('/sms', {
      from: m.senderId,
      to: m.to.replace(/^\+/, ''), // 2348031234567, without the plus
      body: text,
      ...(unicode ? { unicode: true } : {}),
      ...(this.opts.callbackUrl ? { callback_url: this.opts.callbackUrl } : {}),
    });
    const body = (await res.json().catch(() => ({}))) as {
      status?: string;
      code?: string;
      message?: string;
      data?: { message_id?: string | number };
      error?: { message?: string; description?: string };
    };
    if (res.ok && body.status === 'success' && body.data?.message_id !== undefined)
      return { providerMessageId: String(body.data.message_id) };
    const why = body.error?.description ?? body.error?.message ?? body.message;
    const reason = `BulkSMSNigeria ${body.code ?? res.status}: ${why ?? 'no reason given'}`;
    // 422 is a refused number, sender ID or message: asking again changes nothing. Anything else (a wrong key, no money
    // left, the same text twice within a minute, an outage) may be put right, so the queue tries again later.
    if (res.status === 422) throw new PermanentSendError(reason);
    throw new Error(reason);
  }

  async balance(): Promise<{ balance: number; currency: string }> {
    const res = await this.call('/balance');
    const body = (await res.json().catch(() => ({}))) as {
      balance?: { total_balance?: number | string };
      error?: { message?: string };
    };
    const total = Number(body.balance?.total_balance ?? NaN);
    if (!res.ok || !Number.isFinite(total))
      throw new Error(
        `BulkSMSNigeria ${res.status}: ${body.error?.message ?? 'the balance could not be read'}`,
      );
    return { balance: total, currency: 'NGN' };
  }
}

/** Termii. Written from Termii's public API description and not yet run against a real account. */
export class TermiiSmsProvider implements SmsGateway {
  constructor(
    private readonly opts: { apiKey: string; baseUrl: string },
    private readonly fetchFn: FetchLike = fetch as unknown as FetchLike,
  ) {}

  private url(path: string): string {
    return `${this.opts.baseUrl.replace(/\/+$/, '')}${path}`;
  }

  async send(m: GatewayMessage): Promise<{ providerMessageId: string }> {
    const { text, unicode } = smsText(m.text);
    const res = await this.fetchFn(this.url('/api/sms/send'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: this.opts.apiKey,
        to: m.to.replace(/^\+/, ''), // Termii wants 2348031234567, without the plus
        from: m.senderId,
        sms: text,
        type: unicode ? 'unicode' : 'plain',
        channel: 'generic',
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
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
      { signal: AbortSignal.timeout(TIMEOUT_MS) },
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
