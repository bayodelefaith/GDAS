import ExcelJS from 'exceljs';

/**
 * The dashboard as an Excel workbook, for the Admin and Operations Manager. It is built only from what `GET /dashboards/me`
 * already returned for that person, so it can never hold a figure their screen would not show.
 */

type Kind = 'text' | 'money' | 'int' | 'qty' | 'percent';
const FORMAT: Record<Kind, string> = {
  text: '@',
  money: '#,##0.00',
  int: '0',
  qty: '#,##0.###',
  percent: '0.0',
};

export interface DashboardForExport {
  title: string;
  range: { from: string; to: string; prevFrom: string; prevTo: string };
  tiles: unknown;
  attention: { label: string; count: number; severity: string }[];
  sections: Record<string, unknown>;
  updatedAt: string;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : undefined;

const FARM: [string, string, Kind][] = [
  ['activeCycles', 'Crop cycles going', 'int'],
  ['tasksDueToday', 'Farm tasks due today', 'int'],
  ['tasksOverdue', 'Farm tasks that are late', 'int'],
  ['treatmentsPlannedThisWeek', 'Treatments planned this week', 'int'],
  ['equipmentDueForService', 'Equipment due for service', 'int'],
  ['harvestedKg', 'Harvested (kg)', 'qty'],
  ['toShareOutKg', 'Not yet shared out (kg)', 'qty'],
  ['requisitionsOpen', 'Farm requisitions in progress', 'int'],
  ['expenseReportsToConfirm', 'Farm expense reports to confirm', 'int'],
];
const SUPPLY: [string, string, Kind][] = [
  ['suppliedKg', 'Supplied (kg)', 'qty'],
  ['ordersOrdered', 'Supply orders waiting to be sourced', 'int'],
  ['ordersSourced', 'Supply orders sourced, ready to go', 'int'],
  ['ordersOut', 'Supply orders out for delivery', 'int'],
  ['deliveriesDueTodayOrTomorrow', 'Deliveries due today or tomorrow', 'int'],
  ['notSourcedForTomorrow', 'Not sourced for tomorrow', 'int'],
  ['wasteKg', 'Waste (kg)', 'qty'],
  ['wastePct', 'Waste (% of what was collected)', 'percent'],
  ['availableFromFarmsKg', 'Available from our farms (kg)', 'qty'],
  ['collectionsMissingPrice', 'Collections with no price yet', 'int'],
  ['tripsMissingCost', 'Trips with no cost yet', 'int'],
  ['deliveredNotInvoiced', 'Delivered, not invoiced', 'int'],
];
const BUCKETS: [string, string][] = [
  ['CURRENT', 'Not yet due'],
  ['D1_30', '1 to 30 days late'],
  ['D31_60', '31 to 60 days late'],
  ['D61_90', '61 to 90 days late'],
  ['D90_PLUS', 'More than 90 days late'],
];

/** A figure as Excel should hold it: numbers as numbers (decimals arrive as strings), nothing as an empty cell. */
function cell(v: unknown, kind: Kind): string | number | null {
  if (v === null || v === undefined || v === '') return null;
  if (kind === 'text') return String(v);
  const n = Number(v);
  return Number.isNaN(n) ? String(v) : n;
}

export function dashboardWorkbook(
  d: DashboardForExport,
  o: { locationName: string | null; madeAt: string },
): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  const s = d.sections;

  // ---- Summary: one figure per row, grouped under plain headings.
  const sum = wb.addWorksheet('Summary');
  sum.columns = [
    { header: 'Figure', key: 'label', width: 44 },
    { header: 'Value', key: 'value', width: 22 },
  ];
  sum.getRow(1).font = { bold: true };
  sum.views = [{ state: 'frozen', ySplit: 1 }];
  const heading = (text: string) => {
    sum.addRow({});
    sum.addRow({ label: text }).font = { bold: true };
  };
  const add = (label: string, v: unknown, kind: Kind = 'text') => {
    const r = sum.addRow({ label, value: cell(v, kind) });
    r.getCell('value').numFmt = FORMAT[kind];
  };

  add('Dashboard', d.title);
  add('Period', d.range.from === d.range.to ? d.range.from : `${d.range.from} to ${d.range.to}`);
  add(
    'Compared with',
    d.range.prevFrom === d.range.prevTo
      ? d.range.prevFrom
      : `${d.range.prevFrom} to ${d.range.prevTo}`,
  );
  add('Location', o.locationName ?? 'All locations');
  add('Made', `${o.madeAt} WAT`);

  const sales = obj(s.sales);
  if (sales) {
    heading('Sales');
    add('Revenue after returns', sales.netRevenue, 'money');
    add('Revenue after returns, period compared with', sales.previousNetRevenue, 'money');
    add('Change on that period (%)', sales.changePct, 'percent');
    add('Transactions', sales.sales, 'int');
    add('Average sale', sales.avgBasket, 'money');
    if (sales.grossProfit !== undefined) add('Gross profit', sales.grossProfit, 'money');
    if (sales.marginPct !== undefined) add('Margin (%)', sales.marginPct, 'percent');
    add('Returns', sales.returns, 'money');
    add('Discounts given', sales.discounts, 'money');
    const by = obj(sales.byMethod);
    if (by) {
      add('Paid in cash', by.CASH, 'money');
      add('Paid by transfer', by.TRANSFER, 'money');
      add('Paid by card', by.CARD, 'money');
      add('Sold on credit', by.CREDIT, 'money');
    }
    const m = obj(sales.marginMtd);
    if (m) {
      add('Margin this month to date (%)', m.pct, 'percent');
      add('Margin target (%)', m.targetPct, 'percent');
    }
    const sv = obj(sales.stockValue);
    if (sv) add('Stock value (at cost)', sv.total, 'money');
  }

