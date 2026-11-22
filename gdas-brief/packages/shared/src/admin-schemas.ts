import { z } from 'zod';

const date = z.coerce.date();

export const auditQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
    actorId: z.string().optional(),
    entityType: z.string().max(60).optional(),
    entityId: z.string().max(60).optional(),
    action: z.string().max(80).optional(),
    from: date.optional(),
    to: date.optional(),
    q: z.string().max(100).optional(),
  })
  .strict();

export const setSettingSchema = z
  .object({
    value: z.unknown().refine((v) => v !== undefined, { message: 'value is required' }),
    effectiveFrom: date.optional(),
    note: z.string().trim().max(300).optional(),
  })
  .strict();

export const patchSequenceSchema = z
  .object({
    nextValue: z.number().int().positive().optional(),
    prefix: z.string().trim().min(1).max(20).optional(),
    padding: z.number().int().min(1).max(10).optional(),
    reason: z.string().trim().min(3).max(300),
  })
  .strict();

export const createUnitSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9_]{2,30}$/),
    name: z.string().trim().min(2).max(80),
    type: z.enum(['STORE', 'SUPPLY', 'FARM', 'PIGGERY', 'HEAD_OFFICE']),
  })
  .strict();

export const createLocationSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9-]{2,30}$/),
    name: z.string().trim().min(2).max(80),
    type: z.enum(['STORE', 'FARM', 'SUPPLY_HOLDING', 'CENTRAL', 'PIGGERY']),
    unitId: z.string().min(1),
    address: z.string().trim().max(200).optional(),
    phone: z.string().trim().max(30).optional(),
  })
  .strict();

export const patchLocationSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    address: z.string().trim().max(200).nullable().optional(),
    phone: z.string().trim().max(30).nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

export const approvalListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(25),
    status: z.enum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED']).optional(),
    type: z.string().max(40).optional(),
    mine: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => v === 'true'),
  })
  .strict();

export const approvalDecisionSchema = z
  .object({
    note: z.string().trim().max(300).optional(),
    approver: z
      .object({ identifier: z.string().trim().min(3).max(200), pin: z.string().regex(/^\d{4,6}$/) })
      .strict()
      .optional(),
  })
  .strict();
