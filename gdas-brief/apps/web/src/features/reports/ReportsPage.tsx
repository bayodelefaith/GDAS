import { ReportPdfButton } from '@/features/common/DocumentButton';
import { useEffect, useRef, useState } from 'react';
import {
  Banknote,
  BarChart3,
  Download,
  Droplets,
  FileText,
  HandCoins,
  Landmark,
  ListChecks,
  Mail,
  Percent,
  PiggyBank,
  Search,
  ShoppingCart,
  Sprout,
  Star,
  Stethoscope,
  Trash2,
  Truck,
  Wallet,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { addBusinessDays, businessDate, startOfBusinessWeek } from '@gdas/shared';
import { useFarms } from '@/features/farms/shared';
import { Button } from '@/components/ui/button';
import { Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { LocationSelect } from '@/features/inventory/shared';
import { CustomerPicker } from '@/features/sales/CustomerPicker';
import { apiFetch } from '@/lib/api-client';
import { date, dateTime, label, naira, qty } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';

interface Def {
  key: string;
  title: string;
  module: string;
  filters: string[];
  groups: string[] | null;
  defaultGroup: string | null;
}
interface Column {
  key: string;
  label: string;
  type: 'text' | 'money' | 'qty' | 'int' | 'date' | 'percent';
}
type Cell = string | number | null;
interface Result {
  title: string;
  from?: string;
  to?: string;
  columns: Column[];
  rows: Record<string, Cell>[];
  totals?: Record<string, Cell>;
  note?: string;
}

function cell(v: Cell | undefined, type: Column['type']): string {
  if (v === null || v === undefined || v === '') return '';
  const s = String(v);
  switch (type) {
    case 'money':
      return naira(s);
    case 'qty':
      return qty(s);
    case 'date':
      return date(s);
    case 'percent':
      return `${s}%`;
    default:
      return s;
  }
}
const numeric = (t: Column['type']) =>
  t === 'money' || t === 'qty' || t === 'int' || t === 'percent';

/** One line under each report's name in the catalogue. */
const DESCRIPTION: Record<string, string> = {
  'finance.revenue': 'External sales and cash in, per unit',
  'finance.unit-pnl': 'Revenue, costs and result per unit',
  'finance.consolidated-pnl': 'The whole business, internal transfers removed',
  'finance.cash-position': 'Money in and out over the period',
  'finance.expenses': 'Approved expenses by unit and category',
  'piggery.summary': 'Pig sales, expenses and payroll allocation',
  'payroll.summary': 'Gross, deductions and net per person',
  'payroll.cost-by-unit': 'What staff cost each unit',
  'payroll.remittance': 'PAYE, pension, NHF and NSITF due',
  'payroll.advances': 'What each person still owes',
  'payroll.ytd': 'Pay and tax so far this year',
  'payroll.overtime': 'Overtime hours and pay',
  'payroll.revenue-ratio': 'Payroll against each unit’s revenue',
  'sales.daily': 'Totals by day, store, cashier, payment or category',
  'sales.weekly': 'Monday to Sunday weeks',
  'sales.top-products': 'By quantity and value',
  'sales.product-weekly': 'Sold each week, and stock left now',
  'sales.top-customers': 'Who buys the most',
  'sales.profit': 'Cost, profit and margin',
  'sales.discounts-voids-returns': 'Unusual activity by cashier',
  'sales.cash-reconciliation': 'Expected and counted cash per shift',
  'sales.referrals': 'Asked for here, collected at another store',
  'sales.cash-variance-by-cashier': 'Shifts short or over, per cashier',
  'receivables.aging': 'By customer, in 30-day buckets',
  'receivables.statement': 'One customer’s charges and payments',
  'advisory.problems': 'What advisors saw, and what is rising',
  'advisory.products': 'Prescribed against bought',
  'advisory.conversion': 'Prescriptions that ended in a sale',
  'advisory.outcomes': 'Follow-up results per protocol',
  'advisory.review': 'Protocols past their review date',
  'farm.cycle-summary': 'Every cycle and its yield so far',
  'farm.yield': 'Kg per crop and per hectare',
  'farm.treatments': 'What was applied, where and when',
  'farm.harvest-destinations': 'Stores, supply, direct sales and waste',
  'farm.harvest-reconciliation': 'Harvested against sold, per cycle',
  'farm.germination': 'Seeds sown and seedlings raised',
  'farm.tasks': 'What is open and what is late',
  'farm.water': 'Litres pumped onto each farm',
  'farm.cycle-money': 'Money view of each cycle',
  'supply.weekly-tracker': 'Orders, sourcing and deliveries this week',
  'supply.waste': 'Kg lost at each stage',
  'supply.deliveries': 'On time and late, per buyer',
  'supply.order-profit': 'Cost, revenue and profit per order',
};

const MODULE_ICON: Record<string, typeof BarChart3> = {
  Finance: Landmark,
  Piggery: PiggyBank,
  Payroll: Wallet,
  Sales: ShoppingCart,
  Receivables: HandCoins,
  Advisory: Stethoscope,
  Farms: Sprout,
  Supply: Truck,
};
const MODULE_TINT: Record<string, string> = {
  Finance: 'tint-green',
  Piggery: 'tint-brown',
  Payroll: 'tint-blue',
  Sales: 'tint-green',
  Receivables: 'tint-yellow',
  Advisory: 'tint-blue',
  Farms: 'tint-green',
  Supply: 'tint-yellow',
};
function tileIcon(key: string): typeof BarChart3 {
  if (/profit|margin|pnl/.test(key)) return Percent;
  if (/top-/.test(key)) return Star;
  if (/cash|revenue|remittance/.test(key)) return Banknote;
  if (/waste/.test(key)) return Trash2;
  if (/tasks|review/.test(key)) return ListChecks;
  if (/water/.test(key)) return Droplets;
  return BarChart3;
}

type Period = '' | 'this-month' | 'last-month' | 'this-week' | 'last-week';
type Format = 'screen' | 'excel' | 'pdf';
const PERIODS: [Period, string][] = [
  ['', 'The report’s own default'],
  ['this-month', 'This month'],
  ['last-month', 'Last month'],
  ['this-week', 'This week'],
  ['last-week', 'Last week'],
];

/** The dates a period option stands for, in business (Lagos) dates. */
export function periodDates(p: Period, today = businessDate()): { from?: string; to?: string } {
  if (p === 'this-month') return { from: `${today.slice(0, 8)}01`, to: today };
  if (p === 'last-month') {
    const end = addBusinessDays(`${today.slice(0, 8)}01`, -1);
    return { from: `${end.slice(0, 8)}01`, to: end };
  }
  const monday = startOfBusinessWeek(today);
  if (p === 'this-week') return { from: monday, to: today };
  if (p === 'last-week')
    return { from: addBusinessDays(monday, -7), to: addBusinessDays(monday, -1) };
  return {};
}

interface Home {
  recentExports: {
    id: string;
    key: string | null;
    title: string;
    format: string;
    from: string | null;
    to: string | null;
    at: string;
  }[];
  weeklySummary: { when: string; at: string; next: string; lastSentAt: string | null } | null;
}

export function ReportsPage() {
  const [params] = useSearchParams();
  // Other pages link straight to a report: /reports?key=farm.water.
  return params.get('key') ? <ReportView /> : <ReportCatalogue />;
}

function ReportCatalogue() {
  const defs = useGet<{ items: Def[] }>('/reports');
  const home = useGet<Home>('/reports/home');
  const [, setParams] = useSearchParams();
  const [find, setFind] = useState('');
  const [period, setPeriod] = useState<Period>('');
  const [format, setFormat] = useState<Format>('screen');
  const [downloadError, setDownloadError] = useState<unknown>(null);

  if (defs.isLoading) return <Loading />;
  const items = defs.data?.items ?? [];
  if (!items.length) return <Empty title="No reports are available to you" />;
  const needle = find.trim().toLowerCase();
  const shown = items.filter(
    (d) => !needle || `${d.title} ${DESCRIPTION[d.key] ?? ''}`.toLowerCase().includes(needle),
  );
  const open = async (d: Def) => {
    const dates = d.filters.includes('period') ? periodDates(period) : {};
    if (format === 'excel' && d.key !== 'receivables.statement') {
      setDownloadError(null);
      try {
        const blob = await apiFetch<Blob>(`/reports/${d.key}/export.xlsx`, {
          query: dates,
          parse: 'blob',
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${d.key}.xlsx`;
        a.click();
        URL.revokeObjectURL(url);
        void home.refetch();
      } catch (e) {
        setDownloadError(e);
      }
      return;
    }
    setParams({
      key: d.key,
      ...(dates.from ? { from: dates.from } : {}),
      ...(dates.to ? { to: dates.to } : {}),
      ...(format === 'pdf' ? { pdf: '1' } : {}),
    });
  };
  const weekly = home.data?.weeklySummary;
  const exportsList = home.data?.recentExports ?? [];

  return (
    <div className="grid gap-4">
      <PageHeader
        title="Reports"
        description="Every report shows only what your role is allowed to see. Exports are recorded in the audit log."
        actions={
          <label className="relative block w-full sm:w-[260px]">
            <span className="sr-only">Find a report</span>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3"
              aria-hidden
            />
            <Input
              className="pl-9"
              placeholder="Find a report"
              value={find}
              onChange={(e) => setFind(e.target.value)}
            />
          </label>
        }
      />
      <ErrorNote error={defs.error ?? downloadError} />
      <div className="grid items-start gap-4 lg:grid-cols-12">
        <nav aria-label="Report catalogue" className="grid min-w-0 gap-4 lg:col-span-8">
          {shown.length === 0 && <Empty title="No report matches" hint="Try another word." />}
          {[...new Set(shown.map((d) => d.module))].map((m) => {
            const Icon = MODULE_ICON[m] ?? BarChart3;
            return (
              <section key={m} className="leaf-card p-[18px]" aria-labelledby={`rep-${m}`}>
                <h2
                  id={`rep-${m}`}
                  className="mb-3.5 flex items-center gap-2.5 text-[15px] font-medium"
                >
                  <span className={`list-ico ${MODULE_TINT[m] ?? 'tint-green'}`} aria-hidden="true">
                    <Icon className="size-4" />
                  </span>
                  {label(m)}
                </h2>
                <ul className="grid gap-2.5 sm:grid-cols-2">
                  {shown
                    .filter((d) => d.module === m)
                    .map((d) => {
                      const T = tileIcon(d.key);
                      return (
                        <li key={d.key}>
                          <button
                            type="button"
                            onClick={() => void open(d)}
                            className="flex min-h-[68px] w-full items-start gap-3 rounded-xl bg-surface-2 px-3.5 py-3 text-left transition-colors hover:bg-surface-3"
                          >
                            <T className="mt-0.5 size-4 shrink-0 text-ink-2" aria-hidden />
                            <span className="min-w-0">
                              <span className="block text-[13px] font-medium">{d.title}</span>
                              {DESCRIPTION[d.key] && (
                                <span className="block text-[11.5px] text-ink-3">
                                  {DESCRIPTION[d.key]}
                                </span>
                              )}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                </ul>
              </section>
            );
          })}
        </nav>

        <aside className="grid min-w-0 gap-4 lg:col-span-4" aria-label="Report tools">
          {weekly && (
            <section className="leaf-card leaf-card-hero p-[18px]" aria-labelledby="rep-weekly">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 id="rep-weekly" className="text-[15px] font-semibold">
                    Weekly summary
                  </h2>
                  <p className="text-[12px] text-white/85">
                    Sales and inventory, emailed automatically
                  </p>
                </div>
                <Mail className="size-5" aria-hidden />
              </div>
              <p className="mt-3 text-[32px] font-light tracking-[-0.03em]">
                {new Date(`${weekly.next}T00:00:00Z`).toLocaleDateString('en-GB', {
                  weekday: 'short',
                  timeZone: 'UTC',
                })}{' '}
                {weekly.at}
                <small className="ml-1 text-[13px]">WAT</small>
              </p>
              <p className="text-[12px] font-medium text-white/90">
                Next: {date(weekly.next)} · to Admin only
              </p>
              <Link
                to="/finance/summaries"
                className="mt-3 inline-flex min-h-10 items-center rounded-[9px] bg-white px-3 text-[12.5px] font-medium text-brand"
              >
                Preview last summary
              </Link>
            </section>
          )}

          <section className="leaf-card p-[18px]" aria-labelledby="rep-exports">
            <h2 id="rep-exports" className="text-[15px] font-medium">
              Recent exports
            </h2>
            <p className="text-[12px] text-ink-3">Your downloads</p>
            {home.isLoading ? (
              <Loading />
            ) : exportsList.length === 0 ? (
              <p className="pt-3 text-[12.5px] text-ink-3">Nothing downloaded yet.</p>
            ) : (
              <ul className="mt-2 grid">
                {exportsList.map((e) => (
                  <li
                    key={e.id}
                    className="flex items-center gap-3 border-b border-line-2 py-2.5 last:border-0"
                  >
                    <span className="list-ico" aria-hidden="true">
                      <FileText className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-medium">{e.title}</span>
                      <span className="block text-[11.5px] text-ink-3">
                        {e.format} · {dateTime(e.at)}
                      </span>
                    </span>
                    {e.key && (
                      <Link
                        to={`/reports?${new URLSearchParams({
                          key: e.key,
                          ...(e.from ? { from: e.from } : {}),
                          ...(e.to ? { to: e.to } : {}),
                        }).toString()}`}
                        className="icon-btn"
                        aria-label={`Open ${e.title} again`}
                      >
                        <Download className="size-4" aria-hidden />
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="leaf-card grid gap-3 p-[18px]" aria-labelledby="rep-options">
            <h2 id="rep-options" className="text-[15px] font-medium">
              Report options
            </h2>
            <Field label="Period" htmlFor="rep-period">
              <Select
                id="rep-period"
                value={period}
                onChange={(e) => setPeriod(e.target.value as Period)}
              >
                {PERIODS.map(([v, text]) => (
                  <option key={v} value={v}>
                    {text}
                  </option>
                ))}
              </Select>
            </Field>
            <div>
              <p className="mb-1.5 text-[12.5px] font-medium text-ink-2" id="rep-format">
                Format
              </p>
              <div role="group" aria-labelledby="rep-format" className="seg w-full">
                {(
                  [
                    ['screen', 'On screen'],
                    ['excel', 'Excel'],
                    ['pdf', 'PDF'],
                  ] as const
                ).map(([v, text]) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={format === v}
                    onClick={() => setFormat(v)}
                  >
                    {text}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-[11.5px] text-ink-3">
              Choose a report on the left: it opens with these options.
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}

function ReportView() {
  const defs = useGet<{ items: Def[] }>('/reports');
  const [params, setParams] = useSearchParams();
  const key = params.get('key') ?? '';
  const setKey = (k: string) => setParams({ key: k });
  const [from, setFrom] = useState(params.get('from') ?? '');
  const [to, setTo] = useState(params.get('to') ?? '');
  const [locationId, setLocationId] = useState('');
  const [groupBy, setGroupBy] = useState('');
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(null);
  const [choosing, setChoosing] = useState(false);
  const pdfBox = useRef<HTMLDivElement>(null);
  const pdfAsked = useRef(params.get('pdf') === '1');
  const items = defs.data?.items ?? [];
  const def = items.find((d) => d.key === key) ?? items[0];
  const has = (f: string) => def?.filters.includes(f) ?? false;
  const needsCustomer = def?.key === 'receivables.statement';
  const query = {
    from: has('period') ? from || undefined : undefined,
    to: has('period') ? to || undefined : undefined,
    locationId: has('store') ? locationId || undefined : undefined,
    groupBy: has('groupBy') ? groupBy || undefined : undefined,
    customerId: has('customer') ? customer?.id : undefined,
  };
  const run = useGet<Result>(`/reports/${def?.key ?? ''}`, query, {
    enabled: Boolean(def) && (!needsCustomer || Boolean(customer)),
  });
  const download = useAction<Blob, void>(
    () => ({ path: `/reports/${def?.key}/export.xlsx`, method: 'GET', query, parse: 'blob' }),
    {
      onSuccess: (blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${def?.key ?? 'report'}.xlsx`;
        a.click();
        URL.revokeObjectURL(url);
      },
    },
  );

  // Opened from the catalogue with "PDF" chosen: start the PDF once the report is on screen, once.
  useEffect(() => {
    if (pdfAsked.current && run.data) {
      pdfAsked.current = false;
      pdfBox.current?.querySelector<HTMLButtonElement>('button')?.click();
    }
  }, [run.data]);

  if (defs.isLoading) return <Loading />;
  if (!def) return <Empty title="No reports are available to you" />;
  const r = run.data;
  return (
    <div className="grid gap-4">
      <PageHeader
        title={def.title}
        description={`${label(def.module)} · every report shows only what your role may see. Downloads are recorded in the audit log.`}
        back={{ to: '/reports', label: 'All reports' }}
        actions={
          <div ref={pdfBox} className="flex flex-wrap items-start gap-2">
            <ReportPdfButton reportKey={def.key} query={query} disabled={!r} />
            <Button
              variant="outline"
              disabled={!r || download.isPending}
              onClick={() => download.mutate()}
            >
              <Download aria-hidden /> Download Excel
            </Button>
          </div>
        }
      />
      <div className="grid min-w-0 gap-4">
        <div className="leaf-card flex flex-wrap items-end gap-3 p-[18px]">
          <Field label="Report" htmlFor="rep-key">
            <Select
              id="rep-key"
              value={def.key}
              onChange={(e) => {
                setKey(e.target.value);
                setGroupBy('');
              }}
            >
              {items.map((d) => (
                <option key={d.key} value={d.key}>
                  {d.title}
                </option>
              ))}
            </Select>
          </Field>
          {has('period') && (
            <>
              <Field label="From" htmlFor="rep-from">
                <Input
                  id="rep-from"
                  type="date"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                />
              </Field>
              <Field label="To" htmlFor="rep-to">
                <Input id="rep-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
              </Field>
            </>
          )}
          {has('store') && def.module === 'Farms' && (
            <Field label="Farm" htmlFor="rep-store">
              <FarmLocationSelect value={locationId} onChange={setLocationId} />
            </Field>
          )}
          {has('store') && def.module !== 'Farms' && (
            <Field label="Store" htmlFor="rep-store">
              <LocationSelect
                id="rep-store"
                label="Store"
                value={locationId}
                onChange={setLocationId}
                includeAll="All stores"
              />
            </Field>
          )}
          {has('groupBy') && def.groups && (
            <Field label="Group by" htmlFor="rep-group">
              <Select
                id="rep-group"
                value={groupBy || def.defaultGroup || ''}
                onChange={(e) => setGroupBy(e.target.value)}
              >
                {def.groups.map((g) => (
                  <option key={g} value={g}>
                    {label(g)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {has('customer') && (
            <Button variant="outline" onClick={() => setChoosing((v) => !v)}>
              {customer ? customer.name : 'Choose a customer'}
            </Button>
          )}
        </div>
        {choosing && (
          <div className="leaf-card max-w-md p-[18px]">
            <CustomerPicker
              onPick={(c) => {
                setCustomer({ id: c.id, name: c.name });
                setChoosing(false);
              }}
              onCancel={() => setChoosing(false)}
            />
          </div>
        )}
        <ErrorNote error={run.error ?? download.error} />
        {needsCustomer && !customer ? (
          <Empty title="Choose a customer" hint="A statement is for one customer." />
        ) : run.isLoading ? (
          <Loading />
        ) : r ? (
          <section aria-label={r.title} className="grid gap-2">
            <p className="text-sm text-muted-foreground">
              {r.from && r.to ? `${date(r.from)} to ${date(r.to)}` : ''}
              {r.note ? ` ${r.note}` : ''}
            </p>
            {r.rows.length === 0 ? (
              <Empty title="Nothing to show" hint="Try a wider period or a different store." />
            ) : (
              <Table>
                <thead>
                  <tr>
                    {r.columns.map((c) => (
                      <Th key={c.key} className={numeric(c.type) ? 'text-right' : undefined}>
                        {c.label}
                      </Th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {r.rows.map((row, i) => (
                    <tr key={i}>
                      {r.columns.map((c) => (
                        <Td key={c.key} className={numeric(c.type) ? 'text-right' : undefined}>
                          {cell(row[c.key], c.type)}
                        </Td>
                      ))}
                    </tr>
                  ))}
                  {r.totals && (
                    <tr className="font-semibold">
                      {r.columns.map((c, n) => (
                        <Td key={c.key} className={numeric(c.type) ? 'text-right' : undefined}>
                          {n === 0 && r.totals![c.key] === undefined
                            ? 'Total'
                            : cell(r.totals![c.key], c.type)}
                        </Td>
                      ))}
                    </tr>
                  )}
                </tbody>
              </Table>
            )}
          </section>
        ) : null}
      </div>
    </div>
  );
}

/** Farm reports filter by farm: the value is the farm's stock location, which is what the report scope uses. */
function FarmLocationSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { farms } = useFarms();
  return (
    <Select
      id="rep-store"
      aria-label="Farm"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{farms.length > 1 ? 'All farms' : 'My farm'}</option>
      {farms.map((f) => (
        <option key={f.id} value={f.locationId}>
          {f.name}
        </option>
      ))}
    </Select>
  );
}
