import { type CanActivate, type ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCode, type Role } from '@gdas/shared';
import type { Request } from 'express';
import { AppError } from './app-error';

export const ROLES_KEY = 'gdas:roles';

/** Restricts a route to the listed roles. Phase 1 replaces this with CASL abilities. */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

export interface RequestUser {
  id: string;
  role: Role;
}

/**
 * Phase 0 stand-in for authentication/authorisation. No login exists yet, so `req.user` is never set
 * in production code and every `@Roles()` route answers 401. Phase 1 (auth + CASL) populates `req.user`.
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!roles || roles.length === 0) return true;

    const user = context.switchToHttp().getRequest<Request & { user?: RequestUser }>().user;
    if (!user) throw new AppError(ErrorCode.UNAUTHENTICATED, 'Please sign in to continue.');
    if (!roles.includes(user.role)) {
      throw new AppError(ErrorCode.FORBIDDEN, 'You do not have permission to do that.');
    }
    return true;
  }
}
