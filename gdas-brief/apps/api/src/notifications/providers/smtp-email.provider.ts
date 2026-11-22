import nodemailer, { type Transporter } from 'nodemailer';
import { PermanentSendError, type EmailMessage, type EmailProvider } from './providers';

/**
 * Sends through any SMTP server: Mailpit in development (nothing leaves the machine), a relay elsewhere.
 * `transport` can be replaced in tests.
 */
export class SmtpEmailProvider implements EmailProvider {
  constructor(
    private readonly from: string,
    private readonly transport: Transporter,
  ) {}

  static create(opts: { from: string; host: string; port: number }): SmtpEmailProvider {
    return new SmtpEmailProvider(
      opts.from,
      nodemailer.createTransport({ host: opts.host, port: opts.port, secure: false }),
    );
  }

  async send(m: EmailMessage): Promise<{ providerMessageId: string }> {
    try {
      const info = (await this.transport.sendMail({
        from: this.from,
        to: m.to,
        cc: m.cc,
        subject: m.subject,
        text: m.text,
        html: m.html,
        attachments: m.attachments?.map((a) => ({
          filename: a.filename,
          content: a.content,
          contentType: a.contentType,
        })),
      })) as { messageId?: string };
      return { providerMessageId: info.messageId ?? 'smtp' };
    } catch (e) {
      throw classify(e);
    }
  }
}

/** A 5xx reply (no such mailbox, refused) or an unusable address will never work; anything else is worth retrying. */
function classify(e: unknown): unknown {
  const err = e as { responseCode?: number; code?: string; message?: string };
  if (
    (err.responseCode !== undefined && err.responseCode >= 500 && err.responseCode < 600) ||
    err.code === 'EENVELOPE'
  ) {
    return new PermanentSendError(err.message ?? 'The mail server refused the message.');
  }
  return e;
}
