import { createPublicKey, createVerify } from 'node:crypto';

/**
 * Amazon SNS delivers SES bounce, complaint and delivery events to a web address. Anyone on the internet can post to that
 * address, so every message is checked against the signature SNS made (docs/modules/notifications-jobs §6) before it is
 * believed. Pure functions, no I/O: the certificate fetch is injected by the caller.
 */

export interface SnsMessage {
  Type: 'Notification' | 'SubscriptionConfirmation' | 'UnsubscribeConfirmation';
  MessageId: string;
  TopicArn: string;
  Subject?: string;
  Message: string;
  Timestamp: string;
  SignatureVersion: string;
  Signature: string;
  SigningCertURL: string;
  Token?: string;
  SubscribeURL?: string;
}

const NOTIFICATION_KEYS = [
  'Message',
  'MessageId',
  'Subject',
  'Timestamp',
  'TopicArn',
  'Type',
] as const;
const CONFIRMATION_KEYS = [
  'Message',
  'MessageId',
  'SubscribeURL',
  'Timestamp',
  'Token',
  'TopicArn',
  'Type',
] as const;

/** The exact text SNS signed: each present field as "Name\nValue\n", in the order SNS documents. */
export function snsStringToSign(m: SnsMessage): string {
  const keys = m.Type === 'Notification' ? NOTIFICATION_KEYS : CONFIRMATION_KEYS;
  const record = m as unknown as Record<string, string | undefined>;
  let out = '';
  for (const k of keys) {
    const v = record[k];
    if (v !== undefined) out += `${k}\n${v}\n`;
  }
  return out;
}

/** Only certificates that SNS itself publishes are trusted: https, an sns.<region>.amazonaws.com host, a .pem file. */
export function isTrustedSnsUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (
      u.protocol === 'https:' &&
      /^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/.test(u.hostname) &&
      u.pathname.endsWith('.pem')
    );
  } catch {
    return false;
  }
}

/** The confirmation link must also be on an Amazon SNS host, or a forged message could make us call anywhere. */
export function isTrustedSubscribeUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && /^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/.test(u.hostname);
  } catch {
    return false;
  }
}

/** True when `m.Signature` is a valid signature of the message by the certificate (or public key) in `certPem`. */
export function verifySnsSignature(m: SnsMessage, certPem: string): boolean {
  const algorithm =
    m.SignatureVersion === '1' ? 'RSA-SHA1' : m.SignatureVersion === '2' ? 'RSA-SHA256' : null;
  if (!algorithm) return false;
  try {
    const verifier = createVerify(algorithm);
    verifier.update(snsStringToSign(m), 'utf8');
    return verifier.verify(createPublicKey(certPem), m.Signature, 'base64');
  } catch {
    return false;
  }
}

export type SesEvent =
  | { kind: 'DELIVERED'; providerMessageId: string; at: Date | null }
  | {
      kind: 'BOUNCED';
      providerMessageId: string;
      permanent: boolean;
      reason: string;
      addresses: string[];
    }
  | { kind: 'COMPLAINT'; providerMessageId: string; addresses: string[] };

interface SesBody {
  notificationType?: string;
  eventType?: string;
  mail?: { messageId?: string };
  bounce?: {
    bounceType?: string;
    bouncedRecipients?: { emailAddress?: string; diagnosticCode?: string }[];
  };
  complaint?: { complainedRecipients?: { emailAddress?: string }[] };
  delivery?: { timestamp?: string };
}

/** Reads an SES event out of the SNS `Message` text. Anything that is not a delivery, bounce or complaint is ignored (null). */
export function parseSesEvent(message: string): SesEvent | null {
  let body: SesBody;
  try {
    body = JSON.parse(message) as SesBody;
  } catch {
    return null;
  }
  const id = body.mail?.messageId;
  if (!id) return null;
  const kind = (body.notificationType ?? body.eventType ?? '').toLowerCase();
  if (kind === 'delivery') {
    const when = body.delivery?.timestamp ? new Date(body.delivery.timestamp) : null;
    return {
      kind: 'DELIVERED',
      providerMessageId: id,
      at: when && !Number.isNaN(when.getTime()) ? when : null,
    };
  }
  if (kind === 'bounce') {
    const rows = body.bounce?.bouncedRecipients ?? [];
    return {
      kind: 'BOUNCED',
      providerMessageId: id,
      // Transient bounces (a full mailbox) are retried by SES itself; only a permanent one means the address is bad.
      permanent: (body.bounce?.bounceType ?? '').toLowerCase() === 'permanent',
      reason: rows.find((r) => r.diagnosticCode)?.diagnosticCode ?? 'The address bounced',
      addresses: rows.flatMap((r) => (r.emailAddress ? [r.emailAddress.toLowerCase()] : [])),
    };
  }
  if (kind === 'complaint') {
    return {
      kind: 'COMPLAINT',
      providerMessageId: id,
      addresses: (body.complaint?.complainedRecipients ?? []).flatMap((r) =>
        r.emailAddress ? [r.emailAddress.toLowerCase()] : [],
      ),
    };
  }
  return null;
}
