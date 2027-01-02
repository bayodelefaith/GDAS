import {
  type Cell,
  parseBool,
  parseDate,
  parseEnum,
  parseInteger,
  parseMoney,
  parseQty,
  parseString,
  parseUnitCost,
} from './parsers';
import type { ParsedRow, PlanOutcome, RowIssue } from './import-types';

/** Reads typed cells from one row and records problems against the right row and column. */
export class RowReader {
  constructor(
    readonly row: ParsedRow,
    private readonly issues: RowIssue[],
    private readonly warnings: RowIssue[],
  ) {}

  raw(col: string): unknown {
    return this.row.cells[col.toLowerCase()];
  }
  private take<T>(col: string, c: Cell<T>): T | undefined {
    if (!c.ok) {
      this.issues.push({ row: this.row.rowNumber, column: col, message: c.message });
      return undefined;
    }
    if (c.warning) this.warnings.push({ row: this.row.rowNumber, column: col, message: c.warning });
    return c.value;
  }
  fail(col: string, message: string) {
    this.issues.push({ row: this.row.rowNumber, column: col, message });
  }
  warn(col: string, message: string) {
    this.warnings.push({ row: this.row.rowNumber, column: col, message });
  }
  str(col: string, o: { required?: boolean; max?: number } = {}) {
    return this.take(col, parseString(this.raw(col), o)) ?? undefined;
  }
  enum<T extends string>(col: string, allowed: readonly T[], o: { required?: boolean } = {}) {
    return this.take(col, parseEnum(this.raw(col), allowed, o)) ?? undefined;
  }
  bool(col: string) {
    return this.take(col, parseBool(this.raw(col))) ?? undefined;
  }
  money(col: string, o: { required?: boolean } = {}) {
    return this.take(col, parseMoney(this.raw(col), o)) ?? undefined;
  }
  qty(col: string, o: { required?: boolean; allowZero?: boolean } = {}) {
    return this.take(col, parseQty(this.raw(col), o)) ?? undefined;
  }
  unitCost(col: string, o: { required?: boolean } = {}) {
    return this.take(col, parseUnitCost(this.raw(col), o)) ?? undefined;
  }
  int(col: string, o: { required?: boolean; min?: number; max?: number } = {}) {
    return this.take(col, parseInteger(this.raw(col), o)) ?? undefined;
  }
  date(col: string, o: { required?: boolean } = {}) {
    return this.take(col, parseDate(this.raw(col), o)) ?? undefined;
  }
}

export const norm = (s: string) => s.trim().toLowerCase();

export function run<P>(
  rows: ParsedRow[],
  init: P,
  each: (r: RowReader, plan: P, seen: Set<string>) => void,
  counts: PlanOutcome<P>['counts'],
): PlanOutcome<P> {
  const issues: RowIssue[] = [];
  const warnings: RowIssue[] = [];
  const seen = new Set<string>();
  for (const row of rows) each(new RowReader(row, issues, warnings), init, seen);
  return { issues, warnings, plan: init, counts };
}

export const dupInFile = (r: RowReader, seen: Set<string>, key: string, what: string): boolean => {
  if (seen.has(key)) {
    r.fail(
      what,
      `This ${what} appears more than once in the file (first one wins). Remove the duplicate.`,
    );
    return true;
  }
  seen.add(key);
  return false;
};
