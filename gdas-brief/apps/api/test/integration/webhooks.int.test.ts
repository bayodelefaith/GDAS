import { createSign, generateKeyPairSync, randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Role } from '@gdas/shared';
import { snsStringToSign, type SnsMessage } from '../../src/notifications/webhooks/sns';
import { smsWebhookToken } from '../../src/notifications/sms-accounts.service';
import { exampleEnv } from '../helpers/env';
import { startTestApp, type TestApp } from '../helpers/harness';

const TOPIC = 'arn:aws:sns:eu-west-1:123456789012:gdas-ses';
const SECRET = 'a-long-enough-shared-secret';
const CERT_URL = 'https://sns.eu-west-1.amazonaws.com/SimpleNotificationService-test.pem';
const SUBSCRIBE_URL = 'https://sns.eu-west-1.amazonaws.com/?Action=ConfirmSubscription&Token=abc';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PUBLIC_PEM = publicKey.export({ type: 'spki', format: 'pem' }).toString();

const sign = (m: Omit<SnsMessage, 'Signature'>): SnsMessage => {
  const draft = { ...m, Signature: '' } as SnsMessage;
  const s = createSign('RSA-SHA256');
  s.update(snsStringToSign(draft), 'utf8');
  return { ...draft, Signature: s.sign(privateKey, 'base64') };
};
const notification = (event: object, over: Partial<SnsMessage> = {}): SnsMessage =>
  sign({
    Type: 'Notification',
    MessageId: randomBytes(6).toString('hex'),
    TopicArn: TOPIC,
    Subject: 'Amazon SES Email Event Notification',
    Message: JSON.stringify(event),
    Timestamp: new Date().toISOString(),
    SignatureVersion: '2',
    SigningCertURL: CERT_URL,
    ...over,
  });

