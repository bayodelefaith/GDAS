import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Empty, ErrorNote, Loading } from '@/components/common/common';
import { BulletChart } from '@/components/charts/BulletChart';
import { ProgressBar } from '@/components/charts/ProgressBar';
import { TrendChart } from '@/components/charts/TrendChart';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/form';
import { LockedField, NbBadge, NbCard, NbTitle } from '@/components/ui/nb';
import { useAuth } from '@/lib/auth';
import { date, dateTime, label, naira, qty } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';
import { cn } from '@/lib/utils';
import { useLocations } from '../inventory/shared';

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
  /** Month to date against the target in settings. Managers only. */
  marginMtd?: { pct: string | null; targetPct: string; from: string; to: string };
  /** What the stock on the shelves is worth at cost. Managers only. */
  stockValue?: {
    total: string;
    byLocation: { locationId: string; locationName: string; value: string }[];
  };
  avgBasket?: string | null;
}
interface SalesTrend {
  days: string[];
  series: { locationId: string; name: string; values: string[] }[];
}
interface StockAlerts {
  total: number;
  items: {
    productId: string;
    name: string;
    locationName: string;
    qtyOnHand: string;
    baseUom: string;
    level: 'OUT' | 'OUT_SOON' | 'LOW';
  }[];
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
  sharedOutPct?: number | null;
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
  salesTrend?: SalesTrend;
  stockAlerts?: StockAlerts;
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

const severityTone = (s: string) => (s === 'critical' ? 'out' : s === 'warning' ? 'low' : 'info');
const SEVERITY_WORD: Record<string, string> = {
  critical: 'Urgent',
  warning: 'Check',
  info: 'Note',
};

/**
 * Bento grid (MASTER.md): four columns on a wide screen with a 20px gap, two on a tablet, one on a phone. A tile takes half the
 * row, or the whole row for the lists that need the room.
 */
const HALF = 'lg:col-span-2';
const FULL = 'md:col-span-2 lg:col-span-4';
const QUARTER = 'lg:col-span-1';

const linkClass = 'font-bold text-primary underline underline-offset-4 hover:text-foreground';
const listClass = 'grid text-[15px]';
const rowClass = 'flex justify-between gap-2 border-b-2 border-ink py-2 last:border-b-0';

function Stat({
  term,
  value,
  hint,
  inverse,
  big,
  className,
}: {
  term: string;
  value: ReactNode;
  hint?: ReactNode;
  /** On the green hero tile: white text. */
  inverse?: boolean;
  big?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('min-w-0', className)}>
      <dt className={cn('text-sm font-bold', inverse ? 'text-white' : 'text-subtle')}>{term}</dt>
      <dd
        className={cn(
          'break-words font-extrabold tabular-nums',
          big ? 'text-3xl sm:text-4xl' : 'text-2xl',
        )}
      >
        {value}
      </dd>
      {hint && (
        <dd className={cn('text-[13px] font-semibold', inverse ? 'text-white' : 'text-subtle')}>
          {hint}
        </dd>
      )}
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

/** The yellow chip under the main sales figure: a symbol, the words, and a yellow fill. */
function ChangeChip({ pct }: { pct: string | number | null | undefined }) {
  const text = change(pct);
  if (!text) return null;
  const n = Number(pct);
  return (
    <span className="nb-chip w-fit bg-cta text-cta-foreground">
      <span aria-hidden="true">{n > 0 ? '▲' : n < 0 ? '▼' : '='} </span>
      {text}
    </span>
  );
}

const DEFAULT_ORDER = [
  'sales',
  'salesTrend',
  'stockAlerts',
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
  salesTrend: 'Sales trend',
  stockAlerts: 'Stock alerts',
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
    <NbCard className="gap-4">
      <NbTitle>Choose what you see</NbTitle>
      <ul className="grid">
        {seq.map((k, i) => (
          <li
            key={k}
            className="flex items-center justify-between gap-2 border-b-2 border-ink py-1 text-[15px] last:border-b-0"
          >
            <label className="flex min-h-11 items-center gap-3 font-bold">
              <input
                type="checkbox"
                className="size-5 accent-primary"
                checked={!off.includes(k)}
                onChange={(e) =>
                  setOff(e.target.checked ? off.filter((x) => x !== k) : [...off, k])
                }
              />
              {SECTION_LABEL[k] ?? k}
            </label>
            <span className="flex gap-2">
              <Button
                variant="outline"
                size="sm"

                aria-label={`Move ${SECTION_LABEL[k] ?? k} up`}
                disabled={i === 0}
                onClick={() => move(i, -1)}
              >
                Up
              </Button>
              <Button
                variant="outline"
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
      <div className="flex gap-3">
        <Button disabled={save.isPending} onClick={() => save.mutate()}>
          Save
        </Button>
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </NbCard>
  );
}

/** A tile heading with an optional link on the right. */
function TileHead({ children, to, link }: { children: ReactNode; to?: string; link?: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <NbTitle>{children}</NbTitle>
      {to && link && (
        <Link to={to} className={cn(linkClass, 'inline-flex min-h-11 items-center text-sm')}>
          {link}
        </Link>
      )}
    </div>
  );
}

/** One dashboard per role (decision D25): attention items first, then the cards that role is allowed to see. */
export function DashboardPage() {
  const { me } = useAuth();
  const [period, setPeriod] = useState<'today' | 'week' | 'month'>('today');
  const [locationId, setLocationId] = useState('');
  const { data, isPending, error } = useGet<Dashboard>('/dashboards/me', {
    period,
    locationId: locationId || undefined,
  });
  const { locations } = useLocations();
  // Someone who looks after one store has nothing to switch; a manager or a person with several stores gets the select.
  const mine = me?.locationIds?.length
    ? locations.filter((l) => me.locationIds.includes(l.id))
    : locations;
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
  // "Needs your attention" sits beside the sales trend when there is one (as in the design), otherwise it leads the page.
  const attentionOrder = s?.salesTrend && vis('salesTrend') ? pos('salesTrend') : 0;
  const rangeText = data?.range
    ? ` · ${date(data.range.from)}${data.range.from === data.range.to ? '' : ` to ${date(data.range.to)}`}`
    : '';
  return (
    <section className="nb-page mx-auto max-w-6xl font-body">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm font-bold">
            {me ? `Welcome, ${me.name.split(' ')[0]}. ` : ''}
            {date(new Date())} · WAT
          </p>
          <h1 className="nb-heading mt-1.5 text-[26px] leading-tight">
            {data?.title ?? 'Dashboard'}
          </h1>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          {mine.length > 1 && (
            <label className="grid gap-1 text-sm font-bold">
              Location
              <Select
                aria-label="Location"
                className="min-w-44 shadow-[3px_3px_0_0_var(--nb-ink)]"
                value={locationId}
                onChange={(e) => setLocationId(e.target.value)}
              >
                <option value="">
                  {me?.locationIds?.length ? 'All my locations' : 'All locations'}
                </option>
                {mine.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </Select>
            </label>
          )}
          {s?.sales && (
            <div
              role="group"
              aria-label="Period"
              className="flex border-[3px] border-ink bg-card text-card-foreground shadow-[3px_3px_0_0_var(--nb-ink)]"
            >
              {PERIODS.map(([k, name]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={period === k}
                  onClick={() => setPeriod(k)}
                  className={cn(
                    'nb-press min-h-11 border-l-[3px] border-ink px-4 text-sm font-bold first:border-l-0',
                    period === k ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-accent',
                  )}
                >
                  {name}
                </button>
              ))}
            </div>
          )}
        </div>
      </header>
      {isPending && <Loading />}
      <ErrorNote error={error} />
      {data && available.length > 1 && !customising && (
        <div className="mb-4 flex justify-end">
          <Button variant="outline" onClick={() => setCustomising(true)}>
            Customise
          </Button>
        </div>
      )}
      {data && customising && (
        <div className="mb-5">
          <Customise
            available={[...available]}
            hidden={pref.hidden}
            order={pref.order}
            onClose={() => setCustomising(false)}
          />
        </div>
      )}
      {data && (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-flow-dense lg:grid-cols-4">
          {s?.sales && vis('sales') && (
            <NbCard tone="hero" className={HALF} style={{ order: pos('sales') }}>
              <NbTitle>{`Sales${rangeText}`}</NbTitle>
              <dl className="grid gap-4 lg:grid-cols-2">
                <Stat
                  inverse
                  big
                  className="lg:col-span-2"
                  term="Money in (after returns)"
                  value={naira(s.sales.netRevenue)}
                  hint={<ChangeChip pct={s.sales.changePct} />}
                />
                <Stat inverse term="Sales made" value={s.sales.sales} />
                {s.sales.avgBasket ? (
                  <Stat inverse term="Average sale" value={naira(s.sales.avgBasket)} />
                ) : null}
                <Stat inverse term="Returns" value={naira(s.sales.returns)} />
                <Stat inverse term="Discounts given" value={naira(s.sales.discounts)} />
              </dl>
              <ul
                className="flex flex-wrap gap-x-6 gap-y-1 border-t-2 border-white pt-3 text-sm"
                aria-label="By payment method"
              >
                {Object.entries(s.sales.byMethod).map(([m, amt]) => (
                  <li key={m}>
                    {label(m)}: <span className="font-extrabold">{naira(amt)}</span>
                  </li>
                ))}
              </ul>
            </NbCard>
          )}

          {s?.sales && vis('sales') && s.sales.grossProfit !== undefined && (
            <NbCard className={QUARTER} style={{ order: pos('sales') }}>
              <NbTitle>{s.sales.marginMtd ? 'Margin this month' : 'Profit'}</NbTitle>
              {s.sales.marginMtd && (
                <>
                  <p className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-3xl font-extrabold tabular-nums">
                      {s.sales.marginMtd.pct === null ? '—' : `${s.sales.marginMtd.pct}%`}
                    </span>
                    <span className="text-sm font-bold">target {s.sales.marginMtd.targetPct}%</span>
                  </p>
                  {s.sales.marginMtd.pct !== null ? (
                    <BulletChart
                      value={Number(s.sales.marginMtd.pct)}
                      target={Number(s.sales.marginMtd.targetPct)}
                      label="Margin this month"
                    />
                  ) : (
                    <p className="text-sm font-semibold text-subtle">No sales this month yet.</p>
                  )}
                </>
              )}
              <dl>
                <Stat
                  term="Gross profit"
                  value={naira(s.sales.grossProfit)}
                  hint={s.sales.marginPct ? `${s.sales.marginPct}% margin` : undefined}
                />
              </dl>
            </NbCard>
          )}
          {s?.sales && vis('sales') && s.sales.stockValue && (
            <NbCard className={QUARTER} style={{ order: pos('sales') }}>
              <NbTitle>Stock value</NbTitle>
              <p className="text-2xl font-extrabold tabular-nums">
                {naira(s.sales.stockValue.total)}
              </p>
              <p className="text-sm font-semibold text-subtle">At weighted average cost</p>
              <ul className={listClass}>
                {s.sales.stockValue.byLocation.map((l) => (
                  <li key={l.locationId} className={rowClass}>
                    <span className="font-bold">{l.locationName}</span>
                    <span className="font-extrabold tabular-nums">{naira(l.value)}</span>
                  </li>
                ))}
              </ul>
            </NbCard>
          )}
          {s?.sales && vis('sales') && s.sales.grossProfit === undefined && (
            <LockedField className={HALF} style={{ order: pos('sales') }}>
              Profit, margin and stock value aren&apos;t sent to your role.
            </LockedField>
          )}

          {s?.salesTrend && vis('salesTrend') && (
            <NbCard className="md:col-span-2 lg:col-span-3" style={{ order: pos('salesTrend') }}>
              <NbTitle>Daily sales · 14 days</NbTitle>
              <TrendChart
                days={s.salesTrend.days}
                series={s.salesTrend.series.map((x) => ({
                  key: x.locationId,
                  name: x.name,
                  values: x.values,
                }))}
                description={`Line chart of money in each day for the last 14 days${
                  s.salesTrend.series.length > 0
                    ? `, for ${s.salesTrend.series.map((x) => x.name).join(' and ')}`
                    : ''
                }.`}
              />
            </NbCard>
          )}

          {data.attention && data.attention.length > 0 && (
            <NbCard
              tone="cta"
              aria-label="Needs your attention"
              className={s?.salesTrend ? 'md:col-span-2 lg:col-span-1' : HALF}
              style={{ order: attentionOrder }}
            >
              <NbTitle>Needs your attention</NbTitle>
              <ul className="grid gap-2.5">
                {data.attention.map((a) => (
                  <li key={a.key}>
                    <Link
                      to={a.link}
                      className="nb-press flex min-h-14 items-center justify-between gap-3 border-[3px] border-ink bg-card px-3 py-2 text-card-foreground no-underline hover:bg-accent"
                    >
                      <span className="flex flex-wrap items-center gap-2 font-bold">
                        <NbBadge tone={severityTone(a.severity)}>
                          {SEVERITY_WORD[a.severity] ?? 'Note'}
                        </NbBadge>
                        {a.label}
                      </span>
                      <span className="text-xl font-extrabold tabular-nums">{a.count}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </NbCard>
          )}

          {s?.stockAlerts && vis('stockAlerts') && (
            <NbCard className={HALF} style={{ order: pos('stockAlerts') }}>
              <TileHead to="/inventory?status=ATTENTION" link={`See all ${s.stockAlerts.total}`}>
                Stock alerts
              </TileHead>
              <ul className={listClass}>
                {s.stockAlerts.items.map((i) => (
                  <li key={`${i.productId}-${i.locationName}`} className={rowClass}>
                    <span className="font-bold">
                      {i.name} <span className="font-normal text-subtle">· {i.locationName}</span>
                    </span>
                    <NbBadge tone={i.level === 'LOW' ? 'low' : 'out'}>
                      {i.level === 'OUT' ? 'Out' : i.level === 'OUT_SOON' ? 'Out soon' : 'Low'} ·{' '}
                      {qty(i.qtyOnHand)}
                    </NbBadge>
                  </li>
                ))}
              </ul>
            </NbCard>
          )}

          {s?.byStore && s.byStore.length > 0 && vis('byStore') && (
            <NbCard className={HALF} style={{ order: pos('byStore') }}>
              <NbTitle>By store</NbTitle>
              <ul className={listClass}>
                {s.byStore.map((r) => (
                  <li key={r.label} className={rowClass}>
                    <span className="font-bold">{r.label}</span>
                    <span className="font-extrabold tabular-nums">
                      {naira(r.netRevenue ?? r.revenue ?? r.amount)}
                    </span>
                  </li>
                ))}
              </ul>
            </NbCard>
          )}

          {s?.receivables && vis('receivables') && (
            <NbCard className={HALF} style={{ order: pos('receivables') }}>
              <TileHead to="/customers/receivables" link="See who owes">
                Money owed to us
              </TileHead>
              <dl className="grid gap-4 lg:grid-cols-2">
                <Stat term="Total owed" value={naira(s.receivables.total)} />
                <Stat
                  term="Overdue"
                  value={naira(s.receivables.overdue)}
                  hint={`${s.receivables.overdueCustomers} customers`}
                />
                <Stat term="Credit paused" value={s.receivables.pausedCustomers} hint="customers" />
              </dl>
              {s.receivables.nearLimit.length > 0 && (
                <p className="text-sm font-semibold text-subtle">
                  Close to their credit limit:{' '}
                  {s.receivables.nearLimit.map((c) => `${c.name} (${c.usedPct}%)`).join(', ')}
                </p>
              )}
            </NbCard>
          )}

          {s?.farm && vis('farm') && (
            <NbCard className={HALF} style={{ order: pos('farm') }}>
              <TileHead to="/farms" link="Open farms">
                Farms
              </TileHead>
              <dl className="grid grid-cols-2 gap-4 md:grid-cols-1 lg:grid-cols-2">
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
              {s.farm.sharedOutPct !== null && s.farm.sharedOutPct !== undefined && (
                <ProgressBar
                  value={s.farm.sharedOutPct}
                  label="of what was harvested has been shared out"
                />
              )}
            </NbCard>
          )}

          {s?.supply && vis('supply') && (
            <NbCard className={HALF} style={{ order: pos('supply') }}>
              <TileHead to="/supply" link="Open supply">
                Supply
              </TileHead>
              <dl className="grid grid-cols-2 gap-4 md:grid-cols-1 lg:grid-cols-2">
                <Stat term="Waiting to be sourced" value={s.supply.ordersOrdered} />
                <Stat term="Sourced, ready to go" value={s.supply.ordersSourced} />
                <Stat term="Out for delivery" value={s.supply.ordersOut} />
                <Stat term="Due today or tomorrow" value={s.supply.deliveriesDueTodayOrTomorrow} />
                <Stat term="Supplied (kg)" value={s.supply.suppliedKg} />
                <Stat
                  term="Waste (kg)"
                  value={s.supply.wasteKg}
                  hint={
                    s.supply.wastePct ? `${s.supply.wastePct}% of what was collected` : undefined
                  }
                />
                <Stat term="Available from our farms (kg)" value={s.supply.availableFromFarmsKg} />
                {s.supply.deliveredNotInvoiced !== undefined && (
                  <Stat term="Delivered, not invoiced" value={s.supply.deliveredNotInvoiced} />
                )}
              </dl>
            </NbCard>
          )}

          {s?.advisory && vis('advisory') && (
            <NbCard className={HALF} style={{ order: pos('advisory') }}>
              <TileHead to="/advisory" link="Open advisory">
                Advisory
              </TileHead>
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
              <p className="text-[15px] font-semibold">
                <Link to="/advisory/follow-ups" className={linkClass}>
                  {s.advisory.followUpsDueThisWeek} follow-up
                  {s.advisory.followUpsDueThisWeek === 1 ? '' : 's'} due this week
                </Link>
                {s.advisory.followUpsOverdue > 0 && `, ${s.advisory.followUpsOverdue} already late`}
              </p>
              {s.advisory.topProblems && s.advisory.topProblems.length > 0 && (
                <ul className={listClass} aria-label="Most common problems">
                  {s.advisory.topProblems.map((p) => (
                    <li key={`${p.problem}-${p.host}`} className={rowClass}>
                      <span className="font-bold">
                        {p.problem}
                        <span className="font-normal text-subtle"> · {p.host}</span>
                      </span>
                      <span className="font-bold">
                        {p.consultations}{' '}
                        <span className="font-normal text-subtle">
                          ({p.trend === 'Up' ? 'rising' : p.trend === 'Down' ? 'falling' : 'steady'}
                          )
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {s.advisory.recentPrescriptions && s.advisory.recentPrescriptions.length > 0 && (
                <ul className={listClass} aria-label="Prescriptions you issued">
                  {s.advisory.recentPrescriptions.map((r) => (
                    <li key={r.id} className={rowClass}>
                      <Link to={`/advisory/prescriptions/${r.id}`} className={linkClass}>
                        {r.number}
                      </Link>
                      <span className="text-subtle">· {r.customerName ?? 'no customer'}</span>
                    </li>
                  ))}
                </ul>
              )}
            </NbCard>
          )}

          {s?.finance && vis('finance') && (
            <NbCard className={FULL} style={{ order: pos('finance') }}>
              <div className="flex flex-wrap items-baseline gap-x-1">
                <NbTitle>
                  <Link to="/finance" className="underline underline-offset-4">
                    Money
                  </Link>
                  {rangeText}
                </NbTitle>
              </div>
              {s.finance.company && (
                <dl className="grid gap-4 sm:grid-cols-3">
                  <Stat term="Revenue (all units)" value={naira(s.finance.company.revenue)} />
                  <Stat term="Result (all units)" value={naira(s.finance.company.result)} />
                  <Stat
                    term="Checks"
                    value={
                      s.finance.company.transfersBalanced ? (
                        <NbBadge tone="ok">Balanced</NbBadge>
                      ) : (
                        <NbBadge tone="out">Does not balance</NbBadge>
                      )
                    }
                    hint="Stock moved between our own units adds up"
                  />
                </dl>
              )}
              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <h3 className="mb-1 text-sm font-extrabold uppercase">Revenue by unit</h3>
                  <ul className={listClass}>
                    {s.finance.revenueByUnit.map((u) => (
                      <li key={u.unitId} className={rowClass}>
                        <span className="font-bold">{u.name}</span>
                        <span className="font-extrabold tabular-nums">{naira(u.revenue)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h3 className="mb-1 text-sm font-extrabold uppercase">
                    Result by unit, best first
                  </h3>
                  <ul className={listClass}>
                    {s.finance.unitResults.map((u) => (
                      <li key={u.unitId} className={rowClass}>
                        <span className="font-bold">{u.name}</span>
                        <span className="font-extrabold tabular-nums">{naira(u.result)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </NbCard>
          )}

          {s?.payroll && vis('payroll') && (
            <NbCard className={FULL} style={{ order: pos('payroll') }}>
              <NbTitle>
                <Link to="/payroll" className="underline underline-offset-4">
                  Payroll
                </Link>
              </NbTitle>
              <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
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
                  <h3 className="mb-1 text-sm font-extrabold uppercase">Next pay dates</h3>
                  <ul className={listClass}>
                    {s.payroll.nextPayDates.map((r) => (
                      <li key={r.id} className={rowClass}>
                        <Link to={`/payroll/runs/${r.id}`} className={linkClass}>
                          {r.number}
                        </Link>
                        <span className="font-bold">
                          {date(r.payDate)} · {label(r.status)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </NbCard>
          )}

          {(s?.shifts || s?.myShift !== undefined || s?.heldCarts !== undefined) &&
            vis('myShift') && (
              <NbCard className={HALF} style={{ order: pos('myShift') }}>
                <NbTitle>Tills</NbTitle>
                {s.shifts && (
                  <p className="text-[15px] font-bold">
                    {s.shifts.open} open · {s.shifts.waitingForApproval} waiting for approval
                  </p>
                )}
                {s.myShift !== undefined &&
                  (s.myShift ? (
                    <p className="text-[15px]">
                      Your shift opened {dateTime(s.myShift.openedAt)}. The drawer should hold{' '}
                      <strong>{naira(s.myShift.expectedCashNow)}</strong>.{' '}
                      <Link to="/sales" className={linkClass}>
                        Open the till
                      </Link>
                    </p>
                  ) : (
                    <p className="text-[15px]">
                      You have no open shift.{' '}
                      <Link to="/sales" className={linkClass}>
                        Open your till
                      </Link>
                    </p>
                  ))}
                {s.heldCarts !== undefined && s.heldCarts > 0 && (
                  <p className="text-[15px] font-bold">
                    {s.heldCarts} held carts are waiting to be completed.
                  </p>
                )}
              </NbCard>
            )}

          {s?.overdueCredit && s.overdueCredit.length > 0 && vis('overdueCredit') && (
            <NbCard className={HALF} style={{ order: pos('overdueCredit') }}>
              <NbTitle>Customers at your store who are overdue</NbTitle>
              <ul className={listClass}>
                {s.overdueCredit.map((c) => (
                  <li key={`${c.customerName}-${c.dueDate}`} className={rowClass}>
                    <span className="font-bold">
                      {c.customerName}
                      <span className="font-normal text-subtle">
                        {' '}
                        · {c.daysOverdue} days overdue
                      </span>
                    </span>
                    <span className="font-extrabold tabular-nums">{naira(c.amountDue)}</span>
                  </li>
                ))}
              </ul>
            </NbCard>
          )}

          {data.tiles.length > 0 && (
            <ul className={cn(FULL, 'grid gap-5 sm:grid-cols-3')} style={{ order: 100 }}>
              {data.tiles.map((t) => (
                <li key={t.key}>
                  <Link
                    to={t.link}
                    className="nb-card nb-press block h-full p-5 no-underline hover:bg-accent"
                  >
                    <p className="text-3xl font-extrabold tabular-nums">{t.value}</p>
                    <p className="mt-1 text-sm font-bold text-subtle">{t.label}</p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {data.placeholder && (
            <p className={cn(FULL, 'text-sm font-semibold text-subtle')} style={{ order: 101 }}>
              More information will appear here as the other parts of the system are switched on.
            </p>
          )}
          {data.tiles.length === 0 && !s?.sales && (
            <div className={FULL}>
              <Empty title="Nothing to show yet" />
            </div>
          )}
        </div>
      )}
    </section>
  );
}
