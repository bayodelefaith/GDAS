import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptField, encryptField, parseKey } from './field-crypto';

const key = () => `base64:${randomBytes(32).toString('base64')}`;

describe('field encryption (AES-256-GCM)', () => {
  it('round-trips, including unicode and long values', () => {
    const k = key();
    for (const plain of ['JBSWY3DPEHPK3PXP', '', 'é₦ 本', 'x'.repeat(5000)]) {
      expect(decryptField(encryptField(plain, k), k)).toBe(plain);
    }
  });

  it('never produces the same ciphertext twice, and never contains the plaintext', () => {
    const k = key();
    const a = encryptField('secret-value', k);
    const b = encryptField('secret-value', k);
    expect(a).not.toBe(b);
    expect(a).not.toContain('secret-value');
    expect(a.startsWith('v1.')).toBe(true);
  });

  it('refuses a wrong key and any tampering', () => {
    const k = key();
    const enc = encryptField('secret-value', k);
    expect(() => decryptField(enc, key())).toThrow();
    const [v, iv, tag, data] = enc.split('.');
    const bytes = Buffer.from(data!, 'base64url');
    bytes[0] = bytes[0]! ^ 1;
    const flipped = `${v}.${iv}.${tag}.${bytes.toString('base64url')}`;
    expect(() => decryptField(flipped, k)).toThrow();
    expect(() =>
      decryptField(`${v}.${iv}.${Buffer.alloc(16).toString('base64url')}.${data}`, k),
    ).toThrow();
  });

  it('rejects unknown formats and keys of the wrong size', () => {
    expect(() => decryptField('v2.a.b.c', key())).toThrow(/Unsupported/);
    expect(() => decryptField('garbage', key())).toThrow(/Unsupported/);
    expect(() => parseKey('base64:abcd')).toThrow(/32 bytes/);
  });
});
