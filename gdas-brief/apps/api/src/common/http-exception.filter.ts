import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import { ErrorCode, ERROR_HTTP_STATUS, type ApiErrorBody } from '@gdas/shared';
import type { Request, Response } from 'express';
import { AppError } from './app-error';

const STATUS_TO_CODE: Record<number, ErrorCode> = {
  400: ErrorCode.VALIDATION_FAILED,
  401: ErrorCode.UNAUTHENTICATED,
  403: ErrorCode.FORBIDDEN,
  404: ErrorCode.NOT_FOUND,
  409: ErrorCode.INVALID_STATE,
  429: ErrorCode.RATE_LIMITED,
};

/** One error shape for every failure: `{ error: { code, message, details?, requestId } }`. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request & { id?: string | number }>();
    const res = http.getResponse<Response>();
    const requestId = String(req.id ?? res.getHeader('x-request-id') ?? 'unknown');

    let status: number;
    let code: ErrorCode;
    let message: string;
    let details: Record<string, unknown> | undefined;

    if (exception instanceof AppError) {
      ({ status, code, message, details } = exception);
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      code =
        STATUS_TO_CODE[status] ?? (status >= 500 ? ErrorCode.INTERNAL : ErrorCode.INVALID_STATE);
      const body = exception.getResponse();
      message =
        typeof body === 'string'
          ? body
          : typeof (body as { message?: unknown }).message === 'string'
            ? (body as { message: string }).message
            : exception.message;
      // A route that does not exist: say so plainly, without repeating the method and path back.
      if (status === 404 && /^Cannot (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) /.test(message))
        message = 'Not found.';
    } else {
      status = ERROR_HTTP_STATUS.INTERNAL;
      code = ErrorCode.INTERNAL;
      message = 'Something went wrong on our side. Please try again.';
    }

    if (status >= 500) {
      this.logger.error({ err: exception, requestId }, 'Unhandled error');
      // Never leak internals on 5xx.
      message = 'Something went wrong on our side. Please try again.';
      details = undefined;
    }

    const body: ApiErrorBody = {
      error: { code, message, ...(details ? { details } : {}), requestId },
    };
    res.status(status).json(body);
  }
}
