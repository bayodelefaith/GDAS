import { z } from 'zod';
import { UOM_VALUES } from './catalogue-schemas';

/** Request shapes for the advisory knowledge base (docs/modules/advisory.md §2). Content comes only from GDAS staff. */

const idStr = z.string().min(1).max(40);
const text = (max: number) => z.string().trim().min(1).max(max);
const businessDateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date such as 2026-12-01');
const qty = z
  .string()
  .regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a number with up to 3 decimals')
  .refine((v) => Number(v) > 0, 'Must be more than zero');
const nonNegQty = z.string().regex(/^\d{1,15}(\.\d{1,3})?$/, 'Use a number with up to 3 decimals');
const page = z.coerce.number().int().min(1).default(1);
const pageSize = z.coerce.number().int().min(1).max(200).default(50);
const activeFilter = z.enum(['true', 'false', 'all']).default('true');

export const PROBLEM_KINDS = [
  'PEST',
  'DISEASE',
  'WEED',
  'DEFICIENCY',
  'ANIMAL_DISEASE',
  'PARASITE',
  'OTHER',
] as const;
export const MOA_SCHEMES = [
  'IRAC',
  'FRAC',
  'HRAC',
  'ANTHELMINTIC',
  'ANTIBIOTIC',
  'ANTIPROTOZOAL',
  'OTHER',
] as const;
export const ADVISORY_SUBJECTS = ['CROP', 'ANIMAL'] as const;
export const FARM_SIZE_UOMS = ['HA', 'ACRE', 'M2', 'PLOT'] as const;
export type AdvisorySubjectName = (typeof ADVISORY_SUBJECTS)[number];

// ------------------------------------------------------------------------------------------------ crops and animals

export const createCropSchema = z
  .object({ name: text(80), botanicalName: text(120).optional() })
  .strict();
export const updateCropSchema = z
  .object({
    name: text(80).optional(),
    botanicalName: text(120).nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict();
export const cropStageSchema = z
  .object({ name: text(80), sortOrder: z.number().int().min(0).max(999).optional() })
  .strict();
export const updateCropStageSchema = z
  .object({ name: text(80).optional(), sortOrder: z.number().int().min(0).max(999).optional() })
  .strict();

export const createSpeciesSchema = z.object({ name: text(80) }).strict();
export const updateSpeciesSchema = z
  .object({ name: text(80).optional(), isActive: z.boolean().optional() })
  .strict();
const classRanges = {
  minWeightKg: nonNegQty.optional(),
  maxWeightKg: nonNegQty.optional(),
  minAgeDays: z.number().int().min(0).max(36500).optional(),
  maxAgeDays: z.number().int().min(0).max(36500).optional(),
};
const missing = (v: unknown) => v === null || v === undefined;
const classRangeCheck = (v: {
  minWeightKg?: string | null | undefined;
  maxWeightKg?: string | null | undefined;
  minAgeDays?: number | null | undefined;
  maxAgeDays?: number | null | undefined;
}) =>
  (missing(v.minWeightKg) ||
    missing(v.maxWeightKg) ||
    Number(v.minWeightKg) <= Number(v.maxWeightKg)) &&
  (missing(v.minAgeDays) || missing(v.maxAgeDays) || Number(v.minAgeDays) <= Number(v.maxAgeDays));
export const createAnimalClassSchema = z
  .object({ name: text(80), ...classRanges })
  .strict()
  .refine(classRangeCheck, 'A range cannot end before it starts');
export const updateAnimalClassSchema = z
  .object({
    name: text(80).optional(),
    minWeightKg: nonNegQty.nullable().optional(),
    maxWeightKg: nonNegQty.nullable().optional(),
    minAgeDays: z.number().int().min(0).max(36500).nullable().optional(),
    maxAgeDays: z.number().int().min(0).max(36500).nullable().optional(),
  })
  .strict()
  .refine(classRangeCheck, 'A range cannot end before it starts');

// ------------------------------------------------------------------------------------------------ problems and symptoms

const host = z
  .object({ cropId: idStr.optional(), speciesId: idStr.optional() })
  .strict()
  .refine(
    (h) => Boolean(h.cropId) !== Boolean(h.speciesId),
    'A host is a crop or an animal species',
  );

export const createProblemSchema = z
  .object({
    name: text(120),
    kind: z.enum(PROBLEM_KINDS),
    subject: z.enum(ADVISORY_SUBJECTS),
    description: text(2000).optional(),
    photoFileIds: z.array(idStr).max(10).default([]),
    hosts: z.array(host).min(1, 'Say which crops or animals it affects').max(100),
  })
  .strict();
export const updateProblemSchema = z
  .object({
    name: text(120).optional(),
    kind: z.enum(PROBLEM_KINDS).optional(),
    description: text(2000).nullable().optional(),
    photoFileIds: z.array(idStr).max(10).optional(),
    isActive: z.boolean().optional(),
    /** Replaces the whole list. */
    hosts: z.array(host).min(1).max(100).optional(),
  })
  .strict();
export const problemListQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    subject: z.enum(ADVISORY_SUBJECTS).optional(),
    kind: z.enum(PROBLEM_KINDS).optional(),
    cropId: idStr.optional(),
    speciesId: idStr.optional(),
    active: activeFilter,
    page,
    pageSize,
  })
  .strict();

