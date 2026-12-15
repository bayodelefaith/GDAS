import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { parseKey } from '../common/field-crypto';

/**
 * A restore point on disk. The plain form is text: a header line, a JSON line of facts, then for each table a line
 * `@<table> <rows> <columns as a JSON array>` followed by one JSON array per row holding each column as Postgres's own
 * text form (null for no value). Text casts back exactly for every type (money, dates, arrays, JSON, enums), and rows
 * are never parsed in JavaScript (a number like 12345678901234.5678 would lose digits): Postgres reads them back itself.
 * The sealed form is gzip, then AES-256-GCM with a key derived from FIELD_ENCRYPTION_KEY.
 */
const HEADER = 'GDAS-BACKUP 1';
const MAGIC = Buffer.from('GDASBK1\n');

export interface BackupFacts {
  createdAt: string;
  schemaVersion: string;
}

export interface BackupSection {
  table: string;
  columns: string[];
  rows: string[];
}

export function writeBackupText(facts: BackupFacts, sections: Iterable<BackupSection>): string {
  const out: string[] = [HEADER, JSON.stringify(facts)];
  for (const s of sections) {
    out.push(`@${s.table} ${s.rows.length} ${JSON.stringify(s.columns)}`);
    for (const r of s.rows) out.push(r);
  }
  return out.join('\n') + '\n';
}

export function readBackupText(text: string): { facts: BackupFacts; sections: BackupSection[] } {
  const lines = text.split('\n');
  if (lines[0] !== HEADER) throw new Error('This is not a GDAS restore point.');
  const facts = JSON.parse(lines[1] ?? '') as BackupFacts;
  const sections: BackupSection[] = [];
  let i = 2;
  while (i < lines.length) {
    const line = lines[i]!;
    i++;
    if (line === '') continue;
    const m = /^@([a-z0-9_]+) (\d+) (\[.*\])$/.exec(line);
    if (!m) throw new Error('The restore point is damaged.');
    const count = Number(m[2]);
    const rows = lines.slice(i, i + count);
    if (rows.length !== count || rows.some((r) => !r.startsWith('[')))
      throw new Error(`The restore point is damaged at ${m[1]}.`);
    sections.push({ table: m[1]!, columns: JSON.parse(m[3]!) as string[], rows });
    i += count;
  }
  return { facts, sections };
}

const backupKey = (fieldKey: string): Buffer =>
  Buffer.from(hkdfSync('sha256', parseKey(fieldKey), Buffer.alloc(0), 'gdas-backup-v1', 32));

export function sealBackup(text: string, fieldKey: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', backupKey(fieldKey), iv);
  const body = Buffer.concat([cipher.update(gzipSync(Buffer.from(text, 'utf8'))), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]);
}

export function openBackup(sealed: Buffer, fieldKey: string): string {
  if (!sealed.subarray(0, MAGIC.length).equals(MAGIC))
    throw new Error('This is not a GDAS restore point.');
  const iv = sealed.subarray(MAGIC.length, MAGIC.length + 12);
  const tag = sealed.subarray(MAGIC.length + 12, MAGIC.length + 28);
  const decipher = createDecipheriv('aes-256-gcm', backupKey(fieldKey), iv);
  decipher.setAuthTag(tag);
  let zipped: Buffer;
  try {
    zipped = Buffer.concat([decipher.update(sealed.subarray(MAGIC.length + 28)), decipher.final()]);
  } catch {
    throw new Error(
      'The restore point cannot be opened: it is damaged or was made with a different encryption key.',
    );
  }
  return gunzipSync(zipped).toString('utf8');
}
