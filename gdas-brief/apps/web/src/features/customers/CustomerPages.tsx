import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select, Table, Td, Textarea, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  ConfirmDialog,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
  Show,
} from '@/components/common/common';
import { useAuth } from '@/lib/auth';
import { date, dateTime, label, naira } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { CustomerPicker } from '@/features/sales/CustomerPicker';
import { InvoiceTable, RecordPaymentForm, type InvoiceRow } from './ReceivablesPages';

export interface CustomerRow {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  farmLocation: string | null;
  type: string;
  isActive: boolean;
  consentSms: boolean;
  consentEmail: boolean;
  optedOutSmsAt: string | null;
  optedOutEmailAt: string | null;
  creditStatus: 'CASH_ONLY' | 'APPROVED' | 'PAUSED';
  creditLimit?: string;
  outstanding: string;
  availableCredit: string | null;
  notes: string | null;
}

const CUSTOMER_TYPES = ['FARMER', 'TRADER', 'INSTITUTION', 'HOTEL_RESTAURANT', 'RETAIL', 'OTHER'];
const creditTone = (s: string) => (s === 'APPROVED' ? 'good' : s === 'PAUSED' ? 'warn' : 'neutral');
const MONEY = /^\d{1,16}(\.\d{1,2})?$/;

export function CustomersPage() {
  const { can } = useAuth();
  const [q, setQ] = useState('');
  const [credit, setCredit] = useState('');
  const [page, setPage] = useState(1);
  const list = useGet<Page<CustomerRow>>('/customers', {
    q: q.trim() || undefined,
    creditStatus: credit || undefined,
    page,
    pageSize: 25,
  });
  return (
    <div>
      <PageHeader
        title="Customers"
        actions={
          <>
            <Show when={can('read', 'Invoice')}>
              <Button variant="outline" asChild>
                <Link to="/customers/receivables">Who owes us</Link>
              </Button>
            </Show>
            <Show when={can('create', 'Customer')}>
              <Button asChild>
                <Link to="/customers/new">New customer</Link>
              </Button>
            </Show>
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="Search" htmlFor="cust-q">
          <Input
            id="cust-q"
            placeholder="Name or phone"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
          />
        </Field>
        <Field label="Credit" htmlFor="cust-credit">
          <Select
            id="cust-credit"
            value={credit}
            onChange={(e) => {
              setCredit(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All</option>
            <option value="APPROVED">Approved</option>
            <option value="PAUSED">Paused</option>
            <option value="CASH_ONLY">Cash only</option>
          </Select>
        </Field>
      </div>
      <ErrorNote error={list.error} />
      {list.isLoading ? (
        <Loading />
      ) : !list.data?.items.length ? (
        <Empty title="No customers found" hint="Try a different name or phone number." />
      ) : (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>Phone</Th>
                <Th>Credit</Th>
                <Th className="text-right">Owes</Th>
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((c) => (
                <tr key={c.id}>
                  <Td>
                    <Link
                      className="font-medium underline-offset-4 hover:underline"
                      to={`/customers/${c.id}`}
                    >
                      {c.name}
                    </Link>
                  </Td>
                  <Td>{c.phone ?? '—'}</Td>
                  <Td>
                    <Badge tone={creditTone(c.creditStatus)}>{label(c.creditStatus)}</Badge>
                  </Td>
                  <Td className="text-right">{naira(c.outstanding)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}

export function NewCustomerPage() {
  const navigate = useNavigate();
  const [f, setF] = useState({
    name: '',
    phone: '',
    email: '',
    address: '',
    type: 'FARMER',
    consentSms: false,
    consentEmail: false,
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const create = useAction<{ id: string }, void>(
    () => ({
      path: '/customers',
      body: {
        name: f.name.trim(),
        phone: f.phone.trim(),
        type: f.type,
        consentSms: f.consentSms,
        consentEmail: f.consentEmail,
        ...(f.email.trim() ? { email: f.email.trim() } : {}),
        ...(f.address.trim() ? { address: f.address.trim() } : {}),
      },
    }),
    { invalidate: ['/customers'], onSuccess: (c) => void navigate(`/customers/${c.id}`) },
  );
  return (
    <div>
      <PageHeader title="New customer" back={{ to: '/customers', label: 'Customers' }} />
      <form
        className="grid max-w-lg gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <Field label="Name" htmlFor="nc-name">
          <Input id="nc-name" value={f.name} onChange={(e) => set('name', e.target.value)} />
        </Field>
        <Field label="Phone number" htmlFor="nc-phone" hint="For example 08031234567">
          <Input
            id="nc-phone"
            inputMode="tel"
            value={f.phone}
            onChange={(e) => set('phone', e.target.value)}
          />
        </Field>
        <Field label="Email (optional)" htmlFor="nc-email">
          <Input
            id="nc-email"
            type="email"
            value={f.email}
            onChange={(e) => set('email', e.target.value)}
          />
        </Field>
        <Field label="Address (optional)" htmlFor="nc-address">
          <Input
            id="nc-address"
            value={f.address}
            onChange={(e) => set('address', e.target.value)}
          />
        </Field>
        <Field label="Type" htmlFor="nc-type">
          <Select id="nc-type" value={f.type} onChange={(e) => set('type', e.target.value)}>
            {CUSTOMER_TYPES.map((t) => (
              <option key={t} value={t}>
                {label(t)}
              </option>
            ))}
          </Select>
        </Field>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={f.consentSms}
            onChange={(e) => set('consentSms', e.target.checked)}
          />
          <span>The customer agrees to receive messages by SMS</span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={f.consentEmail}
            onChange={(e) => set('consentEmail', e.target.checked)}
          />
          <span>The customer agrees to receive messages by email (needs an email address)</span>
        </label>
        <ErrorNote error={create.error} />
        <div>
          <Button type="submit" disabled={!f.name.trim() || !f.phone.trim() || create.isPending}>
            {create.isPending ? 'Saving…' : 'Save customer'}
          </Button>
        </div>
      </form>
    </div>
  );
}

interface PaymentRow {
  id: string;
  number: string;
  amount: string;
  method: string;
  receivedAt: string;
  unallocated?: string;
}

export function CustomerPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const c = useGet<CustomerRow>(`/customers/${id}`);
  const invoices = useGet<Page<InvoiceRow>>(
    '/invoices',
    { customerId: id, openOnly: 'true', pageSize: 100 },
    { enabled: can('read', 'Invoice') },
  );
  const payments = useGet<PaymentRow[]>(`/customers/${id}/payments`, undefined, {
    enabled: can('read', 'CustomerPayment'),
  });
  const [paying, setPaying] = useState(false);
  const [editing, setEditing] = useState(false);
  const [merging, setMerging] = useState(false);

  if (c.isLoading) return <Loading />;
  if (c.error || !c.data) return <ErrorNote error={c.error} />;
  const cu = c.data;
  return (
    <div className="grid gap-6">
      <PageHeader
        title={cu.name}
        back={{ to: '/customers', label: 'Customers' }}
        description={[cu.phone, cu.email, label(cu.type)].filter(Boolean).join(' · ')}
        actions={
          <>
            <Show when={can('create', 'CustomerPayment')}>
              <Button onClick={() => setPaying(true)}>Record payment</Button>
            </Show>
            <Show when={can('update', 'Customer')}>
              <Button variant="outline" onClick={() => setEditing((v) => !v)}>
                Edit details
              </Button>
            </Show>
            <Show when={can('read', 'Invoice')}>
              <Button variant="outline" asChild>
                <Link to={`/customers/${id}/statement`}>Statement</Link>
              </Button>
            </Show>
          </>
        }
      />

      <section aria-label="Credit" className="grid gap-3 rounded-lg border bg-card p-4">
        <div className="flex items-center gap-2">
          <h2 className="font-semibold">Credit</h2>
          <Badge tone={creditTone(cu.creditStatus)}>{label(cu.creditStatus)}</Badge>
        </div>
        <dl className="grid gap-1 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-muted-foreground">Owes now</dt>
            <dd className="text-lg font-semibold">{naira(cu.outstanding)}</dd>
          </div>
          {cu.creditStatus !== 'CASH_ONLY' && (
            <>
              <div>
                <dt className="text-muted-foreground">Credit limit</dt>
                <dd className="text-lg font-semibold">{naira(cu.creditLimit)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Still available</dt>
                <dd className="text-lg font-semibold">{naira(cu.availableCredit)}</dd>
              </div>
            </>
          )}
        </dl>
        <Show when={can('approve', 'Credit')}>
          <CreditControl customer={cu} />
        </Show>
      </section>

      {editing && <EditCustomer customer={cu} onDone={() => setEditing(false)} />}

      <section aria-label="Messages" className="grid gap-1 text-sm">
        <h2 className="font-semibold">Messages</h2>
        <ConsentBox customer={cu} />
      </section>

      <Show when={can('read', 'Invoice')}>
        <section aria-label="Open invoices" className="grid gap-2">
          <h2 className="font-semibold">Open invoices</h2>
          {invoices.data?.items.length ? (
            <InvoiceTable items={invoices.data.items} />
          ) : (
            <p className="text-sm text-muted-foreground">Nothing is owed on invoices.</p>
          )}
        </section>
      </Show>

      <Show when={can('read', 'CustomerPayment')}>
        <section aria-label="Payments" className="grid gap-2">
          <h2 className="font-semibold">Payments received</h2>
          {payments.data?.length ? (
            <Table>
              <thead>
                <tr>
                  <Th>Receipt</Th>
                  <Th>Date</Th>
                  <Th>Method</Th>
                  <Th className="text-right">Amount</Th>
                </tr>
              </thead>
              <tbody>
                {payments.data.map((p) => (
                  <tr key={p.id}>
                    <Td>{p.number}</Td>
                    <Td>{dateTime(p.receivedAt)}</Td>
                    <Td>{label(p.method)}</Td>
                    <Td className="text-right">{naira(p.amount)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <p className="text-sm text-muted-foreground">No payments yet.</p>
          )}
        </section>
      </Show>

      <Show when={can('approve', 'Credit')}>
        <div>
          <Button variant="ghost" onClick={() => setMerging(true)}>
            Merge a duplicate into this customer
          </Button>
        </div>
      </Show>

      {paying && (
        <section aria-label="Record payment" className="rounded-lg border bg-card p-4">
          <RecordPaymentForm
            customerId={id}
            invoices={invoices.data?.items ?? []}
            onDone={() => setPaying(false)}
          />
        </section>
      )}
      {merging && <MergeCustomer target={cu} onClose={() => setMerging(false)} />}
    </div>
  );
}

function ConsentBox({ customer }: { customer: CustomerRow }) {
  const { can } = useAuth();
  const save = useAction<CustomerRow, { consentSms: boolean; consentEmail: boolean }>(
    (v) => ({ path: `/customers/${customer.id}/consent`, body: v }),
    { invalidate: ['/customers'] },
  );
  const editable = can('update', 'Customer');
  return (
    <>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          disabled={!editable || save.isPending}
          checked={customer.consentSms && !customer.optedOutSmsAt}
          onChange={(e) =>
            save.mutate({ consentSms: e.target.checked, consentEmail: customer.consentEmail })
          }
        />
        Agrees to SMS
        {customer.optedOutSmsAt && (
          <Badge tone="warn">Opted out {date(customer.optedOutSmsAt)}</Badge>
        )}
      </label>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          disabled={!editable || save.isPending}
          checked={customer.consentEmail && !customer.optedOutEmailAt}
          onChange={(e) =>
            save.mutate({ consentSms: customer.consentSms, consentEmail: e.target.checked })
          }
        />
        Agrees to email
        {customer.optedOutEmailAt && (
          <Badge tone="warn">Opted out {date(customer.optedOutEmailAt)}</Badge>
        )}
      </label>
      <ErrorNote error={save.error} />
    </>
  );
}

function EditCustomer({ customer, onDone }: { customer: CustomerRow; onDone: () => void }) {
  const [f, setF] = useState({
    name: customer.name,
    phone: customer.phone ?? '',
    email: customer.email ?? '',
    address: customer.address ?? '',
    notes: customer.notes ?? '',
  });
  const save = useAction<CustomerRow, void>(
    () => ({
      path: `/customers/${customer.id}`,
      method: 'PATCH',
      body: {
        name: f.name.trim(),
        phone: f.phone.trim(),
        email: f.email.trim() || null,
        address: f.address.trim() || null,
        notes: f.notes.trim() || null,
      },
    }),
    { invalidate: ['/customers'], onSuccess: onDone },
  );
  return (
    <form
      aria-label="Edit customer"
      className="grid max-w-lg gap-3 rounded-lg border bg-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Field label="Name" htmlFor="ec-name">
        <Input id="ec-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      </Field>
      <Field label="Phone number" htmlFor="ec-phone">
        <Input
          id="ec-phone"
          value={f.phone}
          onChange={(e) => setF({ ...f, phone: e.target.value })}
        />
      </Field>
      <Field label="Email" htmlFor="ec-email">
        <Input
          id="ec-email"
          type="email"
          value={f.email}
          onChange={(e) => setF({ ...f, email: e.target.value })}
        />
      </Field>
      <Field label="Address" htmlFor="ec-address">
        <Input
          id="ec-address"
          value={f.address}
          onChange={(e) => setF({ ...f, address: e.target.value })}
        />
      </Field>
      <Field label="Notes" htmlFor="ec-notes">
        <Textarea
          id="ec-notes"
          value={f.notes}
          onChange={(e) => setF({ ...f, notes: e.target.value })}
        />
      </Field>
      <ErrorNote error={save.error} />
      <div className="flex gap-2">
        <Button type="submit" disabled={save.isPending}>
          Save changes
        </Button>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Admin only: approve credit with a limit, change the limit, pause or reinstate. Each needs a reason where it matters. */
function CreditControl({ customer }: { customer: CustomerRow }) {
  const [limit, setLimit] = useState(
    customer.creditLimit && customer.creditLimit !== '0.00' ? customer.creditLimit : '',
  );
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState<null | 'pause'>(null);
  const base = `/customers/${customer.id}/credit`;
  const opts = { invalidate: ['/customers', '/dashboards'] };
  const approve = useAction<CustomerRow, void>(
    () => ({
      path: `${base}/approve`,
      body: { creditLimit: limit, ...(reason.trim() ? { reason: reason.trim() } : {}) },
    }),
    opts,
  );
  const change = useAction<CustomerRow, void>(
    () => ({ path: `${base}/limit`, body: { creditLimit: limit, reason: reason.trim() } }),
    opts,
  );
  const pause = useAction<CustomerRow, void>(
    () => ({ path: `${base}/pause`, body: { reason: reason.trim() } }),
    { ...opts, onSuccess: () => setConfirm(null) },
  );
  const reinstate = useAction<CustomerRow, void>(
    () => ({ path: `${base}/reinstate`, body: reason.trim() ? { reason: reason.trim() } : {} }),
    opts,
  );
  const validLimit = MONEY.test(limit) && Number(limit) > 0;
  const status = customer.creditStatus;
  return (
    <div className="grid max-w-md gap-3 border-t pt-3">
      <Field label="Credit limit (₦)" htmlFor="credit-limit">
        <Input
          id="credit-limit"
          inputMode="decimal"
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
        />
      </Field>
      <Field label="Reason" htmlFor="credit-reason">
        <Input id="credit-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <ErrorNote error={approve.error ?? change.error ?? pause.error ?? reinstate.error} />
      <div className="flex flex-wrap gap-2">
        {status === 'CASH_ONLY' && (
          <Button disabled={!validLimit || approve.isPending} onClick={() => approve.mutate()}>
            Approve credit
          </Button>
        )}
        {status !== 'CASH_ONLY' && (
          <Button
            variant="outline"
            disabled={!validLimit || !reason.trim() || change.isPending}
            onClick={() => change.mutate()}
          >
            Change limit
          </Button>
        )}
        {status === 'APPROVED' && (
          <Button variant="outline" disabled={!reason.trim()} onClick={() => setConfirm('pause')}>
            Pause credit
          </Button>
        )}
        {status === 'PAUSED' && (
          <Button disabled={reinstate.isPending} onClick={() => reinstate.mutate()}>
            Reinstate credit
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={confirm === 'pause'}
        title={`Pause credit for ${customer.name}?`}
        body="They will not be able to buy on credit until you reinstate it."
        confirmLabel="Pause credit"
        busy={pause.isPending}
        onConfirm={() => pause.mutate()}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}

function MergeCustomer({ target, onClose }: { target: CustomerRow; onClose: () => void }) {
  const [source, setSource] = useState<{ id: string; name: string } | null>(null);
  const [reason, setReason] = useState('');
  const navigate = useNavigate();
  const merge = useAction<unknown, void>(
    () => ({
      path: `/customers/${target.id}/merge`,
      body: { sourceId: source?.id, reason: reason.trim() },
    }),
    {
      invalidate: ['/customers', '/invoices'],
      onSuccess: () => {
        onClose();
        void navigate(`/customers/${target.id}`);
      },
    },
  );
  return (
    <section
      aria-label="Merge customers"
      className="grid max-w-md gap-3 rounded-lg border bg-card p-4"
    >
      <h2 className="font-semibold">Merge a duplicate into {target.name}</h2>
      {!source ? (
        <CustomerPicker onPick={(c) => setSource({ id: c.id, name: c.name })} onCancel={onClose} />
      ) : (
        <>
          <p className="text-sm">
            Everything belonging to <strong>{source.name}</strong> (sales, invoices, payments) moves
            to <strong>{target.name}</strong>. {source.name} is then closed. This cannot be undone.
          </p>
          <Field label="Reason" htmlFor="merge-reason">
            <Input id="merge-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <ErrorNote error={merge.error} />
          <div className="flex gap-2">
            <Button
              variant="destructive"
              disabled={!reason.trim() || merge.isPending || source.id === target.id}
              onClick={() => merge.mutate()}
            >
              Merge customers
            </Button>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