export const createSymptomSchema = z
  .object({ description: text(300), subject: z.enum(ADVISORY_SUBJECTS) })
  .strict();
export const updateSymptomSchema = z
  .object({ description: text(300).optional(), isActive: z.boolean().optional() })
  .strict();
export const symptomListQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    subject: z.enum(ADVISORY_SUBJECTS).optional(),
    active: activeFilter,
    page,
    pageSize,
  })
  .strict();
/** The symptoms of one problem, with how strongly each points to it (1 weak to 5 strong). Replaces the whole list. */
export const setProblemSymptomsSchema = z
  .object({
    symptoms: z
      .array(z.object({ symptomId: idStr, weight: z.number().int().min(1).max(5) }).strict())
      .max(100)
      .refine(
        (l) => new Set(l.map((s) => s.symptomId)).size === l.length,
        'A symptom is listed twice',
      ),
  })
  .strict();

// ------------------------------------------------------------------------------------------------ ingredients

export const createIngredientSchema = z
  .object({
    name: text(120),
    moaScheme: z.enum(MOA_SCHEMES).default('OTHER'),
    moaGroup: text(20).optional(),
    notes: text(500).optional(),
  })
  .strict();
export const updateIngredientSchema = z
  .object({
    name: text(120).optional(),
    moaScheme: z.enum(MOA_SCHEMES).optional(),
    moaGroup: text(20).nullable().optional(),
    notes: text(500).nullable().optional(),
  })
  .strict();
export const ingredientListQuerySchema = z
  .object({ q: z.string().trim().max(100).optional(), page, pageSize })
  .strict();
export const createDoNotMixSchema = z
  .object({ ingredientAId: idStr, ingredientBId: idStr, note: text(300).optional() })
  .strict()
  .refine((v) => v.ingredientAId !== v.ingredientBId, 'Choose two different ingredients');

// ------------------------------------------------------------------------------------------------ protocols

const doseUom = z.enum(UOM_VALUES as unknown as [string, ...string[]]);
const days = z.number().int().min(0).max(3650);
const posDays = z.number().int().min(1).max(3650);

/** The fields of a protocol that a person types. The subject is not sent: a crop makes it CROP, a species ANIMAL. */
const protocolShape = {
  problemId: idStr,
  cropId: idStr.optional(),
  speciesId: idStr.optional(),
  stageIds: z.array(idStr).max(50).default([]),
  animalClassIds: z.array(idStr).max(50).default([]),
  productId: idStr,
  efficacyRating: z.number().int().min(1).max(5),
  isFirstLine: z.boolean().default(false),
  dosePerKnapsack: qty.optional(),
  dosePerKnapsackUom: doseUom.optional(),
  knapsackLitres: qty.optional(),
  sprayVolumeLitresPerHa: qty.optional(),
  dosePerHa: qty.optional(),
  dosePerHaUom: doseUom.optional(),
  dosePerKgBw: qty.optional(),
  dosePerKgBwUom: doseUom.optional(),
  dosePerHead: qty.optional(),
  dosePerHeadUom: doseUom.optional(),
  route: text(60).optional(),
  durationDays: posDays.optional(),
  intervalDays: posDays.optional(),
  roundsRecommended: posDays.optional(),
  maxApplicationsPerSeason: posDays.optional(),
  phiDays: days.optional(),
  reiHours: days.optional(),
  withdrawalDaysMeat: days.optional(),
  withdrawalDaysMilk: days.optional(),
  withdrawalDaysEggs: days.optional(),
  method: text(300).optional(),
  ppe: text(300).optional(),
  warnings: text(1000).optional(),
  notes: text(1000).optional(),
  /** Where the figures came from: a product label, a leaflet. Required so every dose can be traced. */
  sourceRef: text(300),
};

