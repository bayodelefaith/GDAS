import { type BusinessDate, businessDate } from '@gdas/shared';

/** A `YYYY-MM-DD` business date as the UTC-midnight `Date` Prisma stores in a `@db.Date` column. */
export const bdToDate = (bd: BusinessDate): Date => new Date(`${bd}T00:00:00Z`);

/**
 * The business date of a `@db.Date` column value or of a moment (a timestamp such as `issuedAt`): its Africa/Lagos date.
 * A `@db.Date` value is UTC midnight, which is 01:00 the same day in Lagos (UTC+1 all year), so both kinds come out right.
 * Taking the UTC date instead gave a moment between 00:00 and 01:00 WAT the day before.
 */
export const dateToBd = (d: Date): BusinessDate => businessDate(d);
