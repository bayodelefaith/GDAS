import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { csrfMiddleware } from './common/csrf';
import { gatewayMiddleware } from './common/gateway';
import { AllExceptionsFilter } from './common/http-exception.filter';
import { requestIdMiddleware } from './common/logging';
import { requestContextMiddleware } from './common/request-context';
import { ZodValidationPipe } from './common/zod';
import type { Env } from './config/env';

export const API_PREFIX = 'api/v1';
/** Provider webhooks (SES/SMS delivery receipts) authenticate with their own signatures, not CSRF. */
export const CSRF_SKIP_PREFIXES = [`/${API_PREFIX}/webhooks/`] as const;

/** Shared by `main.ts` and the integration tests so tests exercise the real HTTP pipeline. */
export function configureApp(app: NestExpressApplication, env: Env): void {
  app.useLogger(app.get(Logger));
  app.flushLogs();

  // Behind nginx: trust the first proxy so req.ip and secure cookies are correct.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(gatewayMiddleware(env.API_GATEWAY_SECRET));
  app.use(requestIdMiddleware);
  app.use(requestContextMiddleware);

  // The API only serves JSON; the SPA is served by nginx with its own CSP (docs/03 §5).
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      },
      hsts: env.NODE_ENV === 'production' ? { maxAge: 63_072_000, includeSubDomains: true } : false,
      crossOriginResourcePolicy: { policy: 'same-site' },
    }),
  );
  app.use(cookieParser());
  // Amazon SNS posts its JSON with a text/plain content type; the SES webhook reads it as text and verifies its signature.
  app.useBodyParser('text', { type: 'text/*', limit: '256kb' });
  app.use(
    csrfMiddleware({
      secret: env.CSRF_SECRET,
      secureCookie: env.NODE_ENV === 'production' || env.APP_URL.startsWith('https://'),
      skipPrefixes: CSRF_SKIP_PREFIXES,
    }),
  );

  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalPipes(new ZodValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();
}

export type ConfiguredApp = INestApplication;
