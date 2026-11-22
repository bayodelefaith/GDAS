import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCode } from '@gdas/shared';
import type { Redis } from 'ioredis';
import { AppError } from '../common/app-error';
import { REDIS } from '../redis/redis.module';
import type { AuthedRequest } from './auth.guard';
import { RATE_LIMIT_KEY, type RateLimitOptions } from './decorators';

/** Docs/03 §5: API 300/min/user (by IP before sign-in), plus stricter per-route limits such as login 10/min/IP. */
const GLOBAL: RateLimitOptions = { limit: 300, windowSeconds: 60, by: 'user', name: 'api' };

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const route = this.reflector.getAllAndOverride<RateLimitOptions | undefined>(RATE_LIMIT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    await this.hit(GLOBAL, req);
    if (route) await this.hit(route, req);
    return true;
  }

  private async hit(opts: RateLimitOptions, req: AuthedRequest): Promise<void> {
    const who = opts.by === 'user' && req.user ? `u:${req.user.id}` : `ip:${req.ip ?? 'unknown'}`;
    const window = Math.floor(Date.now() / (opts.windowSeconds * 1000));
    const key = `gdas:rl:${opts.name}:${who}:${window}`;
    const count = await this.redis.incr(key);
    if (count === 1) await this.redis.expire(key, opts.windowSeconds + 1);
    if (count > opts.limit) {
      throw new AppError(
        ErrorCode.RATE_LIMITED,
        'Too many requests. Please wait a moment and try again.',
      );
    }
  }
}
