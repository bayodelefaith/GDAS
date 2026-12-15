import { z } from 'zod';

const reason = z.string().trim().min(5, 'Say why, in a few words.').max(300);

/** A restore point made by hand. */
export const createBackupSchema = z
  .object({ label: z.string().trim().max(60).optional() })
  .strict();

/** A whole-system reset or restore. It waits `system.resetDelayHours` before it runs, so it can be cancelled. */
export const scheduleSystemOperationSchema = z
  .object({
    kind: z.enum(['RESET_ALL', 'RESTORE']),
    backupId: z.string().min(1).optional(),
    reason,
  })
  .strict()
  .refine((v) => v.kind !== 'RESTORE' || !!v.backupId, {
    message: 'Choose the restore point to go back to.',
    path: ['backupId'],
  })
  .refine((v) => v.kind !== 'RESET_ALL' || !v.backupId, {
    message: 'A reset does not use a restore point.',
    path: ['backupId'],
  });

export const cancelSystemOperationSchema = z
  .object({ reason: z.string().trim().max(300).optional() })
  .strict();

/** Brings one store, farm, supply business or piggery to zero stock and closes its open stock documents. */
export const placeResetSchema = z.object({ reason }).strict();

export type ScheduleSystemOperationInput = z.infer<typeof scheduleSystemOperationSchema>;
