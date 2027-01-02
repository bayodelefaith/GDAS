import { normalizePhone } from '@gdas/shared';

/** Result of reading one cell: a value, or a message the user can act on. `warning` never blocks the import. */
export type Cell<T> = { ok: true; value: T; warning?: string } | { ok: false; message: string };

const ok = <T>(value: T, warning?: string): Cell<T> => ({ ok: true, value, warning });
const bad = (message: string): Cell<never> => ({ ok: false, message });

const isBlank = (v: unknown): boolean =>
  v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
export const cellText = (v: unknown): string => {
  if (v === undefined || v === null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    const cell = v as Record<string, unknown>;
    if (Array.isArray(cell['richText']))
      // words with mixed formatting, as pasted from a label or a web page
      return cell['richText']
        .map((part: { text?: unknown }) => String(part.text ?? ''))
        .join('')
        .trim();
    if ('text' in cell) return cellText(cell['text']); // hyperlink cells
    if ('result' in cell) return cellText(cell['result']); // formula cells
    if ('error' in cell) return String(cell['error']); // #N/A, #REF! and the like
  }
  return String(v).trim();
};

export function parseString(
  v: unknown,
  opts: { required?: boolean; max?: number } = {},
): Cell<string | null> {
  const s = cellText(v);
  if (!s) return opts.required ? bad('This is required.') : ok(null);
  if (opts.max && s.length > opts.max) return bad(`Use at most ${opts.max} characters.`);
  return ok(s);
}

export function parseEnum<T extends string>(
  v: unknown,
  allowed: readonly T[],
  opts: { required?: boolean } = {},
): Cell<T | null> {
  const s = cellText(v);
  if (!s)
    return opts.required ? bad(`This is required. Use one of: ${allowed.join(', ')}.`) : ok(null);
  const norm = s.toUpperCase().replace(/[\s-]+/g, '_');
  const hit = allowed.find((a) => a.toUpperCase() === norm);
  return hit ? ok(hit) : bad(`"${s}" is not allowed. Use one of: ${allowed.join(', ')}.`);
}

export function parseBool(v: unknown): Cell<boolean | null> {
  if (typeof v === 'boolean') return ok(v);
  const s = cellText(v).toLowerCase();
  if (!s) return ok(null);
  if (['true', 'yes', 'y', '1'].includes(s)) return ok(true);
  if (['false', 'no', 'n', '0'].includes(s)) return ok(false);
  return bad(`"${cellText(v)}" is not yes or no.`);
}

/** Money and quantities: numbers only. A leading naira sign and thousands commas are removed with a warning (docs/08 section 3). */
export function parseDecimal(
  v: unknown,
  opts: { required?: boolean; decimals: number; min?: number; allowZero?: boolean },
): Cell<string | null> {
  if (isBlank(v)) return opts.required ? bad('This is required.') : ok(null);
  let s = typeof v === 'number' ? String(v) : cellText(v);
  let warning: string | undefined;
  if (/[₦,\s]/.test(s)) {
    s = s.replace(/[₦,\s]/g, '');
    warning = 'Currency symbol or commas were removed.';
  }
  if (!/^-?\d+(\.\d+)?$/.test(s)) return bad(`"${cellText(v)}" is not a number.`);
  const [, frac = ''] = s.split('.');
  if (frac.length > opts.decimals) return bad(`Use at most ${opts.decimals} decimal places.`);
  const n = Number(s);
  if (opts.min !== undefined && n < opts.min) return bad(`Must be at least ${opts.min}.`);
  if (opts.allowZero === false && n === 0) return bad('Must be greater than zero.');
  return ok(s.replace(/^(-?)0+(?=\d)/, '$1'), warning);
}

export const parseMoney = (v: unknown, o: { required?: boolean } = {}) =>
  parseDecimal(v, { ...o, decimals: 2, min: 0 });
export const parseUnitCost = (v: unknown, o: { required?: boolean } = {}) =>
  parseDecimal(v, { ...o, decimals: 4, min: 0 });
export const parseQty = (v: unknown, o: { required?: boolean; allowZero?: boolean } = {}) =>
  parseDecimal(v, { ...o, decimals: 3, min: 0 });

export function parseInteger(
  v: unknown,
  opts: { required?: boolean; min?: number; max?: number } = {},
): Cell<number | null> {
  if (isBlank(v)) return opts.required ? bad('This is required.') : ok(null);
  const s = cellText(v);
  if (!/^-?\d+$/.test(s)) return bad(`"${s}" is not a whole number.`);
  const n = Number(s);
  if (opts.min !== undefined && n < opts.min) return bad(`Must be at least ${opts.min}.`);
  if (opts.max !== undefined && n > opts.max) return bad(`Must be at most ${opts.max}.`);
  return ok(n);
}

/** Excel date cells, `YYYY-MM-DD`, or `DD/MM/YYYY`. Returns `YYYY-MM-DD`. Real calendar dates only. */
export function parseDate(v: unknown, opts: { required?: boolean } = {}): Cell<string | null> {
  if (isBlank(v)) return opts.required ? bad('This is required.') : ok(null);
  let y: number, m: number, d: number;
  if (v instanceof Date) {
    // Excel stores dates at midnight UTC in exceljs; read the UTC parts so the day never shifts.
    [y, m, d] = [v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate()];
  } else {
    const s = cellText(v);
    let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
    if (match) [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
    else if ((match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s)))
      [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
    else return bad(`"${s}" is not a date. Use YYYY-MM-DD or DD/MM/YYYY.`);
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d)
    return bad(`${y}-${m}-${d} is not a real date.`);
  if (y < 2000 || y > 2100) return bad('That year looks wrong.');
  return ok(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
}

export function parsePhone(v: unknown, opts: { required?: boolean } = {}): Cell<string | null> {
  const s = cellText(v);
  if (!s) return opts.required ? bad('This is required.') : ok(null);
  const p = normalizePhone(s);
  return p ? ok(p) : bad(`"${s}" is not a valid phone number.`);
}
