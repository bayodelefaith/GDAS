import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { dec } from '@gdas/shared';
import { ConfirmDialog, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Field, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { date, label, naira, newIdempotencyKey } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import type { InvoiceRow } from './InvoicePages';
import { AcknowledgePanel, needsAcknowledgement, spreadOldestFirst } from './PaymentPages';
import { isAmount, linkClass } from './shared';

interface Statement {
  vendor: { id: string; name: string; paymentTermsDays: number; paymentTermsText: string | null };
  openingBalance: string;
  closingBalance: string;
  openInvoices: number;
  overdue: string;
  lines: {
    date: string;
    kind: string;
    reference: string;
    owed: string;
    paid: string;
    balance: string;
  }[];
  orders: { id: string; number: string; status: string; orderDate: string; total: string }[];
  receipts: { id: string; number: string; receivedOn: string | null; order: string | null }[];
}
interface CreditNote {
  id: string;
  amount: string;
  appliedAmount: string;
  remaining: string;
  vendorReturn: { id: string; number: string } | null;
  note: string | null;
  createdAt: string;
}

const KIND: Record<string, string> = {
  INVOICE: 'Invoice',
  PAYMENT: 'Payment',
  CREDIT_NOTE: 'Credit note',
  WRITE_OFF: 'Written off',
};

/** Everything between GDAS and one vendor, with a running balance, and the credit from returns that can be used. */
export function VendorStatementPage() {
  const { id = '' } = useParams();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const st = useGet<Statement>(`/vendors/${id}/statement`, { from, to });
  const credits = useGet<{ items: CreditNote[] }>(`/vendors/${id}/credit-notes`);
  const [using, setUsing] = useState<CreditNote | null>(null);

  if (st.isPending) return <Loading />;
  if (st.error || !st.data) return <ErrorNote error={st.error} />;
  const s = st.data;
  const spare = (credits.data?.items ?? []).filter((c) => Number(c.remaining) > 0);

  return (
    <section>
      <PageHeader
        title={`${s.vendor.name}: statement`}
        description="Invoices add to what is owed. Payments, credit notes and write-offs take away. A minus balance means the vendor owes GDAS."
        back={{ to: `/purchasing/vendors/${id}`, label: s.vendor.name }}
        actions={
          <Button asChild>
            <Link to={`/purchasing/payments/new?vendorId=${id}`}>Record a payment</Link>
          </Button>
        }
      />
      <div className="mb-4 grid max-w-md gap-3 sm:grid-cols-2">
        <Field label="From" htmlFor="st-from">
          <Input id="st-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="To" htmlFor="st-to">
          <Input id="st-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
      <dl className="mb-5 grid gap-3 sm:grid-cols-4">
        <Figure k="Balance brought forward" v={naira(s.openingBalance)} />
        <Figure k="Owed now" v={naira(s.closingBalance)} />
        <Figure k="Late" v={naira(s.overdue)} />
        <Figure k="Invoices still open" v={String(s.openInvoices)} />
      </dl>

      {s.lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing happened in this period.</p>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Date</Th>
              <Th>What</Th>
              <Th>Reference</Th>
              <Th className="text-right">Owed</Th>
              <Th className="text-right">Paid or credited</Th>
              <Th className="text-right">Balance</Th>
            </tr>
          </thead>
          <tbody>
            {s.lines.map((l, n) => (
              <tr key={n}>
                <Td className="whitespace-nowrap">{date(l.date)}</Td>
                <Td>{KIND[l.kind] ?? label(l.kind)}</Td>
                <Td>{l.reference}</Td>
                <Td className="text-right tabular-nums">
                  {Number(l.owed) > 0 ? naira(l.owed) : ''}
                </Td>
                <Td className="text-right tabular-nums">
                  {Number(l.paid) > 0 ? naira(l.paid) : ''}
                </Td>
                <Td className="text-right tabular-nums">{naira(l.balance)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      {spare.length > 0 && (
        <div className="mt-8">
          <h2 className="mb-2 text-lg font-semibold">Credit you can use</h2>
          <Table>
            <thead>
              <tr>
                <Th>From</Th>
                <Th>Date</Th>
                <Th className="text-right">Credit</Th>
                <Th className="text-right">Left</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {spare.map((c) => (
                <tr key={c.id}>
                  <Td>
                    {c.vendorReturn ? `Return ${c.vendorReturn.number}` : (c.note ?? 'Credit note')}
                  </Td>
                  <Td className="whitespace-nowrap">{date(c.createdAt)}</Td>
                  <Td className="text-right tabular-nums">{naira(c.amount)}</Td>
                  <Td className="text-right tabular-nums">{naira(c.remaining)}</Td>
                  <Td className="text-right">
                    <Button variant="outline" size="sm" onClick={() => setUsing(c)}>
                      Use it
                    </Button>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}

      {(s.orders.length > 0 || s.receipts.length > 0) && (
        <div className="mt-8 grid gap-6 md:grid-cols-2">
          <div>
            <h2 className="mb-2 text-lg font-semibold">Orders</h2>
            <ul className="grid gap-1 text-sm">
              {s.orders.map((o) => (
                <li key={o.id}>
                  <Link className={linkClass} to={`/purchasing/orders/${o.id}`}>
                    {o.number}
                  </Link>{' '}
                  · {date(o.orderDate)} · {naira(o.total)} · {label(o.status)}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h2 className="mb-2 text-lg font-semibold">Receipts</h2>
            <ul className="grid gap-1 text-sm">
              {s.receipts.map((r) => (
                <li key={r.id}>
                  <Link className={linkClass} to={`/purchasing/receiving/${r.id}`}>
                    {r.number}
                  </Link>
                  {r.order ? ` · order ${r.order}` : ''}
                  {r.receivedOn ? ` · ${date(r.receivedOn)}` : ''}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {using && <UseCreditDialog vendorId={id} credit={using} onClose={() => setUsing(null)} />}
    </section>
  );
}

const Figure = ({ k, v }: { k: string; v: string }) => (
  <div className="rounded-lg border p-3">
    <dt className="text-xs text-muted-foreground">{k}</dt>
    <dd className="text-lg font-semibold tabular-nums">{v}</dd>
  </div>
);

/** Spend a credit note on open invoices: filled in oldest-due first, and free to change. */
function UseCreditDialog({
  vendorId,
  credit,
  onClose,
}: {
  vendorId: string;
  credit: CreditNote;
  onClose: () => void;
}) {
  const open = useGet<Page<InvoiceRow>>('/vendor-invoices', {
    vendorId,
    openOnly: 'true',
    pageSize: 100,
  });
  const invoices = open.data?.items ?? [];
  const [alloc, setAlloc] = useState<Record<string, string> | null>(null);
  const [ack, setAck] = useState(false);
  const key = useRef(newIdempotencyKey());
  const amounts = alloc ?? spreadOldestFirst(credit.remaining, invoices);
  const sum = Object.values(amounts).reduce((s, v) => (isAmount(v) ? s.plus(v) : s), dec(0));
  const apply = useAction(
    () => ({
      path: `/vendor-credit-notes/${credit.id}/apply`,
      idempotencyKey: key.current,
      body: {
        allocations: Object.entries(amounts)
          .filter(([, v]) => isAmount(v))
          .map(([invoiceId, amount]) => ({ invoiceId, amount })),
        acknowledgeVariance: ack,
      },
    }),
    { invalidate: [`/vendors/${vendorId}`, '/vendor-invoices', '/payables'], onSuccess: onClose },
  );
  const flagged = needsAcknowledgement(apply.error);
  const tooMuch = sum.gt(credit.remaining);

  return (
    <ConfirmDialog
      open
      title={`Use ${naira(credit.remaining)} of credit`}
      body="Choose how much goes on each invoice. The credit counts as a payment."
      confirmLabel={flagged ? 'Use it anyway' : 'Use the credit'}
      busy={apply.isPending}
      onCancel={onClose}
      onConfirm={() => !tooMuch && sum.gt(0) && (!flagged || ack) && apply.mutate()}
    >
      <div className="grid gap-3">
        {invoices.length === 0 && (
          <p className="text-sm">
            Nothing is owed to this vendor, so there is nothing to use it on.
          </p>
        )}
        {invoices.map((i) => (
          <Field
            key={i.id}
            label={`${i.invoiceNo}: owing ${naira(i.balance)}`}
            htmlFor={`uc-${i.id}`}
          >
            <Input
              id={`uc-${i.id}`}
              inputMode="decimal"
              value={amounts[i.id] ?? ''}
              onChange={(e) => setAlloc({ ...amounts, [i.id]: e.target.value })}
            />
          </Field>
        ))}
        {tooMuch && (
          <p role="alert" className="text-sm text-destructive">
            That is more than the {naira(credit.remaining)} of credit left.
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
        {!flagged && <ErrorNote error={apply.error} />}
      </div>
    </ConfirmDialog>
  );
}
