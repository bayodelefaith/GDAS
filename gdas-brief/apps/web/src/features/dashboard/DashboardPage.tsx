import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Badge } from '@/components/ui/form';
import { Card, CardContent } from '@/components/ui/card';
import { useAuth } from '@/lib/auth';
import { date, dateTime, label, naira } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { useAction, useGet } from '@/lib/query';
import { cn } from '@/lib/utils';

interface SalesSection {
  sales: number;
  revenue: string;
  discounts: string;
  returns: string;
  netRevenue: string;
  byMethod: Record<string, string>;
  previousNetRevenue: string;
  changePct: string | number | null;
  /** Managers only: the server leaves these out for everyone else. */
  grossProfit?: string;
  marginPct?: string | null;
}
interface AdvisorySection {
  followUpsDueThisWeek: number;
  followUpsOverdue: number;
  /** Managers only. */
  consultations?: number;
  prescriptions?: number;
  conversionPct?: string | null;
  topProblems?: { problem: string; host: string; consultations: number; trend: string }[];
  protocolsOverdueReview?: number;
  openFlags?: number;
  /** Advisors at a store only. */
  recentPrescriptions?: {
    id: string;
    number: string | null;
    issuedOn: string;
    customerName: string | null;
  }[];
}
interface FarmSection {
  activeCycles: number;
  tasksDueToday: number;
  tasksOverdue: number;
  treatmentsPlannedThisWeek: number;
  equipmentDueForService: number;
  harvestedKg: string;
  toShareOutKg: string;
  requisitionsOpen: number;
  expenseReportsToConfirm?: number;
  expenseReportsQueried?: number;
}
interface SupplySection {
  ordersOrdered: number;
  ordersSourced: number;
  ordersOut: number;
  deliveriesDueTodayOrTomorrow: number;
  notSourcedForTomorrow: number;
  availableFromFarmsKg: string;
  suppliedKg: string;
  wasteKg: string;
  wastePct: string | null;
  /** Admin and Operations Manager only. */
  collectionsMissingPrice?: number;
  tripsMissingCost?: number;
  deliveredNotInvoiced?: number;
}
interface FinanceSection {
  revenueByUnit: { unitId: string; name: string; revenue: string }[];
  unitResults: { unitId: string; name: string; result: string }[];
  expensesAwaitingConfirmation: number;
  expensesAwaitingApproval: number;
  /** The Admin only. */
  company?: { revenue: string; result: string; transfersBalanced: boolean };
}
interface PayrollSection {
  runsInProgress: { draft: number; inReview: number; approved: number; partlyPaid: number };
  nextPayDates: {
    id: string;
    number: string;
    frequency: string;
    payDate: string;
    status: string;
  }[];
  costThisMonth: string;
  advancesOutstanding: string;
  advancesRunning: number;
  weeklyAttendanceMissing: number;
}
interface Sections {
  finance?: FinanceSection;
  payroll?: PayrollSection;
  farm?: FarmSection;
  supply?: SupplySection;
  advisory?: AdvisorySection;
  sales?: SalesSection;
  byStore?: {
    label: string;
    sales?: number;
    netRevenue?: string;
    revenue?: string;
    amount?: string;
  }[];
  receivables?: {
    total: string;
    notYetDue: string;
    overdue: string;
    overdueCustomers: number;
    pausedCustomers: number;
    nearLimit: { id: string; name: string; usedPct: number }[];
  };
  shifts?: { open: number; waitingForApproval: number };
  reminders?: { waiting: number };
  messages?: { failedLast24h: number };
  myShift?: { id: string; status: string; openedAt: string; expectedCashNow: string } | null;
  heldCarts?: number;
  overdueCredit?: {
    customerName: string;
    amountDue: string;
    dueDate: string;
    daysOverdue: number;
  }[];
}
interface Dashboard {
  role: string;
  title: string;
  placeholder: boolean;
  tiles: { key: string; label: string; value: number; link: string }[];
  attention?: { key: string; label: string; count: number; link: string; severity: string }[];
  sections?: Sections;
  preference?: { hidden: string[]; order: string[] };
  range?: { from: string; to: string };
  updatedAt?: string;
}

