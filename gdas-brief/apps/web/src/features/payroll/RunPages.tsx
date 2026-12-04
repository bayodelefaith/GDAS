import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Plus, TriangleAlert } from 'lucide-react';
import { addBusinessDays, businessDate, dec } from '@gdas/shared';
import { ConfirmDialog, Empty, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Button, buttonVariants } from '@/components/ui/button';
import { SendButton } from '@/components/ui/send-button';
import { Badge, Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { NbBadge, NbCard, NbTitle } from '@/components/ui/nb';
import { StepIndicator } from '@/components/ui/step-indicator';
import { apiFetch } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { date, label, naira } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';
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
    <NbCard className={`gap-3 ${className ?? ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <NbTitle>{title}</NbTitle>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children}
    </NbCard>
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
  employee: { id: string; fullName: string; staffCode: string };
  unitName: string;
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
    ? `${monthYear(r.periodStart)} payroll`
    : `Week of ${date(r.periodStart)} payroll`;

/** What sits under the gross figure: the change since the last paid run, in words and a symbol. */
function grossChange(c: Run['comparison']): string {
  if (!c?.previousNumber) return 'First run: nothing to compare with';
  if (c.grossChangePct === null) return `Nothing to compare with ${c.previousNumber}`;
  const v = dec(c.grossChangePct);
  if (v.isZero()) return `No change vs ${c.previousNumber}`;
  return `${v.gt(0) ? '▲ +' : '▼ −'}${v.abs().toFixed(1)}% vs ${c.previousNumber}`;
}

function Tile({
  title,
  value,
  note,
  tone,
}: {
  title: string;
  value: string;
  note?: string;
  tone?: 'hero';
}) {
  return (
    <NbCard tone={tone} aria-label={title} className="gap-0 rounded-[14px] p-3.5">
      <p
        className={
          tone === 'hero'
            ? 'text-[12.5px] font-medium text-white/85'
            : 'text-[12.5px] font-medium text-ink-2'
        }
      >
        {title}
      </p>
      <p className="mb-1.5 mt-3 break-words text-[26px] font-light tracking-[-0.03em] tabular-nums">
        {value}
      </p>
      {note && (
        <p className={tone === 'hero' ? 'text-[11.5px] text-white/85' : 'text-[11.5px] text-ink-3'}>
          {note}
        </p>
      )}
    </NbCard>
  );
}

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
  const goToRow = (e: React.MouseEvent, lineId: string) => {
    e.preventDefault();
    const row = document.getElementById(`line-${lineId}`);
    row?.scrollIntoView({ block: 'center' });
    row?.focus();
  };
  const t = r.totals;
  const staffNote = r.comparison?.previousNumber
    ? `${r.comparison.joined} joined · ${r.comparison.left} left`
    : 'First run: nothing to compare with';
  const sendBackLabel = reject.isPending
    ? 'Sending back…'
    : !rejectNote.trim()
      ? 'Send back · write why'
      : 'Send back';

  return (
    <section className="grid gap-5">
      <PageHeader
        title={runTitle(r)}
        description={`Payroll · restricted · ${r.number} · ${label(r.frequency)} · ${date(r.periodStart)} to ${date(r.periodEnd)}`}
        back={{ to: '/payroll', label: 'Payroll runs' }}
        actions={
          decide ? (
            <NbBadge tone="low">Awaiting your approval</NbBadge>
          ) : (
            <Badge tone={RUN_TONE[r.status] ?? 'neutral'}>{label(r.status)}</Badge>
          )
        }
      />
      {step !== undefined && (
        <StepIndicator label="Payroll progress" steps={RUN_STEPS} current={step} />
      )}
      {!r.taxRulesSignedOff && (
        <div role="note" className="banner">
          <TriangleAlert className="mt-0.5 size-6 shrink-0 text-warning" aria-hidden />
          <p>
            The tax rules for this run ({r.taxRuleSetName}) have not been confirmed by the
            accountant yet.
          </p>
        </div>
      )}
      {r.rejectedNote && r.status === 'DRAFT' && (
        <div role="note" className="banner">
          <TriangleAlert className="mt-0.5 size-6 shrink-0 text-warning" aria-hidden />
          <p>
            <b>Sent back by the Admin:</b> {r.rejectedNote}
          </p>
        </div>
      )}
      {errors.map((e, i) => (
        <ErrorNote key={i} error={e} />
      ))}
      {t && (
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
          <Tile title="Staff paid" value={String(r.lines.length)} note={staffNote} />
          <Tile title="Gross pay" value={naira(t.gross)} note={grossChange(r.comparison)} />
          <Tile
            title="PAYE · pension"
            value={naira(
              dec(t.remittances.paye)
                .plus(t.remittances.pensionEmployee ?? 0)
                .toFixed(2),
            )}
            note={
              r.taxRuleEffectiveFrom
                ? `Bands effective ${date(r.taxRuleEffectiveFrom)}`
                : (r.taxRuleSetName ?? undefined)
            }
          />
          <Tile
            tone="hero"
            title="Net to pay"
            value={naira(t.netPay)}
            note={`Pay date ${date(r.payDate)}`}
          />
        </div>
      )}
      {t && (
        <p className="-mt-2 text-sm font-semibold">
          Cost to GDAS, with the employer&apos;s pension and NSITF: {naira(t.employerCost)}
        </p>
      )}

      {['DRAFT', 'IN_REVIEW'].includes(r.status) && (
        <NbCard tone="cta" aria-label="Checks to clear" className="gap-2 px-4 py-3.5 text-[15px]">
          <div className="flex flex-wrap items-center gap-3">
            <b className="uppercase">
              {checks.length === 0
                ? 'No checks to clear'
                : `${checks.length} ${checks.length === 1 ? 'check' : 'checks'} to clear`}
            </b>
            {checks.map((c) => (
              <a
                key={c.key}
                href={`#line-${c.lineId}`}
                onClick={(e) => goToRow(e, c.lineId)}
                className="inline-flex min-h-11 items-center gap-1 border border-line bg-card px-3 font-bold text-card-foreground underline-offset-4 hover:underline"
              >
                <span aria-hidden="true">
                  {c.code === 'MISSING_BANK' || c.code === 'NO_PAY' ? '●' : '▲'}{' '}
                </span>
                {c.text} · {c.who}
              </a>
            ))}
          </div>
          {checks.length === 0 && (
            <p className="text-sm font-semibold">
              Nothing on this run needs a second look: no pay moved much, nobody is missing bank
              details or attendance.
            </p>
          )}
        </NbCard>
      )}
      {r.status === 'DRAFT' && (
        <p className="text-sm text-muted-foreground">
          Pay comes from each person's record under{' '}
          <Link className="font-medium text-foreground underline" to="/payroll/employees">
            Employees
          </Link>
          . Changed someone's pay or added a person? Press Recalculate so this run picks it up.
        </p>
      )}
      {inReview && <ReviewPanel runId={id} />}

      {decide && (
        <NbCard aria-label="Your decision" className="gap-3">
          <NbTitle>Your decision</NbTitle>
          {!r.taxRulesSignedOff && (
            <label className="flex min-h-11 items-center gap-2 text-sm font-bold">
              <input
                type="checkbox"
                className="size-5 accent-primary"
                checked={ack}
                onChange={(e) => setAck(e.target.checked)}
              />
              Approve although the tax rules are not confirmed
            </label>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <Button
              disabled={approve.isPending || (!r.taxRulesSignedOff && !ack)}
              onClick={() => setAsk('approve')}
            >
              Approve this run
            </Button>
            <Field label="Or send it back, saying why" htmlFor="rej-note" className="w-72">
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
              {sendBackLabel}
            </Button>
          </div>
          <p className="text-sm font-semibold">
            Approving lets the payslips be made and sent. Nothing goes out by itself.
          </p>
        </NbCard>
      )}
      {inReview && !admin && (
        <p className="text-sm font-semibold">Waiting for the Admin to approve this run.</p>
      )}

      <div className="flex flex-wrap gap-3 empty:hidden">
        {r.status === 'DRAFT' && (
          <>
            <Button variant="outline" disabled={recalc.isPending} onClick={() => recalc.mutate()}>
              Recalculate
            </Button>
            <Button disabled={submit.isPending} onClick={() => submit.mutate()}>
              Send for the Admin's approval
            </Button>
          </>
        )}
        {['DRAFT', 'IN_REVIEW'].includes(r.status) && (
          <Button
            variant="destructive-outline"
            disabled={cancel.isPending}
            onClick={() => setAsk('cancel')}
          >
            Cancel this run
          </Button>
        )}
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
          confirmLabel="Approve this run"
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
        {admin && ['PAID', 'PARTIALLY_PAID'].includes(r.status) && (
          <Button variant="outline" disabled={lock.isPending} onClick={() => lock.mutate()}>
            Lock the run
          </Button>
        )}
      </div>

      <Table>
        <caption className="nb-heading p-3 text-left text-[13px]">Staff · {r.lines.length}</caption>
        <thead>
          <tr>
            <Th>Name</Th>
            <Th>Location</Th>
            <Th className="text-right">Gross</Th>
            <Th className="text-right">PAYE</Th>
            <Th className="text-right">Pension</Th>
            <Th className="text-right">Other</Th>
            <Th className="text-right">Net pay</Th>
            <Th>Check</Th>
            <Th className="text-right">Brought forward</Th>
            <Th className="text-right">Due</Th>
            <Th className="text-right">Paid</Th>
            <Th className="text-right">Balance</Th>
          </tr>
        </thead>
        <tbody>
          {r.lines.map((l) => (
            <tr key={l.id} id={`line-${l.id}`} tabIndex={-1} className="scroll-mt-24">
              <Td className="whitespace-nowrap font-bold">
                {l.employee.fullName}
                {l.manuallyAdjusted && (
                  <div className="text-xs font-semibold text-subtle">Adjusted by hand</div>
                )}
              </Td>
              <Td className="whitespace-nowrap">{l.unitName}</Td>
              <Td className="text-right tabular-nums">{naira(l.gross)}</Td>
              <Td className="text-right tabular-nums">{naira(l.paye)}</Td>
              <Td className="text-right tabular-nums">{naira(l.pensionEmployee)}</Td>
              <Td className="text-right tabular-nums">
                {naira(dec(l.nhf).plus(l.advanceRecovery).plus(l.otherDeductionsTotal).toFixed(2))}
              </Td>
              <Td className="text-right font-semibold tabular-nums">{naira(l.netPay)}</Td>
              <Td className="whitespace-nowrap">
                {(l.checks ?? []).length === 0 ? (
                  <span>
                    <span aria-hidden="true">✓ </span>OK
                  </span>
                ) : (
                  <ul>
                    {(l.checks ?? []).map((c) => {
                      const fix = fixFor(c.code, l.employee.id);
                      return (
                        <li key={c.code} className="flex flex-wrap items-center gap-x-2 font-bold">
                          <span>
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
              <Td className="text-right tabular-nums">{naira(l.broughtForward)}</Td>
              <Td className="text-right tabular-nums">{naira(l.salaryDue)}</Td>
              <Td className="text-right tabular-nums">{naira(l.amountPaid)}</Td>
              <Td className="text-right tabular-nums">{naira(l.balanceRetained)}</Td>
            </tr>
          ))}
        </tbody>
      </Table>

      {r.status === 'DRAFT' && (
        <AdjustmentPanel run={r} nameOf={nameOf} onRemove={(adjId) => removeAdj.mutate(adjId)} />
      )}
      {['APPROVED', 'PARTIALLY_PAID'].includes(r.status) && <PaymentsPanel run={r} />}
      {['APPROVED', 'PARTIALLY_PAID', 'PAID', 'LOCKED'].includes(r.status) && (
        <>
          <BankPanel runId={id} />
          <PayslipsPanel runId={id} />
        </>
      )}
      {['DRAFT', 'IN_REVIEW'].includes(r.status) && (
        <NbCard aria-label="Payslips" className="gap-3">
          <p className="text-[15px]">
            <b>Payslips</b> · {r.lines.length} password-protected{' '}
            {r.lines.length === 1 ? 'PDF' : 'PDFs'}, emailed to each staff member. You will press
            Send after approval; nothing goes out by itself.
          </p>
          <div>
            <SendButton
              label={`Send ${r.lines.length} ${r.lines.length === 1 ? 'payslip' : 'payslips'}`}
              ready={false}
              notReady="approve first"
            />
          </div>
        </NbCard>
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
            <NbBadge tone="info">New this run</NbBadge> {v.joiners.join(', ')}
          </li>
        )}
        {v.leavers.length > 0 && (
          <li className="flex flex-wrap items-center gap-2">
            <NbBadge tone="info">Not on this run</NbBadge> {v.leavers.join(', ')}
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
