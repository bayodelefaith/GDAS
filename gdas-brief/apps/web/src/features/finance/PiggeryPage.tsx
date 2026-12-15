import { useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '@/lib/auth';
import { businessDate, dec } from '@gdas/shared';
import { ConfirmDialog, Empty, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { date, label, naira, qty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { Panel } from '../farms/shared';
import { MonthField, currentMonth } from './shared';

interface PigSale {
  id: string;
  number: string;
  date: string;
  buyerName: string | null;
  customerName: string | null;
  pigsCount: number;
  totalWeightKg: string | null;
  amount: string;
  amountPaidTotal: string;
  balance: string;
  status: 'UNPAID' | 'PART_PAID' | 'PAID' | 'VOIDED';
  voidReason?: string | null;
  invoice: { number: string } | null;
}
interface Summary {
  pnl: { revenue: string; expensesTotal: string; payrollCost: string; operatingResult: string };
  sales: { count: number; pigs: number; weightKg: string | null; amount: string };
  headcount: { month: string; count: number; note: string | null } | null;
  feedAndDrugs: { month: string; item: string; qty: string; cost: string }[];
}

const tone = (s: string) =>
  s === 'PAID' ? 'good' : s === 'PART_PAID' ? 'warn' : s === 'VOIDED' ? 'neutral' : 'bad';

/** The basic piggery record: pig sales, a month-end headcount and the month's totals. No animal tracking in version 1. */
export function PiggeryPage() {
  const { me } = useAuth();
  const admin = me?.role === 'ADMIN';
  const [voiding, setVoiding] = useState<PigSale | null>(null);
  const [why, setWhy] = useState('');
  const [month, setMonth] = useState(currentMonth());
  const summary = useGet<Summary>('/piggery/summary', { month });
  const from = `${month}-01`;
  const [y, m] = month.split('-').map(Number) as [number, number];
  const to = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
  const sales = useGet<PigSale[]>('/piggery/sales', { from, to });
  const customers = useGet<Page<{ id: string; name: string }>>('/customers', { pageSize: 100 });
  const [adding, setAdding] = useState(false);
  const [day, setDay] = useState(businessDate());
  const [customerId, setCustomerId] = useState('');
  const [buyer, setBuyer] = useState('');
  const [pigs, setPigs] = useState('');
  const [weight, setWeight] = useState('');
  const [amount, setAmount] = useState('');
  const [paidNow, setPaidNow] = useState('');
  const [asking, setAsking] = useState(false);
  const [headcount, setHeadcount] = useState('');
  const [note, setNote] = useState('');
  const create = useAction(
    () => ({
      path: '/piggery/sales',
      body: {
        date: day,
        ...(customerId ? { customerId } : {}),
        ...(buyer.trim() ? { buyerName: buyer.trim() } : {}),
        pigsCount: Number(pigs),
        ...(weight ? { totalWeightKg: weight } : {}),
        amount,
        ...(paidNow !== '' ? { amountPaidNow: paidNow } : {}),
      },
    }),
    {
      invalidate: ['/piggery', '/finance'],
      onSuccess: () => {
        setAdding(false);
        setPigs('');
        setWeight('');
        setAmount('');
        setPaidNow('');
        setBuyer('');
        setCustomerId('');
      },
    },
  );
  const saveHeadcount = useAction(
    () => ({
      path: '/piggery/headcount',
      method: 'PUT',
      body: { month, count: Number(headcount), ...(note.trim() ? { note: note.trim() } : {}) },
    }),
    { invalidate: ['/piggery'], onSuccess: () => setNote('') },
  );
  const voidSale = useAction(
    () => ({ path: `/piggery/sales/${voiding!.id}/void`, body: { reason: why.trim() } }),
    {
      invalidate: ['/piggery', '/finance', '/invoices'],
      onSuccess: () => {
        setVoiding(null);
        setWhy('');
      },
    },
  );
  const s = summary.data;
  return (
    <section>
      <PageHeader
        title="Piggery"
        description="Pig sales, the month-end headcount and the month's result. Feed and drugs reach the piggery through Issue to piggery."
        actions={
          <>
            <MonthField value={month} onChange={setMonth} />
            <Button asChild variant="outline">
              <Link to="/inventory/piggery">Feed and drugs issued</Link>
            </Button>
            {!adding && <Button onClick={() => setAdding(true)}>Record a pig sale</Button>}
          </>
        }
      />
      {summary.isPending && <Loading />}
      <ErrorNote error={summary.error} />
      {s && (
        <div className="mb-6 grid gap-3 sm:grid-cols-4">
          <Stat title="Pigs sold" value={`${s.sales.pigs}`} hint={`${s.sales.count} sales`} />
          <Stat title="Revenue" value={naira(s.pnl.revenue)} />
          <Stat
            title="Expenses and payroll"
            value={naira(dec(s.pnl.expensesTotal).plus(s.pnl.payrollCost).toFixed(2))}
          />
          <Stat title="Result" value={naira(s.pnl.operatingResult)} />
        </div>
      )}
      {adding && (
        <Panel title="New pig sale">
          <form
            className="grid gap-3 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              setAsking(true);
            }}
          >
            <Field label="Date" htmlFor="pg-date">
              <Input
                id="pg-date"
                type="date"
                value={day}
                onChange={(e) => setDay(e.target.value)}
              />
            </Field>
            <Field label="Customer (for credit)" htmlFor="pg-cust">
              <Select
                id="pg-cust"
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
              >
                <option value="">Not a registered customer</option>
                {customers.data?.items.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Buyer's name" htmlFor="pg-buyer">
              <Input id="pg-buyer" value={buyer} onChange={(e) => setBuyer(e.target.value)} />
            </Field>
            <Field label="Number of pigs" htmlFor="pg-pigs">
              <Input
                id="pg-pigs"
                inputMode="numeric"
                value={pigs}
                onChange={(e) => setPigs(e.target.value)}
              />
            </Field>
            <Field label="Total weight (kg, optional)" htmlFor="pg-weight">
              <Input
                id="pg-weight"
                inputMode="decimal"
                value={weight}
                onChange={(e) => setWeight(e.target.value)}
              />
            </Field>
            <Field label="Sale amount (₦)" htmlFor="pg-amount">
              <Input
                id="pg-amount"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
            <Field
              label="Paid now (₦)"
              htmlFor="pg-paid"
              hint="Leave empty if the buyer paid in full. Anything left is sold on credit, which needs an approved customer."
              className="sm:col-span-3"
            >
              <Input
                id="pg-paid"
                inputMode="decimal"
                value={paidNow}
                onChange={(e) => setPaidNow(e.target.value)}
              />
            </Field>
            <div className="sm:col-span-3">
              <ErrorNote error={create.error} />
            </div>
            <div className="flex gap-2 sm:col-span-3">
              <Button
                type="submit"
                disabled={!pigs || !amount || (!buyer.trim() && !customerId) || create.isPending}
              >
                Save sale
              </Button>
              <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </form>
          <ConfirmDialog
            open={asking}
            title="Record this pig sale?"
            body={
              <>
                {pigs} {pigs === '1' ? 'pig' : 'pigs'} on {date(day)} for <b>{naira(amount)}</b>
                {paidNow !== '' ? <>, {naira(paidNow)} paid now</> : null}. A pig sale cannot be
                changed or voided afterwards: check the amount before saving.
              </>
            }
            confirmLabel="Save sale"
            busy={create.isPending}
            onCancel={() => setAsking(false)}
            onConfirm={() => create.mutate(undefined, { onSettled: () => setAsking(false) })}
          />
        </Panel>
      )}
      {sales.isPending && <Loading />}
      <ErrorNote error={sales.error} />
      {sales.data && sales.data.length === 0 && <Empty title="No pig sales this month" />}
      {sales.data && sales.data.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Sale</Th>
              <Th>Buyer</Th>
              <Th className="text-right">Pigs</Th>
              <Th className="text-right">Weight</Th>
              <Th className="text-right">Amount</Th>
              <Th className="text-right">Still owed</Th>
              <Th>State</Th>
              {admin && <Th />}
            </tr>
          </thead>
          <tbody>
            {sales.data.map((p) => (
              <tr key={p.id}>
                <Td>
                  {p.number}
                  <div className="text-xs text-muted-foreground">
                    {date(p.date)}
                    {p.invoice ? ` · ${p.invoice.number}` : ''}
                  </div>
                </Td>
                <Td>{p.customerName ?? p.buyerName ?? '—'}</Td>
                <Td className="text-right tabular-nums">{p.pigsCount}</Td>
                <Td className="text-right tabular-nums">{qty(p.totalWeightKg, 'kg')}</Td>
                <Td className="text-right tabular-nums">{naira(p.amount)}</Td>
                <Td className="text-right tabular-nums">{naira(p.balance)}</Td>
                <Td>
                  <Badge tone={tone(p.status)}>{label(p.status)}</Badge>
                  {p.voidReason && (
                    <div className="text-xs text-muted-foreground">{p.voidReason}</div>
                  )}
                </Td>
                {admin && (
                  <Td className="text-right">
                    {p.status !== 'VOIDED' && (
                      <Button size="sm" variant="ghost" onClick={() => setVoiding(p)}>
                        Void
                      </Button>
                    )}
                  </Td>
                )}
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <ConfirmDialog
        open={voiding !== null}
        title={`Void pig sale ${voiding?.number ?? ''}?`}
        body={
          <>
            {voiding?.pigsCount} pigs for <b>{naira(voiding?.amount ?? '0')}</b> will stop counting
            in revenue and cash
            {voiding?.invoice ? <>, and invoice {voiding.invoice.number} is cancelled</> : null}.
            This cannot be undone. It is refused if money has already been paid on its invoice.
          </>
        }
        confirmLabel="Void the sale"
        destructive
        busy={voidSale.isPending}
        onConfirm={() => voiding && why.trim().length >= 5 && voidSale.mutate()}
        onCancel={() => {
          setVoiding(null);
          setWhy('');
        }}
      >
        <Field label="Why (at least 5 characters)" htmlFor="pv-why">
          <Input id="pv-why" value={why} onChange={(e) => setWhy(e.target.value)} />
        </Field>
        <ErrorNote error={voidSale.error} />
      </ConfirmDialog>
      <Panel title="Pigs on the farm at month end">
        <p className="mb-3 text-sm text-muted-foreground">
          {s?.headcount
            ? `Last count: ${s.headcount.count} (${s.headcount.month})${s.headcount.note ? `, ${s.headcount.note}` : ''}.`
            : 'No count recorded yet. A count is optional.'}
        </p>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            saveHeadcount.mutate();
          }}
        >
          <Field label={`Count for ${month}`} htmlFor="pg-count" className="w-40">
            <Input
              id="pg-count"
              inputMode="numeric"
              value={headcount}
              onChange={(e) => setHeadcount(e.target.value)}
            />
          </Field>
          <Field label="Note (optional)" htmlFor="pg-note" className="w-64">
            <Input id="pg-note" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <Button type="submit" disabled={headcount === '' || saveHeadcount.isPending}>
            Save count
          </Button>
        </form>
        <ErrorNote error={saveHeadcount.error} />
      </Panel>
      {s && s.feedAndDrugs.length > 0 && (
        <Panel title="Feed and drugs issued to the piggery">
          <Table>
            <thead>
              <tr>
                <Th>Month</Th>
                <Th>Item</Th>
                <Th className="text-right">Quantity</Th>
                <Th className="text-right">Cost</Th>
              </tr>
            </thead>
            <tbody>
              {s.feedAndDrugs.map((f) => (
                <tr key={`${f.month}-${f.item}`}>
                  <Td>{f.month}</Td>
                  <Td>{f.item}</Td>
                  <Td className="text-right tabular-nums">{qty(f.qty)}</Td>
                  <Td className="text-right tabular-nums">{naira(f.cost)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Panel>
      )}
    </section>
  );
}

function Stat({ title, value, hint }: { title: string; value: string; hint?: string }) {
  return (
    <div className="leaf-card p-[18px]">
      <p className="text-sm text-muted-foreground">{title}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
