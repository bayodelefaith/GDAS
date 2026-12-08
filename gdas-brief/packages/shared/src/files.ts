import { z } from 'zod';

const MB = 1024 * 1024;
const IMAGES = ['image/jpeg', 'image/png', 'image/webp'];
const PDF = ['application/pdf'];
const SHEETS = ['text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'];

export type FileAccess = 'ANY' | 'OWNER_OR_MANAGER' | 'ADMIN_ONLY';

export interface FilePurposeRule {
  mimeTypes: readonly string[];
  maxBytes: number;
  /** Photos are resized and stripped of metadata on confirm. */
  image: boolean;
  access: FileAccess;
}

/** What may be uploaded, how big, and who may download it (docs/03: money documents are Admin/Ops only). */
export const FILE_PURPOSES = {
  'product-photo': { mimeTypes: IMAGES, maxBytes: 15 * MB, image: true, access: 'ANY' },
  'company-logo': { mimeTypes: IMAGES, maxBytes: 5 * MB, image: true, access: 'ANY' },
  'expense-receipt': {
    mimeTypes: [...IMAGES, ...PDF],
    maxBytes: 15 * MB,
    image: false,
    access: 'OWNER_OR_MANAGER',
  },
  'adjustment-photo': {
    mimeTypes: IMAGES,
    maxBytes: 15 * MB,
    image: true,
    access: 'OWNER_OR_MANAGER',
  },
  'grn-photo': { mimeTypes: IMAGES, maxBytes: 15 * MB, image: true, access: 'OWNER_OR_MANAGER' },
  'vendor-invoice': {
    mimeTypes: [...IMAGES, ...PDF],
    maxBytes: 15 * MB,
    image: false,
    access: 'OWNER_OR_MANAGER',
  },
  /** D41: the signed LPO (local purchase order) GDAS gave a vendor, kept on the order. Carries prices, so Admin and Ops only. */
  lpo: {
    mimeTypes: [...IMAGES, ...PDF],
    maxBytes: 15 * MB,
    image: false,
    access: 'OWNER_OR_MANAGER',
  },
  // docs/14 A2: photos and files on advisory, farm and supply records. Quantities and activities, so any staff may see them,
  // except trip receipts, which carry money.
  'advisory-photo': { mimeTypes: IMAGES, maxBytes: 15 * MB, image: true, access: 'ANY' },
  'farm-photo': { mimeTypes: IMAGES, maxBytes: 15 * MB, image: true, access: 'ANY' },
  'farm-document': {
    mimeTypes: [...IMAGES, ...PDF],
    maxBytes: 15 * MB,
    image: false,
    access: 'ANY',
  },
  'supply-photo': { mimeTypes: IMAGES, maxBytes: 15 * MB, image: true, access: 'ANY' },
  'trip-receipt': {
    mimeTypes: [...IMAGES, ...PDF],
    maxBytes: 15 * MB,
    image: false,
    access: 'OWNER_OR_MANAGER',
  },
  /** A receiver's signature drawn on the delivery form; kept as drawn (not resized). */
  signature: { mimeTypes: ['image/png'], maxBytes: 2 * MB, image: false, access: 'ANY' },
  'import-file': { mimeTypes: SHEETS, maxBytes: 10 * MB, image: false, access: 'OWNER_OR_MANAGER' },
  payslip: { mimeTypes: PDF, maxBytes: 5 * MB, image: false, access: 'ADMIN_ONLY' },
  // Receipts, invoices and statements rendered by the worker. Downloaded only through POST/GET /documents, which checks
  // who may see the record behind it; the generic file route stays closed to everyone but the Admin.
  'document-pdf': { mimeTypes: PDF, maxBytes: 5 * MB, image: false, access: 'ADMIN_ONLY' },
} as const satisfies Record<string, FilePurposeRule>;

export type FilePurpose = keyof typeof FILE_PURPOSES;
export const FILE_PURPOSE_KEYS = Object.keys(FILE_PURPOSES) as [FilePurpose, ...FilePurpose[]];

export const presignUploadSchema = z
  .object({
    purpose: z.enum(FILE_PURPOSE_KEYS),
    mimeType: z.string().trim().toLowerCase().max(100),
    sizeBytes: z.number().int().positive(),
    originalName: z.string().trim().min(1).max(200),
    entityType: z.string().max(60).optional(),
    entityId: z.string().max(60).optional(),
  })
  .strict()
  .superRefine((v, ctx) => {
    const rule: FilePurposeRule = FILE_PURPOSES[v.purpose];
    if (!rule.mimeTypes.includes(v.mimeType))
      ctx.addIssue({
        code: 'custom',
        path: ['mimeType'],
        message: `This kind of file is not allowed here. Use: ${rule.mimeTypes.join(', ')}.`,
      });
    if (v.sizeBytes > rule.maxBytes)
      ctx.addIssue({
        code: 'custom',
        path: ['sizeBytes'],
        message: `The file is too large (limit ${Math.round(rule.maxBytes / MB)} MB).`,
      });
  });

export const confirmUploadSchema = z.object({ key: z.string().min(10).max(300) }).strict();
