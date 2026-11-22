import { z } from 'zod';

const identifier = z.string().trim().min(3).max(200);
const password = z.string().min(1).max(200);

export const loginSchema = z.object({ identifier, password }).strict();
export type LoginInput = z.infer<typeof loginSchema>;

export const twoFactorVerifySchema = z
  .object({
    code: z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
    recoveryCode: z.string().trim().min(8).max(32).optional(),
  })
  .strict()
  .refine((v) => Boolean(v.code) !== Boolean(v.recoveryCode), {
    message: 'Send either code or recoveryCode',
  });

export const twoFactorConfirmSchema = z.object({ code: z.string().regex(/^\d{6}$/) }).strict();
export const pinSetSchema = z
  .object({ pin: z.string().regex(/^\d{4,6}$/), currentPassword: password.optional() })
  .strict();
export const pinSwitchSchema = z
  .object({ userIdentifier: identifier, pin: z.string().regex(/^\d{4,6}$/) })
  .strict();
export const pinUnlockSchema = z.object({ pin: z.string().regex(/^\d{4,6}$/) }).strict();
export const forgotPasswordSchema = z.object({ identifier }).strict();
export const resetPasswordSchema = z
  .object({ token: z.string().min(20).max(200), newPassword: password })
  .strict();
export const changePasswordSchema = z.object({ current: password, new: password }).strict();
