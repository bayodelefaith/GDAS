import { describe, expect, it } from 'vitest';
import { formatDocumentNumber } from './sequences.service';

describe('formatDocumentNumber', () => {
  it('pads to six digits and includes the year', () => {
    expect(formatDocumentNumber('INV', 2026, 1, 6)).toBe('INV-2026-000001');
    expect(formatDocumentNumber('CAT-R', 2026, 123, 6)).toBe('CAT-R-2026-000123');
  });
  it('does not truncate numbers longer than the padding', () => {
    expect(formatDocumentNumber('TRF', 2027, 1234567, 6)).toBe('TRF-2027-1234567');
  });
});