/** Phase 3, slice 6: what the mail and SMS providers tell us after sending. */
describe('provider webhooks', () => {
  let t: TestApp;
  let off: TestApp; // an app with no webhook settings at all
  let adminId: string;
  const realFetch = globalThis.fetch;
  let fetched: string[] = [];
  const tag = randomBytes(3).toString('hex');
  let n = 0;

  beforeAll(async () => {
    t = await startTestApp({ env: { SES_WEBHOOK_TOPIC_ARN: TOPIC } });
    off = await startTestApp();
    adminId = (await t.createUser({ role: Role.ADMIN })).id;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fetched = [];
  });
  afterAll(async () => {
    await t?.close();
    await off?.close();
  });

  /** Amazon's certificate and confirmation address answer from here; any other address goes to the real network. */
  const stubAmazon = (opts: { cert?: 'ok' | 'down' } = {}) =>
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.startsWith(CERT_URL)) {
        fetched.push(url);
        return url === CERT_URL && opts.cert !== 'down'
          ? new Response(PUBLIC_PEM, { status: 200 })
          : new Response('nope', { status: 500 });
      }
      if (url === SUBSCRIBE_URL) {
        fetched.push(url);
        return new Response('<ConfirmSubscriptionResponse/>', { status: 200 });
      }
      return realFetch(input, init);
    });

  const message = (o: {
    channel?: 'EMAIL' | 'SMS';
    status?: 'QUEUED' | 'SENT' | 'DELIVERED' | 'FAILED' | 'BOUNCED';
    provider?: string;
    lastError?: string;
  }) =>
    t.prisma.outboundMessage.create({
      data: {
        channel: o.channel ?? 'EMAIL',
        templateKey: 'po.send',
        templateVersion: 1,
        toAddress: o.channel === 'SMS' ? '+2348030000009' : `v-${tag}-${++n}@example.com`,
        body: 'Hello',
        attachmentFileIds: [],
        status: o.status ?? 'SENT',
        providerMessageId: o.provider ?? `prov-${tag}-${++n}`,
        lastError: o.lastError ?? null,
        ...(['SENT', 'DELIVERED'].includes(o.status ?? 'SENT') ? { sentAt: new Date() } : {}),
      },
    });
  const reload = (id: string) => t.prisma.outboundMessage.findUniqueOrThrow({ where: { id } });
  const failureBells = (id: string) =>
    t.prisma.inAppNotification.findMany({
      where: { userId: adminId, type: 'alert.message_failed', entityId: id },
    });
  /** Posts like Amazon does: the JSON as the body, labelled text/plain. */
  const ses = (app: TestApp, m: unknown) =>
    app
      .http()
      .post('/api/v1/webhooks/ses')
      .set('Content-Type', 'text/plain; charset=UTF-8')
      .send(typeof m === 'string' ? m : JSON.stringify(m));
  const delivery = (id: string, at = '2026-11-23T10:00:05.000Z') => ({
    notificationType: 'Delivery',
    mail: { messageId: id },
    delivery: { timestamp: at },
  });
  const bounce = (id: string, type = 'Permanent') => ({
    notificationType: 'Bounce',
    mail: { messageId: id },
    bounce: {
      bounceType: type,
      bouncedRecipients: [{ emailAddress: 'x@example.com', diagnosticCode: '550 no such user' }],
    },
  });

  // ============================================================================== SES through SNS
  describe('SES events through SNS', () => {
    it('is switched off (404) until a topic is configured', async () => {
      stubAmazon();
      const r = await ses(off, notification(delivery('x')));
      expect(r.status).toBe(404);
    });

    it('needs no session and no CSRF token, and accepts the JSON Amazon sends as text/plain', async () => {
      stubAmazon();
      const m = await message({});
      const r = await ses(t, notification(delivery(m.providerMessageId!)));
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect((await reload(m.id)).status).toBe('DELIVERED');
    });

    it('also accepts a JSON content type', async () => {
      stubAmazon();
      const m = await message({});
      const r = await t
        .http()
        .post('/api/v1/webhooks/ses')
        .send(notification(delivery(m.providerMessageId!)));
      expect(r.status).toBe(200);
      expect((await reload(m.id)).status).toBe('DELIVERED');
    });

    describe('refuses anything that cannot prove it came from Amazon, and changes nothing', () => {
      const untouched = async (
        fn: (providerId: string) => Promise<{ status: number }>,
        status: number,
      ) => {
        stubAmazon();
        const m = await message({});
        expect((await fn(m.providerMessageId!)).status).toBe(status);
        const after = await reload(m.id);
        expect([after.status, after.deliveredAt, after.lastError]).toEqual(['SENT', null, null]);
      };

      it('text that is not a notification', async () => {
        await untouched(() => ses(t, 'hello'), 400);
        await untouched(() => ses(t, '{"Type":"Notification"}'), 400);
      });
      it('a message for another topic', async () => {
        await untouched(
          (id) => ses(t, notification(delivery(id), { TopicArn: 'arn:aws:sns:eu-west-1:1:other' })),
          403,
        );
      });
      it('a certificate address that is not Amazon’s', async () => {
        await untouched(
          (id) =>
            ses(
              t,
              notification(delivery(id), { SigningCertURL: 'https://evil.example.com/cert.pem' }),
            ),
          403,
        );
        expect(fetched).toEqual([]);
      });
      it('a signature that does not match the content', async () => {
        await untouched(
          (id) => ses(t, { ...notification(delivery(id)), Message: JSON.stringify(bounce(id)) }),
          403,
        );
      });
      it('a signature made with another key', async () => {
        const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
        await untouched((id) => {
          const m = notification(delivery(id));
          const s = createSign('RSA-SHA256');
          s.update(snsStringToSign(m), 'utf8');
          return ses(t, { ...m, Signature: s.sign(other.privateKey, 'base64') });
        }, 403);
      });
      it('when the certificate cannot be fetched', async () => {
        const m = await message({});
        stubAmazon({ cert: 'down' });
        const r = await ses(
          t,
          notification(delivery(m.providerMessageId!), { SigningCertURL: `${CERT_URL}?down` }),
        );
        expect(r.status).toBe(403);
        expect((await reload(m.id)).status).toBe('SENT');
      });
    });

    it('confirms the subscription when Amazon asks, but only at an Amazon address', async () => {
      stubAmazon();
      const confirm = (url: string) =>
        ses(
          t,
          sign({
            Type: 'SubscriptionConfirmation',
            MessageId: randomBytes(6).toString('hex'),
            TopicArn: TOPIC,
            Message: 'You have chosen to subscribe',
            Timestamp: new Date().toISOString(),
            Token: 'tok',
            SubscribeURL: url,
            SignatureVersion: '2',
            SigningCertURL: CERT_URL,
          }),
        );
      const ok = await confirm(SUBSCRIBE_URL);
      expect(ok.status).toBe(200);
      expect(ok.body).toEqual({ ok: true, confirmed: true });
      expect(fetched).toContain(SUBSCRIBE_URL);
      fetched = [];
      const bad = await confirm('https://internal.example/?Action=ConfirmSubscription');
      expect(bad.status).toBe(403);
      expect(fetched).not.toContain('https://internal.example/?Action=ConfirmSubscription');
    });

    describe('delivery', () => {
      it('marks a sent email delivered, at the time Amazon gives', async () => {
        stubAmazon();
        const m = await message({});
        await ses(t, notification(delivery(m.providerMessageId!, '2026-11-23T10:00:05.000Z')));
        const after = await reload(m.id);
        expect(after.status).toBe('DELIVERED');
        expect(after.deliveredAt).toEqual(new Date('2026-11-23T10:00:05.000Z'));
      });

      it('a repeat of the same event changes nothing', async () => {
        stubAmazon();
        const m = await message({});
        await ses(t, notification(delivery(m.providerMessageId!, '2026-11-23T10:00:05.000Z')));
        const again = await ses(
          t,
          notification(delivery(m.providerMessageId!, '2026-11-23T11:00:00.000Z')),
        );
        expect(again.body.handled).toBe('already known');
        expect((await reload(m.id)).deliveredAt).toEqual(new Date('2026-11-23T10:00:05.000Z'));
      });

      it('does not touch a message that failed or is still waiting', async () => {
        stubAmazon();
        const failed = await message({ status: 'FAILED' });
        const waiting = await message({ status: 'QUEUED' });
        await ses(t, notification(delivery(failed.providerMessageId!)));
        await ses(t, notification(delivery(waiting.providerMessageId!)));
        expect((await reload(failed.id)).status).toBe('FAILED');
        expect((await reload(waiting.id)).status).toBe('QUEUED');
      });
    });

    describe('bounces', () => {
      it('a permanent bounce marks the message bounced, keeps the reason and tells Admin once', async () => {
        stubAmazon();
        const m = await message({});
        const first = await ses(t, notification(bounce(m.providerMessageId!)));
        expect(first.body.handled).toBe('bounced');
        const after = await reload(m.id);
        expect([after.status, after.lastError]).toEqual(['BOUNCED', 'Bounced: 550 no such user']);
        const bells = await failureBells(m.id);
        expect(bells).toHaveLength(1);
        expect(bells[0]!.body).toContain('failed: Bounced: 550 no such user');
        // Amazon retries events it thinks were not received: the second one must not alert again.
        const second = await ses(t, notification(bounce(m.providerMessageId!)));
        expect(second.body.handled).toBe('already known');
        expect(await failureBells(m.id)).toHaveLength(1);
      });

      it('a bounce after delivery still counts', async () => {
        stubAmazon();
        const m = await message({ status: 'DELIVERED' });
        await ses(t, notification(bounce(m.providerMessageId!)));
        expect((await reload(m.id)).status).toBe('BOUNCED');
      });

      it('a delivery that arrives after the bounce does not undo it', async () => {
        stubAmazon();
        const m = await message({});
        await ses(t, notification(bounce(m.providerMessageId!)));
        await ses(t, notification(delivery(m.providerMessageId!)));
        expect((await reload(m.id)).status).toBe('BOUNCED');
      });

      it('a temporary bounce (a full mailbox) is left to Amazon to retry', async () => {
        stubAmazon();
        const m = await message({});
        const r = await ses(t, notification(bounce(m.providerMessageId!, 'Transient')));
        expect(r.body.handled).toBe('temporary bounce');
        expect((await reload(m.id)).status).toBe('SENT');
        expect(await failureBells(m.id)).toHaveLength(0);
      });
    });

    it('a spam complaint is recorded on the message and Admin is told once; the status stays', async () => {
      stubAmazon();
      const m = await message({ status: 'DELIVERED' });
      const complaint = {
        notificationType: 'Complaint',
        mail: { messageId: m.providerMessageId },
        complaint: { complainedRecipients: [{ emailAddress: 'x@example.com' }] },
      };
      expect((await ses(t, notification(complaint))).body.handled).toBe('complaint');
      expect((await ses(t, notification(complaint))).body.handled).toBe('already known');
      const after = await reload(m.id);
      expect([after.status, after.lastError]).toEqual([
        'DELIVERED',
        'The recipient marked this email as spam.',
      ]);
      expect(await failureBells(m.id)).toHaveLength(1);
    });

    it('an event for a message we do not know, or one we do not act on, is answered 200 so Amazon stops retrying', async () => {
      stubAmazon();
      const unknown = await ses(t, notification(delivery('no-such-message')));
      expect([unknown.status, unknown.body.handled]).toEqual([200, 'unknown message']);
      const send = await ses(
        t,
        notification({ notificationType: 'Send', mail: { messageId: 'x' } }),
      );
      expect([send.status, send.body.handled]).toEqual([200, 'ignored']);
    });

    it('only acts on email: an SMS with the same provider id is left alone', async () => {
      stubAmazon();
      const sms = await message({ channel: 'SMS', provider: `shared-${tag}` });
      await ses(t, notification(delivery(`shared-${tag}`)));
      expect((await reload(sms.id)).status).toBe('SENT');
    });
  });

  // ============================================================================== SMS delivery reports
  describe('SMS delivery reports', () => {
    /** Worked out from the server's key; it is part of the address given to the SMS company. */
    const SECRET = smsWebhookToken(exampleEnv().FIELD_ENCRYPTION_KEY!);
    const report = (body: object, o: { header?: string; token?: string; app?: TestApp } = {}) => {
      const req = (o.app ?? t)
        .http()
        .post(`/api/v1/webhooks/sms${o.token ? `?token=${o.token}` : ''}`);
      return (o.header ? req.set('x-webhook-secret', o.header) : req).send(body);
    };

    it('refuses a missing or wrong secret and changes nothing', async () => {
      const m = await message({ channel: 'SMS' });
      const body = { message_id: m.providerMessageId, status: 'delivered' };
      expect((await report(body)).status).toBe(403);
      expect((await report(body, { header: 'wrong-secret-wrong-secret' })).status).toBe(403);
      expect((await report(body, { token: 'wrong' })).status).toBe(403);
      expect((await reload(m.id)).status).toBe('SENT');
    });

    it('accepts the secret as a header or as ?token=', async () => {
      const a = await message({ channel: 'SMS' });
      const b = await message({ channel: 'SMS' });
      expect(
        (await report({ message_id: a.providerMessageId, status: 'DELIVERED' }, { header: SECRET }))
          .status,
      ).toBe(200);
      expect(
        (await report({ message_id: b.providerMessageId, status: 'DELIVERED' }, { token: SECRET }))
          .status,
      ).toBe(200);
      expect((await reload(a.id)).status).toBe('DELIVERED');
      expect((await reload(b.id)).status).toBe('DELIVERED');
      expect((await reload(a.id)).deliveredAt).not.toBeNull();
    });

    it("reads BulkSMSNigeria's report, in its own words", async () => {
      const at = (m: { providerMessageId: string | null }, delivery_status: string) => ({
        message_id: m.providerMessageId,
        recipient: '2348030000009',
        delivery_status,
      });
      for (const [said, handled, status] of [
        ['delivrd', 'delivered', 'DELIVERED'],
        ['success', 'delivered', 'DELIVERED'],
        ['undeliv', 'failed', 'FAILED'],
        ['rejectd', 'failed', 'FAILED'],
        ['acceptd', 'ignored', 'SENT'],
      ] as const) {
        const m = await message({ channel: 'SMS' });
        const r = await report(at(m, said), { token: SECRET });
        expect(r.body.handled, said).toBe(handled);
        expect((await reload(m.id)).status, said).toBe(status);
      }
    });

    it('marks an SMS the network did not deliver as failed, keeps the status text and tells Admin once', async () => {
      for (const status of ['Message Failed', 'rejected', 'Undelivered', 'expired']) {
        const m = await message({ channel: 'SMS' });
        const r = await report({ message_id: m.providerMessageId, status }, { header: SECRET });
        expect(r.body.handled, status).toBe('failed');
        const after = await reload(m.id);
        expect([after.status, after.lastError]).toEqual([
          'FAILED',
          `The network did not deliver the SMS (${status.toLowerCase()})`,
        ]);
        expect(await failureBells(m.id), status).toHaveLength(1);
        const again = await report({ message_id: m.providerMessageId, status }, { header: SECRET });
        expect(again.body.handled).toBe('already known');
        expect(await failureBells(m.id), status).toHaveLength(1);
      }
    });

    it('reads the message id from any of the usual fields', async () => {
      for (const field of ['message_id', 'messageId', 'id', 'request_id']) {
        const m = await message({ channel: 'SMS' });
        const r = await report(
          { [field]: m.providerMessageId, status: 'delivered' },
          { header: SECRET },
        );
        expect(r.body.handled, field).toBe('delivered');
      }
    });

    it('ignores progress reports, unknown messages, empty reports and a message that is not an SMS', async () => {
      const m = await message({ channel: 'SMS' });
      expect(
        (await report({ message_id: m.providerMessageId, status: 'sent' }, { header: SECRET })).body
          .handled,
      ).toBe('ignored');
      expect((await reload(m.id)).status).toBe('SENT');
      expect(
        (await report({ message_id: 'nope', status: 'delivered' }, { header: SECRET })).body
          .handled,
      ).toBe('unknown message');
      expect((await report({}, { header: SECRET })).body.handled).toBe('ignored');
      const mail = await message({ provider: `mail-${tag}` });
      expect(
        (await report({ message_id: `mail-${tag}`, status: 'delivered' }, { header: SECRET })).body
          .handled,
      ).toBe('unknown message');
      expect((await reload(mail.id)).status).toBe('SENT');
    });
  });
});

