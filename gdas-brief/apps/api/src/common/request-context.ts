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
  /** The Admin's reason for changing something dated in a closed month (header `X-Closed-Month-Reason`). */
  closedMonthReason?: string;
  /** When an entry sent from a phone that had no signal was really recorded (D37). Set by OfflineEntryInterceptor. */
  recordedAt?: Date;
}

/** When the thing being saved happened: the phone's time for an entry recorded without signal, otherwise now. */
export function entryTime(): Date {
  return storage.getStore()?.recordedAt ?? new Date();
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

function decodeHeader(v: string | undefined): string | undefined {
  if (v === undefined) return undefined;
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

/** Opens a context for every request so services (audit, scope checks) never need `req` passed in. */
export function requestContextMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const id = (req as Request & { id?: string }).id ?? 'unknown';
  const reason = req.headers['x-closed-month-reason'];
  // Sent URL-encoded: a header can only carry plain ASCII, and a reason may have ₦ or accents in it.
  const closedMonthReason = decodeHeader(Array.isArray(reason) ? reason[0] : reason)
    ?.trim()
    .slice(0, 500);
  storage.run(
    {
      requestId: id,
      ip: req.ip,
      userAgent: req.headers['user-agent']?.slice(0, 300),
      ...(closedMonthReason ? { closedMonthReason } : {}),
    },
    next,
  );
}
