/**
 * Retry schedule for every queue processor (docs/02 §5): 5 attempts,
 * waiting 30 s, 2 m, 10 m, 30 m, 2 h after each failure.
 */
export const RETRY_DELAYS_MS = [30_000, 120_000, 600_000, 1_800_000, 7_200_000] as const;
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length;

/** BullMQ custom backoff: `attemptsMade` is the number of attempts already made (1 after the first failure). */
export function backoffStrategy(attemptsMade: number): number {
  const index = Math.min(Math.max(attemptsMade, 1), RETRY_DELAYS_MS.length) - 1;
  return RETRY_DELAYS_MS[index] as number;
}