const PERIODS = [
  ['today', 'Today'],
  ['week', 'This week'],
  ['month', 'This month'],
] as const;

const severityTone = (s: string) => (s === 'critical' ? 'bad' : s === 'warning' ? 'warn' : 'info');
const SEVERITY_WORD: Record<string, string> = {
  critical: 'Urgent',
  warning: 'Check',
  info: 'Note',
};

function Stat({ term, value, hint }: { term: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-muted-foreground">{term}</dt>
      <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
      {hint && <dd className="text-xs text-muted-foreground">{hint}</dd>}
    </div>
  );
}

/** "Up 12% on the last period" in words, never colour alone. */
function change(pct: string | number | null | undefined): string | null {
  if (pct === null || pct === undefined || pct === '') return null;
  const n = Number(pct);
  if (Number.isNaN(n)) return null;
  if (n === 0) return 'Same as the last period';
  return `${n > 0 ? 'Up' : 'Down'} ${Math.abs(n)}% on the last period`;
}

const DEFAULT_ORDER = [
  'sales',
  'byStore',
  'receivables',
  'finance',
  'payroll',
  'farm',
  'supply',
  'advisory',
  'myShift',
  'overdueCredit',
] as const;
const SECTION_LABEL: Record<string, string> = {
  sales: 'Sales',
  byStore: 'By store',
  receivables: 'Receivables',
  finance: 'Money',
  payroll: 'Payroll',
  farm: 'Farms',
  supply: 'Supply',
  advisory: 'Advisory',
  myShift: 'Tills',
  overdueCredit: 'Overdue customers',
};

