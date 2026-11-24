import { ErrorCode, Role } from '@gdas/shared';
import { locationScope } from '../authz/abilities';
import { AppError } from '../common/app-error';
import type { AuthUser } from '../common/request-context';

/** Admin and Operations Manager run every farm; a farm manager works only at the farm whose store they are assigned to. */
export const isFarmManagerRole = (user: Pick<AuthUser, 'role'>): boolean =>
  user.role === Role.FARM_MANAGER;
export const isOverseer = (user: Pick<AuthUser, 'role'>): boolean =>
  user.role === Role.ADMIN || user.role === Role.OPS_MANAGER;

/** A farm someone else's is reported as not found, not forbidden, so its existence is not confirmed. */
export function assertFarmAccess(
  user: Pick<AuthUser, 'role' | 'locationIds'>,
  farm: { locationId: string },
): void {
  const scope = locationScope(user);
  if (scope && !scope.includes(farm.locationId))
    throw new AppError(ErrorCode.NOT_FOUND, 'Farm not found.');
}

/** Only the Admin and Operations Manager change how a farm is set up. */
export function requireOverseer(user: Pick<AuthUser, 'role'>, what: string): void {
  if (!isOverseer(user))
    throw new AppError(ErrorCode.FORBIDDEN, `Only the Admin or Operations Manager can ${what}.`);
}
