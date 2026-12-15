import { useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  Banknote,
  Check,
  Download,
  FileText,
  Landmark,
  Minus,
  Plus,
  RefreshCw,
  Search,
  TriangleAlert,
  Users,
} from 'lucide-react';
import { addBusinessDays, businessDate, dec } from '@gdas/shared';
import { ConfirmDialog, Empty, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Button, buttonVariants } from '@/components/ui/button';
import { SendButton } from '@/components/ui/send-button';
import { Badge, Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Banner, Kpi, LeafBadge, LeafCard, LeafTitle } from '@/components/ui/leaf';
import { StepIndicator } from '@/components/ui/step-indicator';
import { apiFetch } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { date, label, naira } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';
import { cn } from '@/lib/utils';
import { RUN_TONE } from './shared';

/** A titled card, in the same look as the rest of the screen. */
function Panel({
  title,
  actions,
  className,
  children,
}: {
  title: string;
  actions?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <LeafCard className={`gap-3 ${className ?? ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <LeafTitle>{title}</LeafTitle>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children}
    </LeafCard>
  );
}

interface RunItem {
  id: string;
  number: string;
  frequency: 'MONTHLY' | 'WEEKLY';
  periodStart: string;
  periodEnd: string;
  payDate: string;
  status: string;
  lineCount: number;
  totals: { netPay?: string } | null;
}

const lastDayOf = (month: string): string => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};

export function RunsPage() {
  const list = useGet<RunItem[]>('/payroll/runs');
  const [adding, setAdding] = useState(false);
  return (
    <section>
      <PageHeader
        title="Payroll runs"
        description="Prepare a run, send it for the Admin's approval, then pay it. The Admin approves every run."
        actions={
          !adding && (
            <Button onClick={() => setAdding(true)}>
              <Plus aria-hidden /> New run
            </Button>
          )
        }
      />
      {adding && <NewRun onDone={() => setAdding(false)} />}
      <p className="mb-4 text-sm text-muted-foreground">
        A run takes each person's pay from their record: the monthly salary, or the weekly pay or
        day or hour rate with the attendance.{' '}
        <Link className="font-medium text-foreground underline" to="/payroll/employees">
          Set or change pay under Employees
        </Link>
        .
      </p>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data && list.data.length === 0 && <Empty title="No payroll runs yet" />}
      {list.data && list.data.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Run</Th>
              <Th>Period</Th>
              <Th>Pay date</Th>
              <Th className="text-right">People</Th>
              <Th className="text-right">Net pay</Th>
              <Th>State</Th>
            </tr>
          </thead>
          <tbody>
            {list.data.map((r) => (
              <tr key={r.id}>
                <Td>
                  <Link
                    className="font-medium underline-offset-4 hover:underline"
                    to={`/payroll/runs/${r.id}`}
                  >
                    {r.number}
                  </Link>
                </Td>
                <Td>
                  {date(r.periodStart)} to {date(r.periodEnd)}
                </Td>
                <Td>{date(r.payDate)}</Td>
                <Td className="text-right tabular-nums">{r.lineCount}</Td>
                <Td className="text-right tabular-nums">{naira(r.totals?.netPay)}</Td>
                <Td>
                  <Badge tone={RUN_TONE[r.status] ?? 'neutral'}>{label(r.status)}</Badge>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </section>
  );
}

function NewRun({ onDone }: { onDone: () => void }) {
  const [frequency, setFrequency] = useState<'MONTHLY' | 'WEEKLY'>('MONTHLY');
  const [month, setMonth] = useState(businessDate().slice(0, 7));
  const [monday, setMonday] = useState('');
  const [payDate, setPayDate] = useState('');
  const start = frequency === 'MONTHLY' ? `${month}-01` : monday;
  const end = frequency === 'MONTHLY' ? lastDayOf(month) : monday ? addBusinessDays(monday, 6) : '';
  const pay = payDate || (frequency === 'MONTHLY' ? end : monday ? addBusinessDays(monday, 4) : '');
  const create = useAction<{ id: string }>(
    () => ({
      path: '/payroll/runs',
      body: { frequency, periodStart: start, periodEnd: end, payDate: pay },
    }),
    { invalidate: ['/payroll/runs'], onSuccess: () => onDone() },
  );
  return (
    <Panel title="New payroll run" className="mb-5">
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <Field label="Paid" htmlFor="nr-freq" className="w-44">
          <Select
            id="nr-freq"
            value={frequency}
            onChange={(e) => setFrequency(e.target.value as 'MONTHLY' | 'WEEKLY')}
          >
            <option value="MONTHLY">Monthly</option>
            <option value="WEEKLY">Weekly</option>
          </Select>
        </Field>
        {frequency === 'MONTHLY' ? (
          <Field label="Month" htmlFor="nr-month" className="w-44">
            <Input
              id="nr-month"
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
            />
          </Field>
        ) : (
          <Field label="Week starting (a Monday)" htmlFor="nr-monday" className="w-52">
            <Input
              id="nr-monday"
              type="date"
              value={monday}
              onChange={(e) => setMonday(e.target.value)}
            />
          </Field>
        )}
        <Field label="Pay date" htmlFor="nr-pay" className="w-44">
          <Input id="nr-pay" type="date" value={pay} onChange={(e) => setPayDate(e.target.value)} />
        </Field>
        <Button type="submit" disabled={!start || !end || !pay || create.isPending}>
          Create run
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </form>
      {start && end && (
        <p className="mt-2 text-sm text-muted-foreground">
          Covers {date(start)} to {date(end)}.
        </p>
      )}
      <ErrorNote error={create.error} />
    </Panel>
  );
}

// ------------------------------------------------------------------------------------------------ one run

/** Where a check on a run line is put right: attendance for hours, the employee's record for everything else. */
function fixFor(code: string, employeeId: string): { to: string; label: string } {
  if (code === 'NO_PAY') return { to: `/payroll/employees/${employeeId}`, label: 'Set pay' };
  if (code === 'NO_ATTENDANCE' || code === 'OVERTIME_SPIKE')
    return { to: '/payroll/attendance', label: 'Open attendance' };
  return { to: `/payroll/employees/${employeeId}`, label: 'Open employee' };
}

interface Line {
  id: string;
  version: number;
  employee: { id: string; fullName: string; staffCode: string; designation?: string | null };
  unitName: string;
  basic: string;
  allowances: string;
  overtime: string;
  gross: string;
  pensionEmployee: string;
  paye: string;
  nhf: string;
  advanceRecovery: string;
  otherDeductionsTotal: string;
  netPay: string;
  broughtForward: string;
  salaryDue: string;
  amountPaid: string;
  balanceRetained: string;
  comment: string | null;
  adminComment: string | null;
  flags: string[];
  highlightForAdmin: boolean;
  bankDetailsChanged: boolean;
  hasBankDetails?: boolean;
  /** What the person still owes on their advances. */
  advanceBalance?: string;
  manuallyAdjusted: boolean;
  /** Things the Admin should look at on this line, in plain words (the server decides; the limits are settings). */
  checks?: { code: string; text: string }[];
}
interface Adjustment {
  id: string;
  employeeId: string;
  kind: string;
  amount: string;
  reason: string;
}
interface Run {
  id: string;
  number: string;
  frequency: string;
  status: string;
  periodStart: string;
  periodEnd: string;
  payDate: string;
  rejectedNote: string | null;
  preparedByName?: string | null;
  taxRuleSetName: string | null;
  taxRulesSignedOff: boolean;
  taxRuleEffectiveFrom?: string | null;
  totals: {
    gross: string;
    netPay: string;
    remittances: { paye: string; pensionEmployee?: string };
    employerCost: string;
  } | null;
  /** Against the previous paid run of the same kind. */
  comparison?: {
    previousNumber: string | null;
    grossChangePct: string | null;
    joined: number;
    left: number;
  };
  lines: Line[];
  adjustments: Adjustment[];
}

const RUN_STEPS = ['Hours & changes in', 'Calculated', 'Review & approve', 'Send payslips'];

/**
 * Where a run is in its story. A draft already has its hours in and its pay worked out, so it waits at "Calculated" for the
 * person to send it on. Payslips can go out any time after approval, so "Send payslips" stays the current step until the run is
 * locked. A cancelled run has no steps.
 */
const RUN_STEP_OF: Record<string, number> = {
  DRAFT: 1,
  IN_REVIEW: 2,
  APPROVED: 3,
  PARTIALLY_PAID: 3,
  PAID: 3,
  LOCKED: 4,
};

const monthYear = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
const runTitle = (r: Run) =>
  r.frequency === 'MONTHLY'
    ? `${monthYear(r.periodStart)} · monthly`
    : `Week of ${date(r.periodStart)} · weekly`;

/** What sits under the gross figure: the change since the last paid run, in words and a symbol. */
function grossChange(c: Run['comparison']): string {
  if (!c?.previousNumber) return 'First run: nothing to compare with';
  if (c.grossChangePct === null) return `Nothing to compare with ${c.previousNumber}`;
  const v = dec(c.grossChangePct);
  if (v.isZero()) return `No change vs ${c.previousNumber}`;
  return `${v.gt(0) ? '▲ +' : '▼ −'}${v.abs().toFixed(1)}% vs ${c.previousNumber}`;
}

/** ₦4,860,000.00 as the big figure and its kobo, the way the template's KPI tiles show money. */
function MoneyKpi({
  title,
  icon,
  value,
  caption,
  tone = 'white',
}: {
  title: string;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  value: string;
  caption?: string;
  tone?: 'white' | 'brand';
}) {
  const text = naira(value);
  const dot = text.lastIndexOf('.');
  return (
    <div role="group" aria-label={title}>
      <Kpi
        tone={tone}
        icon={icon}
        label={title}
        value={dot > 0 ? text.slice(0, dot) : text}
        unit={dot > 0 ? text.slice(dot) : undefined}
        caption={caption}
        className="h-full"
      />
    </div>
  );
}

const sum = (lines: Line[], pick: (l: Line) => (string | null | undefined)[]) =>
  lines.reduce((a, l) => pick(l).reduce((b, v) => b.plus(v ?? 0), a), dec(0)).toFixed(2);
const blank = (v: string) => (dec(v).isZero() ? '—' : naira(v));

export function RunDetailPage() {
  const { id = '' } = useParams();
  const { me } = useAuth();
  const admin = me?.role === 'ADMIN';
  const q = useGet<Run>(`/payroll/runs/${id}`);
  const r = q.data;
  const refresh = [`/payroll/runs/${id}`, '/payroll/runs'];
  const post = (suffix: string, body?: object) => ({
    path: `/payroll/runs/${id}/${suffix}`,
    ...(body ? { body } : {}),
  });
  const recalc = useAction(() => post('recalculate'), { invalidate: refresh });
  const submit = useAction(() => post('submit'), { invalidate: refresh });
  const [ask, setAsk] = useState<'approve' | 'cancel' | null>(null);
  const done = { onSettled: () => setAsk(null) };
  const cancel = useAction(() => post('cancel'), { invalidate: refresh });
  const lock = useAction(() => post('lock'), { invalidate: refresh });
  const [ack, setAck] = useState(false);
  const approve = useAction(() => post('approve', { acknowledgeUnsignedTax: ack || undefined }), {
    invalidate: refresh,
  });
  const [rejectNote, setRejectNote] = useState('');
  const reject = useAction(() => post('reject', { note: rejectNote }), {
    invalidate: refresh,
    onSuccess: () => setRejectNote(''),
  });
  const removeAdj = useAction(
    (adjId: string) => ({ path: `/payroll/runs/${id}/adjustments/${adjId}`, method: 'DELETE' }),
    { invalidate: refresh },
  );
  const [search, setSearch] = useState('');
  const [place, setPlace] = useState('');
  if (q.isPending) return <Loading />;
  if (!r) return <ErrorNote error={q.error} />;
  const nameOf = (empId: string) =>
    r.lines.find((l) => l.employee.id === empId)?.employee.fullName ?? '—';
  const errors = [
    recalc.error,
    submit.error,
    cancel.error,
    lock.error,
    approve.error,
    reject.error,
    removeAdj.error,
  ];
  const step = RUN_STEP_OF[r.status];
  const open = ['DRAFT', 'IN_REVIEW'].includes(r.status);
  const approved = ['APPROVED', 'PARTIALLY_PAID', 'PAID', 'LOCKED'].includes(r.status);
  const inReview = r.status === 'IN_REVIEW';
  const decide = inReview && admin;
  const checks = r.lines.flatMap((l) =>
    (l.checks ?? []).map((c) => ({
      key: `${l.id}-${c.code}`,
      lineId: l.id,
      who: l.employee.fullName,
      ...c,
    })),
  );
  const goTo = (e: React.MouseEvent, elementId: string) => {
    e.preventDefault();
    const el = document.getElementById(elementId);
    el?.scrollIntoView({ block: 'center' });
    const field = el?.querySelector<HTMLElement>('select, input');
    (field ?? el)?.focus();
  };
  const t = r.totals;
  const deductions = sum(r.lines, (l) => [
    l.paye,
    l.pensionEmployee,
    l.nhf,
    l.advanceRecovery,
    l.otherDeductionsTotal,
  ]);
  const banked = r.lines.filter((l) => l.hasBankDetails).length;
  const staffCount = `${r.lines.length} ${r.lines.length === 1 ? 'person' : 'staff'}`;
  const movement = r.comparison?.previousNumber
    ? ` (${r.comparison.joined} joined · ${r.comparison.left} left)`
    : '';
  const meta = [
    r.number,
    label(r.frequency),
    `${date(r.periodStart)} to ${date(r.periodEnd)}`,
    `pay date ${date(r.payDate)}`,
    `${staffCount}${movement}`,
    r.preparedByName ? `prepared by ${r.preparedByName}` : null,
    r.taxRuleEffectiveFrom ? `tax rule set effective ${date(r.taxRuleEffectiveFrom)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const places = [...new Set(r.lines.map((l) => l.unitName))].sort();
  const needle = search.trim().toLowerCase();
  const shown = r.lines.filter(
    (l) =>
      (!place || l.unitName === place) &&
      (!needle ||
        `${l.employee.fullName} ${l.employee.staffCode} ${l.employee.designation ?? ''}`
          .toLowerCase()
          .includes(needle)),
  );
  const slips = `${r.lines.length} ${r.lines.length === 1 ? 'payslip' : 'payslips'}`;

  return (
    <section className="grid gap-4">
      <PageHeader
        title={runTitle(r)}
        description={`Payroll · restricted · ${meta}`}
        back={{ to: '/payroll', label: 'Payroll runs' }}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {decide ? (
              <LeafBadge tone="low">Awaiting your approval</LeafBadge>
            ) : (
              <Badge tone={RUN_TONE[r.status] ?? 'neutral'}>{label(r.status)}</Badge>
            )}
            {r.status === 'DRAFT' && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={recalc.isPending}
                  onClick={() => recalc.mutate()}
                >
                  <RefreshCw className="size-4" aria-hidden />
                  Recalculate
                </Button>
                <a
                  href="#adjustments"
                  onClick={(e) => goTo(e, 'adjustments')}
                  className={buttonVariants({ variant: 'outline', size: 'sm' })}
                >
                  <Plus className="size-4" aria-hidden />
                  Add adjustment
                </a>
              </>
            )}
          </div>
        }
      />
      {step !== undefined && (
        <StepIndicator label="Payroll progress" steps={RUN_STEPS} current={step} />
      )}
      {errors.map((e, i) => (
        <ErrorNote key={i} error={e} />
      ))}
      {t && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <MoneyKpi
            title="Gross pay"
            icon={Banknote}
            value={t.gross}
            caption={grossChange(r.comparison)}
          />
          <MoneyKpi
            title="Deductions"
            icon={Minus}
            value={deductions}
            caption="Tax, pension, NHF, advance recovery and other deductions"
          />
          <MoneyKpi
            title="Net pay"
            icon={Landmark}
            tone="brand"
            value={t.netPay}
            caption={`To ${banked} bank ${banked === 1 ? 'account' : 'accounts'} · pay date ${date(r.payDate)}`}
          />
          <MoneyKpi
            title="Employer costs"
            icon={Users}
            value={dec(t.employerCost).minus(t.gross).toFixed(2)}
            caption={`Employer pension and NSITF · cost to GDAS ${naira(t.employerCost)}`}
          />
        </div>
      )}

      {!r.taxRulesSignedOff && (
        <Banner tone="warn" icon={TriangleAlert} role="note">
          The tax rules for this run ({r.taxRuleSetName}) have not been confirmed by the accountant
          yet.
        </Banner>
      )}
      {r.rejectedNote && r.status === 'DRAFT' && (
        <Banner tone="warn" icon={TriangleAlert} role="note">
          <b>Sent back by the Admin:</b> {r.rejectedNote}
        </Banner>
      )}
      {open && (
        <section aria-label="Checks to clear">
          <Banner
            tone={checks.length === 0 ? 'ok' : 'warn'}
            icon={checks.length === 0 ? Check : TriangleAlert}
          >
            <b>
              {checks.length === 0
                ? 'No checks to clear'
                : `${checks.length} ${checks.length === 1 ? 'check' : 'checks'} to clear`}
            </b>
            {checks.length === 0 ? (
              <span>
                {' '}
                · nothing on this run needs a second look: no pay moved much, nobody is missing bank
                details or attendance.
              </span>
            ) : (
              <>
                <span> before {inReview ? 'approving' : 'sending'}: </span>
                {checks.map((c, i) => (
                  <span key={c.key}>
                    {i > 0 && ' · '}
                    <a
                      href={`#line-${c.lineId}`}
                      onClick={(e) => goTo(e, `line-${c.lineId}`)}
                      className="font-semibold underline underline-offset-2"
                    >
                      <span aria-hidden="true">
                        {c.code === 'MISSING_BANK' || c.code === 'NO_PAY' ? '● ' : '▲ '}
                      </span>
                      {c.text} · {c.who}
                    </a>
                  </span>
                ))}
                . Rows that need a look are highlighted below.
              </>
            )}
          </Banner>
        </section>
      )}
      {r.status === 'DRAFT' && (
        <p className="text-[12.5px] text-ink-3">
          Pay comes from each person's record under{' '}
          <Link className="font-medium text-ink underline" to="/payroll/employees">
            Employees
          </Link>
          . Changed someone's pay or added a person? Press Recalculate so this run picks it up.
        </p>
      )}
      {inReview && <ReviewPanel runId={id} />}

      <section className="leaf-card overflow-hidden p-0" aria-label="Staff on this run">
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-3.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <label className="relative block w-[260px] max-w-full">
              <span className="sr-only">Search staff</span>
              <Search
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3"
                aria-hidden
              />
              <Input
                className="pl-9"
                placeholder="Search staff"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <label className="flex items-center gap-2">
              <span className="sr-only">Location</span>
              <Select value={place} onChange={(e) => setPlace(e.target.value)} className="w-44">
                <option value="">All locations</option>
                {places.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </Select>
            </label>
            <span className="flex items-center gap-1.5 text-[11.5px] text-ink-3">
              <span className="size-[7px] rounded-full bg-warn-fg" aria-hidden />
              edited this run
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {approved ? (
              <a
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
                href={`/api/v1/payroll/runs/${id}/bank-schedule.csv`}
              >
                <Download className="size-4" aria-hidden />
                Bank schedule
              </a>
            ) : (
              <Button
                variant="outline"
                size="sm"
                disabled
                title="Available after the Admin approves"
              >
                <Download className="size-4" aria-hidden />
                Bank schedule
              </Button>
            )}
            {approved ? (
              <a
                href="#payslips"
                onClick={(e) => goTo(e, 'payslips')}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                <FileText className="size-4" aria-hidden />
                Generate and send payslips
              </a>
            ) : (
              <SendButton
                size="sm"
                label={`Send ${slips}`}
                ready={false}
                notReady="approve first"
              />
            )}
          </div>
        </div>
        <Table className="text-[12.5px]">
          <thead>
            <tr>
              <Th>Staff</Th>
              <Th>Designation</Th>
              <Th className="text-right">Basic + allowances</Th>
              <Th className="text-right">Overtime</Th>
              <Th className="text-right">Tax</Th>
              <Th className="text-right">Pension</Th>
              <Th className="text-right">Advance recovery</Th>
              <Th className="text-right">Net pay</Th>
              <Th className="text-right">Salary due</Th>
              <Th className="text-right">Amount paid</Th>
              <Th className="text-right">Balance retained</Th>
              <Th className="text-right">Advance balance</Th>
              <Th>Comment</Th>
            </tr>
          </thead>
          <tbody>
            {shown.map((l) => {
              const other = dec(l.nhf).plus(l.otherDeductionsTotal);
              const edited =
                l.manuallyAdjusted || r.adjustments.some((a) => a.employeeId === l.employee.id);
              return (
                <tr
                  key={l.id}
                  id={`line-${l.id}`}
                  tabIndex={-1}
                  className={cn('scroll-mt-24', (l.checks ?? []).length > 0 && 'flagged')}
                >
                  <Td className="min-w-[180px]">
                    <div className="flex items-center gap-1.5 font-semibold">
                      {l.employee.fullName}
                      {edited && (
                        <span
                          className="size-[7px] rounded-full bg-warn-fg"
                          title="Edited this run"
                        >
                          <span className="sr-only">(edited this run)</span>
                        </span>
                      )}
                    </div>
                    {l.highlightForAdmin && (
                      <div className="text-[11.5px] font-medium text-warn-fg">
                        <span aria-hidden="true">⚑ </span>Own line changed
                      </div>
                    )}
                    {l.manuallyAdjusted && (
                      <div className="text-[11.5px] text-ink-3">Adjusted by hand</div>
                    )}
                    <div className="text-[11.5px] text-ink-3">{l.employee.staffCode}</div>
                    {(l.checks ?? []).length > 0 && (
                      <ul className="mt-1">
                        {(l.checks ?? []).map((c) => {
                          const fix = fixFor(c.code, l.employee.id);
                          return (
                            <li
                              key={c.code}
                              className="flex flex-wrap items-center gap-x-2 text-[11.5px]"
                            >
                              <span className="font-semibold">
                                <span aria-hidden="true">
                                  {c.code === 'MISSING_BANK' || c.code === 'NO_PAY' ? '● ' : '▲ '}
                                </span>
                                {c.text}
                              </span>
                              <Link
                                to={fix.to}
                                className="inline-flex min-h-11 items-center font-medium text-brand-text underline underline-offset-4"
                                aria-label={`${fix.label} for ${l.employee.fullName}`}
                              >
                                {fix.label}
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </Td>
                  <Td className="min-w-[120px]">
                    {[l.employee.designation, l.unitName].filter(Boolean).join(' · ')}
                  </Td>
                  <Td className="text-right tabular-nums">
                    {naira(dec(l.basic).plus(l.allowances).toFixed(2))}
                  </Td>
                  <Td className="text-right tabular-nums">{blank(l.overtime)}</Td>
                  <Td className="text-right tabular-nums">{blank(l.paye)}</Td>
                  <Td className="text-right tabular-nums">{blank(l.pensionEmployee)}</Td>
                  <Td className="text-right tabular-nums">
                    {blank(l.advanceRecovery)}
                    {!other.isZero() && (
                      <div className="text-[11.5px] text-ink-3">
                        + {naira(other.toFixed(2))} other
                      </div>
                    )}
                  </Td>
                  <Td className="text-right tabular-nums">{naira(l.netPay)}</Td>
                  <Td className="text-right font-semibold tabular-nums">
                    {naira(l.salaryDue)}
                    {!dec(l.broughtForward).isZero() && (
                      <div className="text-[11.5px] font-normal text-ink-3">
                        incl. {naira(l.broughtForward)} brought forward
                      </div>
                    )}
                  </Td>
                  <Td className="text-right tabular-nums">{naira(l.amountPaid)}</Td>
                  <Td className="text-right tabular-nums">{blank(l.balanceRetained)}</Td>
                  <Td className="text-right tabular-nums">{blank(l.advanceBalance ?? '0')}</Td>
                  <Td className="min-w-[140px] text-[11.5px] text-ink-2">
                    {[l.comment, l.adminComment && `Admin: ${l.adminComment}`]
                      .filter(Boolean)
                      .join(' · ') || null}
                  </Td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={13} className="text-[12px] font-normal text-ink-3">
                Showing {shown.length} of {r.lines.length} staff
              </td>
            </tr>
          </tfoot>
        </Table>
      </section>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-xl text-[12.5px] text-ink-3">
          Payslips · {r.lines.length} password-protected {r.lines.length === 1 ? 'PDF' : 'PDFs'},
          emailed to each staff member only after approval and only when someone presses Send.
          Nothing goes out by itself.
        </p>
        {decide && (
          <section aria-label="Your decision" className="grid justify-items-end gap-2">
            {!r.taxRulesSignedOff && (
              <label className="flex min-h-11 items-center gap-2 text-[13px] font-medium">
                <input
                  type="checkbox"
                  className="size-5 accent-primary"
                  checked={ack}
                  onChange={(e) => setAck(e.target.checked)}
                />
                Approve although the tax rules are not confirmed
              </label>
            )}
            <div className="flex flex-wrap items-end justify-end gap-2">
              <Field label="Note (required to reject)" htmlFor="rej-note" className="w-64">
                <Input
                  id="rej-note"
                  value={rejectNote}
                  onChange={(e) => setRejectNote(e.target.value)}
                />
              </Field>
              <Button
                variant="destructive-outline"
                disabled={!rejectNote.trim() || reject.isPending}
                onClick={() => reject.mutate()}
              >
                {reject.isPending ? 'Sending back…' : 'Reject with note'}
              </Button>
              <Button
                disabled={approve.isPending || (!r.taxRulesSignedOff && !ack)}
                onClick={() => setAsk('approve')}
              >
                <Check className="size-4" aria-hidden />
                Approve payroll run
              </Button>
            </div>
          </section>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2 empty:hidden">
          {inReview && !admin && (
            <p className="text-[13px] font-medium">Waiting for the Admin to approve this run.</p>
          )}
          {open && (
            <Button
              variant="destructive-outline"
              disabled={cancel.isPending}
              onClick={() => setAsk('cancel')}
            >
              Cancel this run
            </Button>
          )}
          {r.status === 'DRAFT' && (
            <Button disabled={submit.isPending} onClick={() => submit.mutate()}>
              Send for the Admin's approval
            </Button>
          )}
          {admin && ['PAID', 'PARTIALLY_PAID'].includes(r.status) && (
            <Button variant="outline" disabled={lock.isPending} onClick={() => lock.mutate()}>
              Lock the run
            </Button>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={ask === 'approve'}
        title={`Approve ${r.number}?`}
        body={
          <>
            {r.lines.length} {r.lines.length === 1 ? 'person' : 'people'}
            {r.totals ? (
              <>
                , <b>{naira(r.totals.netPay)}</b> net pay
              </>
            ) : null}
            , paid on {date(r.payDate)}. Approving lets the payslips be made and the payments
            recorded. Nothing is paid or emailed by itself.
          </>
        }
        confirmLabel="Approve payroll run"
        busy={approve.isPending}
        onCancel={() => setAsk(null)}
        onConfirm={() => approve.mutate(undefined, done)}
      />
      <ConfirmDialog
        open={ask === 'cancel'}
        title={`Cancel ${r.number}?`}
        body="The run and everything worked out on it are set aside. Attendance and adjustments stay, so a new run can pick them up. This cannot be undone."
        confirmLabel="Cancel this run"
        destructive
        busy={cancel.isPending}
        onCancel={() => setAsk(null)}
        onConfirm={() => cancel.mutate(undefined, done)}
      />

      {r.status === 'DRAFT' && (
        <div id="adjustments" className="scroll-mt-24">
          <AdjustmentPanel run={r} nameOf={nameOf} onRemove={(adjId) => removeAdj.mutate(adjId)} />
        </div>
      )}
      {['APPROVED', 'PARTIALLY_PAID'].includes(r.status) && <PaymentsPanel run={r} />}
      {approved && (
        <>
          <BankPanel runId={id} />
          <div id="payslips" className="scroll-mt-24">
            <PayslipsPanel runId={id} />
          </div>
        </>
      )}
    </section>
  );
}

interface Review {
  previousRun: { number: string } | null;
  joiners: string[];
  leavers: string[];
  bankChanges: string[];
  highlighted: string[];
  noAttendance: string[];
  changes: {
    employeeId: string;
    fullName: string;
    netPay: string;
    previousNetPay: string | null;
    change: string | null;
  }[];
}

/**
 * What else the Admin may want to know before approving: who joined and who is not on this run, and how each person's net pay
 * compares with the last run. Bank changes, the Operations Manager's own pay and missing attendance are the checks above.
 */
function ReviewPanel({ runId }: { runId: string }) {
  const q = useGet<Review>(`/payroll/runs/${runId}/review`);
  if (q.isPending) return <Loading />;
  const v = q.data;
  if (!v) return <ErrorNote error={q.error} />;
  const moved = v.changes.filter((c) => c.change && c.change !== '0.00');
  if (v.joiners.length === 0 && v.leavers.length === 0 && moved.length === 0) return null;
  return (
    <Panel title={`Compared with ${v.previousRun?.number ?? 'the last run'}`}>
      <ul className="space-y-1 text-sm">
        {v.joiners.length > 0 && (
          <li className="flex flex-wrap items-center gap-2">
            <LeafBadge tone="info">New this run</LeafBadge> {v.joiners.join(', ')}
          </li>
        )}
        {v.leavers.length > 0 && (
          <li className="flex flex-wrap items-center gap-2">
            <LeafBadge tone="info">Not on this run</LeafBadge> {v.leavers.join(', ')}
          </li>
        )}
      </ul>
      {moved.length > 0 && (
        <>
          <p className="text-sm font-semibold">Net pay that changed:</p>
          <ul className="text-sm">
            {moved.map((c) => (
              <li key={c.employeeId} className="flex justify-between gap-3">
                <span>{c.fullName}</span>
                <span className="tabular-nums">
                  {naira(c.previousNetPay)} to {naira(c.netPay)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

const KINDS = [
  ['BONUS', 'Bonus'],
  ['COMMISSION', 'Commission'],
  ['ALLOWANCE', 'Allowance'],
  ['OVERTIME_AMOUNT', 'Overtime (replaces hours)'],
  ['DEDUCTION', 'Deduction'],
] as const;

function AdjustmentPanel({
  run,
  nameOf,
  onRemove,
}: {
  run: Run;
  nameOf: (id: string) => string;
  onRemove: (id: string) => void;
}) {
  const [employeeId, setEmployeeId] = useState('');
  const [kind, setKind] = useState('BONUS');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const add = useAction(
    () => ({
      path: `/payroll/runs/${run.id}/adjustments`,
      body: { employeeId, kind, amount, reason: reason.trim() },
    }),
    {
      invalidate: [`/payroll/runs/${run.id}`],
      onSuccess: () => {
        setAmount('');
        setReason('');
      },
    },
  );
  return (
    <Panel title="Adjustments">
      <p className="mb-3 text-sm text-muted-foreground">
        A bonus, an allowance or a deduction for this run only. Each needs a reason, and the pay is
        worked out again.
      </p>
      {run.adjustments.length > 0 && (
        <ul className="mb-4 space-y-1 text-sm">
          {run.adjustments.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>
                {nameOf(a.employeeId)}: {label(a.kind)} {naira(a.amount)} ({a.reason})
              </span>
              <Button variant="ghost" size="sm" onClick={() => onRemove(a.id)}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <Field label="Employee" htmlFor="adj-emp" className="w-56">
          <Select id="adj-emp" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
            <option value="">Choose…</option>
            {run.lines.map((l) => (
              <option key={l.employee.id} value={l.employee.id}>
                {l.employee.fullName}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Kind" htmlFor="adj-kind" className="w-52">
          <Select id="adj-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            {KINDS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Amount (₦)" htmlFor="adj-amount" className="w-36">
          <Input
            id="adj-amount"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <Field label="Reason" htmlFor="adj-reason" className="w-64">
          <Input id="adj-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <Button type="submit" disabled={!employeeId || !amount || !reason.trim() || add.isPending}>
          Add
        </Button>
      </form>
      <ErrorNote error={add.error} />
    </Panel>
  );
}

function PaymentsPanel({ run }: { run: Run }) {
  const [paidAt, setPaidAt] = useState(businessDate());
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const owed = (l: Line) => dec(l.salaryDue).minus(l.amountPaid);
  const open = run.lines.filter((l) => owed(l).gt(0));
  const pay = useAction<{ status: string }>(
    () => ({
      path: `/payroll/runs/${run.id}/payments`,
      body: {
        paidAt,
        payments: open
          .filter(
            (l) =>
              (amounts[l.employee.id] ?? owed(l).toFixed(2)) !== '' &&
              dec(amounts[l.employee.id] ?? owed(l).toFixed(2)).gt(0),
          )
          .map((l) => ({
            employeeId: l.employee.id,
            amount: amounts[l.employee.id] ?? owed(l).toFixed(2),
          })),
      },
    }),
    {
      invalidate: [`/payroll/runs/${run.id}`, '/payroll/runs', '/finance'],
      onSuccess: () => setAmounts({}),
    },
  );
  const [asking, setAsking] = useState(false);
  if (open.length === 0) return null;
  const paying = open
    .map((l) => amounts[l.employee.id] ?? owed(l).toFixed(2))
    .filter((v) => v !== '' && dec(v).gt(0));
  const payingTotal = paying.reduce((sum, v) => sum.plus(v), dec(0));
  return (
    <Panel title="Record payments">
      <p className="mb-3 text-sm text-muted-foreground">
        After you have paid through the bank, record what was paid. Part payments are fine: what is
        left is brought forward to the next run.
      </p>
      <Field label="Paid on" htmlFor="pay-date" className="mb-3 w-44">
        <Input
          id="pay-date"
          type="date"
          value={paidAt}
          onChange={(e) => setPaidAt(e.target.value)}
        />
      </Field>
      <Table>
        <thead>
          <tr>
            <Th>Employee</Th>
            <Th className="text-right">Still due</Th>
            <Th className="text-right">Paying now (₦)</Th>
          </tr>
        </thead>
        <tbody>
          {open.map((l) => (
            <tr key={l.id}>
              <Td>{l.employee.fullName}</Td>
              <Td className="text-right tabular-nums">{naira(owed(l).toFixed(2))}</Td>
              <Td className="text-right">
                <Input
                  aria-label={`Amount paid to ${l.employee.fullName}`}
                  className="ml-auto w-36 text-right"
                  inputMode="decimal"
                  value={amounts[l.employee.id] ?? owed(l).toFixed(2)}
                  onChange={(e) => setAmounts({ ...amounts, [l.employee.id]: e.target.value })}
                />
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
      <ErrorNote error={pay.error} />
      <Button
        className="mt-3"
        disabled={pay.isPending || paying.length === 0}
        onClick={() => setAsking(true)}
      >
        Record payments
      </Button>
      <ConfirmDialog
        open={asking}
        title="Record these payments?"
        body={
          <>
            <b>{naira(payingTotal.toFixed(2))}</b> paid to {paying.length}{' '}
            {paying.length === 1 ? 'person' : 'people'} on {date(paidAt)}, for {run.number}. Record
            only what has already gone through the bank. What is left is brought forward.
          </>
        }
        confirmLabel="Record payments"
        busy={pay.isPending}
        onCancel={() => setAsking(false)}
        onConfirm={() => pay.mutate(undefined, { onSettled: () => setAsking(false) })}
      />
    </Panel>
  );
}

interface Schedule {
  rows: {
    name: string;
    accountNumber: string;
    bankName: string;
    amount: string;
    bankChanged: boolean;
  }[];
  missing: string[];
  total: string;
}

function BankPanel({ runId }: { runId: string }) {
  const q = useGet<Schedule>(`/payroll/runs/${runId}/bank-schedule`);
  const s = q.data;
  return (
    <Panel
      title="Bank schedule"
      actions={
        <a
          className={buttonVariants({ variant: 'outline', size: 'sm' })}
          href={`/api/v1/payroll/runs/${runId}/bank-schedule.csv`}
        >
          Download the CSV for the bank
        </a>
      }
    >
      {q.isPending && <Loading />}
      <ErrorNote error={q.error} />
      {s && (
        <>
          <p className="mb-2 text-sm text-muted-foreground">
            {s.rows.length} {s.rows.length === 1 ? 'transfer' : 'transfers'}, {naira(s.total)} in
            all. Account numbers are hidden here and complete in the file.
          </p>
          {s.missing.length > 0 && (
            <p role="note" className="mb-2 text-sm text-warn-fg">
              No bank details for {s.missing.join(', ')}. They are not in the file.
            </p>
          )}
          {s.rows.length > 0 && (
            <Table>
              <thead>
                <tr>
                  <Th>Pay to</Th>
                  <Th>Bank</Th>
                  <Th>Account</Th>
                  <Th className="text-right">Amount</Th>
                </tr>
              </thead>
              <tbody>
                {s.rows.map((r, i) => (
                  <tr key={i}>
                    <Td>
                      {r.name} {r.bankChanged && <Badge tone="warn">New details</Badge>}
                    </Td>
                    <Td>{r.bankName}</Td>
                    <Td className="font-mono">{r.accountNumber}</Td>
                    <Td className="text-right tabular-nums">{naira(r.amount)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </>
      )}
    </Panel>
  );
}

interface PayslipRow {
  lineId: string;
  fullName: string;
  hasEmail: boolean;
  hasPayslip: boolean;
  emailStatus: string;
}

const STATUS_TEXT: Record<string, string> = {
  NO_PAYSLIP: 'Not made yet',
  NOT_SENT: 'Made, not sent',
  QUEUED: 'Sending',
  SENT: 'Sent',
  FAILED: 'Failed',
  NO_EMAIL: 'No email: print it',
};

/** Payslips: make them, then press Send. Nothing is emailed until someone presses it. */
function PayslipsPanel({ runId }: { runId: string }) {
  const q = useGet<{ payslips: PayslipRow[] }>(`/payroll/runs/${runId}/payslips`);
  const generate = useAction<{ queued: number }>(
    () => ({ path: `/payroll/runs/${runId}/payslips/generate` }),
    {
      invalidate: [`/payroll/runs/${runId}/payslips`],
    },
  );
  const send = useAction<{ queued: number; noEmail: number }>(
    () => ({ path: `/payroll/runs/${runId}/payslips/send` }),
    {
      invalidate: [`/payroll/runs/${runId}/payslips`],
    },
  );
  const resend = useAction((lineId: string) => ({ path: `/payroll/payslips/${lineId}/resend` }), {
    invalidate: [`/payroll/runs/${runId}/payslips`],
  });
  const [downloadError, setDownloadError] = useState<unknown>(null);
  const download = async (lineId: string) => {
    try {
      const r = await apiFetch<{ url: string }>(`/payroll/payslips/${lineId}/download`);
      window.open(r.url, '_blank', 'noopener');
    } catch (e) {
      setDownloadError(e);
    }
  };
  const rows = q.data?.payslips ?? [];
  const made = rows.filter((r) => r.hasPayslip).length;
  const withEmail = rows.filter((r) => r.hasPayslip && r.hasEmail).length;
  const [asking, setAsking] = useState(false);
  return (
    <Panel
      title="Payslips"
      actions={
        <>
          <Button
            variant="outline"
            size="sm"
            disabled={generate.isPending}
            onClick={() => generate.mutate()}
          >
            Make the payslips
          </Button>
          <SendButton
            size="sm"
            label="Send the payslips"
            ready={made > 0}
            notReady="make them first"
            pending={send.isPending}
            sentAt={send.isSuccess ? new Date(send.submittedAt) : null}
            onClick={() => setAsking(true)}
          />
        </>
      }
    >
      <ConfirmDialog
        open={asking}
        title="Send the payslips?"
        body={
          <>
            {withEmail} {withEmail === 1 ? 'payslip goes' : 'payslips go'} by email, each as a
            password-protected PDF to that person only.
            {made > withEmail
              ? ` ${made - withEmail} with no email address must be printed.`
              : ''}{' '}
            Emails cannot be called back.
          </>
        }
        confirmLabel="Send the payslips"
        busy={send.isPending}
        onCancel={() => setAsking(false)}
        onConfirm={() => send.mutate(undefined, { onSettled: () => setAsking(false) })}
      />
      <p className="mb-3 text-sm text-muted-foreground">
        Each payslip is a PDF that opens only with the employee's own password. Sending emails it to
        those with an email address, and only when you press Send.
      </p>
      <ErrorNote error={generate.error ?? send.error ?? resend.error ?? downloadError} />
      {generate.data && (
        <p className="mb-2 text-sm">
          Making {generate.data.queued} payslips. This takes a minute; refresh to see them.
        </p>
      )}
      {send.data && (
        <p className="mb-2 text-sm">
          Queued {send.data.queued} {send.data.queued === 1 ? 'email' : 'emails'}
          {send.data.noEmail ? `; ${send.data.noEmail} have no email address, so print theirs` : ''}
          .
        </p>
      )}
      {q.isPending && <Loading />}
      {rows.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Employee</Th>
              <Th>State</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.lineId}>
                <Td>{r.fullName}</Td>
                <Td>
                  <Badge
                    tone={
                      r.emailStatus === 'SENT'
                        ? 'good'
                        : r.emailStatus === 'FAILED'
                          ? 'bad'
                          : 'neutral'
                    }
                  >
                    {STATUS_TEXT[r.emailStatus] ?? label(r.emailStatus)}
                  </Badge>
                </Td>
                <Td className="space-x-2 text-right">
                  {r.hasPayslip && (
                    <>
                      <Button variant="ghost" size="sm" onClick={() => void download(r.lineId)}>
                        Open PDF
                      </Button>
                      {r.hasEmail && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={resend.isPending}
                          onClick={() => resend.mutate(r.lineId)}
                        >
                          Send again
                        </Button>
                      )}
                    </>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Panel>
  );
}
