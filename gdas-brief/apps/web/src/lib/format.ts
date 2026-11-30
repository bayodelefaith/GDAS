import { formatBusinessDateTime, formatNaira, round3 } from '@gdas/shared';

/** Money from an API decimal string. Missing values render as an em dash, never as ₦0.00. */
export const naira = (v: string | null | undefined): string =>
  v === null || v === undefined || v === '' ? '—' : formatNaira(v);

/** Quantities keep up to three decimals but drop trailing zeros: 12.5, not 12.500. Optional unit label. */
export function qty(v: string | null | undefined, unit?: string): string {
  if (v === null || v === undefined || v === '') return '—';
  const text = round3(v).toString();
  return unit ? `${text} ${unit.toLowerCase()}` : text;
}

/** `19 Nov 2026` for dates, `19 Nov 2026, 14:05` (WAT) for instants. */
export function dateTime(v: string | Date | null | undefined): string {
  if (!v) return '—';
  const d = typeof v === 'string' ? new Date(v) : v;
  return Number.isNaN(d.getTime()) ? '—' : formatBusinessDateTime(d);
}
export function date(v: string | Date | null | undefined): string {
  return dateTime(v).split(',')[0] ?? '—';
}

/** `14:05` for an instant, in Africa/Lagos (the "Sent 14:05" on a Send button). */
export function clock(v: string | Date | null | undefined): string {
  return dateTime(v).split(', ')[1] ?? '—';
}

/** Turns SCREAMING_SNAKE enum values into "Sentence case" labels. */
/** Short codes that stay in capitals when a code is turned into words (PO_SEND_NOTICE -> PO send notice). */
const ACRONYMS = new Set([
  'PO',
  'POS',
  'SMS',
  'GRN',
  'VAT',
  'PAYE',
  'NHF',
  'NHIS',
  'NSITF',
  'NAFDAC',
  'PDF',
  'ID',
]);

export function label(v: string | null | undefined): string {
  if (!v) return '—';
  const t = v
    .split('_')
    .map((w) => (ACRONYMS.has(w.toUpperCase()) && w === w.toUpperCase() ? w : w.toLowerCase()))
    .join(' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Random key for the Idempotency-Key header; one per user action, reused on retries of that action. */
export const newIdempotencyKey = (): string => `${Date.now().toString(36)}-${crypto.randomUUID()}`;
