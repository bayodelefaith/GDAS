import { z } from 'zod';

const csv = (v: string | undefined) =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

// docs/02 §7 and /.env.example. Missing or malformed values stop the process at start-up.
export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    TZ: z.literal('Africa/Lagos'),
    APP_URL: z.url(),
    API_URL: z.url(),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    /** When set, only requests carrying it in X-Gateway-Secret (added by the web server) are answered. */
    API_GATEWAY_SECRET: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z.string().min(24).optional(),
    ),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),

    DATABASE_URL: z.string().min(1).startsWith('postgres'),
    REDIS_URL: z.string().min(1).startsWith('redis'),

    SESSION_SECRET: z.string().min(32),
    CSRF_SECRET: z.string().min(32),
    FIELD_ENCRYPTION_KEY: z
      .string()
      .startsWith('base64:')
      .refine((v) => Buffer.from(v.slice('base64:'.length), 'base64').length === 32, {
        message: 'must be 32 bytes, base64 encoded (AES-256-GCM key)',
      }),
    TOTP_ISSUER: z.string().min(1).default('GDAS'),
    /** Two-step verification at sign-in (D38): off by default; `required` brings back the D26 rule for Admin and Ops. */
    TWO_FACTOR: z.enum(['off', 'required']).default('off'),

    SEED_ADMIN_NAME: z.string().min(1),
    SEED_ADMIN_EMAIL: z.email(),
    SEED_ADMIN_PHONE: z.string().regex(/^\+\d{10,15}$/, 'must be E.164, e.g. +2348000000000'),
    SEED_ADMIN_PASSWORD: z.string().min(10),
    DEMO_USER_PASSWORD: z.string().min(10).optional(),

    S3_ENDPOINT: z.url().optional(),
    S3_REGION: z.string().min(1),
    S3_BUCKET: z.string().min(1),
    S3_ACCESS_KEY_ID: z.string().min(1),
    S3_SECRET_ACCESS_KEY: z.string().min(1),
    S3_FORCE_PATH_STYLE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),

    EMAIL_PROVIDER: z.enum(['smtp', 'ses', 'brevo']).default('smtp'),
    BREVO_API_KEY: z.string().optional(),
    /** Secret Brevo sends with delivery reports. Without it the Brevo webhook is switched off. */
    BREVO_WEBHOOK_SECRET: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z.string().min(16).optional(),
    ),
    /** When set, email goes only to these addresses (test sites, so made-up addresses are never mailed). */
    EMAIL_ALLOWLIST: z
      .string()
      .optional()
      .transform((v) => csv(v).map((x) => x.toLowerCase())),
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().optional(),
    SES_REGION: z.string().optional(),
    SES_ACCESS_KEY_ID: z.string().optional(),
    SES_SECRET_ACCESS_KEY: z.string().optional(),
    EMAIL_FROM: z.string().min(3),
    SES_WEBHOOK_TOPIC_ARN: z.string().optional(),

    SMS_PROVIDER: z.enum(['log', 'termii']).default('log'),
    TERMII_API_KEY: z.string().optional(),
    TERMII_BASE_URL: z.string().optional(),
    SMS_SENDER_ID: z.string().min(1).default('GDAS'),
    /** Shared secret the SMS gateway sends with delivery reports. Without it the SMS webhook is switched off. */
    SMS_WEBHOOK_SECRET: z.preprocess(
      (v) => (v === '' ? undefined : v),
      z.string().min(16).optional(),
    ),
    SMS_ALLOWLIST: z.string().optional().transform(csv),

    PLAYWRIGHT_CHROMIUM_PATH: z.string().optional(),
    QPDF_PATH: z.string().default('qpdf'),

    SENTRY_DSN_API: z.string().optional(),
    SENTRY_DSN_WEB: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    const need = (cond: boolean, path: string, message: string) => {
      if (!cond) ctx.addIssue({ code: 'custom', path: [path], message });
    };
    if (env.EMAIL_PROVIDER === 'smtp') {
      need(!!env.SMTP_HOST, 'SMTP_HOST', 'required when EMAIL_PROVIDER=smtp');
      need(!!env.SMTP_PORT, 'SMTP_PORT', 'required when EMAIL_PROVIDER=smtp');
    } else if (env.EMAIL_PROVIDER === 'brevo') {
      need(!!env.BREVO_API_KEY, 'BREVO_API_KEY', 'required when EMAIL_PROVIDER=brevo');
    } else {
      need(!!env.SES_REGION, 'SES_REGION', 'required when EMAIL_PROVIDER=ses');
      need(!!env.SES_ACCESS_KEY_ID, 'SES_ACCESS_KEY_ID', 'required when EMAIL_PROVIDER=ses');
      need(
        !!env.SES_SECRET_ACCESS_KEY,
        'SES_SECRET_ACCESS_KEY',
        'required when EMAIL_PROVIDER=ses',
      );
    }
    if (env.SMS_PROVIDER === 'termii') {
      need(!!env.TERMII_API_KEY, 'TERMII_API_KEY', 'required when SMS_PROVIDER=termii');
      need(!!env.TERMII_BASE_URL, 'TERMII_BASE_URL', 'required when SMS_PROVIDER=termii');
    }
    if (env.NODE_ENV === 'production') {
      for (const key of ['SESSION_SECRET', 'CSRF_SECRET'] as const) {
        need(!env[key].includes('change-me'), key, 'must not be the .env.example placeholder');
      }
      need(
        !Buffer.from(env.FIELD_ENCRYPTION_KEY.slice('base64:'.length), 'base64')
          .toString('utf8')
          .includes('change-me'),
        'FIELD_ENCRYPTION_KEY',
        'must not be the .env.example placeholder',
      );
      need(env.EMAIL_PROVIDER !== 'smtp', 'EMAIL_PROVIDER', 'must be brevo or ses in production');
      need(env.SMS_PROVIDER === 'termii', 'SMS_PROVIDER', 'must be termii in production');
    }
  });

export type Env = z.infer<typeof envSchema>;

export class EnvValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid environment configuration:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
    this.name = 'EnvValidationError';
  }
}

/** Parses and validates raw environment variables. Throws EnvValidationError listing every problem. */
export function parseEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    throw new EnvValidationError(
      result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    );
  }
  return result.data;
}
