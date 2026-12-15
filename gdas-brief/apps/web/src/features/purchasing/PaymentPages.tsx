import { useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { businessDate, createVendorPaymentSchema, dec } from '@gdas/shared';
import { Empty, ErrorNote, Loading, PageHeader, Pagination } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select, Table, Td, Textarea, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ApiError } from '@/lib/api-client';
import { date, label, naira, newIdempotencyKey } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import type { InvoiceRow } from './InvoicePages';
import { isAmount, linkClass, type Named, Status, VendorSelect } from './shared';
import { useUrlState } from '@/lib/url-state';

interface PaymentRow {
  id: string;
  number: string;
  vendor: Named;
  paidAt: string;
  amount: string;
  method: string;
  reference: string | null;
  notes: string | null;
  unallocated: string;
  allocations: { id: string; invoice: { id: string; invoiceNo: string }; amount: string }[];
}

/** The invoices the server says do not match, when it asks the payer to confirm. Null for any other error. */
export function needsAcknowledgement(
  e: unknown,
): { id: string; invoiceNo: string; matchStatus: string }[] | null {
  if (e instanceof ApiError && e.status === 409 && e.details?.needsAcknowledgement) {
    return (e.details.invoices ?? []) as { id: string; invoiceNo: string; matchStatus: string }[];
  }
  return null;
}

/** Money that goes to the oldest-due invoices first, up to what each still owes. */
export function spreadOldestFirst(
  total: string,
  invoices: { id: string; balance: string }[],
): Record<string, string> {
  let left = isAmount(total) ? dec(total) : dec(0);
  const out: Record<string, string> = {};
  for (const i of invoices) {
    if (left.lte(0)) break;
    const take = left.lt(i.balance) ? left : dec(i.balance);
    if (take.gt(0)) out[i.id] = take.toFixed(2);
    left = left.minus(take);
  }
  return out;
}