/** Brevo delivery reports (D36). */
describe('Brevo webhook', () => {
  const secret = 'brevo-shared-secret-123';
  let t: TestApp;
  let off: TestApp;
  beforeAll(async () => {
    t = await startTestApp({ env: { BREVO_WEBHOOK_SECRET: secret } });
    off = await startTestApp();
  });
  afterAll(async () => {
    await t?.close();
    await off?.close();
  });

  const sent = (providerMessageId: string) =>
    t.prisma.outboundMessage.create({
      data: {
        channel: 'EMAIL',
        templateKey: 'sale.receipt',
        templateVersion: 1,
        toAddress: 'ade@example.com',
        body: 'Hello',
        status: 'SENT',
        sentAt: new Date(),
        providerMessageId,
      },
    });
  const post = (app: TestApp, url: string, body: object) =>
    app.http().post(`/api/v1/webhooks/${url}`).send(body);

  it('marks messages delivered or bounced, and refuses a wrong or missing secret', async () => {
    const a = await sent('<a1@relay>');
    const b = await sent('<b2@relay>');
    expect((await post(t, 'brevo?token=wrong-secret-wrong', {})).status).toBe(403);
    expect((await post(t, 'brevo', {})).status).toBe(403);
    expect((await post(off, `brevo?token=${secret}`, {})).status).toBe(404);

    const ok = await post(t, `brevo?token=${secret}`, {
      event: 'delivered',
      'message-id': '<a1@relay>',
      ts_event: 1_800_000_000,
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.handled).toBe('delivered');
    expect((await t.prisma.outboundMessage.findUniqueOrThrow({ where: { id: a.id } })).status).toBe(
      'DELIVERED',
    );

    // Without angle brackets, and with the secret as a bearer token.
    const bounce = await t
      .http()
      .post('/api/v1/webhooks/brevo')
      .set('Authorization', `Bearer ${secret}`)
      .send({ event: 'hard_bounce', 'message-id': 'b2@relay', reason: 'mailbox unknown' });
    expect(bounce.body.handled).toBe('bounced');
    expect(await t.prisma.outboundMessage.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject(
      {
        status: 'BOUNCED',
        lastError: 'Bounced: mailbox unknown',
      },
    );
    const soft = await post(t, `brevo?token=${secret}`, {
      event: 'soft_bounce',
      'message-id': '<a1@relay>',
    });
    expect(soft.body.handled).toBe('ignored');
  });
});
