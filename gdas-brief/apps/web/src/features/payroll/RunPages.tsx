import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Plus } from 'lucide-react';
import { addBusinessDays, businessDate, dec } from '@gdas/shared';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { SendButton } from '@/components/ui/send-button';
import { Badge, Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { apiFetch } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { date, label, naira } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';
import { Panel } from '../farms/shared';
import { RUN_TONE } from './shared';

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
    <Panel title="New payroll run">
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
  totals: {
    gross: string;
    netPay: string;
    remittances: { paye: string };
    employerCost: string;
  } | null;
  lines: Line[];
  adjustments: Adjustment[];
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
  return (
    <section>
      <PageHeader
        title={r.number}
        description={`${label(r.frequency)} · ${date(r.periodStart)} to ${date(r.periodEnd)} · pay date ${date(r.payDate)}`}
        back={{ to: '/payroll', label: 'Payroll runs' }}
        actions={<Badge tone={RUN_TONE[r.status] ?? 'neutral'}>{label(r.status)}</Badge>}
      />
      {!r.taxRulesSignedOff && (
        <p
          role="note"
          className="mb-4 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
        >
          The tax rules for this run ({r.taxRuleSetName}) have not been confirmed by the accountant
          yet.
        </p>
      )}
      {r.rejectedNote && r.status === 'DRAFT' && (
        <p
          role="note"
          className="mb-4 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm"
        >
          Sent back by the Admin: {r.rejectedNote}
        </p>
      )}
      {errors.map((e, i) => (
        <ErrorNote key={i} error={e} />
      ))}
      {r.totals && (
        <div className="mb-5 grid gap-3 sm:grid-cols-4">
          <Stat title="Gross pay" value={naira(r.totals.gross)} />
          <Stat title="Net pay" value={naira(r.totals.netPay)} />
          <Stat title="PAYE to remit" value={naira(r.totals.remittances.paye)} />
          <Stat title="Cost to GDAS" value={naira(r.totals.employerCost)} />
        </div>
      )}
      <div className="mb-5 flex flex-wrap gap-2">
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
          <Button variant="ghost" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
            Cancel this run
          </Button>
        )}
        {admin && ['PAID', 'PARTIALLY_PAID'].includes(r.status) && (
          <Button variant="outline" disabled={lock.isPending} onClick={() => lock.mutate()}>
            Lock the run
          </Button>
        )}
      </div>
      {r.status === 'IN_REVIEW' && <ReviewPanel runId={id} />}
      {r.status === 'IN_REVIEW' && admin && (
        <Panel title="Your decision">
          {!r.taxRulesSignedOff && (
            <label className="mb-3 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
              Approve although the tax rules are not confirmed
            </label>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <Button
              disabled={approve.isPending || (!r.taxRulesSignedOff && !ack)}
              onClick={() => approve.mutate()}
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
              variant="outline"
              disabled={!rejectNote.trim() || reject.isPending}
              onClick={() => reject.mutate()}
            >
              Send back
            </Button>
          </div>
        </Panel>
      )}
      {r.status === 'IN_REVIEW' && !admin && (
        <p className="mb-4 text-sm text-muted-foreground">
          Waiting for the Admin to approve this run.
        </p>
      )}
      <Panel title="Pay for this period">
        <div className="-mx-4 overflow-x-auto px-4">
          <Table>
            <thead>
              <tr>
                <Th>Employee</Th>
                <Th className="text-right">Gross</Th>
                <Th className="text-right">PAYE</Th>
                <Th className="text-right">Pension</Th>
                <Th className="text-right">Other</Th>
                <Th className="text-right">Net pay</Th>
                <Th className="text-right">Brought forward</Th>
                <Th className="text-right">Due</Th>
                <Th className="text-right">Paid</Th>
                <Th className="text-right">Balance</Th>
              </tr>
            </thead>
            <tbody>
              {r.lines.map((l) => (
                <tr key={l.id}>
                  <Td>
                    {l.employee.fullName}
                    <div className="flex flex-wrap gap-1 text-xs text-muted-foreground">
                      {l.unitName}
                      {l.flags.includes('NO_ATTENDANCE') && (
                        <Badge tone="warn">No attendance</Badge>
                      )}
                      {l.highlightForAdmin && (
                        <Badge tone="info">Operations Manager's own pay</Badge>
                      )}
                      {l.bankDetailsChanged && <Badge tone="warn">New bank details</Badge>}
                      {l.manuallyAdjusted && <Badge>Adjusted</Badge>}
                    </div>
                  </Td>
                  <Td className="text-right tabular-nums">{naira(l.gross)}</Td>
                  <Td className="text-right tabular-nums">{naira(l.paye)}</Td>
                  <Td className="text-right tabular-nums">{naira(l.pensionEmployee)}</Td>
                  <Td className="text-right tabular-nums">
                    {naira(
                      dec(l.nhf).plus(l.advanceRecovery).plus(l.otherDeductionsTotal).toFixed(2),
                    )}
                  </Td>
                  <Td className="text-right font-medium tabular-nums">{naira(l.netPay)}</Td>
                  <Td className="text-right tabular-nums">{naira(l.broughtForward)}</Td>
                  <Td className="text-right tabular-nums">{naira(l.salaryDue)}</Td>
                  <Td className="text-right tabular-nums">{naira(l.amountPaid)}</Td>
                  <Td className="text-right tabular-nums">{naira(l.balanceRetained)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      </Panel>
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
        <Panel
          title="Payslips"
          actions={
            <SendButton
              size="sm"
              label="Send the payslips"
              ready={false}
              notReady="approve the run first"
            />
          }
        >
          <p className="text-sm text-muted-foreground">
            Payslips are made and sent only after the Admin approves this run.
          </p>
        </Panel>
      )}
    </section>
  );
}

function Stat({ title, value }: { title: string; value: string }) {
  return (
    <div className="rounded-lg border bg-card p-4">
      <p className="text-sm text-muted-foreground">{title}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
    </div>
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

/** What the Admin checks before approving: changes since the last run, joiners and leavers, new bank details. */
function ReviewPanel({ runId }: { runId: string }) {
  const q = useGet<Review>(`/payroll/runs/${runId}/review`);
  if (q.isPending) return <Loading />;
  const v = q.data;
  if (!v) return <ErrorNote error={q.error} />;
  const note = (title: string, names: string[], tone: 'warn' | 'info') =>
    names.length > 0 && (
      <li className="flex flex-wrap items-center gap-2">
        <Badge tone={tone}>{title}</Badge> {names.join(', ')}
      </li>
    );
  const moved = v.changes.filter((c) => c.change && c.change !== '0.00');
  return (
    <Panel title="Before you approve">
      <ul className="mb-3 space-y-1 text-sm">
        {note("Operations Manager's own pay", v.highlighted, 'info')}
        {note('New or changed bank details', v.bankChanges, 'warn')}
        {note('No attendance', v.noAttendance, 'warn')}
        {note('New this run', v.joiners, 'info')}
        {note('Not on this run', v.leavers, 'info')}
      </ul>
      {moved.length > 0 && (
        <>
          <p className="mb-1 text-sm text-muted-foreground">
            Net pay compared with {v.previousRun?.number ?? 'the last run'}:
          </p>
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
      {!v.highlighted.length &&
        !v.bankChanges.length &&
        !v.noAttendance.length &&
        moved.length === 0 && (
          <p className="text-sm text-muted-foreground">Nothing has changed since the last run.</p>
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
  if (open.length === 0) return null;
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
      <Button className="mt-3" disabled={pay.isPending} onClick={() => pay.mutate()}>
        Record payments
      </Button>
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
          className="inline-flex h-9 items-center rounded-md border border-input px-3 text-sm font-medium hover:bg-accent"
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
            <p role="note" className="mb-2 text-sm text-amber-700 dark:text-amber-300">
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
            onClick={() => send.mutate()}
          />
        </>
      }
    >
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
