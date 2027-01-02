import nodemailer from 'nodemailer';
import type { SendEmailCommand } from '@aws-sdk/client-sesv2';
import { describe, expect, it } from 'vitest';
import { PermanentSendError } from './providers';
import { SesEmailProvider, type SesLikeClient } from './ses-email.provider';
import {
  BulkSmsNigeriaProvider,
  LogSmsProvider,
  TermiiSmsProvider,
  smsText,
} from './sms.providers';
import { SmtpEmailProvider } from './smtp-email.provider';

const message = {
  to: ['ade@example.com'],
  cc: ['boss@example.com'],
  subject: 'Your receipt',
  text: 'Thanks for shopping.',
  html: '<p>Thanks for shopping.</p>',
  attachments: [
    {
      filename: 'Receipt CAT-R-1.pdf',
      content: Buffer.from('%PDF-1.4 fake'),
      contentType: 'application/pdf',
    },
  ],
};

describe('SMTP email provider (Mailpit in development)', () => {
  it('hands the server the sender, recipients, both bodies and the attachment, and returns the message id', async () => {
    let captured: Record<string, unknown> | undefined;
    const transport = {
      sendMail: async (opts: Record<string, unknown>) => {
        captured = opts;
        return { messageId: '<abc@example.com>' };
      },
    } as never;
    const out = await new SmtpEmailProvider('GDAS <notifications@example.com>', transport).send(
      message,
    );
    expect(out.providerMessageId).toBe('<abc@example.com>');
    expect(captured).toMatchObject({
      from: 'GDAS <notifications@example.com>',
      to: ['ade@example.com'],
      cc: ['boss@example.com'],
      subject: 'Your receipt',
      text: 'Thanks for shopping.',
      html: '<p>Thanks for shopping.</p>',
    });
    expect((captured!.attachments as { filename: string; contentType: string }[])[0]).toMatchObject(
      {
        filename: 'Receipt CAT-R-1.pdf',
        contentType: 'application/pdf',
      },
    );
  });

  it("builds a real MIME message with the attachment (nodemailer's own JSON transport)", async () => {
    const transport = nodemailer.createTransport({ jsonTransport: true });
    const out = await new SmtpEmailProvider('GDAS <notifications@example.com>', transport).send(
      message,
    );
    expect(out.providerMessageId).toBeTruthy();
  });

  it('a 5xx reply from the server is permanent, a 4xx or a dropped connection is retried', async () => {
    const failing = (err: object) =>
      ({ sendMail: async () => Promise.reject(Object.assign(new Error('nope'), err)) }) as never;
    await expect(
      new SmtpEmailProvider('a@b.co', failing({ responseCode: 550 })).send(message),
    ).rejects.toBeInstanceOf(PermanentSendError);
    await expect(
      new SmtpEmailProvider('a@b.co', failing({ code: 'EENVELOPE' })).send(message),
    ).rejects.toBeInstanceOf(PermanentSendError);
    for (const err of [{ responseCode: 421 }, { code: 'ECONNECTION' }, { code: 'ETIMEDOUT' }]) {
      const e = await new SmtpEmailProvider('a@b.co', failing(err)).send(message).catch((x) => x);
      expect(e).toBeInstanceOf(Error);
      expect(e).not.toBeInstanceOf(PermanentSendError);
    }
  });
});

describe('SES email provider', () => {
  const fake = (result: { MessageId?: string } | Error) => {
    const sent: SendEmailCommand[] = [];
    const client: SesLikeClient = {
      send: async (c) => {
        sent.push(c);
        if (result instanceof Error) throw result;
        return result;
      },
    };
    return { client, sent };
  };

  it('sends raw MIME with the attachment, and returns the SES message id', async () => {
    const { client, sent } = fake({ MessageId: 'ses-123' });
    const out = await new SesEmailProvider('GDAS <notifications@example.com>', client).send(
      message,
    );
    expect(out.providerMessageId).toBe('ses-123');
    const input = sent[0]!.input;
    expect(input.FromEmailAddress).toBe('GDAS <notifications@example.com>');
    expect(input.Destination).toEqual({
      ToAddresses: ['ade@example.com'],
      CcAddresses: ['boss@example.com'],
    });
    const mime = Buffer.from(input.Content!.Raw!.Data!).toString('utf8');
    expect(mime).toContain('Subject: Your receipt');
    expect(mime).toContain('Receipt CAT-R-1.pdf');
    expect(mime).toContain('application/pdf');
    expect(mime).toContain('Thanks for shopping.');
  });

  it('a rejected message is permanent; throttling and config problems are retried', async () => {
    const named = (name: string) => Object.assign(new Error(name), { name });
    await expect(
      new SesEmailProvider('a@b.co', fake(named('MessageRejected')).client).send(message),
    ).rejects.toBeInstanceOf(PermanentSendError);
    for (const n of [
      'ThrottlingException',
      'MailFromDomainNotVerifiedException',
      'AccountSuspendedException',
      'TimeoutError',
    ]) {
      const e = await new SesEmailProvider('a@b.co', fake(named(n)).client)
        .send(message)
        .catch((x) => x);
      expect(e, n).not.toBeInstanceOf(PermanentSendError);
    }
  });
});

