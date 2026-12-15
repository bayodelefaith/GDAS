import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Plus } from 'lucide-react';
import { businessDate } from '@gdas/shared';
import { ConfirmButton, Empty, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { date, label, naira } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';
import { Panel } from '../farms/shared';
import type { EmployeeRow } from './shared';

export function EmployeesPage() {
  const [status, setStatus] = useState('ACTIVE');
  const [search, setSearch] = useState('');
  const list = useGet<EmployeeRow[]>('/payroll/employees', { status, q: search.trim() });
  const [adding, setAdding] = useState(false);
  return (
    <section>
      <PageHeader
        title="Employees"
        description="Who is paid, how, and from which unit. Bank details and pay are visible to the Admin and Operations Manager only."
        actions={
          !adding && (
            <Button onClick={() => setAdding(true)}>
              <Plus aria-hidden /> Add an employee
            </Button>
          )
        }
      />
      {adding && <NewEmployee onDone={() => setAdding(false)} />}
      <div className="mb-4 flex flex-wrap gap-3">
        <Field label="Show" htmlFor="emp-status" className="w-44">
          <Select id="emp-status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="ACTIVE">Active</option>
            <option value="ON_LEAVE">On leave</option>
            <option value="EXITED">Left</option>
            <option value="">Everyone</option>
          </Select>
        </Field>
        <Field label="Search" htmlFor="emp-q" className="w-60">
          <Input id="emp-q" value={search} onChange={(e) => setSearch(e.target.value)} />
        </Field>
      </div>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data && list.data.length === 0 && <Empty title="No employees found" />}
      {list.data && list.data.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Name</Th>
              <Th>Unit</Th>
              <Th>Paid</Th>
              <Th>Bank</Th>
              <Th>State</Th>
            </tr>
          </thead>
          <tbody>
            {list.data.map((e) => (
              <tr key={e.id}>
                <Td>
                  <Link
                    className="font-medium underline-offset-4 hover:underline"
                    to={`/payroll/employees/${e.id}`}
                  >
                    {e.fullName}
                  </Link>
                  <div className="text-xs text-muted-foreground">
                    {e.staffCode} · {e.designation}
                  </div>
                </Td>
                <Td>{e.unitName}</Td>
                <Td>
                  {label(e.payFrequency)}, {label(e.rateBasis).toLowerCase()}
                </Td>
                <Td>
                  {e.bankName ? (
                    `${e.bankName} ${e.accountNumber ?? ''}`
                  ) : (
                    <Badge tone="warn">None</Badge>
                  )}
                  {e.bankDetailsChangedAt && <Badge tone="warn">Changed</Badge>}
                </Td>
                <Td>
                  <Badge tone={e.status === 'ACTIVE' ? 'good' : 'neutral'}>{label(e.status)}</Badge>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </section>
  );
}

/** The label of the pay box on a new employee, matching how the person is paid. */
function payLabel(frequency: string, basis: string) {
  if (frequency === 'MONTHLY') return 'Salary per month (₦)';
  if (basis === 'DAILY') return 'Pay per day (₦)';
  if (basis === 'HOURLY') return 'Pay per hour (₦)';
  return 'Pay per week (₦)';
}

function NewEmployee({ onDone }: { onDone: () => void }) {
  const units = useGet<{ items: { id: string; name: string }[] }>('/units');
  const [f, setF] = useState({
    staffCode: '',
    fullName: '',
    designation: '',
    unitId: '',
    startDate: businessDate(),
    payFrequency: 'MONTHLY',
    rateBasis: 'FIXED',
    pay: '',
    email: '',
    phone: '',
    bankName: '',
    accountNumber: '',
    bankAccountName: '',
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });
  const [password, setPassword] = useState<string | null>(null);
  const create = useAction<{ payslipPasswordOnce: string; fullName: string }>(
    () => ({
      path: '/payroll/employees',
      body: {
        staffCode: f.staffCode.trim(),
        fullName: f.fullName.trim(),
        designation: f.designation.trim(),
        unitId: f.unitId,
        startDate: f.startDate,
        payFrequency: f.payFrequency,
        rateBasis: f.payFrequency === 'MONTHLY' ? 'FIXED' : f.rateBasis,
        ...(f.pay.trim() ? { pay: f.pay.trim().replace(/,/g, '') } : {}),
        ...(f.email.trim() ? { email: f.email.trim() } : {}),
        ...(f.phone.trim() ? { phone: f.phone.trim() } : {}),
        ...(f.bankName.trim() ? { bankName: f.bankName.trim() } : {}),
        ...(f.accountNumber.trim() ? { accountNumber: f.accountNumber.trim() } : {}),
        ...(f.bankAccountName.trim() ? { bankAccountName: f.bankAccountName.trim() } : {}),
      },
    }),
    { invalidate: ['/payroll/employees'], onSuccess: (r) => setPassword(r.payslipPasswordOnce) },
  );
  if (password)
    return (
      <Panel title="Employee added">
        {!f.pay.trim() && (
          <p className="mb-2 text-sm">
            No pay was entered. Open {f.fullName} in the list and add their pay before the next
            payroll run.
          </p>
        )}
        <p className="text-sm">
          The payslip password is <strong className="font-mono text-base">{password}</strong>. It is
          shown only now. Tell {f.fullName} in person: their payslips open only with it.
        </p>
        <Button className="mt-3" onClick={onDone}>
          Done
        </Button>
      </Panel>
    );
  return (
    <Panel title="New employee">
      <form
        className="grid gap-3 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <Field label="Staff code" htmlFor="ne-code">
          <Input id="ne-code" value={f.staffCode} onChange={set('staffCode')} />
        </Field>
        <Field label="Full name" htmlFor="ne-name">
          <Input id="ne-name" value={f.fullName} onChange={set('fullName')} />
        </Field>
        <Field label="Designation" htmlFor="ne-des">
          <Input id="ne-des" value={f.designation} onChange={set('designation')} />
        </Field>
        <Field label="Unit (where the pay is charged)" htmlFor="ne-unit">
          <Select id="ne-unit" value={f.unitId} onChange={set('unitId')}>
            <option value="">Choose…</option>
            {units.data?.items.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Start date" htmlFor="ne-start">
          <Input id="ne-start" type="date" value={f.startDate} onChange={set('startDate')} />
        </Field>
        <Field label="Paid" htmlFor="ne-freq">
          <Select id="ne-freq" value={f.payFrequency} onChange={set('payFrequency')}>
            <option value="MONTHLY">Monthly, a fixed salary</option>
            <option value="WEEKLY">Weekly</option>
          </Select>
        </Field>
        {f.payFrequency === 'WEEKLY' && (
          <Field label="Weekly pay is" htmlFor="ne-basis">
            <Select id="ne-basis" value={f.rateBasis} onChange={set('rateBasis')}>
              <option value="DAILY">By the day</option>
              <option value="HOURLY">By the hour</option>
              <option value="FIXED">A fixed amount</option>
            </Select>
          </Field>
        )}
        <Field
          label={payLabel(f.payFrequency, f.rateBasis)}
          htmlFor="ne-pay"
          hint="What a payroll run pays this person. Allowances can be added on their page."
        >
          <Input
            id="ne-pay"
            inputMode="decimal"
            placeholder="0.00"
            value={f.pay}
            onChange={set('pay')}
          />
        </Field>
        <Field label="Email (for payslips)" htmlFor="ne-email">
          <Input id="ne-email" type="email" value={f.email} onChange={set('email')} />
        </Field>
        <Field label="Phone" htmlFor="ne-phone">
          <Input id="ne-phone" value={f.phone} onChange={set('phone')} />
        </Field>
        <Field label="Bank" htmlFor="ne-bank">
          <Input id="ne-bank" value={f.bankName} onChange={set('bankName')} />
        </Field>
        <Field label="Account number (10 digits)" htmlFor="ne-acct">
          <Input
            id="ne-acct"
            inputMode="numeric"
            value={f.accountNumber}
            onChange={set('accountNumber')}
          />
        </Field>
        <Field label="Account name" htmlFor="ne-acctname">
          <Input id="ne-acctname" value={f.bankAccountName} onChange={set('bankAccountName')} />
        </Field>
        <div className="sm:col-span-3">
          <ErrorNote error={create.error} />
        </div>
        <div className="flex gap-2 sm:col-span-3">
          <Button
            type="submit"
            disabled={
              !f.staffCode.trim() ||
              !f.fullName.trim() ||
              !f.designation.trim() ||
              !f.unitId ||
              create.isPending
            }
          >
            Save employee
          </Button>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </form>
    </Panel>
  );
}

interface Component {
  id: string;
  type: string;
  name: string;
  amount: string;
  isPensionable: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
}
type Detail = EmployeeRow & {
  components: Component[];
  advances: { id: string; number: string; status: string; balance: string }[];
};

const COMPONENT_TYPES = [
  ['BASIC', 'Basic salary'],
  ['HOUSING', 'Housing'],
  ['TRANSPORT', 'Transport'],
  ['OTHER_ALLOWANCE', 'Other allowance'],
  ['DAILY_RATE', 'Daily rate'],
  ['HOURLY_RATE', 'Hourly rate'],
  ['OVERTIME_RATE', 'Overtime rate (per hour)'],
] as const;

export function EmployeeDetailPage() {
  const { id = '' } = useParams();
  const q = useGet<Detail>(`/payroll/employees/${id}`);
  const e = q.data;
  const [type, setType] = useState<string>('BASIC');
  const [amount, setAmount] = useState('');
  const [from, setFrom] = useState(businessDate());
  const [pensionable, setPensionable] = useState(true);
  const [email, setEmail] = useState<string | null>(null);
  const [bankName, setBankName] = useState<string | null>(null);
  const [acct, setAcct] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState<string | null>(null);
  const addComponent = useAction(
    () => ({
      path: `/payroll/employees/${id}/components`,
      body: {
        type,
        name: COMPONENT_TYPES.find((c) => c[0] === type)?.[1] ?? type,
        amount,
        isPensionable: pensionable,
        effectiveFrom: from,
      },
    }),
    { invalidate: [`/payroll/employees/${id}`], onSuccess: () => setAmount('') },
  );
  const endComponent = useAction(
    (cid: string) => ({
      path: `/payroll/employees/${id}/components/${cid}/end`,
      body: { effectiveTo: businessDate() },
    }),
    { invalidate: [`/payroll/employees/${id}`] },
  );
  const save = useAction(
    () => ({
      path: `/payroll/employees/${id}`,
      method: 'PATCH',
      body: {
        version: e!.version,
        ...(email !== null ? { email: email.trim() || null } : {}),
        ...(bankName !== null ? { bankName: bankName.trim() } : {}),
        ...(acct !== null && acct.trim() ? { accountNumber: acct.trim() } : {}),
      },
    }),
    {
      invalidate: [`/payroll/employees/${id}`, '/payroll/employees'],
      onSuccess: () => {
        setEmail(null);
        setBankName(null);
        setAcct(null);
      },
    },
  );
  const setStatus = useAction(
    (status: string) => ({
      path: `/payroll/employees/${id}`,
      method: 'PATCH',
      body: {
        version: e!.version,
        status,
        ...(status === 'EXITED' ? { endDate: businessDate() } : {}),
      },
    }),
    { invalidate: [`/payroll/employees/${id}`, '/payroll/employees'] },
  );
  const reset = useAction<{ payslipPasswordOnce: string }>(
    () => ({ path: `/payroll/employees/${id}/payslip-password` }),
    { onSuccess: (r) => setNewPassword(r.payslipPasswordOnce) },
  );
  if (q.isPending) return <Loading />;
  if (!e) return <ErrorNote error={q.error} />;
  return (
    <section>
      <PageHeader
        title={e.fullName}
        description={`${e.staffCode} · ${e.designation} · ${e.unitName} · started ${date(e.startDate)}`}
        back={{ to: '/payroll/employees', label: 'Employees' }}
        actions={
          <>
            {e.status !== 'ACTIVE' && (
              <Button
                variant="outline"
                disabled={setStatus.isPending}
                onClick={() => setStatus.mutate('ACTIVE')}
              >
                Mark active
              </Button>
            )}
            {e.status === 'ACTIVE' && (
              <Button
                variant="outline"
                disabled={setStatus.isPending}
                onClick={() => setStatus.mutate('ON_LEAVE')}
              >
                Put on leave
              </Button>
            )}
            {e.status !== 'EXITED' && (
              <ConfirmButton
                destructive
                disabled={setStatus.isPending}
                title={`Mark ${e.fullName} as left?`}
                body="They will no longer be included in new payroll runs. Their past pay and payslips are kept. You can mark them active again later."
                confirmLabel="Mark as left"
                onConfirm={() => setStatus.mutateAsync('EXITED')}
              >
                Mark as left
              </ConfirmButton>
            )}
          </>
        }
      />
      <ErrorNote error={setStatus.error} />
      <Panel title="Pay components">
        <p className="mb-3 text-sm text-muted-foreground">
          Fixed amounts are per pay period. Rates are per day or per hour. A change takes effect
          from its start date.
        </p>
        {e.components.length === 0 ? (
          <Empty title="No pay set up yet" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Component</Th>
                <Th className="text-right">Amount</Th>
                <Th>From</Th>
                <Th>Until</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {e.components.map((c) => (
                <tr key={c.id}>
                  <Td>
                    {c.name} {c.isPensionable && <Badge>Pensionable</Badge>}
                  </Td>
                  <Td className="text-right tabular-nums">{naira(c.amount)}</Td>
                  <Td>{date(c.effectiveFrom)}</Td>
                  <Td>{c.effectiveTo ? date(c.effectiveTo) : 'Current'}</Td>
                  <Td className="text-right">
                    {!c.effectiveTo && (
                      <ConfirmButton
                        variant="ghost"
                        size="sm"
                        title={`End ${c.name} today?`}
                        body="It stops counting towards pay from today. Runs already worked out are not changed."
                        confirmLabel="End today"
                        onConfirm={() => endComponent.mutateAsync(c.id)}
                      >
                        End today
                      </ConfirmButton>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        <ErrorNote error={endComponent.error} />
        <form
          className="mt-4 flex flex-wrap items-end gap-3"
          onSubmit={(ev) => {
            ev.preventDefault();
            addComponent.mutate();
          }}
        >
          <Field label="Add" htmlFor="co-type" className="w-56">
            <Select id="co-type" value={type} onChange={(ev) => setType(ev.target.value)}>
              {COMPONENT_TYPES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Amount (₦)" htmlFor="co-amount" className="w-40">
            <Input
              id="co-amount"
              inputMode="decimal"
              value={amount}
              onChange={(ev) => setAmount(ev.target.value)}
            />
          </Field>
          <Field label="From" htmlFor="co-from" className="w-44">
            <Input
              id="co-from"
              type="date"
              value={from}
              onChange={(ev) => setFrom(ev.target.value)}
            />
          </Field>
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={pensionable}
              onChange={(ev) => setPensionable(ev.target.checked)}
            />
            Counts for pension
          </label>
          <Button type="submit" disabled={!amount || addComponent.isPending}>
            Add
          </Button>
        </form>
        <ErrorNote error={addComponent.error} />
      </Panel>
      <Panel title="Email and bank">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Email" htmlFor="ed-email">
            <Input
              id="ed-email"
              type="email"
              value={email ?? e.email ?? ''}
              onChange={(ev) => setEmail(ev.target.value)}
            />
          </Field>
          <Field label="Bank" htmlFor="ed-bank">
            <Input
              id="ed-bank"
              value={bankName ?? e.bankName ?? ''}
              onChange={(ev) => setBankName(ev.target.value)}
            />
          </Field>
          <Field
            label="Account number"
            htmlFor="ed-acct"
            hint={e.accountNumber ? `On file: ${e.accountNumber}` : 'Not set'}
          >
            <Input
              id="ed-acct"
              inputMode="numeric"
              value={acct ?? ''}
              onChange={(ev) => setAcct(ev.target.value)}
              placeholder="10 digits"
            />
          </Field>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">
          A change to the bank details is flagged to the Admin before the next payment.
        </p>
        <ErrorNote error={save.error} />
        <Button
          className="mt-3"
          disabled={save.isPending || (email === null && bankName === null && acct === null)}
          onClick={() => save.mutate()}
        >
          Save changes
        </Button>
      </Panel>
      <Panel title="Payslip password">
        <p className="mb-3 text-sm text-muted-foreground">
          Payslips open only with this password. Tell it to the employee in person; it is never sent
          by email.
        </p>
        {newPassword ? (
          <p className="text-sm">
            New password: <strong className="font-mono text-base">{newPassword}</strong> (shown
            once)
          </p>
        ) : (
          <Button variant="outline" disabled={reset.isPending} onClick={() => reset.mutate()}>
            Set a new password
          </Button>
        )}
        <ErrorNote error={reset.error} />
      </Panel>
      {e.advances.length > 0 && (
        <Panel title="Advances">
          <ul className="text-sm">
            {e.advances.map((a) => (
              <li key={a.id}>
                {a.number}: {label(a.status)}, {naira(a.balance)} still to repay
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </section>
  );
}
