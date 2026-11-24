import { type OutcomeRates, outcomeRates } from '@gdas/shared';
import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

export interface ProtocolOutcomes extends OutcomeRates {
  /** Issued prescriptions that include this protocol. */
  prescribed: number;
  resolved: number;
  improved: number;
  noChange: number;
  worse: number;
  /** Follow-ups that were skipped, so they say nothing about whether it worked. */
  skipped: number;
}

/**
 * How each protocol has worked out, from the follow-ups recorded on issued prescriptions that used it (docs/modules/advisory.md
 * §5). An outcome belongs to the whole prescription, so every protocol on it is credited the same outcome. A follow-up still
 * due, or skipped, is not an outcome and does not count in the percentages.
 */
export async function outcomeStats(
  prisma: PrismaService,
  protocolIds: string[],
): Promise<Map<string, ProtocolOutcomes>> {
  const out = new Map<string, ProtocolOutcomes>();
  if (protocolIds.length === 0) return out;
  const rows = await prisma.$queryRaw<
    {
      id: string;
      prescribed: bigint;
      resolved: bigint;
      improved: bigint;
      no_change: bigint;
      worse: bigint;
      skipped: bigint;
    }[]
  >(Prisma.sql`
    SELECT pl."protocolId" AS id, COUNT(*) AS prescribed,
      COUNT(*) FILTER (WHERE f."status" = 'DONE' AND f."outcome" = 'RESOLVED') AS resolved,
      COUNT(*) FILTER (WHERE f."status" = 'DONE' AND f."outcome" = 'IMPROVED') AS improved,
      COUNT(*) FILTER (WHERE f."status" = 'DONE' AND f."outcome" = 'NO_CHANGE') AS no_change,
      COUNT(*) FILTER (WHERE f."status" = 'DONE' AND f."outcome" = 'WORSE') AS worse,
      COUNT(*) FILTER (WHERE f."status" = 'SKIPPED') AS skipped
    FROM "prescription_lines" pl
      JOIN "prescriptions" p ON p."id" = pl."prescriptionId" AND p."status" = 'ISSUED'
      LEFT JOIN "follow_ups" f ON f."prescriptionId" = p."id"
    WHERE pl."protocolId" IN (${Prisma.join(protocolIds)})
    GROUP BY 1`);
  for (const r of rows) {
    const counts = {
      resolved: Number(r.resolved),
      improved: Number(r.improved),
      noChange: Number(r.no_change),
      worse: Number(r.worse),
    };
    out.set(r.id, {
      prescribed: Number(r.prescribed),
      ...counts,
      skipped: Number(r.skipped),
      ...outcomeRates(counts),
    });
  }
  return out;
}

export const noOutcomes = (): ProtocolOutcomes => ({
  prescribed: 0,
  resolved: 0,
  improved: 0,
  noChange: 0,
  worse: 0,
  skipped: 0,
  ...outcomeRates({ resolved: 0, improved: 0, noChange: 0, worse: 0 }),
});
