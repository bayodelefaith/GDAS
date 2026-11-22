import { Injectable } from '@nestjs/common';
import { ErrorCode, businessDate } from '@gdas/shared';
import { AppError } from '../common/app-error';
import type { Prisma } from '../generated/prisma/client';

/** `PREFIX-YYYY-NNNNNN` (docs/05 §12). */
export function formatDocumentNumber(
  prefix: string,
  year: number,
  value: number,
  padding: number,
): string {
  return `${prefix}-${year}-${String(value).padStart(padding, '0')}`;
}

interface SeqRow {
  id: string;
  prefix: string;
  nextValue: number;
  padding: number;
  resetPolicy: 'NONE' | 'YEARLY';
  lastResetYear: number | null;
}

@Injectable()
export class SequencesService {
  /**
   * Returns the next document number and advances the counter. MUST be called with the caller's transaction:
   * the row is locked FOR UPDATE, so concurrent callers queue and numbers are gap-free if the transaction commits.
   */
  async next(tx: Prisma.TransactionClient, key: string, at: Date = new Date()): Promise<string> {
    const rows = await tx.$queryRaw<SeqRow[]>`
      SELECT "id", "prefix", "nextValue", "padding", "resetPolicy", "lastResetYear"
      FROM "number_sequences" WHERE "key" = ${key} FOR UPDATE`;
    const seq = rows[0];
    if (!seq) throw new AppError(ErrorCode.NOT_FOUND, `Number sequence ${key} is not defined.`);

    const year = Number(businessDate(at).slice(0, 4));
    let value = seq.nextValue;
    if (seq.resetPolicy === 'YEARLY' && seq.lastResetYear !== null && seq.lastResetYear !== year)
      value = 1;

    await tx.numberSequence.update({
      where: { id: seq.id },
      data: {
        nextValue: value + 1,
        lastResetYear: seq.resetPolicy === 'YEARLY' ? year : seq.lastResetYear,
      },
    });
    return formatDocumentNumber(seq.prefix, year, value, seq.padding);
  }
}