export interface ProtocolLike {
  cropId?: string | null | undefined;
  speciesId?: string | null | undefined;
  stageIds?: readonly string[] | undefined;
  animalClassIds?: readonly string[] | undefined;
  dosePerKnapsack?: string | null | undefined;
  dosePerKnapsackUom?: string | null | undefined;
  knapsackLitres?: string | null | undefined;
  sprayVolumeLitresPerHa?: string | null | undefined;
  dosePerHa?: string | null | undefined;
  dosePerHaUom?: string | null | undefined;
  dosePerKgBw?: string | null | undefined;
  dosePerKgBwUom?: string | null | undefined;
  dosePerHead?: string | null | undefined;
  dosePerHeadUom?: string | null | undefined;
  durationDays?: number | null | undefined;
  phiDays?: number | null | undefined;
  reiHours?: number | null | undefined;
  withdrawalDaysMeat?: number | null | undefined;
  withdrawalDaysMilk?: number | null | undefined;
  withdrawalDaysEggs?: number | null | undefined;
}
const has = (v: unknown) => v !== null && v !== undefined;

/**
 * What must hold across a protocol's fields (docs/04 §7, docs/08): one host; a dose of the right kind, each with its unit;
 * nothing that belongs to the other kind. Used by the request validation and again by the service after an edit is merged.
 */
export function protocolProblems(p: ProtocolLike): { path: string; message: string }[] {
  const out: { path: string; message: string }[] = [];
  const add = (path: string, message: string) => out.push({ path, message });
  if (has(p.cropId) === has(p.speciesId)) {
    add('cropId', 'A protocol is for one crop or one animal species');
    return out;
  }
  const crop = has(p.cropId);
  const pairs: [string, unknown, string, unknown][] = [
    ['dosePerKnapsack', p.dosePerKnapsack, 'dosePerKnapsackUom', p.dosePerKnapsackUom],
    ['dosePerHa', p.dosePerHa, 'dosePerHaUom', p.dosePerHaUom],
    ['dosePerKgBw', p.dosePerKgBw, 'dosePerKgBwUom', p.dosePerKgBwUom],
    ['dosePerHead', p.dosePerHead, 'dosePerHeadUom', p.dosePerHeadUom],
  ];
  for (const [d, dv, u, uv] of pairs) {
    if (has(dv) && !has(uv)) add(u, 'Say what unit the dose is in');
    if (!has(dv) && has(uv)) add(d, 'A unit was given without a dose');
  }
  if (crop) {
    if (!has(p.dosePerKnapsack) && !has(p.dosePerHa))
      add('dosePerKnapsack', 'A crop protocol needs a dose per knapsack or a dose per hectare');
    for (const k of [
      'dosePerKgBw',
      'dosePerHead',
      'durationDays',
      'withdrawalDaysMeat',
      'withdrawalDaysMilk',
      'withdrawalDaysEggs',
    ] as const)
      if (has(p[k])) add(k, 'This belongs on an animal protocol, not a crop one');
    if ((p.animalClassIds?.length ?? 0) > 0)
      add('animalClassIds', 'Animal classes belong on an animal protocol');
  } else {
    if (!has(p.dosePerKgBw) && !has(p.dosePerHead))
      add(
        'dosePerKgBw',
        'An animal protocol needs a dose per kilogram of body weight or a dose per head',
      );
    for (const k of [
      'dosePerKnapsack',
      'dosePerHa',
      'knapsackLitres',
      'sprayVolumeLitresPerHa',
      'phiDays',
      'reiHours',
    ] as const)
      if (has(p[k])) add(k, 'This belongs on a crop protocol, not an animal one');
    if ((p.stageIds?.length ?? 0) > 0) add('stageIds', 'Crop stages belong on a crop protocol');
  }
  return out;
}

export const createProtocolSchema = z
  .object(protocolShape)
  .strict()
  .superRefine((p, ctx) => {
    for (const i of protocolProblems(p))
      ctx.addIssue({ code: 'custom', path: [i.path], message: i.message });
  });