  const recv = obj(s.receivables);
  if (recv) {
    heading('Money owed to us');
    add('Total owed', recv.total, 'money');
    add('Overdue', recv.overdue, 'money');
    const b = obj(recv.buckets);
    if (b) for (const [k, label] of BUCKETS) add(label, b[k] ?? '0.00', 'money');
    add('Customers with overdue invoices', recv.overdueCustomers, 'int');
    add('Customers whose credit is paused', recv.pausedCustomers, 'int');
  }

  const shifts = obj(s.shifts);
  if (shifts) {
    heading('Tills');
    add('Tills open', shifts.open, 'int');
    add('Waiting for a cash difference to be approved', shifts.waitingForApproval, 'int');
  }

  const fin = obj(s.finance);
  if (fin) {
    const company = obj(fin.company);
    if (company) {
      heading('Consolidated P&L');
      add('Revenue (all units)', company.revenue, 'money');
      add('Net result', company.result, 'money');
      add('Stock moved between our own units adds up', company.transfersBalanced ? 'Yes' : 'No');
    }
    heading('Expenses');
    add('Expenses waiting to be confirmed', fin.expensesAwaitingConfirmation, 'int');
    add('Expenses waiting for approval', fin.expensesAwaitingApproval, 'int');
  }

  const pay = obj(s.payroll);
  if (pay) {
    heading('Payroll');
    add('Cost this month', pay.costThisMonth, 'money');
    add('Advances owed back', pay.advancesOutstanding, 'money');
    add('Advances running', pay.advancesRunning, 'int');
    const runs = obj(pay.runsInProgress);
    if (runs) add('Runs waiting for approval', runs.inReview, 'int');
    add('Weekly-paid staff with no attendance', pay.weeklyAttendanceMissing, 'int');
  }

  const adv = obj(s.advisory);
  if (adv) {
    heading('Advisory');
    if (adv.consultations !== undefined) add('Consultations', adv.consultations, 'int');
    if (adv.prescriptions !== undefined) add('Prescriptions', adv.prescriptions, 'int');
    if (adv.conversionPct !== undefined) add('Led to a sale (%)', adv.conversionPct, 'percent');
    add('Follow-ups due this week', adv.followUpsDueThisWeek, 'int');
    add('Follow-ups already late', adv.followUpsOverdue, 'int');
  }

  for (const [key, title, rows] of [
    ['farm', 'Farms', FARM],
    ['supply', 'Supply', SUPPLY],
  ] as const) {
    const card = obj(s[key]);
    if (!card) continue;
    heading(title);
    for (const [k, label, kind] of rows) if (k in card) add(label, card[k], kind);
  }

  // ---- The lists behind the summary, one sheet each, only when there is something in them.
  const table = (name: string, cols: [string, string, Kind, number][], rows: Obj[]) => {
    if (rows.length === 0) return;
    const ws = wb.addWorksheet(name);
    ws.columns = cols.map(([key, header, , width]) => ({ key, header, width }));
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    for (const r of rows) {
      const row = ws.addRow(Object.fromEntries(cols.map(([k, , kind]) => [k, cell(r[k], kind)])));
      cols.forEach(([, , kind], i) => (row.getCell(i + 1).numFmt = FORMAT[kind]));
    }
  };

  table(
    'Needs attention',
    [
      ['label', 'What', 'text', 56],
      ['count', 'How many', 'int', 12],
      ['severity', 'How urgent', 'text', 14],
    ],
    d.attention.map((a) => ({
      label: a.label,
      count: a.count,
      severity:
        a.severity === 'critical'
          ? 'Urgent'
          : a.severity === 'warning'
            ? 'Check'
            : 'For your information',
    })),
  );

  const trend = obj(s.salesTrend);
  if (trend && Array.isArray(trend.days) && Array.isArray(trend.series)) {
    const series = trend.series as { name: string; values: string[] }[];
    table(
      'Sales by day',
      [
        ['day', 'Day', 'text', 14],
        ...series.map((x, i): [string, string, Kind, number] => [`s${i}`, x.name, 'money', 20]),
      ],
      (trend.days as string[]).map((day, j) => ({
        day,
        ...Object.fromEntries(series.map((x, i) => [`s${i}`, x.values[j]])),
      })),
    );
  }

  if (Array.isArray(s.byStore))
    table(
      'Sales by store',
      [
        ['label', 'Store', 'text', 28],
        ['sales', 'Sales', 'int', 10],
        ['netAfterReturns', 'After returns', 'money', 18],
      ],
      s.byStore as Obj[],
    );

  if (fin && Array.isArray(fin.revenueByUnit)) {
    const results = new Map(
      ((fin.unitResults as Obj[]) ?? []).map((u) => [u.unitId as string, u.result]),
    );
    table(
      'By unit',
      [
        ['name', 'Unit', 'text', 28],
        ['revenue', 'Revenue', 'money', 18],
        ['result', 'Result', 'money', 18],
      ],
      (fin.revenueByUnit as Obj[]).map((u) => ({ ...u, result: results.get(u.unitId as string) })),
    );
  }

  const alerts = obj(s.stockAlerts);
  if (alerts && Array.isArray(alerts.items))
    table(
      'Stock alerts',
      [
        ['name', 'Product', 'text', 36],
        ['locationName', 'Where', 'text', 22],
        ['qtyOnHand', 'On hand', 'qty', 12],
        ['baseUom', 'Unit', 'text', 10],
        ['level', 'Level', 'text', 12],
      ],
      (alerts.items as Obj[]).map((i) => ({
        ...i,
        level: i.level === 'OUT' ? 'Out' : i.level === 'OUT_SOON' ? 'Out soon' : 'Low',
      })),
    );

  return wb;
}
