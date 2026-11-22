import { z } from 'zod';
import { ErrorCode } from './enums';

/** Standard error body (docs/06-api.md §1). */
export const apiErrorSchema = z
  .object({
    error: z.object({
      code: z.enum(Object.values(ErrorCode) as [ErrorCode, ...ErrorCode[]]),
      message: z.string(),
      details: z.record(z.string(), z.unknown()).optional(),
      requestId: z.string(),
    }),
  })
  .strict();
export type ApiErrorBody = z.infer<typeof apiErrorSchema>;

/** Paginated list query: `?page=1&pageSize=25` (max 200). */
export const paginationQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(25),
  })
  .strict();
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export const healthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  checks: z.object({
    db: z.enum(['up', 'down']),
    redis: z.enum(['up', 'down']),
    queues: z.object({ status: z.enum(['up', 'down']), waiting: z.number().int() }),
  }),
  time: z.string(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;
