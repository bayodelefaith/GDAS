import { z } from 'zod';

/** Request shapes for the farm records (docs/modules/farms.md). Farm managers send quantities and activities, never money. */

const idStr = z.string().min(1).max(40);
const text = (max: number) => z.string().trim().min(1).max(max);
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date such as 2026-12-01');
const qty = z
  .string()
  .regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a number with up to 3 decimals')
  .refine((v) => Number(v) > 0, 'Must be more than zero');
const pct = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,4})?$/, 'Use a percentage such as 92.5')
  .refine((v) => Number(v) <= 100, 'A percentage cannot be more than 100');
const page = z.coerce.number().int().min(1).default(1);
const pageSize = z.coerce.number().int().min(1).max(200).default(50);

export const PLOT_TYPES = ['OPEN_FIELD', 'GREENHOUSE', 'GARDEN', 'NURSERY_AREA'] as const;
export const PLOT_STATUSES = ['ACTIVE', 'FALLOW', 'RETIRED'] as const;
export const CROP_CYCLE_STATUSES = [
  'PLANNED',
  'NURSERY',
  'GROWING',
  'HARVESTING',
  'CLOSED',
  'ABANDONED',
] as const;
export type CropCycleStatusName = (typeof CROP_CYCLE_STATUSES)[number];

/** Where a cycle may go next (docs/modules/farms.md §1). A closed or abandoned cycle goes nowhere. */
const NEXT: Record<CropCycleStatusName, readonly CropCycleStatusName[]> = {
  PLANNED: ['NURSERY', 'GROWING', 'ABANDONED'],
  NURSERY: ['GROWING', 'ABANDONED'],
  GROWING: ['HARVESTING', 'CLOSED', 'ABANDONED'],
  HARVESTING: ['CLOSED', 'ABANDONED'],
  CLOSED: [],
  ABANDONED: [],
};
export const canMoveCycle = (from: CropCycleStatusName, to: CropCycleStatusName): boolean =>
  NEXT[from].includes(to);
export const isCycleActive = (s: CropCycleStatusName): boolean =>
  s !== 'CLOSED' && s !== 'ABANDONED';

// ------------------------------------------------------------------------------------------------ farms and plots

