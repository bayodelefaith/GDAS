import ExcelJS from 'exceljs';
import type { BackupSection } from './backup-file';

/**
 * The readable half of "Download everything" (D46): every table as an Excel sheet, grouped into one workbook per area. Names are
 * shown beside the codes records use to point at each other, and the codes go last. Rows come from the same copy as the
 * restore point, as Postgres's own text.
 */

const AREAS: readonly (readonly [title: string, tables: readonly string[]])[] = [
  [
    'Products and prices',
    [
      'products',
      'product_packs',
      'product_prices',
      'categories',
      'active_ingredients',
      'product_ingredients',
      'reorder_settings',
      'pos_favourites',
    ],
  ],
  [
    'Stock',
    [
      'stock_balances',
      'batches',
      'batch_balances',
      'stock_movements',
      'transfers',
      'transfer_lines',
      'requisitions',
      'requisition_lines',
      'stock_counts',
      'stock_count_lines',
      'stock_adjustments',
      'stock_adjustment_lines',
      'piggery_issues',
      'piggery_issue_lines',
      'alert_states',
    ],
  ],
  [
    'Sales and customers',
    [
      'customers',
      'customer_referrals',
      'sales',
      'sale_lines',
      'sale_line_batches',
      'sale_payments',
      'sale_returns',
      'sale_return_lines',
      'receipt_reprints',
      'shifts',
      'store_days',
      'invoices',
      'customer_payments',
      'payment_allocations',
      'credit_exceptions',
      'reminder_batches',
      'thank_you_logs',
    ],
  ],
  [
    'Vendors and purchasing',
    [
      'vendors',
      'vendor_products',
      'vendor_product_prices',
      'purchase_orders',
      'purchase_order_lines',
      'po_revisions',
      'goods_receipts',
      'goods_receipt_lines',
      'vendor_invoices',
      'vendor_invoice_lines',
      'vendor_invoice_pos',
      'vendor_invoice_grns',
      'vendor_payments',
      'vendor_payment_allocations',
      'vendor_credit_allocations',
      'vendor_returns',
      'vendor_return_lines',
      'vendor_credit_notes',
      'cost_adjustments',
    ],
  ],
  [
    'Advisory',
    [
      'crops',
      'crop_stages',
      'animal_species',
      'animal_classes',
      'problems',
      'problem_hosts',
      'symptoms',
      'problem_symptoms',
      'do_not_mix',
      'protocols',
      'protocol_revisions',
      'protocol_flags',
      'consultations',
      'prescriptions',
      'prescription_lines',
      'follow_ups',
    ],
  ],
  [
    'Farms',
    [
      'farms',
      'plots',
      'equipment',
      'equipment_logs',
      'crop_cycles',
      'cycle_true_ups',
      'soil_records',
      'soil_applications',
      'nursery_batches',
      'transplanting',
      'treatments',
      'water_pumping',
      'harvests',
      'harvest_allocations',
      'farm_sales',
      'farm_tasks',
    ],
  ],
  [
    'Supply',
    [
      'supply_sources',
      'supply_orders',
      'supply_order_lines',
      'supply_sourcings',
      'supply_waste',
      'delivery_trips',
      'trip_orders',
      'delivery_acceptances',
      'source_payments',
      'source_payment_allocations',
    ],
  ],
  [
    'Money and piggery',
    [
      'expenses',
      'expense_categories',
      'recurring_expense_rules',
      'closed_periods',
      'pig_sales',
      'headcount_snapshots',
      'weekly_summary_runs',
      'month_end_packs',
    ],
  ],
  [
    'Staff and payroll',
    [
      'employees',
      'salary_components',
      'attendance_entries',
      'payroll_runs',
      'payroll_lines',
      'payroll_adjustments',
      'payroll_payments',
      'payslips',
      'advances',
      'advance_repayments',
      'bank_schedule_exports',
      'tax_rule_sets',
      'kpi_targets',
      'kpi_scorecards',
      'kpi_ratings',
      'kpi_appeals',
    ],
  ],
];
/** Everything else: users, places, settings, messages, files and the history. */
const REST = 'Setup, users and history';
export const EXPORT_AREA_TABLES: readonly string[] = AREAS.flatMap(([, t]) => t);

/** Never written in a sheet: password and PIN hashes, encrypted values (bank numbers, keys) and reset links. */
const SECRET = /(Enc|Hash|Hashes)$/;
const LEFT_OUT = new Set(['password_reset_tokens']);

export const isSecretColumn = (column: string): boolean => SECRET.test(column);

/** The column people know a record by. */
const LABELS = ['name', 'fullName', 'number', 'batchNo', 'invoiceNo', 'title'];

const MAX_ROWS = 1_000_000; // Excel holds 1,048,576
const MAX_TEXT = 32_767;

export interface TableFacts {
  /** `table.column` to its Postgres type. */
  types: Map<string, string>;
  /** `table.column` to the table it points at. */
  links: Map<string, string>;
}

