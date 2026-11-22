import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCode } from '@gdas/shared';
import { AppError } from '../common/app-error';
import { CHECK_ABILITY_KEY } from '../auth/decorators';
import type { AuthedRequest } from '../auth/auth.guard';
import { AbilityService } from './ability.service';

/** Enforces `@CheckAbility(action, subject)` at route level. Record-level and scope checks live in services. */
@Injectable()
export class PoliciesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly abilities: AbilityService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<
      { action: string; subject: string } | undefined
    >(CHECK_ABILITY_KEY, [context.getHandler(), context.getClass()]);
    if (!required) return true;
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    if (!req.user) throw new AppError(ErrorCode.UNAUTHENTICATED, 'Please sign in to continue.');
    if (!(await this.abilities.forUser(req.user)).can(required.action, required.subject)) {
      throw new AppError(ErrorCode.FORBIDDEN, 'You do not have permission to do that.');
    }
    return true;
  }
}
