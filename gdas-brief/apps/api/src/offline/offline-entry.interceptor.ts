import { createHash } from 'node:crypto';
import {
  type CallHandler,
  type ExecutionContext,
  HttpException,
  Injectable,
  Logger,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCode } from '@gdas/shared';
import type { Response } from 'express';
import { type Observable, from, lastValueFrom } from 'rxjs';
import type { AuthedRequest } from '../auth/auth.guard';
import { AppError } from '../common/app-error';
import { requestContext } from '../common/request-context';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { OFFLINE_CAPABLE } from './offline-capable';
import { OfflineEntriesService } from './offline-entries.service';

const KEY_RE = /^[A-Za-z0-9-]{16,64}$/;
/** A send that has not finished after this long is taken to have died, and may be tried again. */
const STALE_MS = 5 * 60_000;
/** A phone clock a little ahead is tolerated; anything later than now is saved as now. */
const FUTURE_SLACK_MS = 10 * 60_000;

const header = (req: AuthedRequest, name: string): string | undefined => {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
};

/**
 * Entries recorded on a phone without signal (D37). A request with `X-Offline-Entry: <id made on the phone>` is saved
 * once however many times it arrives: the first answer is kept in `offline_entries` (not only for a day, as with
 * `Idempotency-Key`, because a phone may be out of signal for a week) and replayed to any repeat. The time it was
 * really recorded (`X-Offline-Recorded-At`) is available to services through `entryTime()`.
 *
 * A request without the header passes straight through. Routes not marked `@OfflineCapable()` refuse the header, so a
 * phone can never queue something that needs a live check.
 *
 * `X-Offline-Live: 1` marks the first, live attempt made while the person is still on the form. It carries the same id
 * the phone would use if the answer never arrives, so a save whose answer was lost is not made twice when the phone
 * sends it again later. A live attempt that is refused leaves nothing behind: the person sees the refusal on the form.
 */
@Injectable()
export class OfflineEntryInterceptor implements NestInterceptor {
  private readonly logger = new Logger(OfflineEntryInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly entries: OfflineEntriesService,
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const res = context.switchToHttp().getResponse<Response>();
    const id = header(req, 'x-offline-entry');
    if (id === undefined) return next.handle();

    const capable = this.reflector.getAllAndOverride<boolean>(OFFLINE_CAPABLE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!capable)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'This cannot be recorded without signal. Do it again when you have signal.',
      );
    if (!KEY_RE.test(id))
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'This saved entry has a damaged reference.');
    const user = req.user;
    if (!user) throw new AppError(ErrorCode.UNAUTHENTICATED, 'Sign in to send saved entries.');

    const live = header(req, 'x-offline-live') === '1';
    const recordedAt = this.recordedAt(header(req, 'x-offline-recorded-at'));
    const label = decode(header(req, 'x-offline-label'))?.slice(0, 200) ?? null;
    const path = (req.originalUrl ?? req.url).split('?')[0]!.slice(0, 300);
    const bodyHash = createHash('sha256')
      .update(JSON.stringify(req.body ?? {}))
      .digest('hex');
    const requestId = requestContext.get()?.requestId ?? null;

    const existing = await this.prisma.offlineEntry.findUnique({ where: { id } });
    let previous: { status: string; errorMessage: string | null } | null = null;
    if (existing) {
      if (existing.userId !== user.id || existing.bodyHash !== bodyHash || existing.path !== path)
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'This saved entry clashes with another one. Discard it and record it again.',
        );
      if (existing.status === 'DONE') {
        res.status(existing.httpStatus ?? 200);
        res.setHeader('Idempotent-Replay', 'true');
        return from([existing.response]);
      }
      if (existing.status === 'DISCARDED')
        throw new AppError(ErrorCode.INVALID_STATE, 'This saved entry was discarded.', {
          offline: 'DISCARDED',
        });
      if (
        existing.status === 'SENDING' &&
        Date.now() - existing.lastTriedAt.getTime() < STALE_MS
      )
        throw new AppError(ErrorCode.INVALID_STATE, 'This entry is being saved already.', {
          offline: 'IN_PROGRESS',
        });
      const claimed = await this.prisma.offlineEntry.updateMany({
        where: { id, status: existing.status, lastTriedAt: existing.lastTriedAt },
        data: { status: 'SENDING', attempts: { increment: 1 }, lastTriedAt: new Date(), requestId },
      });
      if (claimed.count === 0)
        throw new AppError(ErrorCode.INVALID_STATE, 'This entry is being saved already.', {
          offline: 'IN_PROGRESS',
        });
      previous = existing;
    } else {
      try {
        await this.prisma.offlineEntry.create({
          data: {
            id,
            userId: user.id,
            userName: user.name,
            method: req.method,
            path,
            label,
            bodyHash,
            recordedAt,
            requestId,
          },
        });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
          throw new AppError(ErrorCode.INVALID_STATE, 'This entry is being saved already.', {
            offline: 'IN_PROGRESS',
          });
        throw e;
      }
    }

    const ctx = requestContext.get();
    if (ctx) ctx.recordedAt = recordedAt;

    try {
      const body = await lastValueFrom(next.handle(), { defaultValue: undefined });
      await this.prisma.offlineEntry.update({
        where: { id },
        data: {
          status: 'DONE',
          finishedAt: new Date(),
          httpStatus: res.statusCode,
          response: (body ?? Prisma.JsonNull) as Prisma.InputJsonValue,
          errorCode: null,
          errorMessage: null,
        },
      });
      return from([body]);
    } catch (e) {
      if (live && !previous) {
        await this.prisma.offlineEntry.delete({ where: { id } }).catch(() => undefined);
        throw e;
      }
      await this.recordFailure(id, e, previous, { userName: user.name, label }).catch((err) =>
        this.logger.error({ err, id }, 'Could not record a failed offline entry'),
      );
      throw e;
    }
  }

  private recordedAt(raw: string | undefined): Date {
    const now = Date.now();
    const t = raw ? Date.parse(raw) : NaN;
    if (Number.isNaN(t) || t > now + FUTURE_SLACK_MS) return new Date(now);
    return new Date(Math.min(t, now));
  }

  /**
   * A refusal (4xx) is a real answer: the entry stays FAILED for the person to see, and the Admin and Operations Manager
   * are told once. A server fault or an ended sign-in is not the entry's fault: it goes back to waiting, quietly.
   */
  private async recordFailure(
    id: string,
    e: unknown,
    previous: { status: string; errorMessage: string | null } | null,
    who: { userName: string; label: string | null },
  ): Promise<void> {
    const status =
      e instanceof AppError ? e.status : e instanceof HttpException ? e.getStatus() : 500;
    const code = e instanceof AppError ? e.code : null;
    const message =
      e instanceof AppError || e instanceof HttpException
        ? e.message
        : 'Something went wrong on our side.';
    if (status >= 500 || status === 401) {
      await this.prisma.offlineEntry.update({
        where: { id },
        data: { status: 'FAILED', httpStatus: status, errorCode: code, errorMessage: null },
      });
      return;
    }
    await this.prisma.offlineEntry.update({
      where: { id },
      data: {
        status: 'FAILED',
        finishedAt: new Date(),
        httpStatus: status,
        errorCode: code,
        errorMessage: message.slice(0, 500),
      },
    });
    if (previous?.status === 'FAILED' && previous.errorMessage === message) return;
    await this.entries.tellApprovers(who.userName, who.label, message);
  }
}

function decode(v: string | undefined): string | undefined {
  if (v === undefined) return undefined;
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}
