import { dec, formatBusinessDate, formatBusinessDateTime, formatNaira } from '@gdas/shared';
import type { Cell, ReportColumn, ReportResult } from '../reports/sales-reports';

/** A report table as the PDF prints it: every value already formatted, numbers right-aligned. */
export interface ReportDocument {
  title: string;
  period: string | null;
  filters: { label: string; value: string }[];
  preparedAt: string;
  preparedBy: string;
  columns: { label: string; cls: string }[];
  rows: { text: string; cls: string }[][];
  totals: { text: string; cls: string }[] | null;
  note: string | null;
  /** Wide tables go on a landscape page. */
  landscape: boolean;
}

const NUMERIC: readonly ReportColumn['type'][] = ['money', 'qty', 'int', 'percent'];
const LANDSCAPE_FROM_COLUMNS = 7;

/** 1234.500 -> "1,234.5"; quantities keep up to three decimals and drop trailing zeros. */
function quantity(v: string): string {
  const d = dec(v);
  const [whole = '0', frac = ''] = d.abs().toFixed(3).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const tail = frac.replace(/0+$/, '');
  return `${d.isNegative() && !d.isZero() ? '-' : ''}${grouped}${tail ? `.${tail}` : ''}`;
}

/** One cell in the PDF's words: naira, quantities with separators, dates as 19 Nov 2026, blanks as a dash. */
export function formatCell(v: Cell | undefined, type: ReportColumn['type']): string {
  if (v === null || v === undefined || v === '') return '—';
  const s = String(v);
  const isNumber = !Number.isNaN(Number(s));
  switch (type) {
    case 'money':
      return isNumber ? formatNaira(s) : s;
    case 'qty':
    case 'int':
      return isNumber ? quantity(s) : s;
    case 'percent':
      return isNumber ? `${dec(s).toDecimalPlaces(1).toString()}%` : s;
    case 'date':
      return /^\d{4}-\d{2}-\d{2}$/.test(s) ? formatBusinessDate(s) : s;
    default:
      return s;
  }
}

/**
 * Turns a report result into what the PDF template prints. Pure. The result has already been through the report's own role
 * rules (who may run it, which store, which money columns), so the PDF shows exactly what the person sees on screen.
 */
export function reportDocument(
  r: ReportResult,
  meta: { preparedBy: string; at: Date; filters?: { label: string; value: string }[] },
): ReportDocument {
  const cls = (c: ReportColumn) => (NUMERIC.includes(c.type) ? 'num' : '');
  const cellsOf = (row: Record<string, Cell>) =>
    r.columns.map((c) => ({ text: formatCell(row[c.key], c.type), cls: cls(c) }));
  const period =
    r.from && r.to
      ? r.from === r.to
        ? formatBusinessDate(r.from)
        : `${formatBusinessDate(r.from)} to ${formatBusinessDate(r.to)}`
      : null;
  return {
    title: r.title,
    period,
    filters: meta.filters ?? [],
    preparedAt: formatBusinessDateTime(meta.at),
    preparedBy: meta.preparedBy,
    columns: r.columns.map((c) => ({ label: c.label, cls: cls(c) })),
    rows: r.rows.map(cellsOf),
    totals: r.totals
      ? r.columns.map((c, i) => ({
          // The first column of the totals row says what it is when the report left it empty.
          text:
            i === 0 && (r.totals![c.key] === null || r.totals![c.key] === undefined)
              ? 'Total'
              : formatCell(r.totals![c.key], c.type),
          cls: cls(c),
        }))
      : null,
    note: r.note ?? null,
    landscape: r.columns.length >= LANDSCAPE_FROM_COLUMNS,
  };
}
