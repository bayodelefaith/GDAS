import { type BusinessDate } from '@gdas/shared';

/** A `YYYY-MM-DD` business date as the UTC-midnight `Date` Prisma stores in a `@db.Date` column. */
export const bdToDate = (bd: BusinessDate): Date => new Date(`${bd}T00:00:00Z`);

/** The business date held in a `@db.Date` column value. */
export const dateToBd = (d: Date): BusinessDate => d.toISOString().slice(0, 10);
