import { useState } from 'react';
import { addBusinessDays, businessDate, dec, startOfBusinessWeek } from '@gdas/shared';
import { ConfirmButton, Empty, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth';
import { date, label, naira } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';
import { Panel } from '../farms/shared';
import { MonthField, currentMonth } from '../finance/shared';
import type { EmployeeRow } from './shared';

// ------------------------------------------------------------------------------------------------ attendance

interface AttendanceRow {
  employeeId: string;
  fullName: string;
  staffCode: string;
  unitName: string;
  rateBasis: string;
  entry: {
    id: string;
    daysWorked: string | null;
    hoursWorked: string | null;
    overtimeHours: string | null;
    absenceDays: string | null;
    confirmed: boolean;
  } | null;
}
type Draft = { days: string; hours: string; overtime: string; absence: string };

const lastDayOf = (month: string): string => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};

/** Days or hours worked for each employee in a pay period. Only confirmed attendance counts in a run. */
export function AttendancePage() {
  const [frequency, setFrequency] = useState<'WEEKLY' | 'MONTHLY'>('WEEKLY');
  const [monday, setMonday] = useState(startOfBusinessWeek(businessDate()));
  const [month, setMonth] = useState(currentMonth());
  const start = frequency === 'WEEKLY' ? monday : `${month}-01`;
  const end = frequency === 'WEEKLY' ? addBusinessDays(monday, 6) : lastDayOf(month);
  const q = useGet<AttendanceRow[]>('/payroll/attendance', {
    periodStart: start,
    payFrequency: frequency,
  });
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const draftOf = (r: AttendanceRow): Draft =>
    drafts[r.employeeId] ?? {
      days: r.entry?.daysWorked ?? '',
      hours: r.entry?.hoursWorked ?? '',
      overtime: r.entry?.overtimeHours ?? '',
      absence: r.entry?.absenceDays ?? '',
    };
  const patch = (r: AttendanceRow, k: keyof Draft, v: string) =>
    setDrafts({ ...drafts, [r.employeeId]: { ...draftOf(r), [k]: v } });
  const save = useAction(
    (r: AttendanceRow) => {
      const d = draftOf(r);
      return {
        path: '/payroll/attendance',
        method: 'PUT',
        body: {
          employeeId: r.employeeId,
          periodStart: start,
          periodEnd: end,
          ...(d.days ? { daysWorked: d.days } : {}),
          ...(d.hours ? { hoursWorked: d.hours } : {}),
          ...(d.overtime ? { overtimeHours: d.overtime } : {}),
          ...(d.absence ? { absenceDays: d.absence } : {}),
        },
      };
    },
    { invalidate: ['/payroll/attendance'] },
  );
  const confirm = useAction(
    (ids: string[]) => ({ path: '/payroll/attendance/confirm', body: { ids } }),
    { invalidate: ['/payroll/attendance'] },
  );
  const waiting = (q.data ?? []).flatMap((r) =>
    r.entry && !r.entry.confirmed ? [r.entry.id] : [],
  );
  return (
    <section>
      <PageHeader
        title="Attendance"
        description="Enter the days or hours each person worked, then confirm. Only confirmed attendance is paid in a run."
        actions={
          <>
            <Field label="Paid" htmlFor="at-freq" className="w-36">
              <Select
                id="at-freq"
                value={frequency}
                onChange={(e) => setFrequency(e.target.value as 'WEEKLY' | 'MONTHLY')}
              >
                <option value="WEEKLY">Weekly</option>
                <option value="MONTHLY">Monthly</option>
              </Select>
            </Field>
            {frequency === 'WEEKLY' ? (
              <Field label="Week starting (a Monday)" htmlFor="at-monday" className="w-52">
                <Input
                  id="at-monday"
                  type="date"
                  value={monday}
                  onChange={(e) => e.target.value && setMonday(e.target.value)}
                />
              </Field>
            ) : (
              <MonthField value={month} onChange={setMonth} id="at-month" />
            )}
          </>
        }
      />
      <p className="mb-3 text-sm text-muted-foreground">
        {date(start)} to {date(end)}
      </p>
      {q.isPending && <Loading />}
      <ErrorNote error={q.error ?? save.error ?? confirm.error} />
      {q.data && q.data.length === 0 && <Empty title="No one is paid on this basis" />}
      {q.data && q.data.length > 0 && (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Employee</Th>
                <Th>Days worked</Th>
                <Th>Hours worked</Th>
                <Th>Overtime hours</Th>
                <Th>Days absent</Th>
                <Th>State</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {q.data.map((r) => {
                const d = draftOf(r);
                return (
                  <tr key={r.employeeId}>
                    <Td>
                      {r.fullName}
                      <div className="text-xs text-muted-foreground">
                        {r.unitName} · {label(r.rateBasis).toLowerCase()}
                      </div>
                    </Td>
                    {(['days', 'hours', 'overtime', 'absence'] as const).map((k) => (
                      <Td key={k}>
                        <Input
                          aria-label={`${k} for ${r.fullName}`}
                          className="w-24"
                          inputMode="decimal"
                          value={d[k]}
                          onChange={(e) => patch(r, k, e.target.value)}
                        />
                      </Td>
                    ))}
                    <Td>
                      {r.entry ? (
                        <Badge tone={r.entry.confirmed ? 'good' : 'warn'}>
                          {r.entry.confirmed ? 'Confirmed' : 'Not confirmed'}
                        </Badge>
                      ) : (
                        <Badge>Nothing entered</Badge>
                      )}
                    </Td>
                    <Td className="text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={save.isPending}
                        onClick={() => save.mutate(r)}
                      >
                        Save
                      </Button>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <Button
            className="mt-3"
            disabled={waiting.length === 0 || confirm.isPending}
            onClick={() => confirm.mutate(waiting)}
          >
            Confirm {waiting.length} {waiting.length === 1 ? 'entry' : 'entries'}
          </Button>
        </>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ advances

interface AdvanceRow {
  id: string;
  number: string;
  employeeName: string;
  amount: string;
  balance: string;
  status: string;
  plan: string;
  instalmentAmount: string | null;
  reason: string;
}

export function AdvancesPage() {
  const list = useGet<AdvanceRow[]>('/payroll/advances');
  const employees = useGet<EmployeeRow[]>('/payroll/employees', { status: 'ACTIVE' });
  const [adding, setAdding] = useState(false);
  const [employeeId, setEmployeeId] = useState('');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [plan, setPlan] = useState<'LUMP_SUM' | 'INSTALMENTS'>('LUMP_SUM');
  const [instalment, setInstalment] = useState('');
  const [repay, setRepay] = useState<Record<string, string>>({});
  const create = useAction(
    () => ({
      path: '/payroll/advances',
      body: {
        employeeId,
        amount,
        reason: reason.trim(),
        plan,
        ...(plan === 'INSTALMENTS' ? { instalmentAmount: instalment } : {}),
      },
    }),
    {
      invalidate: ['/payroll/advances'],
      onSuccess: () => {
        setAdding(false);
        setAmount('');
        setReason('');
        setInstalment('');
      },
    },
  );
  const act = useAction(
    (v: { id: string; what: 'approve' | 'cancel' }) => ({
      path: `/payroll/advances/${v.id}/${v.what}`,
    }),
    {
      invalidate: ['/payroll/advances'],
    },
  );
  const repayNow = useAction(
    (id: string) => ({ path: `/payroll/advances/${id}/repayments`, body: { amount: repay[id] } }),
    { invalidate: ['/payroll/advances'], onSuccess: () => setRepay({}) },
  );
  return (
    <section>
      <PageHeader
        title="Advances"
        description="Pay taken early. It is taken back automatically in each run, never more than the pay can cover."
        actions={!adding && <Button onClick={() => setAdding(true)}>Request an advance</Button>}
      />
      {adding && (
        <Panel title="New advance">
          <form
            className="grid gap-3 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            <Field label="Employee" htmlFor="ad-emp">
              <Select
                id="ad-emp"
                value={employeeId}
                onChange={(e) => setEmployeeId(e.target.value)}
              >
                <option value="">Choose…</option>
                {employees.data?.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.fullName}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Amount (₦)" htmlFor="ad-amount">
              <Input
                id="ad-amount"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
            <Field label="Taken back" htmlFor="ad-plan">
              <Select
                id="ad-plan"
                value={plan}
                onChange={(e) => setPlan(e.target.value as 'LUMP_SUM' | 'INSTALMENTS')}
              >
                <option value="LUMP_SUM">All in the next run</option>
                <option value="INSTALMENTS">In instalments</option>
              </Select>
            </Field>
            {plan === 'INSTALMENTS' && (
              <Field label="Each instalment (₦)" htmlFor="ad-inst">
                <Input
                  id="ad-inst"
                  inputMode="decimal"
                  value={instalment}
                  onChange={(e) => setInstalment(e.target.value)}
                />
              </Field>
            )}
            <Field label="Reason" htmlFor="ad-reason" className="sm:col-span-3">
              <Input id="ad-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <div className="sm:col-span-3">
              <ErrorNote error={create.error} />
            </div>
            <div className="flex gap-2 sm:col-span-3">
              <Button
                type="submit"
                disabled={
                  !employeeId ||
                  !amount ||
                  !reason.trim() ||
                  (plan === 'INSTALMENTS' && !instalment) ||
                  create.isPending
                }
              >
                Save request
              </Button>
              <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Panel>
      )}
      {list.isPending && <Loading />}
      <ErrorNote error={list.error ?? act.error ?? repayNow.error} />
      {list.data && list.data.length === 0 && <Empty title="No advances yet" />}
      {list.data && list.data.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Advance</Th>
              <Th className="text-right">Amount</Th>
              <Th className="text-right">Still owed</Th>
              <Th>State</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {list.data.map((a) => (
              <tr key={a.id}>
                <Td>
                  {a.number} · {a.employeeName}
                  <div className="text-xs text-muted-foreground">
                    {a.reason} ·{' '}
                    {a.plan === 'LUMP_SUM' ? 'one go' : `${naira(a.instalmentAmount)} at a time`}
                  </div>
                </Td>
                <Td className="text-right tabular-nums">{naira(a.amount)}</Td>
                <Td className="text-right tabular-nums">{naira(a.balance)}</Td>
                <Td>
                  <Badge
                    tone={
                      a.status === 'ACTIVE'
                        ? 'info'
                        : a.status === 'SETTLED'
                          ? 'good'
                          : a.status === 'PENDING'
                            ? 'warn'
                            : 'neutral'
                    }
                  >
                    {label(a.status)}
                  </Badge>
                </Td>
                <Td className="space-x-2 text-right">
                  {a.status === 'PENDING' && (
                    <ConfirmButton
                      size="sm"
                      variant="cta"
                      title={`Approve ${a.number}?`}
                      body={`${naira(a.amount)} for ${a.employeeName}. It is recovered from their pay as planned.`}
                      confirmLabel="Approve advance"
                      onConfirm={() => act.mutateAsync({ id: a.id, what: 'approve' })}
                    >
                      Approve
                    </ConfirmButton>
                  )}
                  {['PENDING', 'ACTIVE'].includes(a.status) && (
                    <ConfirmButton
                      variant="ghost"
                      size="sm"
                      destructive
                      title={`Cancel ${a.number}?`}
                      body={`The advance for ${a.employeeName} stops here. Nothing more is recovered from their pay.`}
                      confirmLabel="Cancel advance"
                      onConfirm={() => act.mutateAsync({ id: a.id, what: 'cancel' })}
                    >
                      Cancel
                    </ConfirmButton>
                  )}
                  {a.status === 'ACTIVE' && (
                    <span className="inline-flex items-center gap-1">
                      <Input
                        aria-label={`Cash repayment for ${a.number}`}
                        className="h-9 w-28"
                        inputMode="decimal"
                        placeholder="Cash ₦"
                        value={repay[a.id] ?? ''}
                        onChange={(e) => setRepay({ ...repay, [a.id]: e.target.value })}
                      />
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!repay[a.id]}
                        onClick={() => repayNow.mutate(a.id)}
                      >
                        Repaid
                      </Button>
                    </span>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ remittances

export function RemittancesPage() {
  const [month, setMonth] = useState(currentMonth());
  const q = useGet<{ runs: number; gross: string; remittances: Record<string, string> }>(
    '/payroll/remittances',
    { month },
  );
  const names: [string, string][] = [
    ['paye', 'PAYE (income tax)'],
    ['pensionEmployee', 'Pension, taken from pay'],
    ['pensionEmployer', 'Pension, paid by GDAS'],
    ['nhf', 'NHF'],
    ['nsitf', 'NSITF'],
  ];
  return (
    <section>
      <PageHeader
        title="Tax and pension"
        description="What is owed to the tax authority, the pension fund administrators, NHF and NSITF for the month, from every approved run paid in it."
        actions={<MonthField value={month} onChange={setMonth} />}
      />
      {q.isPending && <Loading />}
      <ErrorNote error={q.error} />
      {q.data && (
        <Panel
          title={`${q.data.runs} ${q.data.runs === 1 ? 'run' : 'runs'}, gross pay ${naira(q.data.gross)}`}
        >
          <dl className="max-w-md text-sm">
            {names.map(([k, l]) => (
              <div key={k} className="flex justify-between gap-3 py-1">
                <dt>{l}</dt>
                <dd className="tabular-nums">{naira(q.data.remittances[k])}</dd>
              </div>
            ))}
          </dl>
        </Panel>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ tax rules

interface Band {
  upTo: string | null;
  rate: string;
}
interface TaxSet {
  id: string;
  name: string;
  effectiveFrom: string;
  bands: Band[];
  rentReliefPct: string;
  rentReliefCap: string;
  pensionEmployeePct: string;
  pensionEmployerPct: string;
  nhfPct: string;
  nsitfEmployerPct: string;
  minimumWageAnnual: string;
  isActive: boolean;
  signedOff: boolean;
  approvedNote: string | null;
  usedByRuns: number;
}

const percent = (fraction: string) => dec(fraction).times(100).toString();

export function TaxRulesPage() {
  const admin = useAuth().me?.role === 'ADMIN';
  const q = useGet<TaxSet[]>('/payroll/tax-rules');
  const [note, setNote] = useState<Record<string, string>>({});
  const signOff = useAction(
    (id: string) => ({ path: `/payroll/tax-rules/${id}/sign-off`, body: { note: note[id] } }),
    {
      invalidate: ['/payroll/tax-rules'],
    },
  );
  const toggle = useAction(
    (s: TaxSet) => ({ path: `/payroll/tax-rules/${s.id}/active`, body: { isActive: !s.isActive } }),
    {
      invalidate: ['/payroll/tax-rules'],
    },
  );
  const [adding, setAdding] = useState(false);
  return (
    <section>
      <PageHeader
        title="Tax rules"
        description="The bands and rates payroll uses, from a start date. The accountant must confirm them before the first real payroll run."
        actions={admin && !adding && <Button onClick={() => setAdding(true)}>Add a new set</Button>}
      />
      {adding && <NewTaxSet base={q.data?.[0]} onDone={() => setAdding(false)} />}
      {q.isPending && <Loading />}
      <ErrorNote error={q.error ?? signOff.error ?? toggle.error} />
      {q.data?.map((s) => (
        <Panel
          key={s.id}
          title={`${s.name} (from ${date(s.effectiveFrom)})`}
          actions={
            <>
              <Badge tone={s.signedOff ? 'good' : 'warn'}>
                {s.signedOff ? 'Confirmed' : 'Not confirmed'}
              </Badge>
              <Badge tone={s.isActive ? 'info' : 'neutral'}>
                {s.isActive ? 'In use' : 'Switched off'}
              </Badge>
            </>
          }
        >
          <Table>
            <thead>
              <tr>
                <Th>Yearly income up to</Th>
                <Th className="text-right">Tax rate</Th>
              </tr>
            </thead>
            <tbody>
              {s.bands.map((b, i) => (
                <tr key={i}>
                  <Td>{b.upTo ? naira(b.upTo) : 'Everything above'}</Td>
                  <Td className="text-right tabular-nums">{percent(b.rate)}%</Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <dl className="mt-3 grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
            <Fact
              k="Rent relief"
              v={`${percent(s.rentReliefPct)}% up to ${naira(s.rentReliefCap)}`}
            />
            <Fact
              k="Pension (employee, employer)"
              v={`${percent(s.pensionEmployeePct)}%, ${percent(s.pensionEmployerPct)}%`}
            />
            <Fact k="NHF" v={`${percent(s.nhfPct)}%`} />
            <Fact k="NSITF (employer)" v={`${percent(s.nsitfEmployerPct)}%`} />
            <Fact k="Minimum wage (yearly)" v={naira(s.minimumWageAnnual)} />
            <Fact k="Used by" v={`${s.usedByRuns} ${s.usedByRuns === 1 ? 'run' : 'runs'}`} />
          </dl>
          {s.approvedNote && <p className="mt-2 text-sm">Confirmed: {s.approvedNote}</p>}
          {admin && (
            <div className="mt-4 flex flex-wrap items-end gap-3">
              <Field
                label="Record the accountant's confirmation"
                htmlFor={`so-${s.id}`}
                className="w-80"
              >
                <Input
                  id={`so-${s.id}`}
                  value={note[s.id] ?? ''}
                  onChange={(e) => setNote({ ...note, [s.id]: e.target.value })}
                  placeholder="Who confirmed it, and when"
                />
              </Field>
              <Button
                variant="outline"
                disabled={!(note[s.id] ?? '').trim() || signOff.isPending}
                onClick={() => signOff.mutate(s.id)}
              >
                Save confirmation
              </Button>
              <Button variant="ghost" disabled={toggle.isPending} onClick={() => toggle.mutate(s)}>
                {s.isActive ? 'Switch off' : 'Switch on'}
              </Button>
            </div>
          )}
        </Panel>
      ))}
    </section>
  );
}

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{k}</dt>
      <dd>{v}</dd>
    </div>
  );
}

/** Rates are typed as percentages (8 for 8%) and sent as fractions (0.08). Bands are one per line: the limit, then the rate. */
function NewTaxSet({ base, onDone }: { base: TaxSet | undefined; onDone: () => void }) {
  const [name, setName] = useState('');
  const [from, setFrom] = useState(businessDate());
  const [bands, setBands] = useState(
    (base?.bands ?? []).map((b) => `${b.upTo ?? 'above'} ${percent(b.rate)}`).join('\n'),
  );
  const [rentPct, setRentPct] = useState(base ? percent(base.rentReliefPct) : '20');
  const [rentCap, setRentCap] = useState(base?.rentReliefCap ?? '500000');
  const [pe, setPe] = useState(base ? percent(base.pensionEmployeePct) : '8');
  const [pr, setPr] = useState(base ? percent(base.pensionEmployerPct) : '10');
  const [nhf, setNhf] = useState(base ? percent(base.nhfPct) : '2.5');
  const [nsitf, setNsitf] = useState(base ? percent(base.nsitfEmployerPct) : '1');
  const [wage, setWage] = useState(base?.minimumWageAnnual ?? '840000');
  const [parseError, setParseError] = useState('');
  const create = useAction(
    () => {
      const rows = bands
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          const [limit, rate] = l.split(/\s+/);
          return {
            upTo: /^\d/.test(limit ?? '') ? (limit as string) : null,
            rate: dec(rate ?? '0')
              .div(100)
              .toString(),
          };
        });
      return {
        path: '/payroll/tax-rules',
        body: {
          name: name.trim(),
          effectiveFrom: from,
          bands: rows,
          rentReliefPct: dec(rentPct).div(100).toString(),
          rentReliefCap: rentCap,
          pensionEmployeePct: dec(pe).div(100).toString(),
          pensionEmployerPct: dec(pr).div(100).toString(),
          nhfPct: dec(nhf).div(100).toString(),
          nsitfEmployerPct: dec(nsitf).div(100).toString(),
          minimumWageAnnual: wage,
        },
      };
    },
    { invalidate: ['/payroll/tax-rules'], onSuccess: onDone },
  );
  return (
    <Panel title="New set of tax rules">
      <form
        className="grid gap-3 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          try {
            setParseError('');
            create.mutate();
          } catch {
            setParseError(
              'Check the bands: one per line, the limit then the rate, for example "3000000 15".',
            );
          }
        }}
      >
        <Field label="Name" htmlFor="tr-name">
          <Input id="tr-name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Starts" htmlFor="tr-from">
          <Input id="tr-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Minimum wage, yearly (₦)" htmlFor="tr-wage">
          <Input
            id="tr-wage"
            inputMode="decimal"
            value={wage}
            onChange={(e) => setWage(e.target.value)}
          />
        </Field>
        <Field
          label="Tax bands"
          htmlFor="tr-bands"
          hint='One per line: yearly income up to, then the rate in %. The last line starts with the word "above".'
          className="sm:col-span-3"
        >
          <textarea
            id="tr-bands"
            rows={7}
            className="flex w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-sm"
            value={bands}
            onChange={(e) => setBands(e.target.value)}
          />
        </Field>
        <Field label="Rent relief (%)" htmlFor="tr-rent">
          <Input
            id="tr-rent"
            inputMode="decimal"
            value={rentPct}
            onChange={(e) => setRentPct(e.target.value)}
          />
        </Field>
        <Field label="Rent relief limit (₦)" htmlFor="tr-cap">
          <Input
            id="tr-cap"
            inputMode="decimal"
            value={rentCap}
            onChange={(e) => setRentCap(e.target.value)}
          />
        </Field>
        <Field label="NHF (%)" htmlFor="tr-nhf">
          <Input
            id="tr-nhf"
            inputMode="decimal"
            value={nhf}
            onChange={(e) => setNhf(e.target.value)}
          />
        </Field>
        <Field label="Pension, employee (%)" htmlFor="tr-pe">
          <Input
            id="tr-pe"
            inputMode="decimal"
            value={pe}
            onChange={(e) => setPe(e.target.value)}
          />
        </Field>
        <Field label="Pension, employer (%)" htmlFor="tr-pr">
          <Input
            id="tr-pr"
            inputMode="decimal"
            value={pr}
            onChange={(e) => setPr(e.target.value)}
          />
        </Field>
        <Field label="NSITF, employer (%)" htmlFor="tr-nsitf">
          <Input
            id="tr-nsitf"
            inputMode="decimal"
            value={nsitf}
            onChange={(e) => setNsitf(e.target.value)}
          />
        </Field>
        <div className="sm:col-span-3">
          {parseError && (
            <p role="alert" className="text-sm text-destructive">
              {parseError}
            </p>
          )}
          <ErrorNote error={create.error} />
        </div>
        <div className="flex gap-2 sm:col-span-3">
          <Button type="submit" disabled={!name.trim() || create.isPending}>
            Save the new set
          </Button>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </form>
    </Panel>
  );
}
