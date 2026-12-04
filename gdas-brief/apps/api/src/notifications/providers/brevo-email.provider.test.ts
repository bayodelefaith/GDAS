import { describe, expect, it } from 'vitest';
import { BrevoEmailProvider, parseSender } from './brevo-email.provider';
import { PermanentSendError } from './providers';

const message = {
  to: ['ade@example.com'],
  cc: ['boss@example.com'],
  subject: 'Your receipt',
  text: 'Thanks for shopping.',
  html: '<p>Thanks for shopping.</p>',
  attachments: [
    { filename: 'R.pdf', content: Buffer.from('%PDF-1.4'), contentType: 'application/pdf' },
  ],
};

const answering = (status: number, body: object) => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { calls, fetcher };
};

describe('Brevo email provider', () => {
  it('reads the sender name and address from EMAIL_FROM', () => {
    expect(parseSender('GDAS <notifications@example.com>')).toEqual({
      name: 'GDAS',
      email: 'notifications@example.com',
    });
    expect(parseSender('"GDAS Stores" <a@b.co>')).toEqual({ name: 'GDAS Stores', email: 'a@b.co' });
    expect(parseSender('a@b.co')).toEqual({ email: 'a@b.co' });
  });

  it('posts the message with the key, both bodies and the attachment in base64', async () => {
    const { calls, fetcher } = answering(201, { messageId: '<123@smtp-relay.mailin.fr>' });
    const out = await new BrevoEmailProvider('GDAS <n@example.com>', 'k-1', fetcher).send(message);
    expect(out.providerMessageId).toBe('<123@smtp-relay.mailin.fr>');
    expect(calls[0]!.url).toBe('https://api.brevo.com/v3/smtp/email');
    expect((calls[0]!.init.headers as Record<string, string>)['api-key']).toBe('k-1');
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      sender: { name: 'GDAS', email: 'n@example.com' },
      to: [{ email: 'ade@example.com' }],
      cc: [{ email: 'boss@example.com' }],
      subject: 'Your receipt',
      textContent: 'Thanks for shopping.',
      htmlContent: '<p>Thanks for shopping.</p>',
      attachment: [{ name: 'R.pdf', content: Buffer.from('%PDF-1.4').toString('base64') }],
    });
  });

  it('gives up at once on a bad message, but retries a bad key, no credit or an outage', async () => {
    const send = (status: number, code: string) =>
      new BrevoEmailProvider(
        'n@example.com',
        'k',
        answering(status, { code, message: code }).fetcher,
      ).send(message);
    await expect(send(400, 'invalid_parameter')).rejects.toBeInstanceOf(PermanentSendError);
    for (const [status, code] of [
      [401, 'unauthorized'],
      [402, 'not_enough_credits'],
      [429, 'too_many_requests'],
      [500, 'internal'],
    ] as const) {
      const e = await send(status, code).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(Error);
      expect(e).not.toBeInstanceOf(PermanentSendError);
    }
  });
});
