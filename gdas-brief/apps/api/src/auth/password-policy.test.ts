import { describe, expect, it } from 'vitest';
import { passwordProblems, pinProblems } from './password-policy';

describe('passwordProblems', () => {
  it('accepts a long unusual password', () =>
    expect(passwordProblems('Tr0ub4dor&3-horse')).toEqual([]));
  it('rejects short passwords', () => expect(passwordProblems('short1')).not.toEqual([]));
  it('rejects common passwords case-insensitively', () =>
    expect(passwordProblems('Password123')).not.toEqual([]));
  it('rejects the email', () =>
    expect(passwordProblems('person@gdas.ng', { email: 'Person@GDAS.ng' })).not.toEqual([]));
  it('rejects the phone in any format', () => {
    expect(passwordProblems('08031234567', { phone: '+2348031234567' })).not.toEqual([]);
    expect(passwordProblems('2348031234567', { phone: '+2348031234567' })).not.toEqual([]);
  });
});

describe('pinProblems', () => {
  it.each(['1357', '864209', '2580'])('accepts %s', (p) => expect(pinProblems(p)).toEqual([]));
  it.each(['123', '1234567', 'abcd', '1111', '1234', '654321'])('rejects %s', (p) =>
    expect(pinProblems(p)).not.toEqual([]),
  );
});
