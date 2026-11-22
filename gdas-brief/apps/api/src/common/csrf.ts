import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { ErrorCode } from '@gdas/shared';
import type { NextFunction, Request, Response } from 'express';
import { AppError } from './app-error';

export const CSRF_COOKIE = 'gdas_csrf';
export const CSRF_HEADER = 'x-csrf-token';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function signCsrfToken(
  secret: string,
  nonce = randomBytes(24).toString('base64url'),
): string {
  const mac = createHmac('sha256', secret).update(nonce).digest('base64url');
  return `${nonce}.${mac}`;
}

export function isValidCsrfToken(secret: string, token: unknown): token is string {
  if (typeof token !== 'string') return false;
  const [nonce, mac] = token.split('.');
  if (!nonce || !mac) return false;
  const expected = createHmac('sha256', secret).update(nonce).digest();
  const given = Buffer.from(mac, 'base64url');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export interface CsrfOptions {
  secret: string;
  secureCookie: boolean;
  /** Paths (after the global prefix) that skip the check, e.g. provider webhooks that use their own signatures. */
  skipPrefixes?: readonly string[];
}

/**
 * Double-submit CSRF protection (docs/03 §5). The session cookie is SameSite=Lax; on top of that every
 * state-changing request must send `X-CSRF-Token` equal to the signed `gdas_csrf` cookie.
 * The cookie is readable by the web app on purpose (it is not the session).
 */
export function csrfMiddleware(options: CsrfOptions) {
  const { secret, secureCookie, skipPrefixes = [] } = options;

  return (req: Request, res: Response, next: NextFunction): void => {
    const cookies = (req as Request & { cookies?: Record<string, string> }).cookies ?? {};
    let cookieToken = cookies[CSRF_COOKIE];

    if (!isValidCsrfToken(secret, cookieToken)) {
      cookieToken = signCsrfToken(secret);
      res.cookie(CSRF_COOKIE, cookieToken, {
        httpOnly: false,
        sameSite: 'lax',
        secure: secureCookie,
        path: '/',
      });
      (req as Request & { cookies: Record<string, string> }).cookies = {
        ...cookies,
        [CSRF_COOKIE]: cookieToken,
      };
    }

    if (SAFE_METHODS.has(req.method) || skipPrefixes.some((p) => req.path.startsWith(p))) {
      return next();
    }

    const header = req.headers[CSRF_HEADER];
    const headerToken = Array.isArray(header) ? header[0] : header;
    // A freshly issued cookie can never match a header the client could not have read yet.
    if (
      cookies[CSRF_COOKIE] !== undefined &&
      headerToken === cookies[CSRF_COOKIE] &&
      isValidCsrfToken(secret, headerToken)
    ) {
      return next();
    }

    next(
      new AppError(
        ErrorCode.FORBIDDEN,
        'Your security token is missing or has expired. Refresh the page and try again.',
      ),
    );
  };
}
