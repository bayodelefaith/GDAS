import path from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import dotenv from 'dotenv';
import { decryptField, encryptField } from '../src/common/field-crypto';
import { PrismaClient } from '../src/generated/prisma/client';

/**
 * Rotates FIELD_ENCRYPTION_KEY: decrypts every encrypted column with the OLD key and writes it back with the NEW key,
 * all in one transaction. Nothing is changed if any single value fails to decrypt.
 *
 *   OLD_FIELD_ENCRYPTION_KEY=base64:... FIELD_ENCRYPTION_KEY=base64:... pnpm --filter @gdas/api db:reencrypt
 *   (add --dry-run to check that every value decrypts with the old key without writing anything)
 *
 * Every encrypted column must be listed in COLUMNS: an integration test compares the list with the database, because a
 * column left out would be unreadable for good once the old key is gone.
 */
export const COLUMNS: readonly (readonly [table: string, column: string])[] = [
  ['users', 'totpSecretEnc'],
  ['vendors', 'bankAccountNoEnc'],
  ['supply_sources', 'bankAccountNoEnc'],
  ['employees', 'bankAccountNoEnc'],
  ['employees', 'payslipPasswordEnc'],
  ['sms_accounts', 'apiKeyEnc'],
];

export async function reencrypt(
  prisma: PrismaClient,
  oldKey: string,
  newKey: string,
  opts: { dryRun?: boolean } = {},
): Promise<{ checked: number; rewritten: number }> {
  if (oldKey === newKey) throw new Error('The old and new keys are the same. Nothing to do.');
  let checked = 0;
  let rewritten = 0;
  await prisma.$transaction(async (tx) => {
    for (const [table, column] of COLUMNS) {
      const rows = await tx.$queryRawUnsafe<{ id: string; value: string }[]>(
        `SELECT "id", "${column}" AS "value" FROM "${table}" WHERE "${column}" IS NOT NULL FOR UPDATE`,
      );
      for (const row of rows) {
        checked += 1;
        const plain = decryptField(row.value, oldKey); // throws, and rolls everything back, on any bad value
        if (opts.dryRun) continue;
        await tx.$executeRawUnsafe(
          `UPDATE "${table}" SET "${column}" = $1 WHERE "id" = $2`,
          encryptField(plain, newKey),
          row.id,
        );
        rewritten += 1;
      }
    }
  });
  return { checked, rewritten };
}

async function main(): Promise<void> {
  dotenv.config({ path: path.resolve(__dirname, '../../../.env'), quiet: true });
  const {
    OLD_FIELD_ENCRYPTION_KEY: oldKey,
    FIELD_ENCRYPTION_KEY: newKey,
    DATABASE_URL: url,
  } = process.env;
  if (!oldKey || !newKey || !url) {
    throw new Error(
      'Set OLD_FIELD_ENCRYPTION_KEY, FIELD_ENCRYPTION_KEY (the new one) and DATABASE_URL.',
    );
  }
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    const dryRun = process.argv.includes('--dry-run');
    const r = await reencrypt(prisma, oldKey, newKey, { dryRun });
    process.stdout.write(
      dryRun
        ? `Dry run: ${r.checked} value(s) decrypt with the old key. Nothing was written.\n`
        : `Re-encrypted ${r.rewritten} value(s) with the new key.\n`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
