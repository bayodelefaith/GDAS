import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  ConfirmDialog,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
} from '@/components/common/common';
import { DocumentButton } from '@/features/common/DocumentButton';
import { useAuth } from '@/lib/auth';
import { date, label, naira, newIdempotencyKey } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { useUrlState } from '@/lib/url-state';

export interface InvoiceRow {
  id: string;
  number: string;
  status: string;
  amount: string;
  amountPaid: string;
  balance: string;
  issueDate: string;
  dueDate: string;
  daysPastDue: number;
  customer?: { id: string; name: string };
  /** The unit that earned it; its bad debt lands there if it is written off. */
  unit?: { name: string };
}

/** Invoices with money still owing that the Admin may write off. */
const OWING = ['ISSUED', 'PART_PAID', 'OVERDUE'];

const MONEY = /^\d{1,16}(\.\d{1,2})?$/;
const cents = (v: string) => Math.round(Number(v) * 100);
const invoiceTone = (s: string) =>
  s === 'PAID' ? 'good' : s === 'OVERDUE' ? 'bad' : s === 'PART_PAID' ? 'warn' : 'neutral';

/** Overdue is shown in words as well as colour: "12 days overdue". */
function dueText(i: InvoiceRow): string {
  if (i.status === 'PAID' || i.status === 'CANCELLED' || i.status === 'WRITTEN_OFF')
    return date(i.dueDate);
  if (i.daysPastDue > 0) return `${date(i.dueDate)} · ${i.daysPastDue} days overdue`;
  return date(i.dueDate);
}

export function InvoiceTable({
  items,
  showCustomer,
}: {
  items: InvoiceRow[];
  showCustomer?: boolean;
}) {
  const { can, me } = useAuth();
  const admin = me?.role === 'ADMIN';
  const [sending, setSending] = useState<InvoiceRow | null>(null);
  const [writing, setWriting] = useState<InvoiceRow | null>(null);
  const [why, setWhy] = useState('');
  const writeOff = useAction<unknown, string>(
    (id) => ({ path: `/invoices/${id}/write-off`, body: { reason: why.trim() } }),
    {
      invalidate: ['/invoices', '/customers', '/receivables', '/finance'],
      onSuccess: () => {
        setSent(`Invoice ${writing?.number} was written off.`);
        setWriting(null);
        setWhy('');
      },
    },
  );
  const [sent, setSent] = useState<string | null>(null);
  const send = useAction<{ queued: boolean; to?: string }, string>(
    (id) => ({ path: `/invoices/${id}/send`, body: {} }),
    {
      invalidate: ['/invoices'],
      onSuccess: (r) => {
        setSent(
          r.queued ? `Invoice ${sending?.number} is on its way.` : 'The invoice was not sent.',
        );
        setSending(null);
      },
    },
  );
  return (
    <>
      <Table>
        <thead>
          <tr>
            <Th>Invoice</Th>
            {showCustomer && <Th>Customer</Th>}
            <Th>Status</Th>
            <Th>Due</Th>
            <Th className="text-right">Balance</Th>
            {can('update', 'Invoice') && <Th />}
          </tr>
        </thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.id}>
              <Td>{i.number}</Td>
              {showCustomer && (
                <Td>
                  {i.customer ? (
                    <Link
                      className="underline-offset-4 hover:underline"
                      to={`/customers/${i.customer.id}`}
                    >
                      {i.customer.name}
                    </Link>
                  ) : (
                    '—'
                  )}
                </Td>
              )}
              <Td>
                <Badge tone={invoiceTone(i.status)}>{label(i.status)}</Badge>
              </Td>
              <Td>{dueText(i)}</Td>
              <Td className="text-right">{naira(i.balance)}</Td>
              {can('update', 'Invoice') && (
                <Td>
                  <div className="flex gap-1">
                    <Button variant="ghost" size="sm" onClick={() => setSending(i)}>
                      Send
                    </Button>
                    <DocumentButton kind="INVOICE" entityId={i.id}>
                      PDF
                    </DocumentButton>
                    {admin && OWING.includes(i.status) && (
                      <Button variant="ghost" size="sm" onClick={() => setWriting(i)}>
                        Write off
                      </Button>
                    )}
                  </div>
                </Td>
              )}
            </tr>
          ))}
        </tbody>
      </Table>
      {sent && (
        <p role="status" className="mt-2 text-sm">
          {sent}
        </p>
      )}
      <ConfirmDialog
        open={sending !== null}
        title={`Send invoice ${sending?.number ?? ''}?`}
        body="The customer will receive it by email. Nothing is sent until you confirm."
        confirmLabel="Send invoice"
        busy={send.isPending}
        onConfirm={() => sending && send.mutate(sending.id)}
        onCancel={() => setSending(null)}
      >
        <ErrorNote error={send.error} />
      </ConfirmDialog>
      <ConfirmDialog
        open={writing !== null}
        title={`Write off invoice ${writing?.number ?? ''}?`}
        body={
          <>
            <b>{naira(writing?.balance ?? '0')}</b> will be recorded as bad debt
            {writing?.unit ? <> for {writing.unit.name}</> : null}. The customer will no longer owe
            it. The sale still counts as revenue; the loss shows as an expense.
          </>
        }
        confirmLabel="Write off"
        destructive
        busy={writeOff.isPending}
        onConfirm={() => writing && why.trim() && writeOff.mutate(writing.id)}
        onCancel={() => {
          setWriting(null);
          setWhy('');
        }}
      >
        <Field label="Why (needed to write it off)" htmlFor="wo-why">
          <Input id="wo-why" value={why} onChange={(e) => setWhy(e.target.value)} />
        </Field>
        <ErrorNote error={writeOff.error} />
      </ConfirmDialog>
    </>
  );
}