/** Only the fields sent change; `null` clears an optional one. `version` is the one the editor started from. */
export const updateProtocolSchema = z
  .object({
    version: z.number().int().positive(),
    changeNote: text(300).optional(),
    isActive: z.boolean().optional(),
    problemId: idStr.optional(),
    cropId: idStr.nullable().optional(),
    speciesId: idStr.nullable().optional(),
    stageIds: z.array(idStr).max(50).optional(),
    animalClassIds: z.array(idStr).max(50).optional(),
    productId: idStr.optional(),
    efficacyRating: z.number().int().min(1).max(5).optional(),
    isFirstLine: z.boolean().optional(),
    dosePerKnapsack: qty.nullable().optional(),
    dosePerKnapsackUom: doseUom.nullable().optional(),
    knapsackLitres: qty.nullable().optional(),
    sprayVolumeLitresPerHa: qty.nullable().optional(),
    dosePerHa: qty.nullable().optional(),
    dosePerHaUom: doseUom.nullable().optional(),
    dosePerKgBw: qty.nullable().optional(),
    dosePerKgBwUom: doseUom.nullable().optional(),
    dosePerHead: qty.nullable().optional(),
    dosePerHeadUom: doseUom.nullable().optional(),
    route: text(60).nullable().optional(),
    durationDays: posDays.nullable().optional(),
    intervalDays: posDays.nullable().optional(),
    roundsRecommended: posDays.nullable().optional(),
    maxApplicationsPerSeason: posDays.nullable().optional(),
    phiDays: days.nullable().optional(),
    reiHours: days.nullable().optional(),
    withdrawalDaysMeat: days.nullable().optional(),
    withdrawalDaysMilk: days.nullable().optional(),
    withdrawalDaysEggs: days.nullable().optional(),
    method: text(300).nullable().optional(),
    ppe: text(300).nullable().optional(),
    warnings: text(1000).nullable().optional(),
    notes: text(1000).nullable().optional(),
    sourceRef: text(300).optional(),
  })
  .strict();

export const protocolListQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    problemId: idStr.optional(),
    productId: idStr.optional(),
    cropId: idStr.optional(),
    speciesId: idStr.optional(),
    subject: z.enum(ADVISORY_SUBJECTS).optional(),
    active: activeFilter,
    reviewOverdue: z.enum(['true', 'false']).optional(),
    page,
    pageSize,
  })
  .strict();

/** Saying a protocol was checked against its source again, which moves its next review date. */
export const reviewProtocolSchema = z.object({ note: text(300).optional() }).strict();

/**
 * What the protocol editor's live preview and the consultation use: the dose and the packs for a farm or a group of
 * animals. Either an existing protocol, or the fields being typed (not saved yet).
 */
