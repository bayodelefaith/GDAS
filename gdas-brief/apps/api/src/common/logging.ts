import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Params } from 'nestjs-pino';
import type { Env } from '../config/env';

const REQUEST_ID_RE = /^[A-Za-z0-9._-]{8,64}$/;

/** Uses the caller's `X-Request-Id` when sane, else generates one; always echoed back in the response. */
export function genReqId(req: IncomingMessage, res: ServerResponse): string {
  // Already assigned by `requestIdMiddleware` (runs before everything else).
  const existing = (req as IncomingMessage & { id?: string }).id;
  if (existing) return existing;
  const incoming = req.headers['x-request-id'];
  const candidate = Array.isArray(incoming) ? incoming[0] : incoming;
  const id = candidate && REQUEST_ID_RE.test(candidate) ? candidate : randomUUID();
  res.setHeader('x-request-id', id);
  return id;
}

/**
 * Must be the first middleware so that errors raised by later middleware (CSRF, body parsing)
 * still carry a request id in the response header and error body.
 */
export function requestIdMiddleware(
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
): void {
  (req as IncomingMessage & { id?: string }).id = genReqId(req, res);
  next();
}

/** pino (JSON) with a request ID on every log line; secrets and tokens redacted. */
export function loggerParams(env: Pick<Env, 'LOG_LEVEL' | 'NODE_ENV'>): Params {
  return {
    pinoHttp: {
      level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
      genReqId,
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'req.headers["x-csrf-token"]',
          'res.headers["set-cookie"]',
        ],
        censor: '[redacted]',
      },
      customProps: (req) => ({ requestId: req.id }),
      autoLogging: { ignore: (req) => req.url?.endsWith('/health') ?? false },
      ...(env.NODE_ENV === 'development'
        ? { transport: { target: 'pino-pretty', options: { singleLine: true } } }
        : {}),
    },
  };
}
