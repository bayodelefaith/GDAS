import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';
import { CLEARED_ON_RESET, KEPT_ON_RESET, ident } from './table-classes';

type Tx = Prisma.TransactionClient;

/**
 * The whole-system reset (GDAS, 4 Dec 2026): every transaction and its history goes, users and setup stay
 * (table-classes.ts). Runs inside the caller's transaction, after a restore point was made.
 */
@Injectable()
export class SystemResetService {
  async resetAllInTx(tx: Tx): Promise<{ cleared: Record<string, number> }> {
    const cleared: Record<string, number> = {};
    for (const t of CLEARED_ON_RESET) {
      const [row] = await tx.$queryRawUnsafe<{ n: bigint }[]>(
        `SELECT count(*) AS n FROM ${ident(t)}`,
      );
      const n = Number(row?.n ?? 0);
      if (n > 0) cleared[t] = n;
    }
    // The append-only guards are switched off for this transaction only; a failure rolls this back too.
    for (const t of CLEARED_ON_RESET)
      await tx.$executeRawUnsafe(`ALTER TABLE ${ident(t)} DISABLE TRIGGER USER`);
    await tx.$executeRawUnsafe(`TRUNCATE ${CLEARED_ON_RESET.map(ident).join(', ')}`);
    for (const t of CLEARED_ON_RESET)
      await tx.$executeRawUnsafe(`ALTER TABLE ${ident(t)} ENABLE TRIGGER USER`);

    // What the kept tables remember about the cleared ones:
    // document numbers start again from 1,
    await tx.$executeRaw`UPDATE "number_sequences" SET "nextValue" = 1, "lastResetYear" = NULL`;
    // credit paused for overdue invoices is open again, since those invoices are gone,
    await tx.$executeRaw`
      UPDATE "customers" SET "creditStatus" = 'APPROVED', "pausedAt" = NULL, "pausedReason" = NULL
      WHERE "creditStatus" = 'PAUSED'`;
    // and files attached to cleared records are no longer listed (the stored files stay, for a restore).
    const keptModels = Object.values(KEPT_ON_RESET);
    await tx.$executeRaw`
      DELETE FROM "file_objects"
      WHERE "entityType" IS NOT NULL AND NOT ("entityType" = ANY(${keptModels}::text[]))`;
    return { cleared };
  }
}
