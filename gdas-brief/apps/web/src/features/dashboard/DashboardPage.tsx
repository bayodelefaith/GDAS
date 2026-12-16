import {
  ArrowUpRight,
  RefreshCw,
  Banknote,
  BellRing,
  Boxes,
  CalendarRange,
  CalendarX,
  Download,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  ClipboardList,
  Info,
  ListChecks,
  type LucideIcon,
  MailWarning,
  PackageX,
  Receipt,
  RotateCcw,
  ShoppingBasket,
  ShoppingCart,
  Sparkles,
  Sprout,
  Stethoscope,
  Tag,
  TrendingUp,
  TriangleAlert,
  Truck,
  UserX,
  Users,
  Wallet,
  Wrench,
} from 'lucide-react';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { businessDate, dec } from '@gdas/shared';
import { Link } from 'react-router';
import { ErrorNote, Loading } from '@/components/common/common';
import { BulletChart } from '@/components/charts/BulletChart';
import { ProgressBar } from '@/components/charts/ProgressBar';
import { TrendChart } from '@/components/charts/TrendChart';
import { Button } from '@/components/ui/button';
import { Field, Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { SubtleNumber } from '@/components/ui/SubtleNumber';
import { Kpi, LockNote, LeafBadge, LeafCard, LeafTitle } from '@/components/ui/leaf';
import { useAuth } from '@/lib/auth';
import { clock, date, dateTime, label, naira, qty } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';
import { type UnitHue, unitColour, unitHue } from '@/lib/unit-colour';
import { cn } from '@/lib/utils';
import { useLocations } from '../inventory/shared';
import { UnusedInputsCard } from '@/features/farms/UnusedInputs';
import { PlotDrawing } from '@/features/farms/CycleSpotlight';
import { glanceSentences } from './glance';
import { CyclesGlance, RoleActions, useFarmScope } from './RoleCards';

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
  series: { locationId: string; unitCode?: string | null; name: string; values: string[] }[];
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
  revenueByUnit: { unitId: string; code?: string; type?: string; name: string; revenue: string }[];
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
    netAfterReturns?: string;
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
    buckets?: Record<string, string | undefined>;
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

const PERIOD_WORD = {
  today: 'today',
  week: 'this week',
  month: 'this month',
  custom: 'in these dates',
} as const;
type Period = keyof typeof PERIOD_WORD;
/** Longest custom period, in days: the API's DASHBOARD_MAX_DAYS. */
const MAX_DAYS = 366;
const daysFrom = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000 + 1;
const shortDate = (d: string) =>
  new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

/**
 * Your own dates (Admin and Operations Manager): from and to, both included, up to today and at most a year. The figures are
 * compared with the same number of days just before.
 */
function CustomDates({
  initial,
  onApply,
  onCancel,
}: {
  initial: { from: string; to: string };
  onApply: (r: { from: string; to: string }) => void;
  onCancel: () => void;
}) {
  const today = businessDate();
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [error, setError] = useState<string>();
  return (
    <LeafCard className="mb-4 gap-3">
      <div>
        <LeafTitle>Choose your dates</LeafTitle>
        <p className="card-sub">
          Both days are included. The figures are compared with the same number of days just before.
        </p>
      </div>
      <form
        className="flex flex-wrap items-end gap-3"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!from || !to) return setError('Choose both a start and an end date.');
          if (from > to) return setError('The end date cannot be before the start date.');
          if (to > today) return setError('The end date cannot be after today.');
          if (daysFrom(from, to) > MAX_DAYS) return setError(`Choose ${MAX_DAYS} days or fewer.`);
          setError(undefined);
          onApply({ from, to });
        }}
      >
        <Field label="From" htmlFor="dash-from" className="w-44">
          <Input
            id="dash-from"
            type="date"
            max={today}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </Field>
        <Field label="To" htmlFor="dash-to" className="w-44">
          <Input
            id="dash-to"
            type="date"
            max={today}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </Field>
        <span className="flex gap-2">
          <Button type="submit" className="pointer-coarse:min-h-12">
            Show these dates
          </Button>
          <Button
            type="button"
            variant="outline"
            className="pointer-coarse:min-h-12"
            onClick={onCancel}
          >
            Cancel
          </Button>
        </span>
      </form>
      {error && (
        <p role="alert" className="flex items-center gap-1.5 text-[13px] text-bad-fg">
          <CircleAlert className="size-4 shrink-0" aria-hidden />
          {error}
        </p>
      )}
    </LeafCard>
  );
}

/** What each attention item is about, by its key from the API, so a row can be told apart before it is read. */
const ATTENTION_ICON: Record<string, LucideIcon> = {
  pendingApprovals: ListChecks,
  cashVariance: Wallet,
  noShift: Wallet,
  heldCarts: ShoppingCart,
  lowStock: Boxes,
  expiredBatches: PackageX,
  overdue: Users,
  pausedCredit: UserX,
  reminders: BellRing,
  failedMessages: MailWarning,
  expensesToApprove: Receipt,
  expensesToConfirm: Receipt,
  expenseReports: Receipt,
  expenseQueried: Receipt,
  payrollToApprove: Banknote,
  payrollUnpaid: Banknote,
  attendanceMissing: CalendarX,
  followUpsOverdue: Stethoscope,
  openFlags: Stethoscope,
  protocolsOverdueReview: Stethoscope,
  supplyDue: Truck,
  supplyNotSourced: Truck,
  supplyNotInvoiced: Truck,
  supplyTripCost: Truck,
  supplyUnpriced: Truck,
  farmTasksOverdue: Sprout,
  harvestToShareOut: ShoppingBasket,
  farmSalesUnpriced: Tag,
  equipmentService: Wrench,
  requisitions: ClipboardList,
};

/**
 * The icon tile on an attention row: the icon says what it is about, the tile colour how serious it is (the badge
 * beside it carries the word). An item with no icon of its own falls back to the severity icon.
 */
function AttentionIcon({ kind, severity }: { kind: string; severity: string }) {
  const [Fallback, tone] =
    severity === 'critical'
      ? [CircleAlert, 'bad']
      : severity === 'warning'
        ? [TriangleAlert, 'warn']
        : [Info, 'info'];
  const Icon = ATTENTION_ICON[kind] ?? Fallback;
  return (
    <span className={cn('list-ico', tone)}>
      <Icon className="size-[18px]" aria-hidden />
    </span>
  );
}

type AttentionItem = NonNullable<Dashboard['attention']>[number];

