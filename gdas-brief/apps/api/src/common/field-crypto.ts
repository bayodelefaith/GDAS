import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/**
 * AES-256-GCM for secrets stored in the database (TOTP secrets, later bank accounts and payslip codes).
 * Format: `v1.<iv>.<tag>.<ciphertext>` (base64url). The key is FIELD_ENCRYPTION_KEY (`base64:...`).
 */
export function parseKey(raw: string): Buffer {
  const key = Buffer.from(raw.replace(/^base64:/, ''), 'base64');
  if (key.length !== 32) throw new Error('FIELD_ENCRYPTION_KEY must decode to 32 bytes');
  return key;
}

export function encryptField(plain: string, rawKey: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', parseKey(rawKey), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [
    'v1',
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    enc.toString('base64url'),
  ].join('.');
}

export function decryptField(payload: string, rawKey: string): string {
  const [version, iv, tag, data] = payload.split('.');
  if (version !== 'v1' || iv === undefined || tag === undefined || data === undefined)
    throw new Error('Unsupported encrypted field format');
  const decipher = createDecipheriv('aes-256-gcm', parseKey(rawKey), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(data, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
