import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import MailComposer from 'nodemailer/lib/mail-composer';
import { PermanentSendError, type EmailMessage, type EmailProvider } from './providers';

/** The only part of the SES client this provider uses; tests pass a fake. */
export interface SesLikeClient {
  send(command: SendEmailCommand): Promise<{ MessageId?: string }>;
}

/** Errors that mean this particular message can never be sent. Configuration problems are NOT here: they get retried. */
const PERMANENT = new Set(['MessageRejected', 'InvalidParameterValue', 'BadRequestException']);

/**
 * Amazon SES (v2). The message is built as raw MIME (so attachments work) and sent as is. Needs the sending domain
 * verified with SPF, DKIM and DMARC (deployment checklist).
 */
export class SesEmailProvider implements EmailProvider {
  constructor(
    private readonly from: string,
    private readonly client: SesLikeClient,
  ) {}

  static create(opts: {
    from: string;
    region: string;
    accessKeyId: string;
    secretAccessKey: string;
  }): SesEmailProvider {
    return new SesEmailProvider(
      opts.from,
      new SESv2Client({
        region: opts.region,
        credentials: { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey },
      }) as unknown as SesLikeClient,
    );
  }

  async send(m: EmailMessage): Promise<{ providerMessageId: string }> {
    const raw = await new Promise<Buffer>((resolve, reject) => {
      new MailComposer({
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
      })
        .compile()
        .build((err, message) => (err ? reject(err) : resolve(message)));
    });
    try {
      const res = await this.client.send(
        new SendEmailCommand({
          FromEmailAddress: this.from,
          Destination: { ToAddresses: m.to, ...(m.cc?.length ? { CcAddresses: m.cc } : {}) },
          Content: { Raw: { Data: raw } },
        }),
      );
      return { providerMessageId: res.MessageId ?? 'ses' };
    } catch (e) {
      const name = (e as { name?: string }).name ?? '';
      if (PERMANENT.has(name)) throw new PermanentSendError((e as Error).message);
      throw e;
    }
  }
}
