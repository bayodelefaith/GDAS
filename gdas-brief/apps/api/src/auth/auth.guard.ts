import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCode } from '@gdas/shared';
import type { Request, Response } from 'express';
import { AppError } from '../common/app-error';
import { type AuthUser, requestContext } from '../common/request-context';
import { PrismaService } from '../prisma/prisma.service';
import { loadAuthUser } from './auth-user.loader';
import { ALLOW_LOCKED_KEY, ALLOW_PENDING_KEY, PUBLIC_KEY } from './decorators';
import { type PendingStep, type SessionData, SessionService } from './session.service';

export const SESSION_COOKIE = 'gdas_sid';

export type AuthedRequest = Request & { user?: AuthUser; session?: SessionData };

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;

    const http = context.switchToHttp();
    const req = http.getRequest<AuthedRequest>();
    const sid = (req.cookies as Record<string, string> | undefined)?.[SESSION_COOKIE];
    if (!sid) throw this.unauthenticated();

    const session = await this.sessions.get(sid);
    if (!session) {
      http.getResponse<Response>().clearCookie(SESSION_COOKIE, { path: '/' });
      throw this.unauthenticated();
    }
    const user = await loadAuthUser(this.prisma, session.userId, sid);
    if (!user) {
      await this.sessions.destroy(sid, session.userId);
      throw this.unauthenticated();
    }

    if (session.pending.length > 0) {
      const allowed =
        this.reflector.getAllAndOverride<PendingStep[] | undefined>(ALLOW_PENDING_KEY, targets) ??
        [];
      if (!session.pending.every((p) => allowed.includes(p))) {
        const twoFactor = session.pending.some((p) => p !== 'PASSWORD_CHANGE');
        throw new AppError(
          twoFactor ? ErrorCode.TWO_FACTOR_REQUIRED : ErrorCode.FORBIDDEN,
          twoFactor
            ? 'Finish two-step verification to continue.'
            : 'You must change your password before continuing.',
          { pending: session.pending },
        );
      }
    } else if (
      session.locked &&
      !this.reflector.getAllAndOverride<boolean>(ALLOW_LOCKED_KEY, targets)
    ) {
      throw new AppError(
        ErrorCode.FORBIDDEN,
        'This screen is locked. Enter your PIN to continue.',
        { locked: true },
      );
    }

    await this.sessions.touch(sid, session);
    req.user = user;
    req.session = session;
    requestContext.setUser(user);
    return true;
  }

  private unauthenticated(): AppError {
    return new AppError(ErrorCode.UNAUTHENTICATED, 'Please sign in to continue.');
  }
}