/** One row of "Needs your attention": what it is about, how serious, the words, the count, and where it leads. */
function AttentionRow({ a }: { a: AttentionItem }) {
  return (
    <li>
      <Link
        to={a.link}
        className="flex min-h-14 items-center gap-3 rounded-xl bg-(--attn-row) px-3 py-2.5 text-white no-underline hover:bg-(--attn-row-hover)"
      >
        <AttentionIcon kind={a.key} severity={a.severity} />
        <span className="min-w-0 flex-1">
          <span className="mb-0.5 block">
            <LeafBadge tone={severityTone(a.severity)}>
              {SEVERITY_WORD[a.severity] ?? 'Note'}
            </LeafBadge>
          </span>
          <span className="block font-medium">{a.label}</span>
        </span>
        <span className="text-xl font-light tabular-nums">{a.count}</span>
        <ChevronRight className="size-4 shrink-0" aria-hidden />
      </Link>
    </li>
  );
}

/** How many attention items show before "Show more": enough for a day's work, short enough to sit beside the chart. */
const ATTENTION_SHOWN = 5;

const severityTone = (s: string) => (s === 'critical' ? 'out' : s === 'warning' ? 'low' : 'info');
const SEVERITY_WORD: Record<string, string> = {
  critical: 'Urgent',
  warning: 'Check',
  info: 'Note',
};

/**
 * The template's 12-column dashboard (templates/dashboard.html): a KPI strip across the top, then cards of 8, 6, 4 or 3
 * columns on a wide screen, two columns on a tablet and one on a phone.
 */
const HALF = 'lg:col-span-6';
const FULL = 'md:col-span-2 lg:col-span-12';

/** A text link with a 44px tall tap area, 48px on a touch screen (CLAUDE.md: touch targets 44px, 48+ on tablets). */
const linkClass =
  'inline-flex min-h-11 items-center font-medium pointer-coarse:min-h-12 text-brand-text underline-offset-4 hover:underline';
const listClass = 'grid text-[13px]';
const rowClass =
  'flex items-center justify-between gap-3 border-b border-line py-2.5 last:border-b-0';

/** A figure with its label above (template: `.small.muted` over a `.strong` value). */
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
  /** On a green card: white text. */
  inverse?: boolean;
  big?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('min-w-0', className)}>
      <dt className={cn('text-xs', inverse ? 'text-white' : 'text-ink-3')}>{term}</dt>
      <dd
        className={cn(
          'mt-0.5 break-words tabular-nums',
          big ? 'text-[30px] font-light tracking-[-0.03em]' : 'text-lg font-semibold',
        )}
      >
        {value}
      </dd>
      {hint && <dd className={cn('text-xs', inverse ? 'text-white' : 'text-ink-3')}>{hint}</dd>}
    </div>
  );
}

/** "1 customer", "3 customers". */
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "Up 12% on the last period" in words, never colour alone. */
function change(pct: string | number | null | undefined): string | null {
  if (pct === null || pct === undefined || pct === '') return null;
  const n = Number(pct);
  if (Number.isNaN(n)) return null;
  if (n === 0) return 'Same as the last period';
  return `${n > 0 ? 'Up' : 'Down'} ${Math.abs(n)}% on the last period`;
}

/** The trend under the main sales figure: a symbol and the words. */
function ChangeChip({ pct }: { pct: string | number | null | undefined }) {
  const text = change(pct);
  if (!text) return null;
  const n = Number(pct);
  return (
    <span className="trend text-white">
      <span aria-hidden="true">{n > 0 ? '▲' : n < 0 ? '▼' : '='}</span>
      {text}
    </span>
  );
}

/** templates/dashboard.html, top to bottom: KPIs; sales and attention; farms, stock, supply; revenue by unit and
 * receivables; P&L, payroll and advisory; then the rest. */
