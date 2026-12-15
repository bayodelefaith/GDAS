import path from 'node:path';
import dotenv from 'dotenv';
import { parseEnv } from '../src/config/env';
import { BrevoEmailProvider } from '../src/notifications/providers/brevo-email.provider';
import { SesEmailProvider } from '../src/notifications/providers/ses-email.provider';
import { SmtpEmailProvider } from '../src/notifications/providers/smtp-email.provider';
import { textToHtml } from '../src/notifications/render';

/**
 * Sends one plain test email through the configured provider, to check the key and the sender address:
 *   pnpm --filter @gdas/api email:test you@yourdomain.com
 */
async function main() {
  dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
  const env = parseEnv(process.env);
  const to = process.argv[2];
  if (!to)
    throw new Error(
      'Give the address to send to: pnpm --filter @gdas/api email:test you@example.com',
    );
  const email =
    env.EMAIL_PROVIDER === 'brevo'
      ? new BrevoEmailProvider(env.EMAIL_FROM, env.BREVO_API_KEY!)
      : env.EMAIL_PROVIDER === 'ses'
        ? SesEmailProvider.create({
            from: env.EMAIL_FROM,
            region: env.SES_REGION!,
            accessKeyId: env.SES_ACCESS_KEY_ID!,
            secretAccessKey: env.SES_SECRET_ACCESS_KEY!,
          })
        : SmtpEmailProvider.create({
            from: env.EMAIL_FROM,
            host: env.SMTP_HOST!,
            port: env.SMTP_PORT!,
          });
  const text = 'This is a test email from GDAS. If you can read it, email is set up.';
  const sent = await email.send({
    to: [to],
    subject: 'GDAS email test',
    text,
    html: textToHtml(text),
  });
  process.stdout.write(
    `Sent with ${env.EMAIL_PROVIDER} from ${env.EMAIL_FROM}. Message id: ${sent.providerMessageId}
`,
  );
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
