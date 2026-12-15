import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { date, label, naira, qty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { Panel } from '../farms/shared';
import { SourceSelect, useIsManager, useSources } from './shared';
import { businessDate } from '@gdas/shared';

export function SourcesPage() {
  const manager = useIsManager();
  const { sources, isPending, error } = useSources();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [place, setPlace] = useState('');
  const [produce, setProduce] = useState('');
  const [bank, setBank] = useState('');
  const [acct, setAcct] = useState('');
  const [acctName, setAcctName] = useState('');
  const create = useAction(
    () => ({
      path: '/supply-sources',
      body: {
        name: name.trim(),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        ...(place.trim() ? { location: place.trim() } : {}),
        ...(produce.trim() ? { produceSupplied: produce.trim() } : {}),
        ...(manager && bank.trim() ? { bankName: bank.trim() } : {}),
        ...(manager && acct.trim() ? { bankAccountNo: acct.trim() } : {}),
        ...(manager && acctName.trim() ? { bankAccountName: acctName.trim() } : {}),
      },
    }),
    {
      invalidate: ['/supply-sources'],
      onSuccess: () => {
        setAdding(false);
        setName('');
        setPhone('');
        setPlace('');
        setProduce('');
        setBank('');
        setAcct('');
        setAcctName('');
      },
    },
  );
  return (
    <section>
      <PageHeader
        title="Sources"
        description="Where produce is collected from: our farms and the people we buy from."
        actions={
          !adding && (
            <Button onClick={() => setAdding(true)}>
              <Plus aria-hidden /> Add a source
            </Button>
          )
        }
      />
      {adding && (
        <Panel title="New source">
          <form
            className="grid gap-3 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            <Field label="Name" htmlFor="so-name">
              <Input id="so-name" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Phone" htmlFor="so-phone">
              <Input id="so-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </Field>
            <Field label="Where" htmlFor="so-place">
              <Input id="so-place" value={place} onChange={(e) => setPlace(e.target.value)} />
            </Field>
            <Field label="Produce they supply" htmlFor="so-prod" className="sm:col-span-3">
              <Input id="so-prod" value={produce} onChange={(e) => setProduce(e.target.value)} />
            </Field>
            {manager && (
              <>
                <Field label="Bank" htmlFor="so-bank">
                  <Input id="so-bank" value={bank} onChange={(e) => setBank(e.target.value)} />
                </Field>
                <Field label="Account number" htmlFor="so-acct">
                  <Input
                    id="so-acct"
                    inputMode="numeric"
                    value={acct}
                    onChange={(e) => setAcct(e.target.value)}
                  />
                </Field>
                <Field label="Account name" htmlFor="so-acctname">
                  <Input
                    id="so-acctname"
                    value={acctName}
                    onChange={(e) => setAcctName(e.target.value)}
                  />
                </Field>
              </>
            )}
            <div className="sm:col-span-3">
              <ErrorNote error={create.error} />
            </div>
            <div className="flex gap-2 sm:col-span-3">
              <Button type="submit" disabled={!name.trim() || create.isPending}>
                Save source
              </Button>
              <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Panel>
      )}
      {isPending && <Loading />}
      <ErrorNote error={error} />
      {!isPending && sources.length === 0 && <Empty title="No sources yet" />}
      {sources.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Source</Th>
              <Th>Where</Th>
              <Th>Phone</Th>
              <Th>Supplies</Th>
              {manager && <Th>Bank</Th>}
            </tr>
          </thead>
          <tbody>
            {sources.map((s) => (
              <tr key={s.id}>
                <Td>
                  {s.name} {s.type === 'OWN_FARM' && <Badge tone="good">Our farm</Badge>}
                </Td>
                <Td>{s.location ?? '—'}</Td>
                <Td>{s.phone ?? '—'}</Td>
                <Td>{s.produceSupplied ?? '—'}</Td>
                {manager && <Td>{s.bankName ? `${s.bankName} ${s.accountNumber ?? ''}` : '—'}</Td>}
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </section>
  );
}

interface Payables {
  sourceName: string;
  owed: string;
  items: {
    sourcingId: string;
    orderNumber: string;
    collectedAt: string;
    qtyCollectedKg: string;
    balance: string;
  }[];
}
interface Payment {
  id: string;
  number: string;
  paidAt: string;
  sourceName: string;
  amount: string;
  method: string;
  reference: string | null;
}

/** Paying the outside sources for what was collected from them. Admin and Operations Manager only. */
export function PayingSourcesPage() {
  const [sourceId, setSourceId] = useState('');
  const owed = useGet<Payables>(`/supply-sources/${sourceId}/payables`, undefined, {
    enabled: !!sourceId,
  });
  const payments = useGet<Page<Payment>>('/source-payments', {
    sourceId: sourceId || undefined,
    pageSize: 25,
  });
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('TRANSFER');
  const [ref, setRef] = useState('');
  const pay = useAction(
    () => ({
      path: '/source-payments',
      body: {
        sourceId,
        paidAt: businessDate(),
        amount,
        method,
        ...(ref.trim() ? { reference: ref.trim() } : {}),
      },
    }),
    {
      invalidate: ['/supply-sources', '/source-payments'],
      onSuccess: () => {
        setAmount('');
        setRef('');
      },
    },
  );
  return (
    <section>
      <PageHeader
        title="Paying sources"
        description="What is owed to the people we buy produce from, oldest first."
      />
      <div className="mb-4 max-w-sm">
        <SourceSelect value={sourceId} onChange={setSourceId} />
      </div>
      {sourceId && owed.data && (
        <Panel title={`Owed to ${owed.data.sourceName}: ${naira(owed.data.owed)}`}>
          {owed.data.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nothing is owed. Collections with no price yet are not counted.
            </p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Order</Th>
                  <Th>Collected</Th>
                  <Th>Kilograms</Th>
                  <Th>Still owed</Th>
                </tr>
              </thead>
              <tbody>
                {owed.data.items.map((i) => (
                  <tr key={i.sourcingId}>
                    <Td>{i.orderNumber}</Td>
                    <Td>{date(i.collectedAt)}</Td>
                    <Td>{qty(i.qtyCollectedKg)}</Td>
                    <Td>{naira(i.balance)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          {owed.data.items.length > 0 && (
            <form
              className="mt-3 grid items-end gap-3 border-t pt-3 sm:grid-cols-4"
              onSubmit={(e) => {
                e.preventDefault();
                pay.mutate();
              }}
            >
              <Field label="Amount paid (₦)" htmlFor="sp-amount" hint="Pays the oldest first.">
                <Input
                  id="sp-amount"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </Field>
              <Field label="How" htmlFor="sp-method">
                <Select id="sp-method" value={method} onChange={(e) => setMethod(e.target.value)}>
                  {['TRANSFER', 'CASH', 'CHEQUE', 'OTHER'].map((m) => (
                    <option key={m} value={m}>
                      {label(m)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Reference" htmlFor="sp-ref">
                <Input id="sp-ref" value={ref} onChange={(e) => setRef(e.target.value)} />
              </Field>
              <Button type="submit" disabled={!amount || pay.isPending}>
                Record payment
              </Button>
              <div className="sm:col-span-4">
                <ErrorNote error={pay.error} />
              </div>
            </form>
          )}
        </Panel>
      )}
      <Panel title="Payments made">
        {payments.data?.items.length === 0 && (
          <p className="text-sm text-muted-foreground">No payments yet.</p>
        )}
        {payments.data && payments.data.items.length > 0 && (
          <Table>
            <thead>
              <tr>
                <Th>Payment</Th>
                <Th>Day</Th>
                <Th>Source</Th>
                <Th>Amount</Th>
                <Th>How</Th>
              </tr>
            </thead>
            <tbody>
              {payments.data.items.map((p) => (
                <tr key={p.id}>
                  <Td>{p.number}</Td>
                  <Td>{date(p.paidAt)}</Td>
                  <Td>{p.sourceName}</Td>
                  <Td>{naira(p.amount)}</Td>
                  <Td>
                    {label(p.method)}
                    {p.reference ? `, ${p.reference}` : ''}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
    </section>
  );
}
