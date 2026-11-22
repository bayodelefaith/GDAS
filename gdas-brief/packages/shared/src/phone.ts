/**
 * Normalises a Nigerian phone number to E.164 (`+234XXXXXXXXXX`). Returns null when it cannot be one.
 * Accepts `0803 123 4567`, `803-123-4567`, `2348031234567`, `+234 803 123 4567`; other countries pass if they
 * already start with `+` and look like a valid E.164 number.
 */
export function normalizePhone(input: string): string | null {
  const cleaned = input.trim().replace(/[\s\-().]/g, '');
  if (!cleaned) return null;
  if (!/^\+?\d+$/.test(cleaned)) return null;

  if (cleaned.startsWith('+')) return /^\+[1-9]\d{9,14}$/.test(cleaned) ? cleaned : null;
  if (cleaned.startsWith('234') && cleaned.length === 13) return `+${cleaned}`;
  if (cleaned.startsWith('0') && cleaned.length === 11) return `+234${cleaned.slice(1)}`;
  if (/^[789]\d{9}$/.test(cleaned)) return `+234${cleaned}`;
  return null;
}

export const looksLikeEmail = (v: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
