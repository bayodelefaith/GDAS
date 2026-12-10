import { Link } from 'react-router';
import {
  ArrowUpRight,
  Bell,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  PiggyBank,
  Plus,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { dec } from '@gdas/shared';
import { ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Table, Td, Th } from '@/components/ui/form';
import { saveCsv } from '@/lib/csv';
import { dateTime, date, label, naira } from '@/lib/format';
import { type Page, useGet } from '@/lib/query';
import { cn } from '@/lib/utils';
import { useUrlState } from '@/lib/url-state';
import { MonthField, currentMonth, monthRange, useIsAdmin } from './shared';

interface RevenueView {
  month: string;
  grid: { grandTotal: string };
}
interface UnitPnlRow {
  unitId: string;
  name: string;
  revenue: string;
  costOfSales: string;
  expensesTotal: string;
  payrollCost: string;
  operatingResult: string;
  expenses: { category: string; amount: string }[];
}
interface ExpenseRow {
  id: string;
  number: string;
  date: string;
  status: string;
  description: string;
  categoryName: string;
  unitName: string;
  receiptFileIds: string[];
  amount?: string | null;
}
interface CashView {
  cashIn: { collected: string };
  cashOut: { total: string };
  net: string;
}
interface InvoiceRow {
  id: string;
  vendor: { id: string; name: string };
  invoiceNo: string;
  dueDate: string;
  balance: string;
  daysPastDue: number;
}
interface Notice {
  id: string;
  title: string;
  body: string;
  link: string | null;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  createdAt: string;
}
interface PiggerySummary {
  pnl: { revenue: string; expensesTotal: string; payrollCost: string; operatingResult: string };
  sales: { count: number; amount: string };
  headcount: { count: number } | null;
}

/** The month `n` months before `month` (YYYY-MM). */
function monthsBack(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 - n, 1));
  return d.toISOString().slice(0, 7);
}
const monthName = (month: string, style: 'short' | 'long' = 'short') =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', {
    month: style,
    ...(style === 'long' ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  });
/** ₦61.0m, for a bar's tag; the exact amounts are in the tables. */
const short = (v: string) => {
  const d = dec(v);
  return d.abs().gte(1_000_000)
    ? `₦${d.div(1_000_000).toFixed(1)}m`
    : d.abs().gte(1_000)
      ? `₦${d.div(1_000).toFixed(0)}k`
      : naira(v);
};

const EXPENSE_TONE: Record<string, 'neutral' | 'good' | 'warn' | 'bad' | 'info'> = {
  SUBMITTED: 'info',
  QUERIED: 'warn',
  CONFIRMED: 'warn',
  PENDING_APPROVAL: 'warn',
  APPROVED: 'good',
  REJECTED: 'bad',
};

/**
 * Finance at a glance (templates/finance.html), for the Admin and the Operations Manager: revenue over six months,
 * the month's expenses, each unit's result, what changed lately, cash (Admin only, D20), the expense reports, what
 * is owed to vendors and the piggery record.
 */
export function FinanceOverviewPage() {
  const admin = useIsAdmin();
  const [month, setMonth] = useUrlState('month', currentMonth());
  const { from, to } = monthRange(month);
  const pnl = useGet<{ units: UnitPnlRow[] }>('/finance/pnl/units', { month });
  return (
    <section>
      <PageHeader
        title="Finance"
        description={`Revenue, expenses, unit results, receivables and payables · ${monthName(month, 'long')}`}
        actions={
          <>
            <MonthField value={month} onChange={setMonth} />
            <Button variant="outline" asChild>
              <Link to="/finance/expenses/new">
                <Plus aria-hidden /> Record expense
              </Link>
            </Button>
            {admin && (
              <Button asChild>
                <Link to="/finance/months">
                  <FileText aria-hidden /> Month-end pack
                </Link>
              </Button>
            )}
          </>
        }
      />
      <ErrorNote error={pnl.error} />
      <div className="grid items-start gap-4 lg:grid-cols-12">
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-8">
          <RevenueMonths month={month} units={pnl.data?.units} />
          <UnitResults units={pnl.data?.units} loading={pnl.isPending} />
          <ExpenseReports from={from} to={to} />
        </div>
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-4">
          <ExpensesThisMonth month={month} from={from} to={to} units={pnl.data?.units} />
          <RecentUpdates />
          {admin && <CashCard month={month} />}
          <PayablesDue />
          <PiggeryCard month={month} />
        </div>
      </div>
    </section>
  );
}