/** Records money received. Allocated oldest-due first unless the cashier picks the invoices. */
export function RecordPaymentForm({
  customerId,
  invoices,
  onDone,
}: {
  customerId: string;
  invoices: InvoiceRow[];
  onDone: () => void;
}) {
  const { me } = useAuth();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'CASH' | 'TRANSFER' | 'CARD'>('CASH');
  const [reference, setReference] = useState('');
  const [choose, setChoose] = useState(false);
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const key = useRef(newIdempotencyKey());
  const [done, setDone] = useState<{ id: string; number: string } | null>(null);
  const [asking, setAsking] = useState(false);

  const picked = invoices.filter((i) => alloc[i.id] && Number(alloc[i.id]) > 0);
  const allocated = picked.reduce((s, i) => s + cents(alloc[i.id]!), 0);
  const overAllocated = choose && allocated > cents(amount || '0');
  const overInvoice = picked.some((i) => cents(alloc[i.id]!) > cents(i.balance));
  const valid =
    MONEY.test(amount) &&
    Number(amount) > 0 &&
    (method !== 'TRANSFER' || reference.trim().length > 0) &&
    !overAllocated &&
    !overInvoice;

  const pay = useAction<{ id: string; number: string }, void>(
    () => ({
      path: '/customer-payments',
      idempotencyKey: key.current,
      body: {
        customerId,
        amount,
        method,
        ...(reference.trim() ? { reference: reference.trim() } : {}),
        ...(me?.locationIds[0] ? { locationId: me.locationIds[0] } : {}),
        ...(choose && picked.length > 0
          ? { allocations: picked.map((i) => ({ invoiceId: i.id, amount: alloc[i.id] })) }
          : {}),
      },
    }),
    {
      invalidate: ['/customers', '/invoices', '/shifts', '/receivables', '/dashboards'],
      onSuccess: setDone,
    },
  );
  const email = useAction<{ queued: boolean }, void>(() => ({
    path: `/customer-payments/${done?.id}/receipt/email`,
    body: {},
  }));

  if (done) {
    return (
      <div className="grid gap-3">
        <p role="status" className="font-medium">
          Payment recorded. Receipt {done.number}.
        </p>
        <div className="flex gap-2">
          <Button variant="outline" disabled={email.isPending} onClick={() => email.mutate()}>
            Email receipt
          </Button>
          <Button onClick={onDone}>Done</Button>
        </div>
        {email.data && (
          <p role="status" className="text-sm">
            {email.data.queued ? 'Receipt is on its way.' : 'The receipt was not sent.'}
          </p>
        )}
        <ErrorNote error={email.error} />
      </div>
    );
  }
  return (
    <form
      className="grid max-w-lg gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) setAsking(true);
      }}
    >
      <h2 className="font-semibold">Record a payment</h2>
      <Field label="Amount received (₦)" htmlFor="pay-amount">
        <Input
          id="pay-amount"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </Field>
      <Field label="Paid by" htmlFor="pay-method">
        <Select
          id="pay-method"
          value={method}
          onChange={(e) => setMethod(e.target.value as typeof method)}
        >
          <option value="CASH">Cash</option>
          <option value="TRANSFER">Transfer</option>
          <option value="CARD">Card</option>
        </Select>
      </Field>
      {method === 'TRANSFER' && (
        <Field label="Transfer reference" htmlFor="pay-ref">
          <Input id="pay-ref" value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
      )}
      {invoices.length > 0 && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={choose} onChange={(e) => setChoose(e.target.checked)} />
          Choose which invoices this pays (otherwise the oldest are paid first)
        </label>
      )}
      {choose && (
        <ul className="grid gap-2" aria-label="Invoices to pay">
          {invoices.map((i) => (
            <li key={i.id} className="grid grid-cols-[1fr_8rem] items-end gap-2">
              <span className="text-sm">
                {i.number} · owes {naira(i.balance)}
              </span>
              <Field label={`Amount for ${i.number}`} htmlFor={`alloc-${i.id}`}>
                <Input
                  id={`alloc-${i.id}`}
                  inputMode="decimal"
                  value={alloc[i.id] ?? ''}
                  onChange={(e) => setAlloc((a) => ({ ...a, [i.id]: e.target.value }))}
                />
              </Field>
            </li>
          ))}
        </ul>
      )}
      {overAllocated && (
        <p role="alert" className="text-sm text-destructive">
          The invoice amounts add up to more than the payment.
        </p>
      )}
      {overInvoice && (
        <p role="alert" className="text-sm text-destructive">
          One of the amounts is more than that invoice owes.
        </p>
      )}
      <ErrorNote error={pay.error} />
      <div className="flex gap-2">
        <Button type="submit" disabled={!valid || pay.isPending}>
          {pay.isPending ? 'Saving…' : 'Record payment'}
        </Button>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
      </div>
      <ConfirmDialog
        open={asking}
        title="Record this payment?"
        body={
          <>
            <b>{naira(amount)}</b> received by {label(method).toLowerCase()}
            {reference.trim() ? <> (reference {reference.trim()})</> : null}.{' '}
            {choose && picked.length > 0
              ? `It pays ${picked.length} chosen ${picked.length === 1 ? 'invoice' : 'invoices'}.`
              : 'It pays the oldest invoices first.'}{' '}
            A receipt number is given and the customer's balance falls at once.
          </>
        }
        confirmLabel="Record payment"
        busy={pay.isPending}
        onCancel={() => setAsking(false)}
        onConfirm={() => pay.mutate(undefined, { onSettled: () => setAsking(false) })}
      />
    </form>
  );
}

