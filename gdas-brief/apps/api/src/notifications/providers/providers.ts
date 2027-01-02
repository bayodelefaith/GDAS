/** Delivery providers behind interfaces (CLAUDE.md stack): swap one email or SMS company for another with no other change. */

/**
 * Thrown when retrying cannot help: a number or address that does not exist, a message the provider refuses. The worker
 * fails the message at once instead of spending five retries on it (docs/modules/notifications §6).
 */
export class PermanentSendError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentSendError';
  }
}

export interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
}

export interface EmailMessage {
  to: string[];
  cc?: string[];
  subject: string;
  text: string;
  html: string;
  attachments?: EmailAttachment[];
}

export interface EmailProvider {
  send(message: EmailMessage): Promise<{ providerMessageId: string }>;
}
export const EMAIL_PROVIDER = Symbol('EMAIL_PROVIDER');

export interface SmsMessage {
  /** E.164, such as +2348031234567. */
  to: string;
  text: string;
}

/** What the rest of GDAS sends texts through: whichever company the Admin has set up (`ConfiguredSmsProvider`). */
export interface SmsProvider {
  send(message: SmsMessage): Promise<{ providerMessageId: string }>;
  /** What is left on the account, to warn the Admin before messages start failing. */
  balance(): Promise<{ balance: number; currency: string }>;
  /** Why no text can go out at all (none is set up), or null. */
  problem(): Promise<string | null>;
}

/** One SMS company's own way of sending. */
export interface SmsGateway {
  send(message: SmsMessage & { senderId: string }): Promise<{ providerMessageId: string }>;
  balance(): Promise<{ balance: number; currency: string }>;
}
export const SMS_PROVIDER = Symbol('SMS_PROVIDER');
