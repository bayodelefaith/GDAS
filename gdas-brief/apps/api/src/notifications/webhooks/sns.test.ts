import { createSign, generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  isTrustedSnsUrl,
  isTrustedSubscribeUrl,
  parseSesEvent,
  snsStringToSign,
  verifySnsSignature,
  type SnsMessage,
} from './sns';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });
const otherPem = other.publicKey.export({ type: 'spki', format: 'pem' }).toString();

const sign = (m: Omit<SnsMessage, 'Signature'>, algo: 'RSA-SHA1' | 'RSA-SHA256'): SnsMessage => {
  const draft = { ...m, Signature: '' } as SnsMessage;
  const s = createSign(algo);
  s.update(snsStringToSign(draft), 'utf8');
  return { ...draft, Signature: s.sign(privateKey, 'base64') };
};

const notification = {
  Type: 'Notification' as const,
  MessageId: 'm-1',
  TopicArn: 'arn:aws:sns:eu-west-1:123456789012:gdas-ses',
  Subject: 'Amazon SES Email Event Notification',
  Message: '{"notificationType":"Delivery"}',
  Timestamp: '2026-11-23T10:00:00.000Z',
  SignatureVersion: '1',
  SigningCertURL: 'https://sns.eu-west-1.amazonaws.com/SimpleNotificationService-abc.pem',
};

describe('SNS string to sign', () => {
  it('lists a notification’s fields in the documented order, leaving out a missing Subject', () => {
    const { Subject: _s, ...noSubject } = notification;
    expect(snsStringToSign({ ...noSubject, Signature: 'x' })).toBe(
      'Message\n{"notificationType":"Delivery"}\nMessageId\nm-1\nTimestamp\n2026-11-23T10:00:00.000Z\n' +
        'TopicArn\narn:aws:sns:eu-west-1:123456789012:gdas-ses\nType\nNotification\n',
    );
  });

  it('uses the confirmation fields for a subscription confirmation', () => {
    const text = snsStringToSign({
      Type: 'SubscriptionConfirmation',
      MessageId: 'm-2',
      TopicArn: 'arn:x',
      Message: 'hello',
      Timestamp: 't',
      Token: 'tok',
      SubscribeURL: 'https://sns.eu-west-1.amazonaws.com/?Action=ConfirmSubscription',
      SignatureVersion: '1',
      Signature: 's',
      SigningCertURL: 'u',
    });
    expect(text.split('\n').filter((_, i) => i % 2 === 0)).toEqual([
      'Message',
      'MessageId',
      'SubscribeURL',
      'Timestamp',
      'Token',
      'TopicArn',
      'Type',
      '',
    ]);
  });
});

describe('SNS signature check', () => {
  it('accepts a message signed by the key, for version 1 (SHA1) and version 2 (SHA256)', () => {
    expect(verifySnsSignature(sign(notification, 'RSA-SHA1'), publicPem)).toBe(true);
    const v2 = sign({ ...notification, SignatureVersion: '2' }, 'RSA-SHA256');
    expect(verifySnsSignature(v2, publicPem)).toBe(true);
  });

  it('refuses a message whose content was changed after signing', () => {
    const m = sign(notification, 'RSA-SHA1');
    expect(verifySnsSignature({ ...m, Message: '{"notificationType":"Bounce"}' }, publicPem)).toBe(
      false,
    );
  });

  it('refuses a message signed by another key', () => {
    expect(verifySnsSignature(sign(notification, 'RSA-SHA1'), otherPem)).toBe(false);
  });

  it('refuses an unknown signature version, a version that does not match the signature, garbage and a bad key', () => {
    const m = sign(notification, 'RSA-SHA1');
    expect(verifySnsSignature({ ...m, SignatureVersion: '3' }, publicPem)).toBe(false);
    expect(verifySnsSignature({ ...m, SignatureVersion: '2' }, publicPem)).toBe(false);
    expect(verifySnsSignature({ ...m, Signature: 'not base64 !!' }, publicPem)).toBe(false);
    expect(verifySnsSignature(m, 'not a key')).toBe(false);
  });
});

describe('trusted Amazon addresses', () => {
  it('trusts only https SNS hosts for the certificate', () => {
    expect(isTrustedSnsUrl('https://sns.eu-west-1.amazonaws.com/cert.pem')).toBe(true);
    expect(isTrustedSnsUrl('https://sns.cn-north-1.amazonaws.com.cn/cert.pem')).toBe(true);
    expect(isTrustedSnsUrl('http://sns.eu-west-1.amazonaws.com/cert.pem')).toBe(false);
    expect(isTrustedSnsUrl('https://sns.eu-west-1.amazonaws.com.evil.com/cert.pem')).toBe(false);
    expect(isTrustedSnsUrl('https://evil.com/sns.eu-west-1.amazonaws.com/cert.pem')).toBe(false);
    expect(isTrustedSnsUrl('https://sns.eu-west-1.amazonaws.com/cert.txt')).toBe(false);
    expect(isTrustedSnsUrl('not a url')).toBe(false);
  });

  it('trusts only https SNS hosts for the confirmation link', () => {
    expect(
      isTrustedSubscribeUrl('https://sns.eu-west-1.amazonaws.com/?Action=ConfirmSubscription'),
    ).toBe(true);
    expect(isTrustedSubscribeUrl('https://internal.example/?Action=ConfirmSubscription')).toBe(
      false,
    );
    expect(isTrustedSubscribeUrl('http://sns.eu-west-1.amazonaws.com/')).toBe(false);
  });
});

describe('reading an SES event', () => {
  const body = (o: object) => JSON.stringify({ mail: { messageId: 'ses-1' }, ...o });

  it('a delivery', () => {
    expect(
      parseSesEvent(
        body({ notificationType: 'Delivery', delivery: { timestamp: '2026-11-23T10:00:05.000Z' } }),
      ),
    ).toEqual({
      kind: 'DELIVERED',
      providerMessageId: 'ses-1',
      at: new Date('2026-11-23T10:00:05.000Z'),
    });
  });

  it('a permanent bounce, with the reason and the address in lower case', () => {
    expect(
      parseSesEvent(
        body({
          notificationType: 'Bounce',
          bounce: {
            bounceType: 'Permanent',
            bouncedRecipients: [
              { emailAddress: 'Bad@Example.com', diagnosticCode: '550 no such user' },
            ],
          },
        }),
      ),
    ).toEqual({
      kind: 'BOUNCED',
      providerMessageId: 'ses-1',
      permanent: true,
      reason: '550 no such user',
      addresses: ['bad@example.com'],
    });
  });

  it('a transient bounce is not permanent, and the newer eventType field is understood too', () => {
    const e = parseSesEvent(
      body({ eventType: 'Bounce', bounce: { bounceType: 'Transient', bouncedRecipients: [] } }),
    );
    expect(e).toMatchObject({ kind: 'BOUNCED', permanent: false, reason: 'The address bounced' });
  });

  it('a complaint', () => {
    expect(
      parseSesEvent(
        body({
          notificationType: 'Complaint',
          complaint: { complainedRecipients: [{ emailAddress: 'A@B.com' }] },
        }),
      ),
    ).toEqual({ kind: 'COMPLAINT', providerMessageId: 'ses-1', addresses: ['a@b.com'] });
  });

  it('ignores other events, messages with no id, and text that is not JSON', () => {
    expect(parseSesEvent(body({ notificationType: 'Send' }))).toBeNull();
    expect(parseSesEvent(JSON.stringify({ notificationType: 'Delivery' }))).toBeNull();
    expect(parseSesEvent('Successfully validated SNS topic')).toBeNull();
  });
});