interface AgingTotals {
  CURRENT: string;
  D1_30: string;
  D31_60: string;
  D61_90: string;
  D90_PLUS: string;
  total: string;
}
interface AgingReport {
  asOf: string;
  totals: AgingTotals;
  customers: ({ customer: { id: string; name: string } } & AgingTotals)[];
}
const BUCKETS: [keyof AgingTotals, string][] = [
  ['CURRENT', 'Not yet due'],
  ['D1_30', '1–30 days'],
  ['D31_60', '31–60 days'],
  ['D61_90', '61–90 days'],
  ['D90_PLUS', 'Over 90 days'],
];

/** Who owes the business money, by how late. */
export function ReceivablesPage() {
  const [status, setStatus] = useUrlState('status', '');
  const [page, setPage] = useUrlState('page', 1);
  const aging = useGet<AgingReport>('/receivables/aging');
  const invoices = useGet<Page<InvoiceRow>>('/invoices', {
    page,
    pageSize: 25,
    status: status || undefined,
    openOnly: status ? undefined : 'true',
  });
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Who owes us"
        back={{ to: '/customers', label: 'Customers' }}
        description={aging.data ? `As at ${date(aging.data.asOf)}` : undefined}
      />
      <ErrorNote error={aging.error ?? invoices.error} />
      {aging.isLoading ? (
        <Loading />
      ) : (
        aging.data && (
          <section aria-label="Aging" className="grid gap-3">
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-6">
              {BUCKETS.map(([k, name]) => (
                <div key={k} className="rounded-lg border bg-card p-3">
                  <dt className="text-xs text-muted-foreground">{name}</dt>
                  <dd className="font-semibold">{naira(aging.data.totals[k])}</dd>
                </div>
              ))}
              <div className="rounded-lg border bg-card p-3">
                <dt className="text-xs text-muted-foreground">Total owed</dt>
                <dd className="font-semibold">{naira(aging.data.totals.total)}</dd>
              </div>
            </dl>
            {aging.data.customers.length > 0 && (
              <Table>
                <thead>
                  <tr>
                    <Th>Customer</Th>
                    {BUCKETS.map(([k, name]) => (
                      <Th key={k} className="text-right">
                        {name}
                      </Th>
                    ))}
                    <Th className="text-right">Total</Th>
                  </tr>
                </thead>
                <tbody>
                  {aging.data.customers.map((c) => (
                    <tr key={c.customer.id}>
                      <Td>
                        <Link
                          className="underline-offset-4 hover:underline"
                          to={`/customers/${c.customer.id}`}
                        >
                          {c.customer.name}
                        </Link>
                      </Td>
                      {BUCKETS.map(([k]) => (
                        <Td key={k} className="text-right">
                          {naira(c[k])}
                        </Td>
                      ))}
                      <Td className="text-right font-medium">{naira(c.total)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </section>
        )
      )}

      <section aria-label="Invoices" className="grid gap-3">
        <div className="flex items-end justify-between gap-3">
          <h2 className="font-semibold">Invoices</h2>
          <Field label="Show" htmlFor="inv-status">
            <Select
              id="inv-status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Open invoices</option>
              <option value="OVERDUE">Overdue</option>
              <option value="PAID">Paid</option>
              <option value="WRITTEN_OFF">Written off</option>
            </Select>
          </Field>
        </div>
        {invoices.isLoading ? (
          <Loading />
        ) : !invoices.data?.items.length ? (
          <Empty title="No invoices" />
        ) : (
          <>
            <InvoiceTable items={invoices.data.items} showCustomer />
            <Pagination page={page} pageSize={25} total={invoices.data.total} onPage={setPage} />
          </>
        )}
      </section>
    </div>
  );
}

interface Statement {
  customer: { id: string; name: string };
  openingBalance: string;
  lines: {
    date: string;
    kind: string;
    reference: string;
    debit: string;
    credit: string;
    balance: string;
  }[];
  closingBalance: string;
}

export function StatementPage() {
  const { id = '' } = useParams();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const q = useGet<Statement>(`/customers/${id}/statement`, {
    from: from || undefined,
    to: to || undefined,
  });
  const [sent, setSent] = useState<string | null>(null);
  const email = useAction<{ queued: boolean; to?: string }, void>(
    () => ({
      path: `/customers/${id}/statement/email`,
      body: { ...(from ? { from } : {}), ...(to ? { to } : {}) },
    }),
    {
      onSuccess: (r) =>
        setSent(
          r.queued
            ? `Statement is on its way to ${r.to ?? 'the customer'}.`
            : 'The statement was not sent.',
        ),
    },
  );
  return (
    <div className="grid gap-4">
      <PageHeader
        title={q.data ? `Statement for ${q.data.customer.name}` : 'Statement'}
        back={{ to: `/customers/${id}`, label: 'Customer' }}
        actions={
          <>
            <DocumentButton
              kind="STATEMENT"
              entityId={id}
              {...(from ? { from } : {})}
              {...(to ? { to } : {})}
            >
              Download PDF
            </DocumentButton>
            <Button variant="outline" disabled={email.isPending} onClick={() => email.mutate()}>
              Email statement
            </Button>
          </>
        }
      />
      <div className="flex flex-wrap gap-3">
        <Field label="From" htmlFor="st-from">
          <Input id="st-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="To" htmlFor="st-to">
          <Input id="st-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
      {sent && (
        <p role="status" className="text-sm">
          {sent}
        </p>
      )}
      <ErrorNote error={q.error ?? email.error} />
      {q.isLoading ? (
        <Loading />
      ) : (
        q.data && (
          <>
            <p className="text-sm text-muted-foreground">
              Balance brought forward: {naira(q.data.openingBalance)}
            </p>
            <Table>
              <thead>
                <tr>
                  <Th>Date</Th>
                  <Th>Entry</Th>
                  <Th className="text-right">Charged</Th>
                  <Th className="text-right">Paid</Th>
                  <Th className="text-right">Balance</Th>
                </tr>
              </thead>
              <tbody>
                {q.data.lines.map((l, n) => (
                  <tr key={`${l.reference}-${n}`}>
                    <Td>{date(l.date)}</Td>
                    <Td>
                      {label(l.kind)} {l.reference}
                    </Td>
                    <Td className="text-right">{Number(l.debit) > 0 ? naira(l.debit) : ''}</Td>
                    <Td className="text-right">{Number(l.credit) > 0 ? naira(l.credit) : ''}</Td>
                    <Td className="text-right">{naira(l.balance)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <p className="text-right font-semibold">Balance now: {naira(q.data.closingBalance)}</p>
          </>
        )
      )}
    </div>
  );
}
