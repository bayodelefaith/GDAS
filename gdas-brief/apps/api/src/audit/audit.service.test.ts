import { describe, expect, it } from 'vitest';
import { redact } from './audit.service';

describe('audit redact', () => {
  it('hides secrets at any depth but keeps look-alike keys', () => {
    const out = redact({
      name: 'A',
      passwordHash: 'x',
      pin: '1234',
      viaPin: true,
      nested: { totpSecretEnc: 'y', resetToken: 'z', items: [{ pinHash: 'p', ok: 1 }] },
    });
    expect(out).toEqual({
      name: 'A',
      passwordHash: '[redacted]',
      pin: '[redacted]',
      viaPin: true,
      nested: {
        totpSecretEnc: '[redacted]',
        resetToken: '[redacted]',
        items: [{ pinHash: '[redacted]', ok: 1 }],
      },
    });
  });
});