export const dosePreviewSchema = z
  .object({
    protocolId: idStr.optional(),
    protocol: createProtocolSchema.optional(),
    packId: idStr.optional(),
    crop: z
      .object({
        size: qty,
        uom: z.enum(FARM_SIZE_UOMS),
        plotSizeM2: qty.optional(),
        rounds: z.number().int().min(1).max(100).optional(),
      })
      .strict()
      .optional(),
    animal: z
      .object({
        count: z.number().int().min(1).max(1_000_000),
        avgWeightKg: qty.optional(),
        durationDays: posDays.optional(),
        lastDoseDate: businessDateStr.optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine(
    (v) => Boolean(v.protocolId) !== Boolean(v.protocol),
    'Give a protocol id or the protocol fields, not both',
  )
  .refine(
    (v) => Boolean(v.crop) !== Boolean(v.animal),
    'Give a farm size or an animal group, not both',
  );

// ------------------------------------------------------------------------------------------------ flags

export const createFlagSchema = z
  .object({ protocolId: idStr.optional(), problemId: idStr.optional(), message: text(1000) })
  .strict()
  .refine(
    (v) => Boolean(v.protocolId) || Boolean(v.problemId),
    'Say which protocol or problem this is about',
  );
export const resolveFlagSchema = z
  .object({ status: z.enum(['RESOLVED', 'DISMISSED']), note: text(500) })
  .strict();
export const flagListQuerySchema = z
  .object({
    status: z.enum(['OPEN', 'RESOLVED', 'DISMISSED']).optional(),
    protocolId: idStr.optional(),
    problemId: idStr.optional(),
    page,
    pageSize,
  })
  .strict();

// ------------------------------------------------------------------------------------------------ consultations

export const PROBLEM_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH'] as const;
export const CONSULTATION_STATUSES = [
  'DRAFT',
  'PRESCRIBED',
  'CLOSED_NO_PRESCRIPTION',
  'CANCELLED',
] as const;

export interface ConsultationLike {
  subject?: string | null | undefined;
  cropId?: string | null | undefined;
  stageId?: string | null | undefined;
  farmSize?: string | null | undefined;
  farmSizeUom?: string | null | undefined;
  plotSizeM2?: string | null | undefined;
  speciesId?: string | null | undefined;
  animalClassId?: string | null | undefined;
  animalCount?: number | null | undefined;
  avgWeightKg?: string | null | undefined;
  plannedHarvestDate?: string | null | undefined;
}

/** What must hold across a consultation's fields: a crop one has a crop and no animal details, an animal one the reverse. */
export function consultationProblems(c: ConsultationLike): { path: string; message: string }[] {
  const out: { path: string; message: string }[] = [];
  const add = (path: string, message: string) => out.push({ path, message });
  if (c.subject === 'CROP') {
    if (!has(c.cropId)) add('cropId', 'Choose the crop.');
    for (const k of ['speciesId', 'animalClassId', 'animalCount', 'avgWeightKg'] as const)
      if (has(c[k])) add(k, 'This belongs on an animal consultation.');
  } else {
    if (!has(c.speciesId)) add('speciesId', 'Choose the animal species.');
    for (const k of [
      'cropId',
      'stageId',
      'farmSize',
      'farmSizeUom',
      'plotSizeM2',
      'plannedHarvestDate',
    ] as const)
      if (has(c[k])) add(k, 'This belongs on a crop consultation.');
  }
  if (has(c.farmSize) !== has(c.farmSizeUom))
    add(has(c.farmSize) ? 'farmSizeUom' : 'farmSize', 'Give the farm size and its unit together.');
  if (c.farmSizeUom === 'PLOT' && !has(c.plotSizeM2))
    add('plotSizeM2', 'Enter the size of one plot in square metres.');
  return out;
}

const consultationFields = {
  customerId: idStr.optional(),
  farmId: idStr.optional(),
  cropCycleId: idStr.optional(),
  cropId: idStr.optional(),
  stageId: idStr.optional(),
  varietyText: text(120).optional(),
  farmSize: qty.optional(),
  farmSizeUom: z.enum(FARM_SIZE_UOMS).optional(),
  plotSizeM2: qty.optional(),
  speciesId: idStr.optional(),
  animalClassId: idStr.optional(),
  animalCount: z.number().int().min(1).max(1_000_000).optional(),
  avgWeightKg: qty.optional(),
  ageText: text(80).optional(),
  symptomIds: z.array(idStr).max(100).default([]),
  extraSymptomsText: text(1000).optional(),
  photoFileIds: z.array(idStr).max(10).default([]),
  severity: z.enum(PROBLEM_SEVERITIES).optional(),
  spreadPct: z.number().int().min(0).max(100).optional(),
  previousTreatmentsText: text(1000).optional(),
  plannedHarvestDate: businessDateStr.optional(),
  notes: text(1000).optional(),
};

export const createConsultationSchema = z
  .object({ locationId: idStr, subject: z.enum(ADVISORY_SUBJECTS), ...consultationFields })
  .strict()
  .superRefine((c, ctx) => {
    for (const i of consultationProblems(c))
      ctx.addIssue({ code: 'custom', path: [i.path], message: i.message });
  });

/** Only the fields sent change; `null` clears one. The subject and place cannot be changed: start a new consultation. */
export const updateConsultationSchema = z
  .object({
    version: z.number().int().positive(),
    customerId: idStr.nullable().optional(),
    farmId: idStr.nullable().optional(),
    cropCycleId: idStr.nullable().optional(),
    cropId: idStr.optional(),
    stageId: idStr.nullable().optional(),
    varietyText: text(120).nullable().optional(),
    farmSize: qty.nullable().optional(),
    farmSizeUom: z.enum(FARM_SIZE_UOMS).nullable().optional(),
    plotSizeM2: qty.nullable().optional(),
    speciesId: idStr.optional(),
    animalClassId: idStr.nullable().optional(),
    animalCount: z.number().int().min(1).max(1_000_000).nullable().optional(),
    avgWeightKg: qty.nullable().optional(),
    ageText: text(80).nullable().optional(),
    extraSymptomsText: text(1000).nullable().optional(),
    photoFileIds: z.array(idStr).max(10).optional(),
    severity: z.enum(PROBLEM_SEVERITIES).nullable().optional(),
    spreadPct: z.number().int().min(0).max(100).nullable().optional(),
    previousTreatmentsText: text(1000).nullable().optional(),
    plannedHarvestDate: businessDateStr.nullable().optional(),
    notes: text(1000).nullable().optional(),
  })
  .strict();

export const consultationListQuerySchema = z
  .object({
    status: z.enum(CONSULTATION_STATUSES).optional(),
    locationId: idStr.optional(),
    customerId: idStr.optional(),
    subject: z.enum(ADVISORY_SUBJECTS).optional(),
    mine: z.enum(['true', 'false']).optional(),
    page,
    pageSize,
  })
  .strict();

/** The symptoms ticked; when sent they replace the saved ones, otherwise the saved ones are used. */
export const matchProblemsSchema = z
  .object({ symptomIds: z.array(idStr).max(100).optional() })
  .strict();
export const confirmProblemSchema = z.object({ problemId: idStr }).strict();
export const closeConsultationSchema = z.object({ reason: text(300) }).strict();

// ------------------------------------------------------------------------------------------------ prescriptions

export const PRESCRIPTION_STATUSES = [
  'DRAFT',
  'AWAITING_CONFIRMATION',
  'ISSUED',
  'CANCELLED',
] as const;
export const WARNING_CODES = [
  'PHI_CONFLICT',
  'MAX_APPLICATIONS',
  'ROTATION_SAME_MOA',
  'DO_NOT_MIX',
  'WITHDRAWAL_PERIOD',
  'RESTRICTED_PRODUCT',
  'NEAR_EXPIRY',
  'OUT_OF_STOCK',
  'PROTOCOL_REVIEW_OVERDUE',
] as const;

/** One line the advisor chose. The dose is worked out by the server; the advisor may change rounds, packs and the wording. */
export const prescriptionLineSchema = z
  .object({
    protocolId: idStr,
    packId: idStr.optional(),
    rounds: z.number().int().min(1).max(100).optional(),
    packsToBuy: z.number().int().min(1).max(10_000).optional(),
    instructions: text(1000).optional(),
  })
  .strict();

const prescriptionBody = {
  lines: z
    .array(prescriptionLineSchema)
    .min(1, 'Choose at least one product')
    .max(20)
    .refine(
      (l) => new Set(l.map((x) => x.protocolId)).size === l.length,
      'A protocol is chosen twice',
    ),
  followUpDate: businessDateStr.optional(),
  notes: text(1000).optional(),
};

/** Everything that needs a tick, ticked: `{ protocolId, code }` for each WARNING the line carries. */
export const createPrescriptionSchema = z
  .object({
    ...prescriptionBody,
    acknowledgements: z
      .array(z.object({ protocolId: idStr, code: z.enum(WARNING_CODES) }).strict())
      .max(200)
      .default([]),
  })
  .strict();
export const previewPrescriptionSchema = z.object(prescriptionBody).strict();
export const confirmRestrictedSchema = z.object({ note: text(300).optional() }).strict();
export const cancelPrescriptionSchema = z.object({ reason: text(300) }).strict();
export const emailPrescriptionSchema = z
  .object({ email: z.string().trim().toLowerCase().email().max(200).optional() })
  .strict();
export const prescriptionListQuerySchema = z
  .object({
    status: z.enum(PRESCRIPTION_STATUSES).optional(),
    locationId: idStr.optional(),
    customerId: idStr.optional(),
    consultationId: idStr.optional(),
    page,
    pageSize,
  })
  .strict();

// ------------------------------------------------------------------------------------------------ follow-ups

export const FOLLOW_UP_STATUSES = ['DUE', 'DONE', 'SKIPPED'] as const;
export const RECORDED_OUTCOMES = ['RESOLVED', 'IMPROVED', 'NO_CHANGE', 'WORSE'] as const;
/** `today` is due today or already late, `week` is due within the week or late, `overdue` is late; all three mean still due. */
export const FOLLOW_UP_DUE = ['today', 'week', 'overdue'] as const;

export const followUpListQuerySchema = z
  .object({
    due: z.enum(FOLLOW_UP_DUE).optional(),
    status: z.enum(FOLLOW_UP_STATUSES).optional(),
    locationId: idStr.optional(),
    customerId: idStr.optional(),
    page,
    pageSize,
  })
  .strict();
export const recordFollowUpSchema = z
  .object({ outcome: z.enum(RECORDED_OUTCOMES), notes: text(1000).optional() })
  .strict();
export const skipFollowUpSchema = z.object({ reason: text(300) }).strict();
