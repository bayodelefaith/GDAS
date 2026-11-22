import { createHash } from 'node:crypto';
import {
  type CallHandler,
  type ExecutionContext,
  Inject,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { ErrorCode } from '@gdas/shared';
import type { Redis } from 'ioredis';
import { type Observable, from, lastValueFrom } from 'rxjs';
import type { Response } from 'express';
import type { AuthedRequest } from '../auth/auth.guard';
import { REDIS } from '../redis/redis.module';
import { AppError } from './app-error';

const IN_PROGRESS = '__in_progress__';
const KEY_RE = /^[A-Za-z0-9._:-]{8,100}$/;
const RESULT_TTL_SECONDS = 24 * 3600;
const LOCK_TTL_SECONDS = 300;

/**
 * `Idempotency-Key` handling (docs/06 section 1). Apply with `@UseInterceptors(IdempotencyInterceptor)` on routes that
 * must not run twice when a tablet retries on a flaky connection (dispatch, receive, sale complete, payments, ...).
 *
 *  - missing or malformed key            -> 400
 *  - same key, same request, finished    -> the stored response is replayed, nothing runs again
 *  - same key while the first is running -> 409
 *  - same key with a different body      -> 400 (a reused key is a client bug)
 *  - the first attempt failed            -> the key is released so the retry can run
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const http = context.switchToHttp();
    const req = http.getRequest<AuthedRequest>();
    const res = http.getResponse<Response>();

    const header = req.headers['idempotency-key'];
    const key = Array.isArray(header) ? header[0] : header;
    if (!key || !KEY_RE.test(key)) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'This action needs an Idempotency-Key header (8 to 100 letters, numbers or dashes).',
      );
    }

    const bodyHash = createHash('sha256')
      .update(JSON.stringify(req.body ?? {}))
      .digest('hex');
    const redisKey = `gdas:idem:${req.user?.id ?? 'anon'}:${req.method}:${req.route?.path ?? req.path}:${key}`;

    const claimed = await this.redis.set(
      redisKey,
      JSON.stringify({ state: IN_PROGRESS, bodyHash }),
      'EX',
      LOCK_TTL_SECONDS,
      'NX',
    );
    if (claimed !== 'OK') {
      const stored = JSON.parse((await this.redis.get(redisKey)) ?? '{}') as {
        state?: string;
        bodyHash?: string;
        status?: number;
        body?: unknown;
      };
      if (stored.bodyHash && stored.bodyHash !== bodyHash) {
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'This Idempotency-Key was already used for a different request.',
        );
      }
      if (stored.state === IN_PROGRESS) {
        throw new AppError(
          ErrorCode.INVALID_STATE,
          'This request is already being processed. Wait a moment and check the result.',
        );
      }
      res.status(stored.status ?? 200);
      res.setHeader('Idempotent-Replay', 'true');
      return from([stored.body]);
    }

    try {
      const body = await lastValueFrom(next.handle());
      await this.redis.set(
        redisKey,
        JSON.stringify({ state: 'DONE', bodyHash, status: res.statusCode, body: body ?? null }),
        'EX',
        RESULT_TTL_SECONDS,
      );
      return from([body]);
    } catch (e) {
      await this.redis.del(redisKey); // a failed attempt must not block the retry
      throw e;
    }
  }
}
