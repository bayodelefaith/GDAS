import { z } from 'zod';

const UOMS = [
  'EACH',
  'KG',
  'G',
  'L',
  'ML',
  'BAG',
  'CARTON',
  'SACHET',
  'BOTTLE',
  'PACK',
  'BUNCH',
  'CRATE',
] as const;
export const CATEGORY_KINDS = [
  'AGROCHEMICAL',
  'FERTILIZER',
  'SEED',
  'VET_DRUG',
  'VACCINE',
  'FEED',
  'EQUIPMENT',
  'KIT',
  'GROWTH_BOOSTER',
  'PRODUCE',
  'SERVICE',
  'OTHER',
] as const;
export const PRODUCT_TYPES = ['INPUT', 'PRODUCE', 'SERVICE'] as const;
export const UOM_VALUES = UOMS;

/** Categories whose products must be batch tracked (docs/modules/inventory section 1). */
export const BATCH_TRACKED_KINDS: readonly string[] = [
  'AGROCHEMICAL',
  'VET_DRUG',
  'VACCINE',
  'SEED',
  'FEED',
];

const money = z
  .string()
  .regex(/^\d{1,16}(\.\d{1,2})?$/, 'Use a naira amount such as 1250 or 1250.50');
const qty = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a quantity with up to 3 decimals');
const posQty = qty.refine((v) => Number(v) > 0, 'Must be greater than zero');
const idStr = z.string().min(1).max(40);

export const createCategorySchema = z
  .object({ name: z.string().trim().min(2).max(80), kind: z.enum(CATEGORY_KINDS) })
  .strict();
export const updateCategorySchema = z
  .object({ name: z.string().trim().min(2).max(80).optional(), isActive: z.boolean().optional() })
  .strict();

const productFields = {
  sku: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9\-_.]{1,39}$/, 'Use letters, numbers and dashes')
    .optional(),
  barcode: z.string().trim().min(4).max(40).nullable().optional(),
  name: z.string().trim().min(2).max(160),
  categoryId: idStr,
  type: z.enum(PRODUCT_TYPES),
  baseUom: z.enum(UOMS),
  allowDecimalQty: z.boolean().optional(),
  brand: z.string().trim().max(80).nullable().optional(),
  formulation: z.string().trim().max(80).nullable().optional(),
  nafdacNo: z.string().trim().max(40).nullable().optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  photoFileId: idStr.nullable().optional(),
  isRestricted: z.boolean().optional(),
  tracksBatch: z.boolean().optional(),
  tracksExpiry: z.boolean().optional(),
  sellAtStore: z.boolean().optional(),
  useOnFarm: z.boolean().optional(),
  isFeedOrVet: z.boolean().optional(),
  withdrawalDaysMeat: z.number().int().min(0).max(365).nullable().optional(),
  withdrawalDaysMilk: z.number().int().min(0).max(365).nullable().optional(),
  withdrawalDaysEggs: z.number().int().min(0).max(365).nullable().optional(),
  sellWithinDays: z.number().int().min(0).max(365).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
};

export const createProductSchema = z
  .object({
    ...productFields,
    /** Optional first pack and price so a product can be created in one step. */
    defaultPack: z
      .object({
        name: z.string().trim().min(1).max(60),
        uom: z.enum(UOMS),
        unitsPerPack: posQty,
        barcode: z.string().trim().min(4).max(40).optional(),
      })
      .strict()
      .optional(),
    sellingPrice: money.optional(),
  })
  .strict();
export type CreateProductInput = z.infer<typeof createProductSchema>;

export const updateProductSchema = z
  .object({ ...productFields, version: z.number().int().positive() })
  .partial()
  .required({ version: true })
  .strict();
export type UpdateProductInput = z.infer<typeof updateProductSchema>;

export const productListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(25),
    q: z.string().trim().max(100).optional(),
    categoryId: idStr.optional(),
    type: z.enum(PRODUCT_TYPES).optional(),
    active: z.enum(['true', 'false', 'all']).default('true'),
    sort: z.enum(['name', '-name', 'sku', '-createdAt']).default('name'),
  })
  .strict();

export const deactivateProductSchema = z
  .object({
    reason: z.string().trim().min(3).max(300),
    confirmStockWrittenOff: z.boolean().optional(),
  })
  .strict();

export const createPackSchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    uom: z.enum(UOMS),
    unitsPerPack: posQty,
    barcode: z.string().trim().min(4).max(40).nullable().optional(),
    isSellable: z.boolean().optional(),
    isPurchasable: z.boolean().optional(),
    isDefaultSale: z.boolean().optional(),
  })
  .strict();
export const updatePackSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    unitsPerPack: posQty.optional(),
    barcode: z.string().trim().min(4).max(40).nullable().optional(),
    isSellable: z.boolean().optional(),
    isPurchasable: z.boolean().optional(),
    isDefaultSale: z.boolean().optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

export const setPriceSchema = z
  .object({
    packId: idStr.nullable().optional(),
    sellingPrice: money,
    effectiveFrom: z.coerce.date().optional(),
    reason: z.string().trim().max(300).optional(),
  })
  .strict();

export const produceDailyPriceSchema = z
  .object({
    items: z
      .array(z.object({ productId: idStr, pricePerKg: money }).strict())
      .min(1)
      .max(500),
  })
  .strict();

export const reorderSettingsSchema = z
  .object({
    settings: z
      .array(
        z
          .object({
            locationId: idStr,
            minLevel: qty,
            reorderQty: qty.nullable().optional(),
            coverDays: z.number().int().min(0).max(365).nullable().optional(),
          })
          .strict(),
      )
      .max(50),
  })
  .strict();

export const addIngredientSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    concentration: z.string().trim().max(60).optional(),
  })
  .strict();

export const lookupQuerySchema = z
  .object({
    barcode: z.string().trim().max(40).optional(),
    q: z.string().trim().min(1).max(100).optional(),
    locationId: idStr.optional(),
    /** Browse the till's products without a search: all of them, or one category (the POS product grid). */
    categoryId: idStr.optional(),
    browse: z.enum(['true']).optional(),
  })
  .strict()
  .refine((v) => v.barcode || v.q || v.categoryId || v.browse, {
    message: 'Provide barcode, q, categoryId or browse',
  });
