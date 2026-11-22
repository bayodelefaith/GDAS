import { SetMetadata } from '@nestjs/common';
import type { PendingStep } from './session.service';

export const PUBLIC_KEY = 'gdas:public';
export const ALLOW_PENDING_KEY = 'gdas:allowPending';
export const ALLOW_LOCKED_KEY = 'gdas:allowLocked';
export const CHECK_ABILITY_KEY = 'gdas:ability';
export const RATE_LIMIT_KEY = 'gdas:rateLimit';

/** No session needed (login, password reset, health). */
export const Public = () => SetMetadata(PUBLIC_KEY, true);

/** Reachable while the session still has these pending steps (e.g. 2FA verify before the session is active). */
export const AllowPending = (...steps: PendingStep[]) => SetMetadata(ALLOW_PENDING_KEY, steps);

/** Reachable while the POS screen is locked. */
export const AllowLocked = () => SetMetadata(ALLOW_LOCKED_KEY, true);

/** Route-level CASL check: `@CheckAbility('read', 'Product')`. Record-level checks happen in services. */
export const CheckAbility = (action: string, subject: string) =>
  SetMetadata(CHECK_ABILITY_KEY, { action, subject });

export interface RateLimitOptions {
  limit: number;
  windowSeconds: number;
  by: 'ip' | 'user';
  name: string;
}
export const RateLimit = (opts: RateLimitOptions) => SetMetadata(RATE_LIMIT_KEY, opts);
