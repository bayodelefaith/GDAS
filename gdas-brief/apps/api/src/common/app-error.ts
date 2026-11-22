import { ERROR_HTTP_STATUS, type ErrorCode } from '@gdas/shared';

/** Throw this from services. The error filter turns it into the standard error body (docs/06 §1). */
export class AppError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AppError';
    this.status = ERROR_HTTP_STATUS[code];
  }
}
