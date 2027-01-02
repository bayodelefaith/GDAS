import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import dotenv from 'dotenv';
import { PrismaClient } from '../src/generated/prisma/client';
import { openBackup, readBackupText } from '../src/system/backup-file';
import { BackupsService, LONG_TX } from '../src/system/backups.service';

/**
 * Puts the "Restore copy" from a downloaded Zip (D46) into this database, replacing everything in it. For a new server: the
 * app must be the same version (the same tables), with the same FIELD_ENCRYPTION_KEY the copy was made with.
 *
 *   DATABASE_URL=... FIELD_ENCRYPTION_KEY=... pnpm --filter @gdas/api db:restore-copy <file.gdasbk> --replace-everything
 */
export async function restoreCopy(prisma: PrismaClient, sealed: Buffer, fieldKey: string) {
  const { facts, sections } = readBackupText(openBackup(sealed, fieldKey));
  // Only the database half of the service is used here: no storage, no notices.
  const none = undefined as never;
  const backups = new BackupsService(prisma as never, none, none, none, none);
  return prisma.$transaction(
    (tx) => backups.restoreInTx(tx, { schemaVersion: facts.schemaVersion, sections }),
    LONG_TX,
  );
}

async function main(): Promise<void> {
  dotenv.config({ path: path.resolve(__dirname, '../../../.env'), quiet: true });
  const file = process.argv[2];
  const { DATABASE_URL: url, FIELD_ENCRYPTION_KEY: key } = process.env;
  if (!file || !process.argv.includes('--replace-everything'))
    throw new Error('Give the .gdasbk file and --replace-everything: all data here is replaced.');
  if (!url || !key) throw new Error('Set DATABASE_URL and FIELD_ENCRYPTION_KEY.');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    const r = await restoreCopy(prisma, await readFile(file), key);
    process.stdout.write(`Put back ${r.rows} records in ${r.tables} tables.\n`);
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
