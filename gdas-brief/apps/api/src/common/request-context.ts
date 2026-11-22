import { AsyncLocalStorage } from 'node:async_hooks';
import type { Role } from '@gdas/shared';
import type { NextFunction, Request, Response } from 'express';

/** The signed-in user as the rest of the API sees it. Built from the session on every request. */
export interface AuthUser {
  id: string;
  name: string;
  role: Role;
  isAdvisor: boolean;
  discountLimitPct: string | null;
  locationIds: string[];
  unitIds: string[];
  sessionId: string;
  /** Set while acting under a delegation (docs/03 §3). */
  onBehalfOfId?: string;
}

export interface RequestContext {
  requestId: string;
  ip?: string;
  userAgent?: string;
  user?: AuthUser;
}

const storage = new AsyncLocalStorage<RequestContext>();

export const requestContext = {
  run<T>(ctx: RequestContext, fn: () => T): T {
    return storage.run(ctx, fn);
  },
  get(): RequestContext | undefined {
    return storage.getStore();
  },
  user(): AuthUser | undefined {
    return storage.getStore()?.user;
  },
  setUser(user: AuthUser | undefined): void {
    const s = storage.getStore();
    if (s) s.user = user;
  },
};

/** Opens a context for every request so services (audit, scope checks) never need `req` passed in. */
export function requestContextMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const id = (req as Request & { id?: string }).id ?? 'unknown';
  storage.run(
    { requestId: id, ip: req.ip, userAgent: req.headers['user-agent']?.slice(0, 300) },
    next,
  );
}