function RevenueMonths({ month, units }: { month: string; units: UnitPnlRow[] | undefined }) {
  const months = Array.from({ length: 6 }, (_, i) => monthsBack(month, 5 - i));
  const qs = [
    useGet<RevenueView>('/finance/revenue', { month: months[0] }),
    useGet<RevenueView>('/finance/revenue', { month: months[1] }),
    useGet<RevenueView>('/finance/revenue', { month: months[2] }),
    useGet<RevenueView>('/finance/revenue', { month: months[3] }),
    useGet<RevenueView>('/finance/revenue', { month: months[4] }),
    useGet<RevenueView>('/finance/revenue', { month: months[5] }),
  ];
  const totals = qs.map((q) => q.data?.grid.grandTotal);
  const now = totals[5];
  const before = totals[4];
  const change =
    now && before && dec(before).gt(0)
      ? dec(now).minus(before).div(before).times(100).toDecimalPlaces(1)
      : null;
  const top = totals.reduce((m, t) => (t && dec(t).gt(m) ? dec(t) : m), dec(0));
  return (
    <section className="leaf-card p-[18px] lg:col-span-8" aria-labelledby="fin-revenue">
      <div className="card-head">
        <div>
          <h2 id="fin-revenue" className="card-title">
            Total revenue
          </h2>
          <p className="card-sub">External sales from all units · internal transfers excluded</p>
        </div>
        <Button
          size="sm"
          disabled={!units}
          onClick={() =>
            saveCsv(
              `unit-results-${month}.csv`,
              ['Unit', 'Revenue', 'Cost of sales', 'Expenses', 'Payroll', 'Result'],
              (units ?? []).map((u) => [
                u.name,
                u.revenue,
                u.costOfSales,
                u.expensesTotal,
                u.payrollCost,
                u.operatingResult,
              ]),
            )
          }
        >
          <Download aria-hidden /> Export
        </Button>
      </div>
      <p className="mb-4 flex flex-wrap items-baseline gap-3">
        <span className="text-[40px] font-medium leading-none tracking-tight tabular-nums">
          {now ? naira(now) : '…'}
        </span>
        {change && (
          <span
            className={cn(
              'inline-flex items-center gap-1 text-[12.5px] font-medium',
              change.isNegative() ? 'text-bad-fg' : 'text-brand-text',
            )}
          >
            {change.isNegative() ? (
              <TrendingDown className="size-3.5" aria-hidden />
            ) : (
              <TrendingUp className="size-3.5" aria-hidden />
            )}
            {change.isNegative() ? '▼' : '▲'} {change.abs().toFixed(1)}% vs{' '}
            {monthName(months[4]!, 'long').split(' ')[0]}
          </span>
        )}
      </p>
      <div className="bars" aria-label="Revenue by month">
        {months.map((m, i) => {
          const t = totals[i];
          const h = t && top.gt(0) ? dec(t).div(top).times(100).toNumber() : 0;
          return (
            <div key={m} className="bar-col">
              <div className="bar-track">
                <div
                  className={i === 5 ? 'bar hi' : 'bar'}
                  style={{ height: `${Math.max(2, h)}%` }}
                >
                  {t && dec(t).gt(0) && <span className="bar-tag">{short(t)}</span>}
                </div>
              </div>
              <span className="bar-label">{monthName(m)}</span>
              <span className="sr-only">: {t ? naira(t) : 'loading'}</span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ExpensesThisMonth({
  month,
  from,
  to,
  units,
}: {
  month: string;
  from: string;
  to: string;
  units: UnitPnlRow[] | undefined;
}) {
  // Approved expenses are what the unit P&L counts; waiting ones have an amount but no final decision yet.
  const waitingConfirmed = useGet<Page<ExpenseRow>>('/expenses', {
    status: 'CONFIRMED',
    from,
    to,
    pageSize: 200,
  });
  const waitingApproval = useGet<Page<ExpenseRow>>('/expenses', {
    status: 'PENDING_APPROVAL',
    from,
    to,
    pageSize: 200,
  });
  const approved = (units ?? []).reduce((s, u) => s.plus(u.expensesTotal), dec(0));
  const waiting = [...(waitingConfirmed.data?.items ?? []), ...(waitingApproval.data?.items ?? [])]
    .filter((e) => e.amount)
    .reduce((s, e) => s.plus(e.amount!), dec(0));
  const all = approved.plus(waiting);
  const share = (v: ReturnType<typeof dec>) =>
    all.gt(0) ? v.div(all).times(100).toDecimalPlaces(0).toNumber() : 0;
  const byCategory = new Map<string, ReturnType<typeof dec>>();
  for (const u of units ?? [])
    for (const e of u.expenses)
      byCategory.set(e.category, (byCategory.get(e.category) ?? dec(0)).plus(e.amount));
  const cats = [...byCategory].sort((a, b) => b[1].comparedTo(a[1])).slice(0, 5);
  return (
    <section className="leaf-card p-[18px] lg:col-span-4" aria-labelledby="fin-expenses">
      <h2 id="fin-expenses" className="card-title">
        Expenses {month === currentMonth() ? 'this month' : `in ${monthName(month, 'long')}`}
      </h2>
      <p className="card-sub mb-3">All units</p>
      <p className="text-[12.5px] text-ink-3">Approved and waiting</p>
      <p className="mb-3 text-[30px] font-medium tracking-tight tabular-nums">
        {units ? naira(all.toFixed(2)) : '…'}
      </p>
      <div className="grid gap-3 text-[12.5px]">
        <div>
          <p className="mb-1 flex justify-between">
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="size-3.5" aria-hidden /> Approved
            </span>
            <span className="tabular-nums">
              {naira(approved.toFixed(2))} · {share(approved)}%
            </span>
          </p>
          <span className="progress block" aria-hidden>
            <span style={{ width: `${share(approved)}%` }} />
          </span>
        </div>
        <div>
          <p className="mb-1 flex justify-between">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="size-3.5" aria-hidden /> Waiting for confirmation or approval
            </span>
            <span className="tabular-nums">{share(waiting)}%</span>
          </p>
          <span className="progress block" aria-hidden>
            <span className="bg-yellow" style={{ width: `${share(waiting)}%` }} />
          </span>
        </div>
      </div>
      {cats.length > 0 && (
        <dl className="kv mt-4 border-t border-line pt-3">
          {cats.map(([name, v]) => (
            <div key={name} className="contents">
              <dt>{name}</dt>
              <dd className="tabular-nums">{naira(v.toFixed(2))}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function UnitResults({ units, loading }: { units: UnitPnlRow[] | undefined; loading: boolean }) {
  return (
    <section className="leaf-card overflow-hidden p-0 lg:col-span-8" aria-labelledby="fin-units">
      <div className="card-head px-[18px] pt-[18px]">
        <div>
          <h2 id="fin-units" className="card-title">
            Unit results
          </h2>
          <p className="card-sub">Month to date · unit P&amp;L summary</p>
        </div>
        <Button variant="outline" size="sm" asChild>
          <Link to="/finance/pnl">
            Full P&amp;L <ArrowUpRight aria-hidden />
          </Link>
        </Button>
      </div>
      {loading && <Loading />}
      {units && (
        <Table className="rounded-none border-0 shadow-none">
          <thead>
            <tr>
              <Th>Unit</Th>
              <Th className="text-right">Revenue</Th>
              <Th className="text-right">Cost of sales</Th>
              <Th className="text-right">Expenses</Th>
              <Th className="text-right">Result</Th>
              <Th>Margin</Th>
            </tr>
          </thead>
          <tbody>
            {units.map((u) => {
              const r = dec(u.operatingResult);
              const margin = dec(u.revenue).gt(0)
                ? r.div(u.revenue).times(100).toDecimalPlaces(1)
                : null;
              const w = margin ? Math.min(100, Math.max(2, margin.abs().times(4).toNumber())) : 0;
              return (
                <tr key={u.unitId}>
                  <Td className="font-medium">{u.name}</Td>
                  <Td className="text-right tabular-nums">{naira(u.revenue)}</Td>
                  <Td className="text-right tabular-nums">{naira(u.costOfSales)}</Td>
                  <Td className="text-right tabular-nums">
                    {naira(dec(u.expensesTotal).plus(u.payrollCost).toFixed(2))}
                  </Td>
                  <Td
                    className={cn(
                      'whitespace-nowrap text-right tabular-nums',
                      r.isNegative() ? 'text-bad-fg' : 'text-brand-text',
                    )}
                  >
                    {r.isNegative() ? '▼' : '▲'} {naira(u.operatingResult)}
                  </Td>
                  <Td>
                    {margin ? (
                      <span className="flex items-center gap-2">
                        <span className="progress block w-20" aria-hidden>
                          <span
                            className={margin.isNegative() ? 'bg-danger' : undefined}
                            style={{ width: `${w}%` }}
                          />
                        </span>
                        <span className="text-xs tabular-nums text-ink-3">
                          {margin.toFixed(1)}%
                        </span>
                      </span>
                    ) : (
                      '—'
                    )}
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
      <p className="px-[18px] py-3 text-[11.5px] text-ink-3">
        Expenses include payroll charged to the unit. Internal transfers are at cost and are not
        revenue.
      </p>
    </section>
  );
}

function RecentUpdates() {
  const q = useGet<Page<Notice>>('/notifications', { page: 1, pageSize: 4 });
  const items = q.data?.items ?? [];
  return (
    <section className="leaf-card min-w-0 p-[18px]" aria-labelledby="fin-updates">
      <div className="card-head">
        <div>
          <h2 id="fin-updates" className="card-title">
            Recent updates
          </h2>
          <p className="card-sub">Your latest notices</p>
        </div>
        <Link to="/notifications" className="text-[12.5px] font-medium hover:underline">
          All
        </Link>
      </div>
      {q.data && items.length === 0 && <p className="text-[13px] text-ink-3">Nothing new.</p>}
      <ul className="grid">
        {items.map((n) => (
          <li key={n.id} className="list-row py-2.5">
            <span
              className={cn(
                'list-ico',
                n.severity === 'CRITICAL' ? 'bad' : n.severity === 'WARNING' ? 'warn' : 'brand',
              )}
            >
              <Bell className="size-4" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              {n.link ? (
                <Link to={n.link} className="block text-[13px] font-medium hover:underline">
                  {n.title}
                </Link>
              ) : (
                <span className="block text-[13px] font-medium">{n.title}</span>
              )}
              <span className="line-clamp-2 block break-words text-[11.5px] text-ink-3">
                {n.body} · {dateTime(n.createdAt)}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CashCard({ month }: { month: string }) {
  const q = useGet<CashView>('/finance/cash-position', { month });
  const v = q.data;
  return (
    <section className="leaf-card p-[18px]" aria-labelledby="fin-cash">
      <div className="card-head">
        <div>
          <h2 id="fin-cash" className="card-title">
            Cash position
          </h2>
          <p className="card-sub">Admin only · money in and out this month</p>
        </div>
        <Link to="/finance/cash" className="text-[12.5px] font-medium hover:underline">
          Open
        </Link>
      </div>
      <ErrorNote error={q.error} />
      {v && (
        <>
          <p
            className={cn(
              'text-[30px] font-medium tracking-tight tabular-nums',
              dec(v.net).isNegative() && 'text-bad-fg',
            )}
          >
            {naira(v.net)}
          </p>
          <dl className="kv mt-2">
            <dt>Collected</dt>
            <dd className="tabular-nums">{naira(v.cashIn.collected)}</dd>
            <dt>Paid out</dt>
            <dd className="tabular-nums">{naira(v.cashOut.total)}</dd>
          </dl>
        </>
      )}
    </section>
  );
}

const REPORT_FILTERS = [
  ['', 'All'],
  ['SUBMITTED', 'Needs amount'],
  ['PENDING_APPROVAL', 'Waiting for approval'],
] as const;

function ExpenseReports({ from, to }: { from: string; to: string }) {
  const [status, setStatus] = useUrlState('expenses', '');
  const q = useGet<Page<ExpenseRow>>('/expenses', {
    status: status || undefined,
    from,
    to,
    pageSize: 6,
  });
  return (
    <section className="leaf-card overflow-hidden p-0 lg:col-span-8" aria-labelledby="fin-reports">
      <div className="card-head px-[18px] pt-[18px]">
        <div>
          <h2 id="fin-reports" className="card-title">
            Expense reports
          </h2>
          <p className="card-sub">
            Staff submit photos; Admin or Operations manager enter the amount
          </p>
        </div>
        <div role="group" aria-label="Show expense reports" className="seg">
          {REPORT_FILTERS.map(([v, name]) => (
            <button key={v} type="button" aria-pressed={status === v} onClick={() => setStatus(v)}>
              {name}
            </button>
          ))}
        </div>
      </div>
      <ErrorNote error={q.error} />
      {q.data && q.data.items.length === 0 && (
        <p className="px-[18px] pb-4 text-[13px] text-ink-3">No expense reports here this month.</p>
      )}
      {q.data && q.data.items.length > 0 && (
        <Table className="rounded-none border-0 shadow-none">
          <thead>
            <tr>
              <Th>Report</Th>
              <Th>Unit</Th>
              <Th className="text-right">Amount</Th>
              <Th>Status</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {q.data.items.map((e) => (
              <tr key={e.id}>
                <Td>
                  <span className="block font-medium">{e.description}</span>
                  <span className="block text-xs text-ink-3">
                    {e.number}
                    {e.receiptFileIds.length > 0
                      ? ` · ${e.receiptFileIds.length} ${e.receiptFileIds.length === 1 ? 'photo' : 'photos'}`
                      : ''}
                  </span>
                </Td>
                <Td>{e.unitName}</Td>
                <Td className="text-right tabular-nums">{e.amount ? naira(e.amount) : '—'}</Td>
                <Td>
                  <Badge tone={EXPENSE_TONE[e.status] ?? 'neutral'}>
                    {e.status === 'SUBMITTED' ? 'Waiting for an amount' : label(e.status)}
                  </Badge>
                </Td>
                <Td className="text-right">
                  <Button
                    size="sm"
                    variant={
                      ['SUBMITTED', 'PENDING_APPROVAL'].includes(e.status) ? 'default' : 'outline'
                    }
                    asChild
                  >
                    <Link to={`/finance/expenses/${e.id}`}>
                      {e.status === 'SUBMITTED'
                        ? 'Enter amount'
                        : e.status === 'PENDING_APPROVAL'
                          ? 'Decide'
                          : 'View'}
                    </Link>
                  </Button>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <div className="px-[18px] py-3">
        <Link to="/finance/expenses" className="text-[12.5px] font-medium hover:underline">
          All expenses
        </Link>
      </div>
    </section>
  );
}

function PayablesDue() {
  const q = useGet<Page<InvoiceRow>>('/vendor-invoices', { openOnly: 'true', pageSize: 3 });
  return (
    <section className="leaf-card p-[18px]" aria-labelledby="fin-payables">
      <div className="card-head">
        <div>
          <h2 id="fin-payables" className="card-title">
            Payables due
          </h2>
          <p className="card-sub">Vendor invoices</p>
        </div>
        <Link to="/purchasing/payables" aria-label="Open who we owe" className="text-ink-2">
          <ArrowUpRight className="size-4" aria-hidden />
        </Link>
      </div>
      <ErrorNote error={q.error} />
      {q.data && q.data.items.length === 0 && (
        <p className="text-[13px] text-ink-3">Nothing owed to vendors.</p>
      )}
      <ul className="grid">
        {q.data?.items.map((i) => (
          <li key={i.id} className="list-row py-2.5">
            <span className="min-w-0 flex-1">
              <Link
                to={`/purchasing/invoices/${i.id}`}
                className="block text-[13px] font-medium hover:underline"
              >
                {i.vendor.name}
              </Link>
              <span
                className={cn(
                  'block text-[11.5px]',
                  i.daysPastDue > 0 ? 'text-bad-fg' : 'text-ink-3',
                )}
              >
                {i.daysPastDue > 0
                  ? `Overdue ${i.daysPastDue} ${i.daysPastDue === 1 ? 'day' : 'days'}`
                  : `Due ${date(i.dueDate)}`}
              </span>
            </span>
            <span className="text-[13px] font-semibold tabular-nums">{naira(i.balance)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function PiggeryCard({ month }: { month: string }) {
  const q = useGet<PiggerySummary>('/piggery/summary', { month });
  if (q.error) return null;
  const p = q.data;
  return (
    <section className="leaf-card p-[18px]" aria-labelledby="fin-piggery">
      <div className="card-head">
        <div>
          <h2 id="fin-piggery" className="card-title">
            Piggery record
          </h2>
          <p className="card-sub">Basic money record (full module in version 2)</p>
        </div>
        <Link to="/finance/piggery" className="list-ico brand" aria-label="Open the piggery record">
          <PiggyBank className="size-4" aria-hidden />
        </Link>
      </div>
      {p && (
        <dl className="kv">
          <dt>Pig sales</dt>
          <dd className="tabular-nums">{naira(p.sales.amount)}</dd>
          <dt>Expenses</dt>
          <dd className="tabular-nums">{naira(p.pnl.expensesTotal)}</dd>
          <dt>Payroll allocation</dt>
          <dd className="tabular-nums">{naira(p.pnl.payrollCost)}</dd>
          <dt>Result</dt>
          <dd className="tabular-nums">{naira(p.pnl.operatingResult)}</dd>
          <dt>Headcount</dt>
          <dd>{p.headcount ? p.headcount.count : '—'}</dd>
        </dl>
      )}
    </section>
  );
}