/** Hide cards you do not need and move the rest (docs/modules/dashboards-reports section 1). Saved for you on the server. */
function Customise({
  available,
  hidden,
  order,
  onClose,
}: {
  available: string[];
  hidden: string[];
  order: string[];
  onClose: () => void;
}) {
  const start = [
    ...order.filter((k) => available.includes(k)),
    ...DEFAULT_ORDER.filter((k) => available.includes(k) && !order.includes(k)),
  ];
  const [seq, setSeq] = useState<string[]>(start);
  const [off, setOff] = useState<string[]>(hidden.filter((k) => available.includes(k)));
  const save = useAction(
    () => ({ path: '/dashboards/preferences', method: 'PUT', body: { hidden: off, order: seq } }),
    {
      invalidate: ['/dashboards'],
      onSuccess: onClose,
    },
  );
  const move = (i: number, d: -1 | 1) => {
    const next = [...seq];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j] as string, next[i] as string];
    setSeq(next);
  };
  return (
    <Card>
      <CardContent className="grid gap-3 p-5">
        <h2 className="font-semibold">Choose what you see</h2>
        <ul className="grid gap-1">
          {seq.map((k, i) => (
            <li key={k} className="flex items-center justify-between gap-2 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={!off.includes(k)}
                  onChange={(e) =>
                    setOff(e.target.checked ? off.filter((x) => x !== k) : [...off, k])
                  }
                />
                {SECTION_LABEL[k] ?? k}
              </label>
              <span className="flex gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Move ${SECTION_LABEL[k] ?? k} up`}
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                >
                  Up
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Move ${SECTION_LABEL[k] ?? k} down`}
                  disabled={i === seq.length - 1}
                  onClick={() => move(i, 1)}
                >
                  Down
                </Button>
              </span>
            </li>
          ))}
        </ul>
        <ErrorNote error={save.error} />
        <div className="flex gap-2">
          <Button disabled={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

/** One dashboard per role (decision D25): attention items first, then the cards that role is allowed to see. */
export function DashboardPage() {
  const { me } = useAuth();
  const [period, setPeriod] = useState<'today' | 'week' | 'month'>('today');
  const { data, isPending, error } = useGet<Dashboard>('/dashboards/me', { period });
  const s = data?.sections;
  const [customising, setCustomising] = useState(false);
  const pref = data?.preference ?? { hidden: [], order: [] };
  const sequence = [...pref.order, ...DEFAULT_ORDER.filter((k) => !pref.order.includes(k))];
  const pos = (k: string) => sequence.indexOf(k) + 1;
  const vis = (k: string) => !pref.hidden.includes(k);
  const available = DEFAULT_ORDER.filter((k) =>
    k === 'myShift'
      ? Boolean(s && (s.shifts || s.myShift !== undefined || s.heldCarts !== undefined))
      : Boolean(s?.[k as keyof Sections]),
  );
  return (
    <section className="mx-auto max-w-5xl">
      <PageHeader
        title={data?.title ?? 'Dashboard'}
        description={me ? `Welcome, ${me.name.split(' ')[0]}.` : undefined}
        actions={
          s?.sales && (
            <div role="group" aria-label="Period" className="flex rounded-md border">
              {PERIODS.map(([k, name]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={period === k}
                  onClick={() => setPeriod(k)}
                  className={cn(
                    'min-h-9 px-3 text-sm first:rounded-l-md last:rounded-r-md',
                    period === k ? 'bg-primary text-primary-foreground' : 'hover:bg-accent',
                  )}
                >
                  {name}
                </button>
              ))}
            </div>
          )
        }
      />
      {isPending && <Loading />}
      <ErrorNote error={error} />
      {data && available.length > 1 && !customising && (
        <div className="mb-3 flex justify-end">
          <Button variant="ghost" size="sm" onClick={() => setCustomising(true)}>
            Customise
          </Button>
        </div>
      )}
      {data && customising && (
        <div className="mb-4">
          <Customise
            available={[...available]}
            hidden={pref.hidden}
            order={pref.order}
            onClose={() => setCustomising(false)}
          />
        </div>
      )}
      {data && (
        <div className="grid gap-6">
          {data.attention && data.attention.length > 0 && (
            <section aria-label="Needs your attention" className="grid gap-2">
              <h2 className="font-semibold">Needs your attention</h2>
              <ul className="grid gap-2">
                {data.attention.map((a) => (
                  <li key={a.key}>
                    <Link
                      to={a.link}
                      className="flex items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3 hover:bg-accent/40"
                    >
                      <span className="flex items-center gap-2">
                        <Badge tone={severityTone(a.severity)}>
                          {SEVERITY_WORD[a.severity] ?? 'Note'}
                        </Badge>
                        {a.label}
                      </span>
                      <span className="text-lg font-semibold tabular-nums">{a.count}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {s?.sales && vis('sales') && (
            <Card style={{ order: pos('sales') }}>
              <CardContent className="grid gap-4 p-5">
                <h2 className="font-semibold">
                  Sales
                  {data.range
                    ? ` · ${date(data.range.from)}${data.range.from === data.range.to ? '' : ` to ${date(data.range.to)}`}`
                    : ''}
                </h2>
                <dl className="grid gap-4 sm:grid-cols-3">
                  <Stat term="Sales made" value={s.sales.sales} />
                  <Stat
                    term="Money in (after returns)"
                    value={naira(s.sales.netRevenue)}
                    hint={change(s.sales.changePct)}
                  />
                  <Stat term="Returns" value={naira(s.sales.returns)} />
                  {s.sales.grossProfit !== undefined && (
                    <Stat
                      term="Gross profit"
                      value={naira(s.sales.grossProfit)}
                      hint={s.sales.marginPct ? `${s.sales.marginPct}% margin` : undefined}
                    />
                  )}
                  <Stat term="Discounts given" value={naira(s.sales.discounts)} />
                </dl>
                <ul
                  className="flex flex-wrap gap-x-6 gap-y-1 border-t pt-3 text-sm"
                  aria-label="By payment method"
                >
                  {Object.entries(s.sales.byMethod).map(([m, amt]) => (
                    <li key={m}>
                      {label(m)}: <span className="font-medium">{naira(amt)}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          {s?.byStore && s.byStore.length > 0 && vis('byStore') && (
            <Card style={{ order: pos('byStore') }}>
              <CardContent className="grid gap-2 p-5">
                <h2 className="font-semibold">By store</h2>
                <ul className="grid gap-1 text-sm">
                  {s.byStore.map((r) => (
                    <li key={r.label} className="flex justify-between">
                      <span>{r.label}</span>
                      <span className="font-medium">
                        {naira(r.netRevenue ?? r.revenue ?? r.amount)}
                      </span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          {s?.receivables && vis('receivables') && (
            <Card style={{ order: pos('receivables') }}>
              <CardContent className="grid gap-4 p-5">
                <div className="flex items-baseline justify-between">
                  <h2 className="font-semibold">Money owed to us</h2>
                  <Link
                    to="/customers/receivables"
                    className="text-sm underline-offset-4 hover:underline"
                  >
                    See who owes
                  </Link>
                </div>
                <dl className="grid gap-4 sm:grid-cols-3">
                  <Stat term="Total owed" value={naira(s.receivables.total)} />
                  <Stat
                    term="Overdue"
                    value={naira(s.receivables.overdue)}
                    hint={`${s.receivables.overdueCustomers} customers`}
                  />
                  <Stat
                    term="Credit paused"
                    value={s.receivables.pausedCustomers}
                    hint="customers"
                  />
                </dl>
                {s.receivables.nearLimit.length > 0 && (
                  <p className="text-sm text-muted-foreground">
                    Close to their credit limit:{' '}
                    {s.receivables.nearLimit.map((c) => `${c.name} (${c.usedPct}%)`).join(', ')}
                  </p>
                )}
              </CardContent>
            </Card>
          )}

          {s?.farm && vis('farm') && (
            <Card style={{ order: pos('farm') }}>
              <CardContent className="grid gap-3 p-5">
                <div className="flex items-baseline justify-between">
                  <h2 className="font-semibold">Farms</h2>
                  <Link to="/farms" className="text-sm underline-offset-4 hover:underline">
                    Open farms
                  </Link>
                </div>
                <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <Stat term="Crop cycles going" value={s.farm.activeCycles} />
                  <Stat term="Tasks due today" value={s.farm.tasksDueToday} />
                  <Stat term="Tasks that are late" value={s.farm.tasksOverdue} />
                  <Stat
                    term="Treatments planned this week"
                    value={s.farm.treatmentsPlannedThisWeek}
                  />
                  <Stat term="Harvested (kg)" value={s.farm.harvestedKg} />
                  <Stat term="Not yet shared out (kg)" value={s.farm.toShareOutKg} />
                  <Stat term="Equipment due for service" value={s.farm.equipmentDueForService} />
                  <Stat term="Requisitions in progress" value={s.farm.requisitionsOpen} />
                </dl>
              </CardContent>
            </Card>
          )}

          {s?.supply && vis('supply') && (
            <Card style={{ order: pos('supply') }}>
              <CardContent className="grid gap-3 p-5">
                <div className="flex items-baseline justify-between">
                  <h2 className="font-semibold">Supply</h2>
                  <Link to="/supply" className="text-sm underline-offset-4 hover:underline">
                    Open supply
                  </Link>
                </div>
                <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <Stat term="Waiting to be sourced" value={s.supply.ordersOrdered} />
                  <Stat term="Sourced, ready to go" value={s.supply.ordersSourced} />
                  <Stat term="Out for delivery" value={s.supply.ordersOut} />
                  <Stat
                    term="Due today or tomorrow"
                    value={s.supply.deliveriesDueTodayOrTomorrow}
                  />
                  <Stat term="Supplied (kg)" value={s.supply.suppliedKg} />
                  <Stat
                    term="Waste (kg)"
                    value={s.supply.wasteKg}
                    hint={
                      s.supply.wastePct ? `${s.supply.wastePct}% of what was collected` : undefined
                    }
                  />
                  <Stat
                    term="Available from our farms (kg)"
                    value={s.supply.availableFromFarmsKg}
                  />
                  {s.supply.deliveredNotInvoiced !== undefined && (
                    <Stat term="Delivered, not invoiced" value={s.supply.deliveredNotInvoiced} />
                  )}
                </dl>
              </CardContent>
            </Card>
          )}

          {s?.advisory && vis('advisory') && (
            <Card style={{ order: pos('advisory') }}>
              <CardContent className="grid gap-3 p-5">
                <div className="flex items-baseline justify-between">
                  <h2 className="font-semibold">Advisory</h2>
                  <Link to="/advisory" className="text-sm underline-offset-4 hover:underline">
                    Open advisory
                  </Link>
                </div>
                {s.advisory.consultations !== undefined && (
                  <dl className="grid gap-4 sm:grid-cols-3">
                    <Stat term="Consultations" value={s.advisory.consultations} />
                    <Stat term="Prescriptions" value={s.advisory.prescriptions ?? 0} />
                    <Stat
                      term="Led to a sale"
                      value={
                        s.advisory.conversionPct === null || s.advisory.conversionPct === undefined
                          ? '—'
                          : `${s.advisory.conversionPct}%`
                      }
                    />
                  </dl>
                )}
                <p className="text-sm">
                  <Link to="/advisory/follow-ups" className="underline underline-offset-4">
                    {s.advisory.followUpsDueThisWeek} follow-up
                    {s.advisory.followUpsDueThisWeek === 1 ? '' : 's'} due this week
                  </Link>
                  {s.advisory.followUpsOverdue > 0 &&
                    `, ${s.advisory.followUpsOverdue} already late`}
                </p>
                {s.advisory.topProblems && s.advisory.topProblems.length > 0 && (
                  <ul className="grid gap-1 text-sm" aria-label="Most common problems">
                    {s.advisory.topProblems.map((p) => (
                      <li key={`${p.problem}-${p.host}`} className="flex justify-between gap-2">
                        <span>
                          {p.problem}
                          <span className="text-muted-foreground"> · {p.host}</span>
                        </span>
                        <span>
                          {p.consultations}{' '}
                          <span className="text-muted-foreground">
                            (
                            {p.trend === 'Up'
                              ? 'rising'
                              : p.trend === 'Down'
                                ? 'falling'
                                : 'steady'}
                            )
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {s.advisory.recentPrescriptions && s.advisory.recentPrescriptions.length > 0 && (
                  <ul className="grid gap-1 text-sm" aria-label="Prescriptions you issued">
                    {s.advisory.recentPrescriptions.map((r) => (
                      <li key={r.id}>
                        <Link
                          to={`/advisory/prescriptions/${r.id}`}
                          className="underline underline-offset-4"
                        >
                          {r.number}
                        </Link>
                        <span className="text-muted-foreground">
                          {' '}
                          · {r.customerName ?? 'no customer'}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          )}

          {s?.finance && vis('finance') && (
            <Card style={{ order: pos('finance') }}>
              <CardContent className="grid gap-4 p-5">
                <h2 className="font-semibold">
                  <Link to="/finance" className="underline-offset-4 hover:underline">
                    Money
                  </Link>
                  {data.range
                    ? ` · ${date(data.range.from)}${data.range.from === data.range.to ? '' : ` to ${date(data.range.to)}`}`
                    : ''}
                </h2>
                {s.finance.company && (
                  <dl className="grid gap-4 sm:grid-cols-3">
                    <Stat term="Revenue (all units)" value={naira(s.finance.company.revenue)} />
                    <Stat term="Result (all units)" value={naira(s.finance.company.result)} />
                    <Stat
                      term="Checks"
                      value={s.finance.company.transfersBalanced ? 'Balanced' : 'Does not balance'}
                      hint="Stock moved between our own units adds up"
                    />
                  </dl>
                )}
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <h3 className="mb-1 text-sm font-medium">Revenue by unit</h3>
                    <ul className="grid gap-1 text-sm">
                      {s.finance.revenueByUnit.map((u) => (
                        <li key={u.unitId} className="flex justify-between gap-2">
                          <span>{u.name}</span>
                          <span className="tabular-nums">{naira(u.revenue)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h3 className="mb-1 text-sm font-medium">Result by unit, best first</h3>
                    <ul className="grid gap-1 text-sm">
                      {s.finance.unitResults.map((u) => (
                        <li key={u.unitId} className="flex justify-between gap-2">
                          <span>{u.name}</span>
                          <span className="tabular-nums">{naira(u.result)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {s?.payroll && vis('payroll') && (
            <Card style={{ order: pos('payroll') }}>
              <CardContent className="grid gap-4 p-5">
                <h2 className="font-semibold">
                  <Link to="/payroll" className="underline-offset-4 hover:underline">
                    Payroll
                  </Link>
                </h2>
                <dl className="grid gap-4 sm:grid-cols-4">
                  <Stat term="Cost this month" value={naira(s.payroll.costThisMonth)} />
                  <Stat
                    term="Advances owed back"
                    value={naira(s.payroll.advancesOutstanding)}
                    hint={`${s.payroll.advancesRunning} running`}
                  />
                  <Stat
                    term="Runs in progress"
                    value={
                      s.payroll.runsInProgress.draft +
                      s.payroll.runsInProgress.inReview +
                      s.payroll.runsInProgress.approved +
                      s.payroll.runsInProgress.partlyPaid
                    }
                    hint={`${s.payroll.runsInProgress.inReview} waiting for approval`}
                  />
                  <Stat
                    term="Weekly staff with no attendance"
                    value={s.payroll.weeklyAttendanceMissing}
                  />
                </dl>
                {s.payroll.nextPayDates.length > 0 && (
                  <div>
                    <h3 className="mb-1 text-sm font-medium">Next pay dates</h3>
                    <ul className="grid gap-1 text-sm">
                      {s.payroll.nextPayDates.map((r) => (
                        <li key={r.id} className="flex justify-between gap-2">
                          <Link
                            to={`/payroll/runs/${r.id}`}
                            className="underline-offset-4 hover:underline"
                          >
                            {r.number}
                          </Link>
                          <span>
                            {date(r.payDate)} · {label(r.status)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {(s?.shifts || s?.myShift !== undefined || s?.heldCarts !== undefined) &&
            vis('myShift') && (
              <Card style={{ order: pos('myShift') }}>
                <CardContent className="grid gap-3 p-5">
                  <h2 className="font-semibold">Tills</h2>
                  {s.shifts && (
                    <p className="text-sm">
                      {s.shifts.open} open · {s.shifts.waitingForApproval} waiting for approval
                    </p>
                  )}
                  {s.myShift !== undefined &&
                    (s.myShift ? (
                      <p className="text-sm">
                        Your shift opened {dateTime(s.myShift.openedAt)}. The drawer should hold{' '}
                        <strong>{naira(s.myShift.expectedCashNow)}</strong>.{' '}
                        <Link to="/sales" className="underline underline-offset-4">
                          Open the till
                        </Link>
                      </p>
                    ) : (
                      <p className="text-sm">
                        You have no open shift.{' '}
                        <Link to="/sales" className="underline underline-offset-4">
                          Open your till
                        </Link>
                      </p>
                    ))}
                  {s.heldCarts !== undefined && s.heldCarts > 0 && (
                    <p className="text-sm">{s.heldCarts} held carts are waiting to be completed.</p>
                  )}
                </CardContent>
              </Card>
            )}

          {s?.overdueCredit && s.overdueCredit.length > 0 && vis('overdueCredit') && (
            <Card style={{ order: pos('overdueCredit') }}>
              <CardContent className="grid gap-2 p-5">
                <h2 className="font-semibold">Customers at your store who are overdue</h2>
                <ul className="grid gap-1 text-sm">
                  {s.overdueCredit.map((c) => (
                    <li
                      key={`${c.customerName}-${c.dueDate}`}
                      className="flex justify-between gap-2"
                    >
                      <span>
                        {c.customerName}
                        <span className="text-muted-foreground">
                          {' '}
                          · {c.daysOverdue} days overdue
                        </span>
                      </span>
                      <span className="font-medium">{naira(c.amountDue)}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          <ul className="grid gap-3 sm:grid-cols-3" style={{ order: 100 }}>
            {data.tiles.map((t) => (
              <li key={t.key}>
                <Link to={t.link} className="block h-full">
                  <Card className="h-full transition-colors hover:bg-accent/40">
                    <CardContent className="p-5">
                      <p className="text-3xl font-semibold tabular-nums">{t.value}</p>
                      <p className="mt-1 text-sm text-muted-foreground">{t.label}</p>
                    </CardContent>
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
          {data.placeholder && (
            <p className="text-sm text-muted-foreground">
              More information will appear here as the other parts of the system are switched on.
            </p>
          )}
          {data.tiles.length === 0 && !s?.sales && <Empty title="Nothing to show yet" />}
        </div>
      )}
    </section>
  );
}