/** `product_packs` to "Product packs", `costPrice` to "Cost price". */
export const words = (s: string): string => {
  const w = s
    .replace(/_/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
};

/** A value as Excel should hold it. A number Excel cannot hold exactly stays text, so no kobo is ever lost. */
export function cellValue(raw: string | null, type: string): string | number | Date | null {
  if (raw === null) return null;
  if (type === 'boolean') return raw === 'true' ? 'Yes' : 'No';
  if (/^(numeric|integer|bigint|smallint|double|real)/.test(type)) {
    const plain = raw.includes('.') ? raw.replace(/\.?0+$/, '') : raw;
    return String(Number(raw)) === plain ? Number(raw) : raw;
  }
  if (/^date/.test(type)) return new Date(`${raw}T00:00:00Z`);
  if (/^timestamp/.test(type)) {
    // Stored in UTC; shown in Lagos time (an hour ahead, with no daylight saving).
    const t = Date.parse(`${raw.replace(' ', 'T')}Z`);
    return Number.isNaN(t) ? raw : new Date(t + 3_600_000);
  }
  // A link that signs someone in or sets a password is no use on paper and a risk in a file.
  const text = raw.replace(/([?&]token=)[^\s&"']+/g, '$1...');
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text;
}

interface Column {
  header: string;
  at: number;
  type: string;
  /** Shows the name of the record this column points at, instead of its code. */
  names?: Map<string, string>;
}

function columnsOf(
  s: BackupSection,
  facts: TableFacts,
  names: (table: string) => Map<string, string> | undefined,
): Column[] {
  const shown: Column[] = [];
  const codes: Column[] = [];
  s.columns.forEach((c, at) => {
    if (isSecretColumn(c)) return;
    const type = facts.types.get(`${s.table}.${c}`) ?? 'text';
    const points =
      facts.links.get(`${s.table}.${c}`) ?? (/ById$|^userId$|^actorId$/.test(c) ? 'users' : null);
    const known = points ? names(points) : undefined;
    if (known) shown.push({ header: words(c.replace(/Id$/, '')), at, type, names: known });
    (c === 'id' || points ? codes : shown).push({
      header: c === 'id' ? 'Record code' : `${words(c)}${points ? ' (code)' : ''}`,
      at,
      type,
    });
  });
  return [...shown, ...codes];
}

/** Writes the workbooks into `dir` and returns their file names, in order. */
export async function writeWorkbooks(
  dir: string,
  sections: readonly BackupSection[],
  facts: TableFacts,
): Promise<string[]> {
  const byTable = new Map(sections.map((s) => [s.table, s]));
  const cache = new Map<string, Map<string, string> | undefined>();
  const names = (table: string) => {
    if (!cache.has(table)) {
      const s = byTable.get(table);
      const id = s?.columns.indexOf('id') ?? -1;
      const label = s ? LABELS.map((l) => s.columns.indexOf(l)).find((i) => i >= 0) : undefined;
      cache.set(
        table,
        s && id >= 0 && label !== undefined
          ? new Map(
              s.rows.map((r) => {
                const v = JSON.parse(r) as (string | null)[];
                return [v[id]!, v[label] ?? ''];
              }),
            )
          : undefined,
      );
    }
    return cache.get(table);
  };

  const placed = new Set(EXPORT_AREA_TABLES);
  const areas = [
    ...AREAS,
    [REST, sections.map((s) => s.table).filter((t) => !placed.has(t))] as const,
  ];
  const files: string[] = [];
  for (const [i, [title, tables]] of areas.entries()) {
    const file = `${i + 1}. ${title}.xlsx`;
    const wb = new ExcelJS.stream.xlsx.WorkbookWriter({
      filename: `${dir}/${file}`,
      useStyles: true,
      useSharedStrings: false,
    });
    for (const table of tables) {
      const s = byTable.get(table);
      if (!s || LEFT_OUT.has(table)) continue;
      const cols = columnsOf(s, facts, names);
      // An empty list still gets its sheet, so it is clear nothing was missed.
      for (let from = 0, part = 1; from === 0 || from < s.rows.length; from += MAX_ROWS, part++) {
        const ws = wb.addWorksheet(`${words(table).slice(0, 27)}${part > 1 ? ` (${part})` : ''}`, {
          views: [{ state: 'frozen', ySplit: 1 }],
        });
        ws.columns = cols.map((c) => ({
          header: c.header,
          width: Math.min(40, Math.max(12, c.header.length + 2)),
          style: /^timestamp/.test(c.type)
            ? { numFmt: 'dd mmm yyyy hh:mm' }
            : /^date/.test(c.type)
              ? { numFmt: 'dd mmm yyyy' }
              : {},
        }));
        ws.getRow(1).font = { bold: true };
        ws.getRow(1).commit();
        for (const r of s.rows.slice(from, from + MAX_ROWS)) {
          const v = JSON.parse(r) as (string | null)[];
          ws.addRow(
            cols.map((c) => {
              const raw = v[c.at] ?? null;
              return c.names ? raw && (c.names.get(raw) ?? raw) : cellValue(raw, c.type);
            }),
          ).commit();
        }
        ws.commit();
      }
    }
    await wb.commit();
    files.push(file);
  }
  return files;
}
