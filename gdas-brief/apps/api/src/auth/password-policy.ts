import { normalizePhone } from '@gdas/shared';
import { COMMON_PASSWORDS } from './common-passwords';

export interface PolicySubject {
  email?: string | null;
  phone?: string | null;
}

/** docs/03 §5: min 10 chars, not in the common-password list, not equal to the user's email or phone. Returns problems. */
export function passwordProblems(password: string, who: PolicySubject = {}): string[] {
  const problems: string[] = [];
  if (password.length < 10) problems.push('Use at least 10 characters.');
  if (password.length > 200) problems.push('Use at most 200 characters.');
  if (COMMON_PASSWORDS.has(password.toLowerCase()))
    problems.push('That password is too common. Choose another.');

  const lower = password.toLowerCase();
  const email = who.email?.toLowerCase();
  const phoneDigits = who.phone?.replace(/\D/g, '');
  const typedPhone = normalizePhone(password)?.replace(/\D/g, '');
  if (
    (email && lower === email) ||
    (phoneDigits && (password.replace(/\D/g, '') === phoneDigits || typedPhone === phoneDigits))
  ) {
    problems.push('Your password must not be your email or phone number.');
  }
  return problems;
}

/** PINs are 4 to 6 digits (docs/03 §5). Trivial sequences are refused. */
export function pinProblems(pin: string): string[] {
  if (!/^\d{4,6}$/.test(pin)) return ['Use 4 to 6 digits.'];
  if (/^(\d)\1+$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin))
    return ['That PIN is too easy to guess.'];
  return [];
}
