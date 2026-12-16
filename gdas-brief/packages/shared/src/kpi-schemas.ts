import { z } from 'zod';
import { KPI_BY_KEY, KPI_ROLES, KPI_TARGET_KINDS } from './calc/kpi';

const idStr = z.string().min(1).max(40);
export const kpiMonthStr = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a month such as 2027-01');
const decimal = z.string().regex(/^\d{1,14}(\.\d{1,4})?$/, 'Use a number such as 1500000 or 22.5');
const point = z.number().int().min(1).max(5).nullable();
const comment = z.string().trim().min(10, 'Write at least a sentence.').max(1000);

/** D43. Scorecards for a month: the Admin sees everyone, a manager their team, anyone else only their own. */
export const kpiListQuerySchema = z
  .object({
    month: kpiMonthStr,
    role: z.enum(KPI_ROLES).optional(),
  })
  .strict();
export type KpiListQuery = z.infer<typeof kpiListQuerySchema>;

/** The Admin works out a month's scorecards now (the month so far, or a past month again). */
export const kpiCalculateSchema = z.object({ month: kpiMonthStr }).strict();

/** A supervisor's rating: each point 1 to 5, or null where it does not apply; quality of work for staff without the app. */
export const kpiRateSchema = z
  .object({
    points: z
      .object({
        punctuality: point,
        conduct: point,
        customerCare: point.optional(),
        teamwork: point,
      })
      .strict(),
    quality: point.optional(),
    comment,
  })
  .strict()
  .refine((r) => Object.values(r.points).some((v) => typeof v === 'number'), {
    message: 'Rate at least one point.',
    path: ['points'],
  });
export type KpiRateInput = z.infer<typeof kpiRateSchema>;

export const kpiAppealSchema = z.object({ reason: comment }).strict();
export const kpiAppealCommentSchema = z.object({ comment }).strict();
export const kpiAppealDecisionSchema = z
  .object({
    decision: z.enum(['CONFIRM', 'CHANGE']),
    total: z.number().min(0).max(100).optional(),
    reason: comment,
  })
  .strict()
  .refine((d) => d.decision === 'CONFIRM' || typeof d.total === 'number', {
    message: 'Give the new score.',
    path: ['total'],
  });
export type KpiAppealDecisionInput = z.infer<typeof kpiAppealDecisionSchema>;

const band = z
  .object({ limit: z.number().min(0).max(100000).nullable(), score: z.number().min(0).max(100) })
  .strict();
const rule = z
  .object({
    enabled: z.boolean(),
    weight: z.number().min(0).max(100),
    bands: z.array(band).max(6),
  })
  .strict();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time such as 08:00');

/**
 * The Admin's KPI rules, from a chosen month on. Any part left out keeps its current value. Past scorecards keep the rules
 * they were scored under.
 */
export const kpiRulesSchema = z
  .object({
    fromMonth: kpiMonthStr,
    partWeights: z
      .object({
        COMPLIANCE: z.number().min(0).max(100),
        PERFORMANCE: z.number().min(0).max(100),
        SUPERVISOR: z.number().min(0).max(100),
      })
      .strict()
      .refine(
        (w) => w.COMPLIANCE + w.PERFORMANCE + w.SUPERVISOR === 100,
        'The three parts must add up to 100.',
      )
      .optional(),
    rules: z
      .record(z.string(), rule)
      .refine((r) => Object.keys(r).every((k) => KPI_BY_KEY.has(k)), 'Unknown KPI.')
      .optional(),
    colours: z
      .object({ green: z.number().min(0).max(100), yellow: z.number().min(0).max(100) })
      .strict()
      .refine((c) => c.green > c.yellow, 'Green must start above yellow.')
      .optional(),
    cashAllowedDifference: z
      .string()
      .regex(/^\d{1,12}(\.\d{1,2})?$/, 'Use an amount such as 2000.00')
      .optional(),
    workingHours: z
      .object({
        days: z.array(z.number().int().min(1).max(7)).min(1).max(7),
        start: time,
        end: time,
      })
      .strict()
      .refine((h) => h.start < h.end, 'The working day must end after it starts.')
      .optional(),
    trial: z
      .object({ from: kpiMonthStr, months: z.number().int().min(0).max(12) })
      .strict()
      .optional(),
    appealDays: z.number().int().min(1).max(90).optional(),
    note: z.string().trim().max(300).optional(),
  })
  .strict();
export type KpiRulesInput = z.infer<typeof kpiRulesSchema>;

/**
 * A target from a month on. Sales targets are naira per month; the gross margin target is a percentage; the expected
 * yield is kg per hectare for a crop. STORE_SALES names a store, ATTENDANT_SALES an attendant, EXPECTED_YIELD a crop.
 */
export const kpiTargetSchema = z
  .object({
    kind: z.enum(KPI_TARGET_KINDS),
    subjectId: idStr.optional(),
    fromMonth: kpiMonthStr,
    value: decimal.refine((v) => Number(v) > 0, 'The target must be above zero.'),
    note: z.string().trim().max(300).optional(),
  })
  .strict()
  .refine(
    (t) =>
      t.kind === 'GROUP_SALES' || t.kind === 'GROSS_MARGIN' ? !t.subjectId : Boolean(t.subjectId),
    { message: 'Choose who or what the target is for.', path: ['subjectId'] },
  )
  .refine((t) => t.kind !== 'GROSS_MARGIN' || Number(t.value) <= 100, {
    message: 'A margin is a percentage of 100 or less.',
    path: ['value'],
  });
export type KpiTargetInput = z.infer<typeof kpiTargetSchema>;