const DEFAULT_ORDER = [
  'sales',
  'salesTrend',
  'farm',
  'stockAlerts',
  'supply',
  'finance',
  'receivables',
  'payroll',
  'advisory',
  'byStore',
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
  const defaults = DEFAULT_ORDER.filter((k) => available.includes(k));
  const isDefault = off.length === 0 && seq.every((k, i) => k === defaults[i]);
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
    <LeafCard className="gap-4">
      <div>
        <LeafTitle>Choose what you see</LeafTitle>
        <p className="card-sub">Tick the cards you want and move them up or down.</p>
      </div>
      <ul className="grid">
        {seq.map((k, i) => (
          <li key={k} className={rowClass}>
            <label className="flex min-h-11 items-center gap-3 text-[13.5px] font-medium">
              <input
                type="checkbox"
                className="size-[18px]"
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
                aria-label={`Move ${SECTION_LABEL[k] ?? k} up`}
                disabled={i === 0}
                onClick={() => move(i, -1)}
              >
                Up
              </Button>
              <Button
                variant="outline"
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
      <div className="flex flex-wrap gap-2">
        <Button disabled={save.isPending} onClick={() => save.mutate()}>
          Save
        </Button>
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        {/* Puts every card back, in the usual order; nothing is kept until Save. */}
        <Button
          variant="ghost"
          className="sm:ml-auto"
          disabled={isDefault}
          onClick={() => {
            setSeq(defaults);
            setOff([]);
          }}
        >
          <RotateCcw aria-hidden /> Back to the usual layout
        </Button>
      </div>
    </LeafCard>
  );
}

/** A card heading with a subtitle and an optional link on the right (template `.card-head`). */
function TileHead({
  children,
  sub,
  to,
  link,
}: {
  children: ReactNode;
  sub?: ReactNode;
  to?: string;
  link?: string;
}) {
  return (
    <div className="card-head mb-0">
      <div className="min-w-0">
        <LeafTitle>{children}</LeafTitle>
        {sub && <p className="card-sub">{sub}</p>}
      </div>
      {to && link && (
        <Link
          to={to}
          className="inline-flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-[9px] pointer-coarse:min-h-12 border border-line-2 bg-surface px-3 text-[12.5px] font-medium hover:bg-surface-2"
        >
          {link}
          <ArrowUpRight className="size-3.5" aria-hidden />
        </Link>
      )}
    </div>
  );
}

/** One dashboard per role (decision D25): the KPI strip and attention items first, then the cards that role may see. */
export function DashboardPage() {
  const { me } = useAuth();
  const [period, setPeriod] = useState<Period>('today');
  const [dates, setDates] = useState<{ from: string; to: string } | null>(null);
  const [picking, setPicking] = useState(false);
  const [locationId, setLocationId] = useState('');
  const query = {
    period,
    locationId: locationId || undefined,
    from: period === 'custom' ? dates?.from : undefined,
    to: period === 'custom' ? dates?.to : undefined,
  };
  const { data, isPending, error, refetch, isFetching } = useGet<Dashboard>(
    '/dashboards/me',
    query,
    { keepPrevious: true },
  );
  // Choosing dates and exporting are for the Admin and Operations Manager (the API refuses anyone else).
  const manager = me?.role === 'ADMIN' || me?.role === 'OPS_MANAGER';
  const exportXlsx = useAction<Blob, void>(
    () => ({ path: '/dashboards/me/export.xlsx', method: 'GET', query, parse: 'blob' }),
    {
      onSuccess: (blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = data?.range
          ? `dashboard-${data.range.from}-to-${data.range.to}.xlsx`
          : 'dashboard.xlsx';
        a.click();
        URL.revokeObjectURL(url);
      },
    },
  );
  const { locations } = useLocations();
  // Someone who looks after one store has nothing to switch; a manager or a person with several stores gets the select.
  const mine = me?.locationIds?.length
    ? locations.filter((l) => me.locationIds.includes(l.id))
    : locations;
  const s = data?.sections;
  const [customising, setCustomising] = useState(false);
  const [allAttention, setAllAttention] = useState(false);
  const farmScope = useFarmScope();
  // Farm managers and supply officers sell nothing: their actions and attention share the first row, and their own card
  // (farm or supply) gets the full width.
  const field = Boolean(data && !s?.sales);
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
  const glance = glanceSentences({ series: s?.salesTrend?.series });
  // With a supply card the glance sits on top of it in one narrow column, as in the design; otherwise it stands alone.
  const supplyShown = Boolean(s?.supply && vis('supply'));
  const rangeText = data?.range
    ? ` · ${date(data.range.from)}${data.range.from === data.range.to ? '' : ` to ${date(data.range.to)}`}`
    : '';
  const tillsShown = Boolean(
    s && (s.shifts || s.myShift !== undefined || s.heldCarts !== undefined) && vis('myShift'),
  );
  const stackTills =
    tillsShown &&
    Boolean(s?.shifts) &&
    s?.myShift === undefined &&
    Boolean(s?.advisory && vis('advisory'));
  // Tills: the cashier's own till, or for a manager one line of counts. That line is too little for a card of its own, so it
  // sits under Advisory in one column when both are shown, instead of stretching beside a taller card.
  // Margin shares its row with By store or the overdue customers; with neither (and no Tills beside it) it takes the whole
  // row rather than leave half of it empty.
  const marginFull =
    !(s?.byStore && s.byStore.length > 0 && vis('byStore')) &&
    !(s?.overdueCredit && s.overdueCredit.length > 0 && vis('overdueCredit')) &&
    !(tillsShown && !stackTills);
  const tillsCard = (className?: string, style?: CSSProperties) =>
    s && (
      <LeafCard className={className} style={style}>
        <TileHead sub="Shifts and held carts">Tills</TileHead>
        {s.shifts && (
          <p className="text-[13.5px] font-medium">
            {s.shifts.open} open · {s.shifts.waitingForApproval} waiting for approval
          </p>
        )}
        {s.myShift !== undefined &&
          (s.myShift ? (
            <MyShift shift={s.myShift} />
          ) : (
            <div className="grid justify-items-start gap-2">
              <p className="text-[13.5px]">You have no open shift.</p>
              <Button asChild variant="outline" className="pointer-coarse:min-h-12">
                <Link to="/sales">Open your till</Link>
              </Button>
            </div>
          ))}
        {s.heldCarts !== undefined && s.heldCarts > 0 && (
          <p className="text-[13.5px] font-medium">
            {s.heldCarts === 1
              ? '1 held cart is waiting to be completed.'
              : `${s.heldCarts} held carts are waiting to be completed.`}
          </p>
        )}
      </LeafCard>
    );
  return (
    <section className="mx-auto max-w-[1400px]">
      <header className="mb-[18px] flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="page-title">{data?.title ?? 'Dashboard'}</h1>
          <p className="mt-1 text-[13px] text-ink-3">
            {me ? `Welcome, ${me.name.split(' ')[0]} · ` : ''}
            {date(new Date())}
            {data?.updatedAt ? ` · Updated ${clock(data.updatedAt)} WAT` : ' · WAT'}
          </p>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          {s?.sales && (
            <div role="group" aria-label="Period" className="seg w-full sm:w-auto">
              {PERIODS.map(([k, name]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={period === k}
                  onClick={() => {
                    setPeriod(k);
                    setPicking(false);
                  }}
                  className="flex-1 justify-center sm:flex-none"
                >
                  {name}
                </button>
              ))}
              {manager && (
                <button
                  type="button"
                  aria-pressed={period === 'custom'}
                  aria-expanded={picking}
                  aria-controls="dash-dates"
                  onClick={() => setPicking(!picking)}
                  className="flex-1 justify-center gap-1.5 sm:flex-none"
                >
                  <CalendarRange className="size-4" aria-hidden />
                  {period === 'custom' && dates ? (
                    <span>
                      <span className="sr-only">Your dates: </span>
                      {dates.from === dates.to
                        ? shortDate(dates.from)
                        : `${shortDate(dates.from)} – ${shortDate(dates.to)}`}
                    </span>
                  ) : (
                    'Dates'
                  )}
                </button>
              )}
            </div>
          )}
          {mine.length > 1 && (
            <Select
              aria-label="Location"
              className="h-11 w-auto min-w-44 pointer-coarse:h-12 flex-1 rounded-[9px] border-line-2 bg-surface text-[12.5px] sm:flex-none"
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
          )}
          {data && (
            <Button
              variant="outline"
              className="pointer-coarse:min-h-12"
              disabled={isFetching}
              onClick={() => void refetch()}
            >
              <RefreshCw aria-hidden /> Refresh
            </Button>
          )}
          {data && available.length > 1 && !customising && (
            <Button
              variant="outline"
              className="pointer-coarse:min-h-12"
              onClick={() => setCustomising(true)}
            >
              Customise
            </Button>
          )}
          {data && manager && (
            <Button
              variant="outline"
              className="pointer-coarse:min-h-12"
              disabled={exportXlsx.isPending}
              onClick={() => exportXlsx.mutate()}
            >
              <Download aria-hidden /> {exportXlsx.isPending ? 'Exporting…' : 'Export'}
            </Button>
          )}
        </div>
      </header>
      {picking && (
        <div id="dash-dates">
          <CustomDates
            initial={dates ?? { from: data?.range?.from ?? businessDate(), to: businessDate() }}
            onApply={(r) => {
              setDates(r);
              setPeriod('custom');
              setPicking(false);
            }}
            onCancel={() => setPicking(false)}
          />
        </div>
      )}
      {isPending && <Loading />}
      <ErrorNote error={error} />
      <ErrorNote error={exportXlsx.error} />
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
        <div
          aria-busy={isFetching}
          className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-flow-dense lg:grid-cols-12 lg:gap-4"
        >
          {s?.sales && vis('sales') && (
            <section
              aria-label={`Sales${rangeText}`}
              className={cn(FULL, 'grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4')}
              style={{ order: pos('sales') }}
            >
              <Kpi
                tone="brand"
                className="col-span-2 lg:col-span-1"
                icon={ShoppingCart}
                label={`Revenue ${PERIOD_WORD[period]} (after returns)`}
                value={<SubtleNumber value={naira(s.sales.netRevenue)} />}
                caption={
                  <span className="flex flex-wrap items-center gap-x-1.5">
                    <ChangeChip pct={s.sales.changePct} />
                    <span>· internal transfers excluded</span>
                  </span>
                }
              >
                <ul
                  className="mt-2 flex flex-wrap gap-x-4 gap-y-0.5 border-t border-white/30 pt-2 text-xs text-white"
                  aria-label="By payment method"
                >
                  {Object.entries(s.sales.byMethod).map(([m, amt]) => (
                    <li key={m}>
                      {label(m)}: <span className="font-semibold text-white">{naira(amt)}</span>
                    </li>
                  ))}
                </ul>
              </Kpi>
              <Kpi
                tone="white"
                icon={Receipt}
                label="Transactions"
                value={<SubtleNumber value={String(s.sales.sales)} />}
                unit="sales"
                caption={
                  s.sales.avgBasket && s.sales.grossProfit !== undefined ? (
                    <span>
                      Average sale{' '}
                      <span className="font-medium text-ink-2">{naira(s.sales.avgBasket)}</span>
                    </span>
                  ) : undefined
                }
              />
              {s.sales.grossProfit === undefined && (
                <Kpi
                  tone="white"
                  icon={ShoppingBasket}
                  label="Average sale"
                  value={<SubtleNumber value={naira(s.sales.avgBasket ?? null)} />}
                />
              )}
              {s.sales.grossProfit !== undefined && (
                <Kpi
                  tone="white"
                  icon={TrendingUp}
                  label="Gross profit"
                  value={<SubtleNumber value={naira(s.sales.grossProfit)} />}
                  caption={s.sales.marginPct ? `${s.sales.marginPct}% margin` : undefined}
                />
              )}
              <Kpi
                tone="white"
                className="col-span-2 lg:col-span-1"
                icon={RotateCcw}
                label="Returns"
                value={<SubtleNumber value={naira(s.sales.returns)} />}
                caption={`Discounts given ${naira(s.sales.discounts)}`}
              />
              {s.sales.grossProfit === undefined && (
                <p className="col-span-2 lg:col-span-4">
                  <LockNote>Profit, margin and stock value aren&apos;t sent to your role.</LockNote>
                </p>
              )}
            </section>
          )}

          {s?.sales && vis('sales') && s.sales.marginMtd && (
            <LeafCard
              className={marginFull ? FULL : cn(HALF, 'md:col-span-1')}
              style={{ order: pos('byStore') }}
            >
              <TileHead sub="Gross profit as a share of sales, month to date, against the target">
                Margin this month
              </TileHead>
              {s.sales.marginMtd && (
                <div
                  className={
                    marginFull
                      ? 'grid gap-3 lg:grid-cols-[auto_minmax(0,1fr)] lg:items-center lg:gap-10'
                      : 'contents'
                  }
                >
                  <p className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-[30px] font-light tracking-[-0.03em] tabular-nums">
                      {s.sales.marginMtd.pct === null ? '—' : `${s.sales.marginMtd.pct}%`}
                    </span>
                    <span className="text-xs text-ink-3">
                      target {s.sales.marginMtd.targetPct}%
                    </span>
                  </p>
                  {s.sales.marginMtd.pct !== null ? (
                    <BulletChart
                      value={Number(s.sales.marginMtd.pct)}
                      target={Number(s.sales.marginMtd.targetPct)}
                      label="Margin this month"
                    />
                  ) : (
                    <p className="text-[13px] text-ink-3">No sales this month yet.</p>
                  )}
                </div>
              )}
            </LeafCard>
          )}
          {s?.sales?.stockValue && !s.stockAlerts && vis('sales') && (
            <LeafCard className={cn(HALF, 'md:col-span-1')} style={{ order: pos('sales') }}>
              <TileHead sub="At weighted average cost" to="/inventory/valuation" link="Stock value">
                Stock value
              </TileHead>
              <p className="text-[26px] font-light tracking-[-0.03em] tabular-nums">
                {naira(s.sales.stockValue.total)}
              </p>
              <ul className={listClass}>
                {s.sales.stockValue.byLocation.map((l) => (
                  <li key={l.locationId} className={rowClass}>
                    <span>{l.locationName}</span>
                    <span className="font-medium tabular-nums">{naira(l.value)}</span>
                  </li>
                ))}
              </ul>
            </LeafCard>
          )}
          <RoleActions
            heldCarts={s?.heldCarts}
            tasksDueToday={s?.farm?.tasksDueToday}
            className={field ? 'md:col-span-2 lg:col-span-6' : FULL}
            style={{ order: s?.sales && vis('sales') ? pos('sales') : 0 }}
          />
          {/* Attention comes first in the page, so a phone, a keyboard and a screen reader reach it before the chart; on a wide screen it sits in the right-hand column beside the chart. */}
          {data.attention && data.attention.length > 0 && (
            <LeafCard
              tone="attn"
              aria-label="Needs your attention"
              className={
                s?.salesTrend
                  ? 'md:col-span-2 lg:col-span-5 lg:col-start-8 xl:col-span-4 xl:col-start-9'
                  : field
                    ? 'md:col-span-2 lg:col-span-6'
                    : HALF
              }
              style={{ order: attentionOrder }}
            >
              <div>
                <LeafTitle>Needs your attention</LeafTitle>
                <p className="card-sub">Most urgent first</p>
              </div>
              <ul className="grid gap-2">
                {data.attention.slice(0, ATTENTION_SHOWN).map((a) => (
                  <AttentionRow key={a.key} a={a} />
                ))}
              </ul>
              {data.attention.length > ATTENTION_SHOWN && (
                <div className="t-acc" data-open={allAttention}>
                  {/* The rest of the list folds open (transitions.dev "accordion expand"); while folded it cannot be reached. */}
                  <div className="t-acc-panel" id="attention-more" inert={!allAttention}>
                    <div className="t-acc-panel-inner">
                      <ul className="grid gap-2 pt-2">
                        {data.attention.slice(ATTENTION_SHOWN).map((a) => (
                          <AttentionRow key={a.key} a={a} />
                        ))}
                      </ul>
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-expanded={allAttention}
                    aria-controls="attention-more"
                    onClick={() => setAllAttention(!allAttention)}
                    className="t-acc-head mt-1 inline-flex min-h-11 items-center gap-1.5 rounded-xl px-3 text-left text-[13px] font-medium text-white underline-offset-4 pointer-coarse:min-h-12 hover:underline"
                  >
                    {allAttention
                      ? 'Show only the most urgent'
                      : `Show ${data.attention.length - ATTENTION_SHOWN} more`}
                    <span className="t-acc-chevron" aria-hidden="true">
                      <svg
                        viewBox="0 0 16 16"
                        className="size-4"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M4 6.5L8 10.5L12 6.5" />
                      </svg>
                    </span>
                  </button>
                </div>
              )}
            </LeafCard>
          )}

          {(!data.attention || data.attention.length === 0) && (
            <LeafCard
              aria-label="Needs your attention"
              className={
                s?.salesTrend
                  ? 'md:col-span-2 lg:col-span-5 lg:col-start-8 xl:col-span-4 xl:col-start-9'
                  : field
                    ? 'md:col-span-2 lg:col-span-6'
                    : HALF
              }
              style={{ order: attentionOrder }}
            >
              <LeafTitle>Needs your attention</LeafTitle>
              <p className="flex items-center gap-3 text-[13.5px]">
                <span className="list-ico ok">
                  <CircleCheck className="size-[18px]" aria-hidden />
                </span>
                Nothing needs you right now.
              </p>
            </LeafCard>
          )}

          {s?.salesTrend && vis('salesTrend') && (
            <LeafCard
              className="md:col-span-2 lg:col-span-7 xl:col-span-8"
              style={{ order: pos('salesTrend') }}
            >
              <TileHead sub="Money in each day for 14 days, by store, selling prices">
                Sales
              </TileHead>
              <TrendChart
                days={s.salesTrend.days}
                series={s.salesTrend.series.map((x) => ({
                  key: x.locationId,
                  unitCode: x.unitCode,
                  name: x.name,
                  values: x.values,
                }))}
                description={`Bar chart of money in each day for the last 14 days${
                  s.salesTrend.series.length > 0
                    ? `, for ${s.salesTrend.series.map((x) => x.name).join(' and ')}`
                    : ''
                }.`}
              />
            </LeafCard>
          )}

          {s?.stockAlerts && vis('stockAlerts') && (
            <LeafCard
              className="md:col-span-1 lg:col-span-6 xl:col-span-4"
              style={{ order: pos('stockAlerts') }}
            >
              <TileHead
                sub="Worst first"
                to="/inventory?status=ATTENTION"
                link={`See all ${s.stockAlerts.total}`}
              >
                Stock health
              </TileHead>
              <dl className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['Low', 'LOW'],
                    ['Out soon', 'OUT_SOON'],
                    ['Out', 'OUT'],
                  ] as const
                ).map(([word, level]) => (
                  <div key={level} className="rounded-[13px] bg-surface-2 px-3.5 py-3">
                    <dt className="text-[12.5px] text-ink-2">{word}</dt>
                    <dd className="mt-1 text-2xl font-light tabular-nums">
                      {s.stockAlerts!.items.filter((i) => i.level === level).length}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="text-pretty text-xs text-ink-3">
                Low: at or below its reorder level. Out soon: far below it. Out: none left.
              </p>
              <ul className="grid">
                {s.stockAlerts.items.map((i) => (
                  <li key={`${i.productId}-${i.locationName}`} className="list-row">
                    <span className={cn('list-ico', i.level === 'LOW' ? 'warn' : 'bad')}>
                      <Boxes className="size-4" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-medium">{i.name}</span>
                      <span className="block text-xs text-ink-3">{i.locationName}</span>
                    </span>
                    <LeafBadge tone={i.level === 'LOW' ? 'low' : 'out'}>
                      {i.level === 'OUT' ? 'Out' : i.level === 'OUT_SOON' ? 'Out soon' : 'Low'} ·{' '}
                      {qty(i.qtyOnHand)}
                    </LeafBadge>
                  </li>
                ))}
              </ul>
              {s.sales?.stockValue && (
                <div className="mt-auto border-t border-line pt-3 text-[13px]">
                  <p className="flex items-center justify-between gap-3">
                    <Link to="/inventory/valuation" className={linkClass}>
                      Stock value (at cost)
                    </Link>
                    <span className="font-semibold tabular-nums">
                      {naira(s.sales.stockValue.total)}
                    </span>
                  </p>
                  <p className="text-xs text-ink-3">At weighted average cost</p>
                  <ul
                    className="mt-1.5 grid gap-0.5 text-[12.5px]"
                    aria-label="Stock value by place"
                  >
                    {s.sales.stockValue.byLocation.map((l) => (
                      <li key={l.locationId} className="flex justify-between gap-3">
                        <span className="text-ink-2">{l.locationName}</span>
                        <span className="tabular-nums">{naira(l.value)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </LeafCard>
          )}

          {s?.byStore && s.byStore.length > 0 && vis('byStore') && (
            <LeafCard className={HALF} style={{ order: pos('byStore') }}>
              <TileHead sub={`Money in${rangeText}`}>By store</TileHead>
              <ul className={listClass}>
                {s.byStore.map((r) => (
                  <li key={r.label} className={rowClass}>
                    <span>{r.label}</span>
                    <span className="font-medium tabular-nums">
                      {naira(r.netAfterReturns ?? r.netRevenue ?? r.revenue ?? r.amount)}
                    </span>
                  </li>
                ))}
              </ul>
            </LeafCard>
          )}

          {s?.receivables && vis('receivables') && (
            <LeafCard className={HALF} style={{ order: pos('receivables') }}>
              <TileHead sub="Credit customers" to="/customers/receivables" link="See who owes">
                Money owed to us
              </TileHead>
              <dl className="grid grid-cols-2 gap-4 xl:grid-cols-3">
                <Stat
                  big
                  term="Total owed"
                  value={naira(s.receivables.total)}
                  className="col-span-2 xl:col-span-1"
                />
                <Stat
                  term="Overdue"
                  value={<span className="text-bad-fg">{naira(s.receivables.overdue)}</span>}
                  hint={plural(s.receivables.overdueCustomers, 'customer')}
                />
                <Stat
                  term="Credit paused"
                  value={s.receivables.pausedCustomers}
                  hint={s.receivables.pausedCustomers === 1 ? 'customer' : 'customers'}
                />
              </dl>
              {s.receivables.buckets && <AgingBars buckets={s.receivables.buckets} />}
              {s.receivables.nearLimit.length > 0 && (
                <p className="text-[12.5px] text-ink-3">
                  <span className="chip warn mr-1.5">
                    <span aria-hidden="true">!</span>
                    Near their limit
                  </span>
                  {s.receivables.nearLimit.map((c) => `${c.name} (${c.usedPct}%)`).join(', ')}
                </p>
              )}
            </LeafCard>
          )}

          {s?.farm && vis('farm') && (
            <LeafCard
              className={field ? FULL : 'md:col-span-1 lg:col-span-6 xl:col-span-5'}
              style={{ order: pos('farm') }}
            >
              <TileHead sub={farmScope} to="/farms" link="Open farm">
                Farms today
              </TileHead>
              <div className={field ? 'grid items-start gap-4 lg:grid-cols-2' : 'contents'}>
                <FarmScene farm={s.farm} periodWord={PERIOD_WORD[period]} />
                <div className={field ? 'grid gap-4' : 'contents'}>
                  <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
                    <Stat term="Tasks due today" value={s.farm.tasksDueToday} />
                    <Stat
                      term="Treatments planned this week"
                      value={s.farm.treatmentsPlannedThisWeek}
                    />
                    <Stat term="Not yet shared out (kg)" value={qty(s.farm.toShareOutKg)} />
                    {me?.role === 'FARM_MANAGER' && (
                      <div className="col-span-2">
                        <UnusedInputsCard compact />
                      </div>
                    )}
                    <Stat term="Equipment due for service" value={s.farm.equipmentDueForService} />
                    <Stat term="Requisitions in progress" value={s.farm.requisitionsOpen} />
                  </dl>
                  <CyclesGlance />
                  {s.farm.sharedOutPct !== null && s.farm.sharedOutPct !== undefined && (
                    <ProgressBar
                      value={s.farm.sharedOutPct}
                      label="of what was harvested has been shared out"
                    />
                  )}
                </div>
              </div>
            </LeafCard>
          )}

          {glance.length > 0 && !supplyShown && (
            <Glance
              sentences={glance}
              className="md:col-span-1 lg:col-span-6 xl:col-span-4"
              style={{ order: pos('stockAlerts') }}
            />
          )}
          {s?.supply && vis('supply') && (
            <div
              className={cn(
                'grid content-start gap-3 lg:gap-4',
                field ? FULL : 'md:col-span-1 lg:col-span-6 xl:col-span-3',
              )}
              style={{ order: pos('supply') }}
            >
              {glance.length > 0 && <Glance sentences={glance} />}
              <LeafCard>
                <TileHead
                  sub="Produce to buyers and our own stores"
                  to="/supply"
                  link="Open supply"
                >
                  Supply {PERIOD_WORD[period]}
                </TileHead>
                <div className="flex flex-wrap items-end gap-6">
                  <div>
                    <p className="text-[30px] font-light tracking-[-0.03em] tabular-nums">
                      {qty(s.supply.suppliedKg)}
                    </p>
                    <p className="text-xs text-ink-3">Supplied (kg)</p>
                  </div>
                </div>
                <dl className={cn('grid grid-cols-2 gap-x-6 gap-y-3', field && 'lg:grid-cols-4')}>
                  <Stat term="Waiting to be sourced" value={s.supply.ordersOrdered} />
                  <Stat term="Sourced, ready to go" value={s.supply.ordersSourced} />
                  <Stat term="Out for delivery" value={s.supply.ordersOut} />
                  <Stat
                    term="Due today or tomorrow"
                    value={s.supply.deliveriesDueTodayOrTomorrow}
                  />
                  <Stat
                    term="Waste (kg)"
                    value={qty(s.supply.wasteKg)}
                    hint={
                      s.supply.wastePct ? `${s.supply.wastePct}% of what was collected` : undefined
                    }
                  />
                  <Stat
                    term="Available from our farms (kg)"
                    value={qty(s.supply.availableFromFarmsKg)}
                  />
                  {s.supply.deliveredNotInvoiced !== undefined && (
                    <Stat term="Delivered, not invoiced" value={s.supply.deliveredNotInvoiced} />
                  )}
                </dl>
              </LeafCard>
            </div>
          )}

          {s?.advisory && vis('advisory') && (
            <div
              className={cn(
                'md:col-span-1 lg:col-span-6 xl:col-span-4',
                stackTills && 'grid content-start gap-3 lg:gap-4',
              )}
              style={{ order: pos('advisory') }}
            >
              {/* With a manager's one-line Tills underneath, the two share this column. */}
              <LeafCard className={stackTills ? undefined : 'h-full'}>
                <TileHead
                  sub={rangeText ? rangeText.slice(3) : undefined}
                  to="/advisory"
                  link="Open advisory"
                >
                  Advisory
                </TileHead>
                {s.advisory.consultations !== undefined && (
                  <dl className="grid grid-cols-3 gap-4">
                    <Stat big term="Consultations" value={s.advisory.consultations} />
                    <Stat big term="Prescriptions" value={s.advisory.prescriptions ?? 0} />
                    <Stat
                      big
                      term="Led to a sale"
                      value={
                        s.advisory.conversionPct === null || s.advisory.conversionPct === undefined
                          ? '—'
                          : `${s.advisory.conversionPct}%`
                      }
                    />
                  </dl>
                )}
                <p className="flex flex-wrap items-center gap-2 text-[13px]">
                  <Stethoscope className="size-4 text-ink-3" aria-hidden />
                  <Link to="/advisory/follow-ups" className={linkClass}>
                    {s.advisory.followUpsDueThisWeek} follow-up
                    {s.advisory.followUpsDueThisWeek === 1 ? '' : 's'} due this week
                  </Link>
                  {s.advisory.followUpsOverdue > 0 &&
                    `, ${s.advisory.followUpsOverdue} already late`}
                </p>
                {s.advisory.topProblems && s.advisory.topProblems.length > 0 && (
                  <ul className={listClass} aria-label="Most common problems">
                    {s.advisory.topProblems.map((p) => (
                      <li key={`${p.problem}-${p.host}`} className={rowClass}>
                        <span>
                          {p.problem}
                          <span className="text-ink-3"> · {p.host}</span>
                        </span>
                        <span className="font-medium">
                          {p.consultations}{' '}
                          <span className="font-normal text-ink-3">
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
                  <ul className={listClass} aria-label="Prescriptions you issued">
                    {s.advisory.recentPrescriptions.map((r) => (
                      <li key={r.id} className={rowClass}>
                        <Link to={`/advisory/prescriptions/${r.id}`} className={linkClass}>
                          {r.number}
                        </Link>
                        <span className="text-ink-3">· {r.customerName ?? 'no customer'}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </LeafCard>
              {stackTills && tillsCard()}
            </div>
          )}

          {s?.finance && vis('finance') && (
            <LeafCard className={HALF} style={{ order: pos('finance') }}>
              <TileHead
                sub={rangeText ? `Totals only${rangeText}` : 'Totals only'}
                to="/finance"
                link="Open finance"
              >
                Revenue by unit
              </TileHead>
              <UnitMeters
                rows={s.finance.revenueByUnit.map((u) => ({
                  id: u.unitId,
                  hue: unitHue(u.code, u.type),
                  name: u.name,
                  value: u.revenue,
                }))}
              />
              <p className="text-xs text-ink-3">
                Stock moved between GDAS units is valued at cost and left out of revenue.
              </p>
            </LeafCard>
          )}
          {s?.finance && vis('finance') && (
            <LeafCard
              className="md:col-span-1 lg:col-span-6 xl:col-span-4"
              style={{ order: pos('payroll') }}
            >
              <TileHead
                sub={s.finance.company ? `Admin only${rangeText}` : `By unit${rangeText}`}
                to="/finance/pnl"
                link="Open P&L"
              >
                {s.finance.company ? 'Consolidated P&L' : 'Result by unit'}
              </TileHead>
              {s.finance.company && (
                <dl className="grid gap-1">
                  <Stat term="Revenue (all units)" value={naira(s.finance.company.revenue)} />
                  <Stat
                    term="Checks"
                    value={
                      s.finance.company.transfersBalanced ? (
                        <LeafBadge tone="ok">Balanced</LeafBadge>
                      ) : (
                        <LeafBadge tone="out">Does not balance</LeafBadge>
                      )
                    }
                    hint="Stock moved between our own units adds up"
                  />
                </dl>
              )}
              <ul className={listClass} aria-label="Result by unit, best first">
                {s.finance.unitResults
                  .filter((u) => !dec(u.result).isZero())
                  .map((u) => (
                    <li key={u.unitId} className={rowClass}>
                      <span>{u.name}</span>
                      <span
                        className={cn(
                          'font-medium tabular-nums',
                          Number(u.result) < 0 && 'text-bad-fg',
                        )}
                      >
                        {naira(u.result)}
                      </span>
                    </li>
                  ))}
              </ul>
              <NothingYet
                names={s.finance.unitResults
                  .filter((u) => dec(u.result).isZero())
                  .map((u) => u.name)}
                all={s.finance.unitResults.length}
                empty="No results in this period yet."
              />

              {s.finance.company && (
                <p className="mt-auto flex items-baseline justify-between gap-3 border-t border-line pt-3">
                  <span className="text-[13.5px] font-medium">Net result</span>
                  <span
                    className={cn(
                      'text-[22px] font-semibold tracking-[-0.02em] tabular-nums',
                      Number(s.finance.company.result) < 0 ? 'text-bad-fg' : 'text-brand-text',
                    )}
                  >
                    <span aria-hidden="true">
                      {Number(s.finance.company.result) < 0 ? '▼ ' : '▲ '}
                    </span>
                    {naira(s.finance.company.result)}
                  </span>
                </p>
              )}
            </LeafCard>
          )}

          {s?.payroll && vis('payroll') && (
            <LeafCard
              className="md:col-span-1 lg:col-span-6 xl:col-span-4"
              style={{ order: pos('payroll') }}
            >
              <TileHead sub="Current runs" to="/payroll" link="Open payroll">
                Payroll
              </TileHead>
              <div className="grid grid-cols-2 gap-2.5">
                <Kpi
                  icon={Wallet}
                  label="Cost this month"
                  value={naira(s.payroll.costThisMonth)}
                  className="[&_.kpi-value]:my-2 [&_.kpi-value]:text-2xl"
                />
                <Kpi
                  icon={Banknote}
                  label="Advances owed back"
                  value={naira(s.payroll.advancesOutstanding)}
                  caption={`${s.payroll.advancesRunning} running`}
                  className="[&_.kpi-value]:my-2 [&_.kpi-value]:text-2xl"
                />
                <Kpi
                  icon={Users}
                  label="Runs in progress"
                  value={
                    s.payroll.runsInProgress.draft +
                    s.payroll.runsInProgress.inReview +
                    s.payroll.runsInProgress.approved +
                    s.payroll.runsInProgress.partlyPaid
                  }
                  caption={`${s.payroll.runsInProgress.inReview} waiting for approval`}
                  className="[&_.kpi-value]:my-2 [&_.kpi-value]:text-2xl"
                />
                <Kpi
                  label="Weekly-paid staff with no attendance"
                  value={s.payroll.weeklyAttendanceMissing}
                  className="[&_.kpi-value]:my-2 [&_.kpi-value]:text-2xl"
                />
              </div>
              {s.payroll.nextPayDates.length > 0 && (
                <div>
                  <h3 className="mb-1 text-xs font-medium text-ink-3">Next pay dates</h3>
                  <ul className="grid">
                    {s.payroll.nextPayDates.map((r) => (
                      <li key={r.id} className="list-row">
                        <span className="list-ico brand">
                          <Banknote className="size-4" aria-hidden />
                        </span>
                        <span className="min-w-0 flex-1">
                          <Link
                            to={`/payroll/runs/${r.id}`}
                            className={cn(linkClass, 'text-[13px]')}
                          >
                            {r.number}
                          </Link>
                          <span className="block text-xs text-ink-3">
                            {label(r.frequency)} · pay date {date(r.payDate)}
                          </span>
                        </span>
                        <span className="chip">{label(r.status)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </LeafCard>
          )}

          {tillsShown && !stackTills && tillsCard(HALF, { order: pos('myShift') })}

          {s?.overdueCredit && s.overdueCredit.length > 0 && vis('overdueCredit') && (
            <LeafCard className={HALF} style={{ order: pos('overdueCredit') }}>
              <TileHead sub="Credit customers past their due date">
                Customers at your store who are overdue
              </TileHead>
              <ul className={listClass}>
                {s.overdueCredit.map((c) => (
                  <li key={`${c.customerName}-${c.dueDate}`} className={rowClass}>
                    <span>
                      {c.customerName}
                      <span className="text-ink-3"> · {c.daysOverdue} days overdue</span>
                    </span>
                    <span className="font-medium tabular-nums">{naira(c.amountDue)}</span>
                  </li>
                ))}
              </ul>
            </LeafCard>
          )}

          {data.placeholder && (
            <p className={cn(FULL, 'insight flex items-start gap-2')} style={{ order: 101 }}>
              <Sparkles className="mt-0.5 size-4 shrink-0" aria-hidden />
              More information will appear here as the other parts of the system are switched on.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * Your own till (docs/modules/dashboards-reports §2): when it opened and what the drawer should hold. A shift opened on
 * an earlier business day is flagged with a symbol and words and the button becomes "Close the day"; a shift left open
 * means the cash for those days has not been counted.
 */
function MyShift({ shift }: { shift: { openedAt: string; expectedCashNow: string } }) {
  const { can } = useAuth();
  const today = businessDate();
  const opened = businessDate(new Date(shift.openedAt));
  const days = Math.round((Date.parse(today) - Date.parse(opened)) / 86_400_000);
  const stale = days > 0;
  return (
    <div className="grid justify-items-start gap-2">
      {stale && (
        <LeafBadge tone="low">
          Open for {days} {days === 1 ? 'day' : 'days'}
        </LeafBadge>
      )}
      <p className="text-[13.5px] text-pretty">
        Your shift opened {dateTime(shift.openedAt)}. The drawer should hold{' '}
        <strong className="font-semibold">{naira(shift.expectedCashNow)}</strong>.
        {stale && ' Count the cash and close it before you start a new day.'}
      </p>
      <span className="flex flex-wrap gap-2">
        {stale && can('update', 'Shift') && (
          <Button asChild className="pointer-coarse:min-h-12">
            <Link to="/sales?close=1">Close the day</Link>
          </Button>
        )}
        <Button asChild variant={stale ? 'outline' : 'default'} className="pointer-coarse:min-h-12">
          <Link to="/sales">Open the till</Link>
        </Button>
      </span>
    </div>
  );
}

/**
 * The farms drawn as a plot (templates/dashboard.html "Farms today"): the plants show how far things are (bearing fruit
 * when something was harvested in the period, growing while a cycle is going, bare when none is), and chips on the
 * drawing carry the figures to act on: the harvest and any late tasks.
 */
function FarmScene({ farm, periodWord }: { farm: FarmSection; periodWord: string }) {
  const harvested = dec(farm.harvestedKg || '0');
  const status = harvested.gt(0) ? 'HARVESTING' : farm.activeCycles > 0 ? 'GROWING' : 'CLOSED';
  return (
    <div className="plot-scene [&_svg]:mx-auto [&_svg]:max-h-[220px]">
      <PlotDrawing status={status} />
      <span className="scene-chip left-3 top-3">
        <Sprout className="size-3.5 text-brand-text" aria-hidden />
        {farm.activeCycles} crop {farm.activeCycles === 1 ? 'cycle' : 'cycles'} going
      </span>
      {farm.tasksOverdue > 0 && (
        <span className="scene-chip right-3 top-[38%]">
          <TriangleAlert className="size-3.5 text-warn-fg" aria-hidden />
          {farm.tasksOverdue} {farm.tasksOverdue === 1 ? 'task' : 'tasks'} late
        </span>
      )}
      <span className="scene-chip bottom-3 left-3">
        <ShoppingBasket className="size-3.5 text-brand-text" aria-hidden />
        {harvested.gt(0)
          ? `Harvested ${qty(farm.harvestedKg)} kg ${periodWord}`
          : `No harvest ${periodWord}`}
      </span>
    </div>
  );
}

/** "This week at a glance" (templates/dashboard.html): a few true sentences from figures already on the page. */
function Glance({
  sentences,
  className,
  style,
}: {
  sentences: ReturnType<typeof glanceSentences>;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <section
      className={cn('insight grid content-start gap-2 self-start', className)}
      style={style}
      aria-labelledby="glance-title"
    >
      <h2 id="glance-title" className="flex items-center gap-2 text-[14px] font-semibold">
        <Sparkles className="size-4" aria-hidden />
        This week at a glance
      </h2>
      <ul className="grid gap-1.5 text-[13px] leading-normal">
        {sentences.map((parts, i) => (
          <li key={i}>
            {parts.map((p, j) =>
              typeof p === 'string' ? (
                p
              ) : (
                <strong key={j} className="font-semibold">
                  {p.strong}
                </strong>
              ),
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Revenue per unit as meter rows (template "Revenue by unit"): the unit's colour swatch and name, a bar in that colour
 * against the biggest unit, and the amount.
 */
function UnitMeters({
  rows,
}: {
  rows: { id: string; hue: UnitHue; name: string; value: string }[];
}) {
  const shown = rows.filter((r) => !dec(r.value).isZero());
  const max = Math.max(...shown.map((r) => Math.abs(Number(r.value))), 0);
  return (
    <>
      <ul className="grid gap-3.5">
        {shown.map((r) => {
          const pct = max > 0 ? Math.round((Math.abs(Number(r.value)) / max) * 100) : 0;
          return (
            <li
              key={r.id}
              className="grid grid-cols-[minmax(0,148px)_1fr_auto] items-center gap-3 text-[12.5px]"
            >
              <span className="flex min-w-0 items-center gap-2">
                <i
                  aria-hidden="true"
                  className="size-2.5 shrink-0 rounded-[3px]"
                  style={{ background: unitColour(r.hue) }}
                />
                <span className="truncate">{r.name}</span>
              </span>
              <span className="progress h-4 rounded-md" aria-hidden="true">
                <span
                  className="rounded-md"
                  style={{ width: `${pct}%`, background: unitColour(r.hue) }}
                />
              </span>
              <span className="text-right font-medium tabular-nums">{naira(r.value)}</span>
            </li>
          );
        })}
      </ul>
      <NothingYet
        names={rows.filter((r) => dec(r.value).isZero()).map((r) => r.name)}
        all={rows.length}
        empty="No revenue in this period yet."
      />
    </>
  );
}

/** Units with nothing to show in the period, named in one quiet line instead of a row of zeros each. */
function NothingYet({ names, all, empty }: { names: string[]; all: number; empty: string }) {
  if (names.length === 0) return null;
  return (
    <p className="text-[12.5px] text-ink-3">
      {names.length === all ? empty : `Nothing yet for ${names.join(', ')}.`}
    </p>
  );
}

/** What credit customers owe by how late it is (templates/dashboard.html "Receivables"): one bar per age band. */
function AgingBars({ buckets }: { buckets: Record<string, string | undefined> }) {
  const bands = [
    { key: 'current', label: 'Current', value: dec(buckets.CURRENT ?? '0') },
    { key: 'd30', label: '1–30 days', value: dec(buckets.D1_30 ?? '0') },
    { key: 'd60', label: '31–60 days', value: dec(buckets.D31_60 ?? '0') },
    {
      key: 'd61',
      label: '61+ days',
      value: dec(buckets.D61_90 ?? '0').plus(buckets.D90_PLUS ?? '0'),
    },
  ];
  const max = Math.max(...bands.map((b) => Number(b.value)), 0);
  return (
    <ul className="grid grid-cols-4 items-end gap-4" aria-label="Owed by how late it is">
      {bands.map((b, i) => {
        const pct = max > 0 ? Math.max(4, Math.round((Number(b.value) / max) * 100)) : 4;
        return (
          <li key={b.key} className="grid justify-items-center gap-1.5 text-center">
            <span className="text-xs font-medium tabular-nums">{naira(b.value.toFixed(2))}</span>
            <span className="flex h-24 w-full max-w-14 items-end">
              <span
                aria-hidden="true"
                className="w-full rounded-md"
                style={{ height: `${pct}%`, background: `var(--age-${i})` }}
              />
            </span>
            <span className="text-xs text-ink-3">{b.label}</span>
          </li>
        );
      })}
    </ul>
  );
}
