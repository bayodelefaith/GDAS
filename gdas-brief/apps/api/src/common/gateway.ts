import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const digest = (s: string) => createHash('sha256').update(s).digest();

/**
 * When API_GATEWAY_SECRET is set, the API answers only requests that came through the web server, which adds the
 * secret as a header. Anyone calling the API's own address directly gets a plain "Not found", as if nothing were
 * there. Checks run on the machine itself (localhost) are let through.
 */
export function gatewayMiddleware(secret: string | undefined) {
  if (!secret) return (_req: Request, _res: Response, next: NextFunction) => next();
  const expected = digest(secret);
  return (req: Request, res: Response, next: NextFunction) => {
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');
    const given = req.headers['x-gateway-secret'];
    if (local || (typeof given === 'string' && timingSafeEqual(digest(given), expected)))
      return next();
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found.' } });
  };
}

/** True for a request made on the machine itself, not through any proxy. */
export function isLocalRequest(req: Request): boolean {
  return (
    ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '') &&
    !req.headers['x-forwarded-for']
  );
}
