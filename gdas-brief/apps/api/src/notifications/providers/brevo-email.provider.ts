import { PermanentSendError, type EmailMessage, type EmailProvider } from './providers';

const SEND_URL = 'https://api.brevo.com/v3/smtp/email';
const TIMEOUT_MS = 30_000;

/** Reasons that will fail again however often we retry. A bad key or no credit left is NOT here: it gets retried. */
const PERMANENT_CODES = new Set(['invalid_parameter', 'missing_parameter']);

/** `GDAS <notifications@example.com>` (or a bare address) as Brevo's sender object. */
export function parseSender(from: string): { email: string; name?: string } {
  const m = /^\s*"?([^"<]*?)"?\s*<\s*([^>]+?)\s*>\s*$/.exec(from);
  if (!m) return { email: from.trim() };
  return m[1] ? { email: m[2]!, name: m[1] } : { email: m[2]! };
}

/**
 * Brevo transactional email over its HTTP API (D36). The sender address (EMAIL_FROM) must be verified in Brevo, with
 * the domain's SPF, DKIM and DMARC set up. `fetcher` can be replaced in tests.
 */
export class BrevoEmailProvider implements EmailProvider {
  constructor(
    private readonly from: string,
    private readonly apiKey: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async send(m: EmailMessage): Promise<{ providerMessageId: string }> {
    const body = {
      sender: parseSender(this.from),
      to: m.to.map((email) => ({ email })),
      ...(m.cc?.length ? { cc: m.cc.map((email) => ({ email })) } : {}),
      subject: m.subject,
      textContent: m.text,
      htmlContent: m.html,
      ...(m.attachments?.length
        ? {
            attachment: m.attachments.map((a) => ({
              name: a.filename,
              content: a.content.toString('base64'),
            })),
          }
        : {}),
    };
    const res = await this.fetcher(SEND_URL, {
      method: 'POST',
      headers: {
        'api-key': this.apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const answer = (await res.json().catch(() => ({}))) as {
      messageId?: string;
      code?: string;
      message?: string;
    };
    if (res.ok) return { providerMessageId: answer.messageId ?? 'brevo' };
    const why = `Brevo answered ${res.status}: ${answer.message ?? answer.code ?? 'no reason given'}`;
    if (res.status === 400 && PERMANENT_CODES.has(answer.code ?? ''))
      throw new PermanentSendError(why);
    throw new Error(why);
  }
}