export const updateFarmSchema = z
  .object({
    name: text(80).optional(),
    address: text(300).nullable().optional(),
    sizeHa: qty.nullable().optional(),
    waterSource: text(120).nullable().optional(),
    managerUserId: idStr.nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

export const createPlotSchema = z
  .object({
    code: text(20),
    name: text(80).optional(),
    areaM2: qty,
    type: z.enum(PLOT_TYPES).default('OPEN_FIELD'),
    beds: z.number().int().min(1).max(10_000).optional(),
    allowMultipleCycles: z.boolean().default(false),
    notes: text(500).optional(),
  })
  .strict();
export const updatePlotSchema = z
  .object({
    name: text(80).nullable().optional(),
    areaM2: qty.optional(),
    type: z.enum(PLOT_TYPES).optional(),
    beds: z.number().int().min(1).max(10_000).nullable().optional(),
    status: z.enum(PLOT_STATUSES).optional(),
    allowMultipleCycles: z.boolean().optional(),
    notes: text(500).nullable().optional(),
  })
  .strict();
export const plotListQuerySchema = z
  .object({ status: z.enum(PLOT_STATUSES).optional(), page, pageSize })
  .strict();

// ------------------------------------------------------------------------------------------------ crop cycles

export const createCycleSchema = z
  .object({
    plotId: idStr,
    cropId: idStr,
    varietyText: text(120).optional(),
    botanicalName: text(120).optional(),
    startDate: dateStr,
    expectedHarvestDate: dateStr.optional(),
    notes: text(1000).optional(),
  })
  .strict()
  .refine((c) => !c.expectedHarvestDate || c.expectedHarvestDate >= c.startDate, {
    message: 'The expected harvest cannot be before the start',
    path: ['expectedHarvestDate'],
  });
export const updateCycleSchema = z
  .object({
    version: z.number().int().positive(),
    varietyText: text(120).nullable().optional(),
    botanicalName: text(120).nullable().optional(),
    startDate: dateStr.optional(),
    expectedHarvestDate: dateStr.nullable().optional(),
    notes: text(1000).nullable().optional(),
  })
  .strict();
export const cycleStatusSchema = z
  .object({
    version: z.number().int().positive(),
    status: z.enum(CROP_CYCLE_STATUSES),
    /** Why, when a cycle is abandoned. */
    reason: text(300).optional(),
  })
  .strict()
  .refine((c) => c.status !== 'ABANDONED' || Boolean(c.reason), {
    message: 'Say why it is being abandoned',
    path: ['reason'],
  });
export const cycleListQuerySchema = z
  .object({
    farmId: idStr.optional(),
    plotId: idStr.optional(),
    cropId: idStr.optional(),
    status: z.enum(CROP_CYCLE_STATUSES).optional(),
    /** `true`: only cycles still going (not closed or abandoned). */
    active: z.enum(['true', 'false']).optional(),
    page,
    pageSize,
  })
  .strict();

// ------------------------------------------------------------------------------------------------ soil, nursery, transplanting

export const createSoilRecordSchema = z
  .object({
    plotId: idStr,
    date: dateStr,
    observation: text(2000),
    operatorName: text(120).optional(),
    testResultFileIds: z.array(idStr).max(10).default([]),
    notes: text(1000).optional(),
    /** Fertilizer or amendments put on the soil. Each leaves the farm's stock. */
    applications: z
      .array(
        z
          .object({
            productId: idStr,
            batchId: idStr.optional(),
            qtyBase: qty,
            method: text(120).optional(),
            equipment: text(120).optional(),
          })
          .strict(),
      )
      .max(30)
      .default([]),
  })
  .strict();
export const soilListQuerySchema = z
  .object({ farmId: idStr.optional(), plotId: idStr.optional(), page, pageSize })
  .strict();

export const createNurseryBatchSchema = z
  .object({
    farmId: idStr,
    cropId: idStr,
    cropCycleId: idStr.optional(),
    varietyText: text(120).optional(),
    sowDate: dateStr,
    /** The seed used: its quantity leaves the farm's stock. Give the product and the quantity together. */
    seedProductId: idStr.optional(),
    seedBatchId: idStr.optional(),
    seedQtyBase: qty.optional(),
    qtySown: z.number().int().min(1).max(100_000_000),
    expectedTransplantDate: dateStr.optional(),
    notes: text(1000).optional(),
  })
  .strict()
  .refine((n) => Boolean(n.seedProductId) === Boolean(n.seedQtyBase), {
    message: 'Give the seed product and how much of it was used together',
    path: ['seedQtyBase'],
  })
  .refine((n) => !n.seedBatchId || Boolean(n.seedProductId), {
    message: 'Choose the seed product',
    path: ['seedProductId'],
  });
export const updateNurseryBatchSchema = z
  .object({
    numberGerminated: z.number().int().min(0).max(100_000_000).optional(),
    expectedTransplantDate: dateStr.nullable().optional(),
    cropCycleId: idStr.nullable().optional(),
    notes: text(1000).nullable().optional(),
  })
  .strict();
export const nurseryListQuerySchema = z
  .object({ farmId: idStr.optional(), cropCycleId: idStr.optional(), page, pageSize })
  .strict();

export const createTransplantingSchema = z
  .object({
    nurseryBatchId: idStr.optional(),
    date: dateStr,
    noOfBeds: z.number().int().min(1).max(100_000).optional(),
    populationPerBed: z.number().int().min(1).max(1_000_000).optional(),
    bedSpacing: text(60).optional(),
    observations: text(1000).optional(),
    photoFileIds: z.array(idStr).max(10).default([]),
  })
  .strict()
  .refine((t) => Boolean(t.noOfBeds) === Boolean(t.populationPerBed), {
    message: 'Give the number of beds and the plants in each together',
    path: ['populationPerBed'],
  });

/** What is known about a lot of seed (docs/modules/farms.md §2). Percentages up to 100. */
export const seedAttributesSchema = z
  .object({
    purityPct: pct.nullable().optional(),
    germinationRatePct: pct.nullable().optional(),
    testDate: dateStr.nullable().optional(),
    dateOpened: dateStr.nullable().optional(),
    seedSource: text(160).nullable().optional(),
    supplierContact: text(160).nullable().optional(),
    propagationMaterial: text(160).nullable().optional(),
    botanicalName: text(120).nullable().optional(),
  })
  .strict();

// ------------------------------------------------------------------------------------------------ treatments

export const TREATMENT_KINDS = [
  'FOLIAR',
  'FERTILIZER_PELLET',
  'FUNGICIDE',
  'INSECTICIDE',
  'HERBICIDE',
  'NEMATICIDE',
  'GROWTH_BOOSTER',
  'OTHER',
] as const;
export const TREATMENT_STATUSES = ['PLANNED', 'DONE', 'CANCELLED'] as const;
const DOSE_UOMS = ['G', 'KG', 'ML', 'L', 'EACH', 'SACHET', 'BOTTLE', 'PACK'] as const;

const treatmentBase = {
  plotIds: z.array(idStr).max(20).optional(),
  kind: z.enum(TREATMENT_KINDS),
  productId: idStr,
  batchId: idStr.optional(),
  dosePerKnapsack: qty.optional(),
  dosePerKnapsackUom: z.enum(DOSE_UOMS).optional(),
  knapsacks: qty.optional(),
  /** In the product's own unit. Needed only when the dose and knapsacks cannot work it out. */
  qtyUsedBase: qty.optional(),
  problemId: idStr.optional(),
  problemText: text(300).optional(),
  infestationSeverity: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
  operatorName: text(120).optional(),
  consultationId: idStr.optional(),
  notes: text(1000).optional(),
} as const;

interface DoseFields {
  dosePerKnapsack?: string | undefined;
  dosePerKnapsackUom?: string | undefined;
  knapsacks?: string | undefined;
  qtyUsedBase?: string | undefined;
}
const treatmentRules = <T extends z.ZodType<DoseFields>>(s: T) =>
  s
    .refine(
      (t: DoseFields) =>
        Boolean(t.knapsacks && t.dosePerKnapsack && t.dosePerKnapsackUom) || Boolean(t.qtyUsedBase),
      {
        message:
          'Give the knapsacks and the dose in each (with its unit), or say how much product was used',
        path: ['qtyUsedBase'],
      },
    )
    .refine((t: DoseFields) => Boolean(t.dosePerKnapsack) === Boolean(t.dosePerKnapsackUom), {
      message: 'Give the dose and its unit together',
      path: ['dosePerKnapsackUom'],
    });

/** What was or will be sprayed or applied. `plannedFor` makes it a plan (no stock moves until it is done). */
export const createTreatmentSchema = treatmentRules(
  z
    .object({
      ...treatmentBase,
      /** The day it was applied (a record) — never in the future. */
      appliedDate: dateStr.optional(),
      /** The day it is planned for (a plan). */
      plannedFor: dateStr.optional(),
      /** Warning codes the person has read and ticked. */
      acknowledgements: z.array(text(40)).max(20).default([]),
    })
    .strict()
    .refine((t) => Boolean(t.appliedDate) !== Boolean(t.plannedFor), {
      message: 'Give the day it was applied, or the day it is planned for',
      path: ['appliedDate'],
    }),
);
/** The same details, to see the warnings without saving anything. */
export const checkTreatmentSchema = createTreatmentSchema;

export const completeTreatmentSchema = z
  .object({
    appliedDate: dateStr,
    batchId: idStr.optional(),
    knapsacks: qty.optional(),
    dosePerKnapsack: qty.optional(),
    dosePerKnapsackUom: z.enum(DOSE_UOMS).optional(),
    qtyUsedBase: qty.optional(),
    operatorName: text(120).optional(),
    notes: text(1000).optional(),
    acknowledgements: z.array(text(40)).max(20).default([]),
  })
  .strict();
export const cancelTreatmentSchema = z.object({ reason: text(300) }).strict();
export const treatmentListQuerySchema = z
  .object({
    cropCycleId: idStr.optional(),
    farmId: idStr.optional(),
    status: z.enum(TREATMENT_STATUSES).optional(),
    page,
    pageSize,
  })
  .strict();

// ------------------------------------------------------------------------------------------------ equipment

export const EQUIPMENT_STATUSES = ['ACTIVE', 'UNDER_REPAIR', 'RETIRED'] as const;
export const EQUIPMENT_LOG_KINDS = ['CLEANING', 'SERVICE', 'BREAKDOWN', 'REPAIR'] as const;

export const createEquipmentSchema = z
  .object({
    farmId: idStr,
    name: text(120),
    type: text(60),
    serialNo: text(80).optional(),
    serviceIntervalDays: z.number().int().min(1).max(3650).optional(),
    lastServicedAt: dateStr.optional(),
    notes: text(1000).optional(),
  })
  .strict();
export const updateEquipmentSchema = z
  .object({
    name: text(120).optional(),
    type: text(60).optional(),
    serialNo: text(80).nullable().optional(),
    status: z.enum(EQUIPMENT_STATUSES).optional(),
    serviceIntervalDays: z.number().int().min(1).max(3650).nullable().optional(),
    notes: text(1000).nullable().optional(),
  })
  .strict();
export const equipmentListQuerySchema = z
  .object({
    farmId: idStr.optional(),
    status: z.enum(EQUIPMENT_STATUSES).optional(),
    /** `true`: only equipment whose service is due or late. */
    dueForService: z.enum(['true', 'false']).optional(),
    page,
    pageSize,
  })
  .strict();
export const createEquipmentLogSchema = z
  .object({
    date: dateStr,
    kind: z.enum(EQUIPMENT_LOG_KINDS),
    byName: text(120).optional(),
    notes: text(1000).optional(),
    photoFileIds: z.array(idStr).max(10).default([]),
  })
  .strict();

// ------------------------------------------------------------------------------------------------ tasks and the calendar

export const FARM_TASK_TYPES = [
  'SPRAY',
  'FERTILIZE',
  'TRANSPLANT',
  'HARVEST',
  'WEED',
  'SERVICE',
  'CLEAN',
  'OTHER',
] as const;
export const FARM_TASK_STATUSES = ['OPEN', 'DONE', 'CANCELLED'] as const;

export const recurrenceSchema = z
  .object({ everyDays: z.number().int().min(1).max(365), until: dateStr.optional() })
  .strict();

export const createFarmTaskSchema = z
  .object({
    farmId: idStr,
    title: text(160),
    type: z.enum(FARM_TASK_TYPES).default('OTHER'),
    dueDate: dateStr,
    plotId: idStr.optional(),
    cropCycleId: idStr.optional(),
    equipmentId: idStr.optional(),
    assignedToUserId: idStr.optional(),
    assignedToName: text(120).optional(),
    recurrence: recurrenceSchema.optional(),
  })
  .strict()
  .refine((t) => !t.recurrence?.until || t.recurrence.until >= t.dueDate, {
    message: 'The repeat cannot end before the first day',
    path: ['recurrence'],
  });
export const updateFarmTaskSchema = z
  .object({
    title: text(160).optional(),
    type: z.enum(FARM_TASK_TYPES).optional(),
    dueDate: dateStr.optional(),
    assignedToUserId: idStr.nullable().optional(),
    assignedToName: text(120).nullable().optional(),
    recurrence: recurrenceSchema.nullable().optional(),
  })
  .strict();
export const farmTaskListQuerySchema = z
  .object({
    farmId: idStr.optional(),
    status: z.enum(FARM_TASK_STATUSES).optional(),
    from: dateStr.optional(),
    to: dateStr.optional(),
    /** `true`: open tasks whose day has passed. */
    overdue: z.enum(['true', 'false']).optional(),
    mine: z.enum(['true', 'false']).optional(),
    page,
    pageSize,
  })
  .strict();
export const cancelFarmTaskSchema = z.object({ reason: text(300).optional() }).strict();
export const farmCalendarQuerySchema = z
  .object({ farmId: idStr.optional(), from: dateStr, to: dateStr })
  .strict()
  .refine((q) => q.to >= q.from, { message: 'The end cannot be before the start', path: ['to'] })
  .refine(
    (q) =>
      (new Date(`${q.to}T00:00:00Z`).getTime() - new Date(`${q.from}T00:00:00Z`).getTime()) /
        86_400_000 <=
      93,
    { message: 'Ask for at most about three months at a time', path: ['to'] },
  );
export const CALENDAR_KINDS = ['TASK', 'TREATMENT', 'TRANSPLANT', 'HARVEST', 'SERVICE'] as const;

export type CreateTreatmentInput = z.infer<typeof createTreatmentSchema>;
export type CompleteTreatmentInput = z.infer<typeof completeTreatmentSchema>;
export type CreateEquipmentInput = z.infer<typeof createEquipmentSchema>;
export type UpdateEquipmentInput = z.infer<typeof updateEquipmentSchema>;
export type CreateEquipmentLogInput = z.infer<typeof createEquipmentLogSchema>;
export type CreateFarmTaskInput = z.infer<typeof createFarmTaskSchema>;
export type UpdateFarmTaskInput = z.infer<typeof updateFarmTaskSchema>;

// ------------------------------------------------------------------------------------------------ water pumped (D40)

/** One spell of pumping water onto the farm: how long the pump ran and at what rate. The volume is worked out on the server. */
export const createWaterPumpingSchema = z
  .object({
    farmId: idStr,
    date: dateStr,
    /** How long the pump ran: 1 minute to 24 hours. */
    minutes: z
      .number()
      .int()
      .min(1, 'Enter how long the pump ran')
      .max(1440, 'One entry covers at most 24 hours'),
    rate: z
      .string()
      .regex(/^\d{1,12}(\.\d{1,3})?$/, 'Use a number with up to 3 decimals')
      .refine((v) => Number(v) > 0, 'Must be more than zero'),
    rateUnit: z.enum(['L_PER_MIN', 'L_PER_HOUR', 'M3_PER_HOUR']),
    /** The pump, if it is in the equipment register. */
    equipmentId: idStr.optional(),
    source: text(120).optional(),
    notes: text(1000).optional(),
  })
  .strict();
export const waterPumpingListQuerySchema = z
  .object({
    farmId: idStr.optional(),
    from: dateStr.optional(),
    to: dateStr.optional(),
    page,
    pageSize,
  })
  .strict();
export const waterSummaryQuerySchema = z.object({ farmId: idStr.optional() }).strict();
export const voidWaterPumpingSchema = z.object({ reason: text(500) }).strict();
