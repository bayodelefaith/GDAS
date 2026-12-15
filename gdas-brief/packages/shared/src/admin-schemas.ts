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

/**
 * Admin adds a whole new store or farm in one step (GDAS fix 7): its business unit, its stock location, its receipt
 * numbers (store), its farm record and own-farm supply source (farm), the staff who work there and, for a store,
 * optionally the reorder levels of an existing store.
 */
export const setupPlaceSchema = z
  .object({
    kind: z.enum(['STORE', 'FARM']),
    name: z.string().trim().min(2).max(60),
    /** Location code such as LOC-IKJ. Made from the name when left out. */
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^LOC-[A-Z0-9-]{2,26}$/, 'Use LOC- followed by letters or numbers, like LOC-IKJ.')
      .optional(),
    address: z.string().trim().max(200).optional(),
    phone: z.string().trim().max(30).optional(),
    /** Store attendants (store) or farm managers (farm) who will work here. */
    staffUserIds: z.array(z.string().min(1)).max(50).default([]),
    /** Store only: copy the reorder levels of this existing store. */
    copyReorderFromLocationId: z.string().min(1).optional(),
    /** Farm only. */
    sizeHa: z
      .string()
      .trim()
      .regex(/^\d{1,12}(\.\d{1,3})?$/, 'Enter the size in hectares, like 12.5.')
      .optional(),
    waterSource: z.string().trim().max(120).optional(),
    managerUserId: z.string().min(1).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (v.kind === 'STORE' && (v.sizeHa || v.waterSource || v.managerUserId))
      ctx.addIssue({ code: 'custom', message: 'Size, water source and manager are for farms.' });
    if (v.kind === 'FARM' && v.copyReorderFromLocationId)
      ctx.addIssue({ code: 'custom', message: 'Reorder levels can only be copied to a store.' });
  });
export type SetupPlaceInput = z.infer<typeof setupPlaceSchema>;

/** Location code made from a place name: "Ikeja store" → LOC-IKE. The caller adds -2, -3 … when it is taken. */
export function locationCodeFor(name: string): string {
  const word = name
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, '')
    .trim()
    .split(/\s+/)[0];
  return `LOC-${(word || 'NEW').slice(0, 3).padEnd(2, 'X')}`;
}

/** Unit code made from a place name: "Ikeja store" → IKEJA_STORE. */
export function unitCodeFor(name: string): string {
  const code = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 26);
  return code.length >= 2 ? code : 'NEW_UNIT';
}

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
