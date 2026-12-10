import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select, Table, Td, Th, Textarea } from '@/components/ui/form';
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
import { dateTime, label, naira, qty as fmtQty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { LocationSelect } from '@/features/inventory/shared';
import { ReceiptActions } from './ReceiptScreen';
import type { Sale } from './types';
import { useUrlState } from '@/lib/url-state';

interface SaleRow {
  id: string;
  number: string | null;
  status: 'HELD' | 'COMPLETED' | 'VOIDED';
  total: string;
  completedAt: string | null;
  customer: { id: string; name: string } | null;
  locationId: string;
}

const statusTone = (s: string) =>
  s === 'COMPLETED'
    ? 'good'
    : s === 'VOIDED'
      ? 'bad'
      : s === 'PENDING_APPROVAL'
        ? 'warn'
        : 'neutral';

export function SalesHistoryPage() {
  const [page, setPage] = useUrlState('page', 1);
  const [status, setStatus] = useUrlState('status', '');
  const [from, setFrom] = useUrlState('from', '');
  const [to, setTo] = useUrlState('to', '');
  const [locationId, setLocationId] = useUrlState('locationId', '');
  const q = useGet<Page<SaleRow>>('/sales', {
    page,
    pageSize: 25,
    status: status || undefined,
    from: from || undefined,
    to: to || undefined,
    locationId: locationId || undefined,
  });
  return (
    <div>
      <PageHeader
        title="Sales"
        actions={
          <Button asChild>
            <Link to="/sales">Open the till</Link>
          </Button>
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Field label="Store" htmlFor="sales-store">
          <LocationSelect
            id="sales-store"
            label="Store"
            value={locationId}
            onChange={(v) => {
              setLocationId(v);
              setPage(1);
            }}
            includeAll="All stores"
          />
        </Field>
        <Field label="Status" htmlFor="sales-status">
          <Select
            id="sales-status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All</option>
            <option value="COMPLETED">Completed</option>
            <option value="VOIDED">Voided</option>
            <option value="HELD">On hold</option>
          </Select>
        </Field>
        <Field label="From" htmlFor="sales-from">
          <Input
            id="sales-from"
            type="date"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              setPage(1);
            }}
          />
        </Field>
        <Field label="To" htmlFor="sales-to">
          <Input
            id="sales-to"
            type="date"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setPage(1);
            }}
          />
        </Field>
      </div>
      <ErrorNote error={q.error} />
      {q.isLoading ? (
        <Loading />
      ) : !q.data?.items.length ? (
        <Empty title="No sales match" hint="Change the dates or status to see more." />
      ) : (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Receipt</Th>
                <Th>When</Th>
                <Th>Customer</Th>
                <Th>Status</Th>
                <Th className="text-right">Total</Th>
              </tr>
            </thead>
            <tbody>
              {q.data.items.map((s) => (
                <tr key={s.id}>
                  <Td>
                    <Link
                      className="font-medium underline-offset-4 hover:underline"
                      to={`/sales/${s.id}`}
                    >
                      {s.number ?? 'Not completed'}
                    </Link>
                  </Td>
                  <Td>{dateTime(s.completedAt)}</Td>
                  <Td>{s.customer?.name ?? 'Walk-in'}</Td>
                  <Td>
                    <Badge tone={statusTone(s.status)}>{label(s.status)}</Badge>
                  </Td>
                  <Td className="text-right">{naira(s.total)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination page={page} pageSize={25} total={q.data.total} onPage={setPage} />
        </>
      )}
    </div>
  );
}

interface ReturnRow {
  id: string;
  number: string | null;
  status: string;
  refundAmount: string;
  refundMethod: string;
}
interface Payment {
  id: string;
  method: string;
  amount: string;
  reference: string | null;
}
type SaleDetail = Sale & { payments: Payment[]; returns: ReturnRow[]; completedAt: string | null };

export function SaleDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const q = useGet<SaleDetail>(`/sales/${id}`);
  const [returning, setReturning] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const navigate = useNavigate();
  const voidSale = useAction<Sale, void>(
    () => ({ path: `/sales/${id}/void`, body: { reason: reason.trim() } }),
    {
      invalidate: ['/sales', '/shifts', '/dashboards', '/stock', '/customers'],
      onSuccess: () => {
        setVoiding(false);
        void navigate('/sales/history');
      },
    },
  );
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const s = q.data;
  const completed = s.status === 'COMPLETED';
  return (
    <div>
      <PageHeader
        title={s.number ? `Receipt ${s.number}` : 'Sale'}
        back={{ to: '/sales/history', label: 'All sales' }}
        description={`${label(s.status)} · ${dateTime(s.completedAt)}${s.customer ? ` · ${s.customer.name}` : ''}`}
        actions={
          <>
            {/* A completed sale is never voided: the goods and money come back through a return. */}
            <Show when={completed && can('create', 'SaleReturn')}>
              <Button variant="outline" onClick={() => setReturning(true)}>
                Take a return
              </Button>
            </Show>
            <Show when={s.status === 'HELD' && can('void', 'Sale')}>
              <Button variant="destructive" onClick={() => setVoiding(true)}>
                Discard this cart
              </Button>
            </Show>
          </>
        }
      />
      <Table>
        <thead>
          <tr>
            <Th>Item</Th>
            <Th className="text-right">Qty</Th>
            <Th className="text-right">Price</Th>
            <Th className="text-right">Total</Th>
          </tr>
        </thead>
        <tbody>
          {s.lines.map((l) => (
            <tr key={l.id}>
              <Td>
                {l.productName}
                {l.packName ? ` (${l.packName})` : ''}
                {Number(l.returnedQty) > 0 && (
                  <span className="block text-xs text-muted-foreground">
                    {fmtQty(l.returnedQty)} returned
                  </span>
                )}
              </Td>
              <Td className="text-right">{fmtQty(l.qty)}</Td>
              <Td className="text-right">{naira(l.unitPrice)}</Td>
              <Td className="text-right">{naira(l.lineTotal)}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
      <dl className="mt-4 grid max-w-sm gap-1 text-sm">
        <div className="flex justify-between">
          <dt>Subtotal</dt>
          <dd>{naira(s.subtotal)}</dd>
        </div>
        {Number(s.discountTotal) > 0 && (
          <div className="flex justify-between">
            <dt>Discounts</dt>
            <dd>−{naira(s.discountTotal)}</dd>
          </div>
        )}
        <div className="flex justify-between text-base font-semibold">
          <dt>Total</dt>
          <dd>{naira(s.total)}</dd>
        </div>
      </dl>

      <h2 className="mt-6 mb-2 font-semibold">Payments</h2>
      <ul className="grid max-w-sm gap-1 text-sm">
        {s.payments.map((p) => (
          <li key={p.id} className="flex justify-between">
            <span>
              {label(p.method)}
              {p.reference ? ` · ${p.reference}` : ''}
            </span>
            <span>{naira(p.amount)}</span>
          </li>
        ))}
      </ul>

      {s.returns.length > 0 && (
        <>
          <h2 className="mt-6 mb-2 font-semibold">Returns</h2>
          <ul className="grid max-w-sm gap-1 text-sm">
            {s.returns.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2">
                <span>
                  {r.number ?? 'Return'} · {label(r.refundMethod)}
                </span>
                <span className="flex items-center gap-2">
                  <Badge tone={statusTone(r.status)}>{label(r.status)}</Badge>
                  {naira(r.refundAmount)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      {completed && (
        <div className="mt-6 grid max-w-sm gap-3">
          <h2 className="font-semibold">Receipt</h2>
          <ReceiptActions sale={s} />
        </div>
      )}

      {returning && <ReturnForm sale={s} onClose={() => setReturning(false)} />}
      <ConfirmDialog
        open={voiding}
        title="Discard this held cart?"
        body="Nothing has been sold. The cart is thrown away and cannot be brought back."
        confirmLabel="Discard cart"
        destructive
        busy={voidSale.isPending}
        onConfirm={() => voidSale.mutate()}
        onCancel={() => setVoiding(false)}
      >
        <Field label="Reason" htmlFor="void-reason">
          <Textarea id="void-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ErrorNote error={voidSale.error} />
      </ConfirmDialog>
    </div>
  );
}

const REFUND_METHODS = ['CASH', 'TRANSFER', 'CARD', 'CREDIT_NOTE'] as const;

function ReturnForm({ sale, onClose }: { sale: SaleDetail; onClose: () => void }) {
  const eligible = sale.lines.filter((l) => Number(l.qty) - Number(l.returnedQty) > 0);
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [restock, setRestock] = useState<Record<string, boolean>>({});
  const [method, setMethod] = useState<(typeof REFUND_METHODS)[number]>('CASH');
  const [reason, setReason] = useState('');
  const [outcome, setOutcome] = useState<{ status: string; number: string | null } | null>(null);

  const picked = eligible.filter((l) => qtys[l.id] && Number(qtys[l.id]) > 0);
  const create = useAction<{ id: string }, void>(() => ({
    path: '/sale-returns',
    body: {
      saleId: sale.id,
      reason: reason.trim(),
      refundMethod: method,
      lines: picked.map((l) => ({
        saleLineId: l.id,
        qty: qtys[l.id],
        restock: restock[l.id] ?? true,
      })),
    },
  }));
  const submit = useAction<{ status: string; number: string | null }, string>(
    (rid) => ({ path: `/sale-returns/${rid}/submit` }),
    {
      invalidate: ['/sales', '/sale-returns', '/shifts', '/stock', '/customers', '/dashboards'],
      onSuccess: setOutcome,
    },
  );
  const run = async () => {
    const made = await create.mutateAsync();
    await submit.mutateAsync(made.id);
  };
  const tooMuch = picked.some((l) => Number(qtys[l.id]) > Number(l.qty) - Number(l.returnedQty));

  return (
    <div className="mt-6 grid max-w-xl gap-3 rounded-lg border bg-card p-4">
      <h2 className="font-semibold">Take a return</h2>
      {outcome ? (
        <>
          <p role="status">
            {outcome.status === 'COMPLETED'
              ? 'Return complete. The refund has been recorded.'
              : 'The refund is above what you can approve. It is now waiting for a manager.'}
          </p>
          <Button onClick={onClose}>Done</Button>
        </>
      ) : (
        <>
          {eligible.map((l) => {
            const left = Number(l.qty) - Number(l.returnedQty);
            return (
              <div key={l.id} className="grid grid-cols-[1fr_6rem] items-end gap-2">
                <div>
                  <p className="text-sm font-medium">{l.productName}</p>
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={restock[l.id] ?? true}
                      onChange={(e) => setRestock((r) => ({ ...r, [l.id]: e.target.checked }))}
                    />
                    Put back in stock (untick if damaged)
                  </label>
                </div>
                <Field
                  label={`Return of ${l.productName} (up to ${fmtQty(String(left))})`}
                  htmlFor={`ret-${l.id}`}
                >
                  <Input
                    id={`ret-${l.id}`}
                    inputMode="decimal"
                    value={qtys[l.id] ?? ''}
                    onChange={(e) => setQtys((r) => ({ ...r, [l.id]: e.target.value }))}
                  />
                </Field>
              </div>
            );
          })}
          <Field label="Refund by" htmlFor="ret-method">
            <Select
              id="ret-method"
              value={method}
              onChange={(e) => setMethod(e.target.value as typeof method)}
            >
              {REFUND_METHODS.map((m) => (
                <option key={m} value={m}>
                  {label(m)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Reason for the return" htmlFor="ret-reason">
            <Textarea id="ret-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          {tooMuch && (
            <p role="alert" className="text-sm text-destructive">
              You cannot return more than was sold.
            </p>
          )}
          <ErrorNote error={create.error ?? submit.error} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button
              disabled={
                picked.length === 0 ||
                !reason.trim() ||
                tooMuch ||
                create.isPending ||
                submit.isPending
              }
              onClick={() => void run().catch(() => undefined)}
            >
              Submit return
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
