import { describe, expect, it } from 'vitest';
import { looksLikeEmail, normalizePhone } from '../src/phone';

describe('normalizePhone', () => {
  it.each([
    ['08031234567', '+2348031234567'],
    ['0803 123 4567', '+2348031234567'],
    ['803-123-4567', '+2348031234567'],
    ['2348031234567', '+2348031234567'],
    ['+234 803 123 4567', '+2348031234567'],
    ['(0803) 123.4567', '+2348031234567'],
  ])('%s -> %s', (input, expected) => expect(normalizePhone(input)).toBe(expected));

  it.each(['', 'abc', '0803123', '+0803123456789', '12345'])('rejects %j', (input) =>
    expect(normalizePhone(input)).toBeNull(),
  );

  it('keeps other valid E.164 numbers', () =>
    expect(normalizePhone('+14155552671')).toBe('+14155552671'));
});

describe('looksLikeEmail', () => {
  it('tells emails from phones', () => {
    expect(looksLikeEmail('a@b.co')).toBe(true);
    expect(looksLikeEmail('08031234567')).toBe(false);
  });
});
