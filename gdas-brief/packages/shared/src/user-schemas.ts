import { z } from 'zod';
import { ROLES, type Role } from './enums';
import { normalizePhone } from './phone';

const roleEnum = z.enum(ROLES as [Role, ...Role[]]);
const email = z.string().trim().toLowerCase().email().max(200);
const phone = z
  .string()
  .trim()
  .transform((v, ctx) => {
    const p = normalizePhone(v);
    if (!p)
      ctx.addIssue({
        code: 'custom',
        message: 'Enter a valid phone number, for example 0803 123 4567.',
      });
    return p ?? '';
  });
const pct = z
  .string()
  .regex(/^(0(\.\d{1,4})?|1(\.0{1,4})?)$/, 'Use a fraction between 0 and 1, for example 0.05');

export const createUserSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    email: email.optional(),
    phone: phone.optional(),
    role: roleEnum,
    locationIds: z.array(z.string().min(1)).max(20).default([]),
    isAdvisor: z.boolean().optional(),
    discountLimitPct: pct.nullable().optional(),
  })
  .strict()
  .refine((v) => v.email || v.phone, { message: 'Provide an email or a phone number.' });
export type CreateUserInput = z.infer<typeof createUserSchema>;

export const updateUserSchema = z
  .object({
    version: z.number().int().positive(),
    name: z.string().trim().min(2).max(120).optional(),
    email: email.nullable().optional(),
    phone: phone.nullable().optional(),
    role: roleEnum.optional(),
    isAdvisor: z.boolean().optional(),
    discountLimitPct: pct.nullable().optional(),
    reason: z.string().trim().min(3).max(300).optional(),
  })
  .strict();
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const userLocationsSchema = z
  .object({ locationIds: z.array(z.string().min(1)).max(20) })
  .strict();

export const userReasonSchema = z.object({ reason: z.string().trim().min(3).max(300) }).strict();

export const userListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(25),
    q: z.string().trim().max(100).optional(),
    role: roleEnum.optional(),
    status: z.enum(['INVITED', 'ACTIVE', 'LOCKED', 'DEACTIVATED']).optional(),
  })
  .strict();

export const createDelegationSchema = z
  .object({
    toUserId: z.string().min(1),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
    poLimit: z
      .string()
      .regex(/^\d{1,16}(\.\d{1,2})?$/)
      .nullable()
      .optional(),
    reason: z.string().trim().min(3).max(300),
  })
  .strict()
  .refine((v) => v.endsAt > v.startsAt, { message: 'The end must be after the start.' });