describe('SMS providers', () => {
  type Call = {
    url: string;
    init?: { method?: string; headers?: Record<string, string>; body?: string };
  };
  const fakeFetch = (status: number, body: object) => {
    const calls: Call[] = [];
    const fn = async (
      url: string,
      init?: { method?: string; headers?: Record<string, string>; body?: string },
    ) => {
      calls.push({ url, init });
      return { ok: status >= 200 && status < 300, status, json: async () => body };
    };
    return { fn: fn as never, calls };
  };

  it('puts the wording in plain SMS characters, and asks for the long form only when a name needs it', () => {
    expect(smsText('GDAS: you owe ₦12,500.00 – “please” pay Ade’s bill…')).toEqual({
      text: 'GDAS: you owe N12,500.00 - "please" pay Ade\'s bill...',
      unicode: false,
    });
    expect(smsText('Thank you, Ọláńrewájú')).toEqual({
      text: 'Thank you, Ọláńrewájú',
      unicode: true,
    });
  });

  it('BulkSMSNigeria: posts with the key as a bearer token and returns the message id', async () => {
    const { fn, calls } = fakeFetch(200, {
      status: 'success',
      code: 'BSNG-0000',
      data: { message_id: 90125, cost: 4, currency: 'NGN' },
    });
    const out = await new BulkSmsNigeriaProvider(
      { apiKey: 'KEY', callbackUrl: 'https://app.example.test/hook?token=t' },
      fn,
    ).send({ to: '+2348031234567', text: 'You paid ₦500', senderId: 'GDAS' });
    expect(out.providerMessageId).toBe('90125');
    expect(calls[0]!.url).toBe('https://www.bulksmsnigeria.com/api/v2/sms');
    expect(calls[0]!.init!.headers).toMatchObject({ Authorization: 'Bearer KEY' });
    expect(JSON.parse(calls[0]!.init!.body!)).toEqual({
      from: 'GDAS',
      to: '2348031234567',
      body: 'You paid N500',
      callback_url: 'https://app.example.test/hook?token=t',
    });
  });

  it('BulkSMSNigeria: a refused message is permanent; a repeat, a bad key or an outage is retried', async () => {
    const send = (status: number) =>
      new BulkSmsNigeriaProvider(
        { apiKey: 'K' },
        fakeFetch(status, { status: 'error', code: 'BSNG-2002', error: { message: 'why' } }).fn,
      )
        .send({ to: '+2348031234567', text: 't', senderId: 'GDAS' })
        .catch((e) => e);
    expect(await send(422)).toBeInstanceOf(PermanentSendError);
    expect((await send(422)).message).toBe('BulkSMSNigeria BSNG-2002: why');
    // 200 with no success in it (a login page, say) is not a sent message.
    for (const s of [200, 401, 402, 409, 429, 500]) {
      const e = await send(s);
      expect(e, String(s)).toBeInstanceOf(Error);
      expect(e, String(s)).not.toBeInstanceOf(PermanentSendError);
    }
  });

  it('BulkSMSNigeria: reads the balance, and says so when it cannot', async () => {
    const at = (status: number, body: object) =>
      new BulkSmsNigeriaProvider({ apiKey: 'K' }, fakeFetch(status, body).fn).balance();
    expect(
      await at(200, { data: { status: 'success' }, balance: { total_balance: 1250.5 } }),
    ).toEqual({ balance: 1250.5, currency: 'NGN' });
    await expect(at(200, {})).rejects.toThrow('could not be read');
    await expect(at(401, { error: { message: 'Invalid token' } })).rejects.toThrow('Invalid token');
  });

  it('Termii: posts the message without the plus sign and returns its id', async () => {
    const { fn, calls } = fakeFetch(200, {
      code: 'ok',
      message_id: 'm-1',
      message: 'Successfully Sent',
      balance: 99,
    });
    const out = await new TermiiSmsProvider(
      { apiKey: 'KEY', baseUrl: 'https://api.example.test/' },
      fn,
    ).send({ to: '+2348031234567', text: 'Hello', senderId: 'GDAS' });
    expect(out.providerMessageId).toBe('m-1');
    expect(calls[0]!.url).toBe('https://api.example.test/api/sms/send');
    expect(JSON.parse(calls[0]!.init!.body!)).toMatchObject({
      api_key: 'KEY',
      to: '2348031234567',
      from: 'GDAS',
      sms: 'Hello',
      type: 'plain',
      channel: 'generic',
    });
  });

  it('Termii: a refused number is permanent; a bad key or an outage is retried', async () => {
    const send = (status: number) =>
      new TermiiSmsProvider(
        { apiKey: 'K', baseUrl: 'https://x.test' },
        fakeFetch(status, { message: 'why' }).fn,
      )
        .send({ to: '+2348031234567', text: 't', senderId: 'GDAS' })
        .catch((e) => e);
    expect(await send(400)).toBeInstanceOf(PermanentSendError);
    expect(await send(422)).toBeInstanceOf(PermanentSendError);
    for (const s of [401, 403, 429, 500, 503]) {
      const e = await send(s);
      expect(e, String(s)).toBeInstanceOf(Error);
      expect(e, String(s)).not.toBeInstanceOf(PermanentSendError);
    }
  });

  it('Termii: reads the balance', async () => {
    const { fn, calls } = fakeFetch(200, { user: 'GDAS', balance: '1250.5', currency: 'NGN' });
    expect(
      await new TermiiSmsProvider({ apiKey: 'a b', baseUrl: 'https://x.test' }, fn).balance(),
    ).toEqual({ balance: 1250.5, currency: 'NGN' });
    expect(calls[0]!.url).toBe('https://x.test/api/get-balance?api_key=a%20b');
  });

  it('the log provider sends nothing and always has balance', async () => {
    const log = new LogSmsProvider();
    expect(
      (await log.send({ to: '+2348031234567', text: 'hi', senderId: 'GDAS' })).providerMessageId,
    ).toMatch(/^log-/);
    expect((await log.balance()).balance).toBeGreaterThan(0);
  });
});