/** Shown when paying an invoice that does not match what was received: the payer has to say they know. */
export function AcknowledgePanel({
  invoices,
  checked,
  onChange,
}: {
  invoices: { id: string; invoiceNo: string; matchStatus: string }[];
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div role="alert" className="grid gap-2 rounded-xl bg-warn-bg text-warn-fg p-3 text-sm">
      <p className="font-medium">
        Some of these invoices do not match what was ordered and received:
      </p>
      <ul className="list-disc pl-5">
        {invoices.map((i) => (
          <li key={i.id}>
            <Link className={linkClass} to={`/purchasing/invoices/${i.id}`}>
              {i.invoiceNo}
            </Link>
            : <Status value={i.matchStatus} />
          </li>
        ))}
      </ul>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          className="mt-1"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
        />
        I have checked, and I want to pay these anyway.
      </label>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ list

export function PaymentsPage() {
  const [vendorId, setVendorId] = useUrlState('vendorId', '');
  const [page, setPage] = useUrlState('page', 1);
  const list = useGet<Page<PaymentRow>>('/vendor-payments', { vendorId, page, pageSize: 25 });
  return (
    <section>
      <PageHeader
        title="Payments to vendors"
        description="Money paid out, and which invoices it settled."
        actions={
          <Button asChild>
            <Link to="/purchasing/payments/new">Record a payment</Link>
          </Button>
        }
      />
      <div className="mb-4 max-w-xs">
        <VendorSelect
          value={vendorId}
          includeAll="All vendors"
          onChange={(v) => {
            setPage(1);
            setVendorId(v);
          }}
        />
      </div>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data && list.data.items.length === 0 && (
        <Empty
          title="No payments yet"
          hint="Record a payment when you pay a vendor, so their invoices show as settled."
        />
      )}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Payment</Th>
              <Th>Vendor</Th>
              <Th>Paid on</Th>
              <Th>How</Th>
              <Th className="text-right">Amount</Th>
              <Th className="text-right">Not yet on an invoice</Th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((p) => (
              <tr key={p.id}>
                <Td>
                  <Link className={linkClass} to={`/purchasing/payments/${p.id}`}>
                    {p.number}
                  </Link>
                </Td>
                <Td>{p.vendor.name}</Td>
                <Td className="whitespace-nowrap">{date(p.paidAt)}</Td>
                <Td>
                  {label(p.method)}
                  {p.reference && (
                    <div className="text-xs text-muted-foreground">{p.reference}</div>
                  )}
                </Td>
                <Td className="text-right tabular-nums">{naira(p.amount)}</Td>
                <Td className="text-right tabular-nums">
                  {Number(p.unallocated) > 0 ? (
                    <Badge tone="warn">{naira(p.unallocated)}</Badge>
                  ) : (
                    '—'
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {list.data && (
        <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} />
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ record one

const METHODS = ['TRANSFER', 'CASH', 'CHEQUE', 'OTHER'];

export function NewPaymentPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const today = businessDate();
  const startInvoice = params.get('invoiceId') ?? '';
  const [vendorId, setVendorId] = useState(params.get('vendorId') ?? '');
  const [mode, setMode] = useState<'oldest' | 'choose'>(startInvoice ? 'choose' : 'oldest');
  const [amountText, setAmountText] = useState<string | null>(null);
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [method, setMethod] = useState('TRANSFER');
  const [reference, setReference] = useState('');
  const [paidOn, setPaidOn] = useState(today);
  const [notes, setNotes] = useState('');
  const [ack, setAck] = useState(false);
  const [shown, setShown] = useState(false);
  const key = useRef(newIdempotencyKey());

  const open = useGet<Page<InvoiceRow>>(
    '/vendor-invoices',
    { vendorId, openOnly: 'true', pageSize: 100 },
    { enabled: !!vendorId },
  );
  const invoices = open.data?.items ?? [];
  const amountOf = (i: InvoiceRow) =>
    alloc[i.id] ?? (i.id === startInvoice && mode === 'choose' ? i.balance : '');
  const chosenSum = invoices.reduce(
    (s, i) => (isAmount(amountOf(i)) ? s.plus(amountOf(i)) : s),
    dec(0),
  );
  const amount = amountText ?? (mode === 'choose' && chosenSum.gt(0) ? chosenSum.toFixed(2) : '');
  const allocations =
    mode === 'choose'
      ? invoices
          .filter((i) => isAmount(amountOf(i)))
          .map((i) => ({ invoiceId: i.id, amount: amountOf(i) }))
      : undefined;

  const body = {
    vendorId,
    amount,
    method,
    ...(reference.trim() ? { reference: reference.trim() } : {}),
    paidOn,
    ...(notes.trim() ? { notes: notes.trim() } : {}),
    ...(allocations ? { allocations } : {}),
    acknowledgeVariance: ack,
  };
  const parsed = createVendorPaymentSchema.safeParse(body);
  const onAccount = isAmount(amount)
    ? dec(amount).minus(mode === 'choose' ? chosenSum : spreadTotal(amount, invoices))
    : dec(0);
  const problem =
    (!vendorId && 'Choose the vendor.') ||
    (!isAmount(amount) && 'Enter how much you are paying.') ||
    (mode === 'choose' &&
      chosenSum.gt(amount) &&
      'The invoices add up to more than you are paying.') ||
    (!parsed.success ? (parsed.error.issues[0]?.message ?? 'Check the form.') : null) ||
    null;

  const pay = useAction<{ id: string }>(
    () => ({ path: '/vendor-payments', idempotencyKey: key.current, body }),
    {
      invalidate: ['/vendor-payments', '/vendor-invoices', '/payables', '/vendors'],
      onSuccess: (p) => void navigate(`/purchasing/payments/${p.id}`),
    },
  );
  const flagged = needsAcknowledgement(pay.error);

  return (
    <section className="mx-auto max-w-3xl">
      <PageHeader
        title="Record a payment"
        back={{ to: '/purchasing/payments', label: 'Payments' }}
      />
      <div className="grid gap-4">
        <Field label="Vendor" htmlFor="pay-vendor">
          <VendorSelect
            id="pay-vendor"
            value={vendorId}
            onChange={(v) => {
              setVendorId(v);
              setAlloc({});
              setAmountText(null);
            }}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Amount paid (₦)" htmlFor="pay-amount">
            <Input
              id="pay-amount"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmountText(e.target.value)}
            />
          </Field>
          <Field label="How" htmlFor="pay-method">
            <Select id="pay-method" value={method} onChange={(e) => setMethod(e.target.value)}>
              {METHODS.map((m) => (
                <option key={m} value={m}>
                  {label(m)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Paid on" htmlFor="pay-date">
            <Input
              id="pay-date"
              type="date"
              max={today}
              value={paidOn}
              onChange={(e) => setPaidOn(e.target.value)}
            />
          </Field>
        </div>
        <Field
          label={method === 'CHEQUE' ? 'Cheque number' : 'Reference'}
          htmlFor="pay-ref"
          hint={
            method === 'TRANSFER' || method === 'CHEQUE'
              ? 'Needed for transfers and cheques.'
              : undefined
          }
        >
          <Input id="pay-ref" value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>

        {vendorId && (
          <fieldset className="grid gap-3 rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">Which invoices does it pay?</legend>
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="mode"
                  checked={mode === 'oldest'}
                  onChange={() => setMode('oldest')}
                />
                The oldest due first
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="mode"
                  checked={mode === 'choose'}
                  onChange={() => setMode('choose')}
                />
                I will choose
              </label>
            </div>
            {open.isPending && <Loading />}
            {open.data && invoices.length === 0 && (
              <p className="text-sm text-muted-foreground">
                Nothing is owed to this vendor. The payment is kept on account to use against a
                later invoice.
              </p>
            )}
            {invoices.length > 0 && (
              <Table>
                <thead>
                  <tr>
                    <Th>Invoice</Th>
                    <Th>Due</Th>
                    <Th className="text-right">Owing</Th>
                    <Th>Match</Th>
                    {mode === 'choose' && <Th className="w-36">Pay (₦)</Th>}
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((i) => (
                    <tr key={i.id}>
                      <Td>{i.invoiceNo}</Td>
                      <Td className="whitespace-nowrap">{date(i.dueDate)}</Td>
                      <Td className="text-right tabular-nums">{naira(i.balance)}</Td>
                      <Td>
                        <Status value={i.matchStatus} />
                      </Td>
                      {mode === 'choose' && (
                        <Td>
                          <Input
                            aria-label={`Pay on ${i.invoiceNo}`}
                            inputMode="decimal"
                            value={amountOf(i)}
                            onChange={(e) => setAlloc({ ...alloc, [i.id]: e.target.value })}
                          />
                        </Td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
            {isAmount(amount) && onAccount.gt(0) && (
              <p className="text-sm text-muted-foreground">
                {naira(onAccount.toFixed(2))} will stay on account for this vendor.
              </p>
            )}
          </fieldset>
        )}
        <Field label="Notes" htmlFor="pay-notes">
          <Textarea id="pay-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>

        {flagged && (
          <AcknowledgePanel
            invoices={flagged}
            checked={ack}
            onChange={(v) => {
              setAck(v);
              key.current = newIdempotencyKey();
            }}
          />
        )}
        {shown && problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
        {!flagged && <ErrorNote error={pay.error} />}
        <div>
          <Button
            disabled={pay.isPending || (!!flagged && !ack)}
            onClick={() => (problem ? setShown(true) : pay.mutate())}
          >
            {flagged ? 'Pay anyway' : 'Record the payment'}
          </Button>
        </div>
      </div>
    </section>
  );
}

const spreadTotal = (amount: string, invoices: InvoiceRow[]) =>
  Object.values(spreadOldestFirst(amount, invoices)).reduce((s, v) => s.plus(v), dec(0));

// ------------------------------------------------------------------------------------------------ one payment

export function PaymentDetailPage() {
  const { id = '' } = useParams();
  const p = useGet<PaymentRow>(`/vendor-payments/${id}`);
  const unallocated = p.data ? Number(p.data.unallocated) : 0;
  const open = useGet<Page<InvoiceRow>>(
    '/vendor-invoices',
    { vendorId: p.data?.vendor.id, openOnly: 'true', pageSize: 100 },
    { enabled: !!p.data && unallocated > 0 },
  );
  const [alloc, setAlloc] = useState<Record<string, string> | null>(null);
  const [ack, setAck] = useState(false);
  const key = useRef(newIdempotencyKey());
  const invoices = open.data?.items ?? [];
  const suggested = spreadOldestFirst(p.data?.unallocated ?? '0', invoices);
  const amounts = alloc ?? suggested;
  const sum = Object.values(amounts).reduce((s, v) => (isAmount(v) ? s.plus(v) : s), dec(0));
  const settle = useAction(
    () => ({
      path: `/vendor-payments/${id}/allocate`,
      idempotencyKey: key.current,
      body: {
        allocations: Object.entries(amounts)
          .filter(([, v]) => isAmount(v))
          .map(([invoiceId, amount]) => ({ invoiceId, amount })),
        acknowledgeVariance: ack,
      },
    }),
    {
      invalidate: ['/vendor-payments', '/vendor-invoices', '/payables'],
      onSuccess: () => setAlloc(null),
    },
  );
  const flagged = needsAcknowledgement(settle.error);

  if (p.isPending) return <Loading />;
  if (p.error || !p.data) return <ErrorNote error={p.error} />;
  const pay = p.data;
  return (
    <section>
      <PageHeader
        title={`Payment ${pay.number}`}
        description={pay.vendor.name}
        back={{ to: '/purchasing/payments', label: 'Payments' }}
      />
      <dl className="mb-5 grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
        <Row k="Paid on" v={date(pay.paidAt)} />
        <Row k="Amount" v={naira(pay.amount)} />
        <Row k="How" v={label(pay.method)} />
        {pay.reference && <Row k="Reference" v={pay.reference} />}
        {pay.notes && <Row k="Notes" v={pay.notes} />}
        <Row k="Not yet on an invoice" v={naira(pay.unallocated)} />
      </dl>
      {pay.allocations.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Invoice</Th>
              <Th className="text-right">Paid</Th>
            </tr>
          </thead>
          <tbody>
            {pay.allocations.map((a) => (
              <tr key={a.id}>
                <Td>
                  <Link className={linkClass} to={`/purchasing/invoices/${a.invoice.id}`}>
                    {a.invoice.invoiceNo}
                  </Link>
                </Td>
                <Td className="text-right tabular-nums">{naira(a.amount)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      {unallocated > 0 && (
        <div className="mt-8 grid gap-3">
          <h2 className="text-lg font-semibold">Put the rest on invoices</h2>
          {invoices.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nothing is owed to {pay.vendor.name} right now. The {naira(pay.unallocated)} stays on
              account.
            </p>
          ) : (
            <>
              <Table>
                <thead>
                  <tr>
                    <Th>Invoice</Th>
                    <Th className="text-right">Owing</Th>
                    <Th className="w-36">Use (₦)</Th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((i) => (
                    <tr key={i.id}>
                      <Td>{i.invoiceNo}</Td>
                      <Td className="text-right tabular-nums">{naira(i.balance)}</Td>
                      <Td>
                        <Input
                          aria-label={`Use on ${i.invoiceNo}`}
                          inputMode="decimal"
                          value={amounts[i.id] ?? ''}
                          onChange={(e) => setAlloc({ ...amounts, [i.id]: e.target.value })}
                        />
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              {sum.gt(pay.unallocated) && (
                <p role="alert" className="text-sm text-destructive">
                  That is more than the {naira(pay.unallocated)} left on this payment.
                </p>
              )}
              {flagged && (
                <AcknowledgePanel
                  invoices={flagged}
                  checked={ack}
                  onChange={(v) => {
                    setAck(v);
                    key.current = newIdempotencyKey();
                  }}
                />
              )}
              {!flagged && <ErrorNote error={settle.error} />}
              <div>
                <Button
                  disabled={
                    settle.isPending || sum.lte(0) || sum.gt(pay.unallocated) || (!!flagged && !ack)
                  }
                  onClick={() => settle.mutate()}
                >
                  {flagged ? 'Use it anyway' : 'Use it on these invoices'}
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}

const Row = ({ k, v }: { k: string; v: string }) => (
  <div>
    <dt className="inline text-muted-foreground">{k}: </dt>
    <dd className="inline">{v}</dd>
  </div>
);

// ------------------------------------------------------------------------------------------------ aging

interface AgingRow {
  CURRENT: string;
  D1_30: string;
  D31_60: string;
  D61_90: string;
  D90_PLUS: string;
  total: string;
}
interface Aging {
  asOf: string;
  totals: AgingRow;
  vendors: (AgingRow & { vendor: Named; paidOnAccount: string; unusedCredit: string })[];
}
const BUCKETS: [keyof AgingRow, string][] = [
  ['CURRENT', 'Not yet due'],
  ['D1_30', '1 to 30 days late'],
  ['D31_60', '31 to 60'],
  ['D61_90', '61 to 90'],
  ['D90_PLUS', 'Over 90'],
];

export function AgingPage() {
  const q = useGet<Aging>('/payables/aging');
  return (
    <section>
      <PageHeader
        title="Who we owe"
        description="What is owed to vendors, by how late it is. Money paid on account or credit not yet used is shown beside each vendor."
        actions={
          <Button asChild>
            <Link to="/purchasing/payments/new">Record a payment</Link>
          </Button>
        }
      />
      {q.isPending && <Loading />}
      <ErrorNote error={q.error} />
      {q.data && q.data.vendors.length === 0 && (
        <Empty
          title="Nothing is owed"
          hint="Invoices that still need paying are listed here, vendor by vendor."
        />
      )}
      {q.data && q.data.vendors.length > 0 && (
        <>
          <p className="mb-3 text-sm text-muted-foreground">As of {date(q.data.asOf)}.</p>
          <Table>
            <thead>
              <tr>
                <Th>Vendor</Th>
                {BUCKETS.map(([k, l]) => (
                  <Th key={k} className="text-right">
                    {l}
                  </Th>
                ))}
                <Th className="text-right">Total owed</Th>
                <Th className="text-right">Paid on account</Th>
                <Th className="text-right">Unused credit</Th>
              </tr>
            </thead>
            <tbody>
              {q.data.vendors.map((v) => (
                <tr key={v.vendor.id}>
                  <Td>
                    <Link className={linkClass} to={`/purchasing/vendors/${v.vendor.id}/statement`}>
                      {v.vendor.name}
                    </Link>
                  </Td>
                  {BUCKETS.map(([k]) => (
                    <Td key={k} className="text-right tabular-nums">
                      {naira(v[k])}
                    </Td>
                  ))}
                  <Td className="text-right font-medium tabular-nums">{naira(v.total)}</Td>
                  <Td className="text-right tabular-nums">{naira(v.paidOnAccount)}</Td>
                  <Td className="text-right tabular-nums">{naira(v.unusedCredit)}</Td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <Td className="font-medium">All vendors</Td>
                {BUCKETS.map(([k]) => (
                  <Td key={k} className="text-right font-medium tabular-nums">
                    {naira(q.data.totals[k])}
                  </Td>
                ))}
                <Td className="text-right font-semibold tabular-nums">
                  {naira(q.data.totals.total)}
                </Td>
                <Td />
                <Td />
              </tr>
            </tfoot>
          </Table>
        </>
      )}
    </section>
  );
}
