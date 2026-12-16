import { useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { Plus, Trash2 } from 'lucide-react';
import {
  ConfirmDialog,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
} from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select, Table, Td, Textarea, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { StepIndicator } from '@/components/ui/step-indicator';
import { dec } from '@gdas/shared';
import { useAuth } from '@/lib/auth';
import { dateTime, label, naira, newIdempotencyKey, qty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { LocationSelect, ProductPicker, type ProductRow, useLocations } from './shared';
import { useUrlState } from '@/lib/url-state';

interface TransferRow {
  id: string;
  number: string;
  status: string;
  fromLocationName: string;
  toLocationName: string;
  lineCount: number;
  createdAt: string;
}
interface TransferLine {
  id: string;
  productId: string;
  product: { name: string; sku: string; baseUom: string } | null;
  batchNo: string | null;
  qtyRequested: string;
  qtySent: string | null;
  qtyReceived: string | null;
  discrepancyNote: string | null;
  unitCost?: string;
  /** On hand now at each end (quantities only). */
  onHandAtSource?: string;
  onHandAtDestination?: string;
}
interface Transfer extends TransferRow {
  fromLocationId: string;
  toLocationId: string;
  notes: string | null;
  version: number;
  requestedById: string;
  requestedByName: string | null;
  approvedByName: string | null;
  dispatchedByName: string | null;
  receivedByName: string | null;
  pendingApprovalId: string | null;
  lines: TransferLine[];
}

const TONE: Record<string, 'neutral' | 'good' | 'warn' | 'bad' | 'info'> = {
  DRAFT: 'neutral',
  PENDING_APPROVAL: 'warn',
  APPROVED: 'info',
  DISPATCHED: 'info',
  RECEIVED: 'good',
  RECEIVED_WITH_DISCREPANCY: 'warn',
  CANCELLED: 'neutral',
};
const STEPS = ['Requested', 'Approved', 'Sent', 'Received'];
/** Where a transfer is in its four steps; past the last step once received. */
const STEP: Record<string, number> = {
  DRAFT: 0,
  PENDING_APPROVAL: 1,
  APPROVED: 2,
  DISPATCHED: 3,
  RECEIVED: 4,
  RECEIVED_WITH_DISCREPANCY: 4,
};

/** In plain words: what has happened to stock so far, and what happens next. */
function stockStory(tr: Transfer): string {
  const { fromLocationName: from, toLocationName: to } = tr;
  switch (tr.status) {
    case 'DRAFT':
      return `Nothing has moved yet. Send it for approval; once approved, ${from} sends the stock and ${to} receives it.`;
    case 'PENDING_APPROVAL':
      return `Waiting for approval. Nothing has moved yet: stock leaves ${from} when it is sent, and is added to ${to} when it is received.`;
    case 'APPROVED':
      return `Approved. Nothing has moved yet: the stock leaves ${from} when someone there presses Send stock.`;
    case 'DISPATCHED':
      return `The stock has left ${from} and is on its way. It is added to ${to} when someone there presses Receive stock.`;
    case 'RECEIVED':
    case 'RECEIVED_WITH_DISCREPANCY':
      return `Done. The stock was taken out of ${from} and added to ${to}.`;
    default:
      return 'Cancelled. No stock moved.';
  }
}

/**
 * What the transfer does to stock at both ends, item by item: before it is sent, what each place will go to; once sent,
 * what is on the way; once received, what moved. Stock leaves the source on Send and reaches the destination on Receive.
 */
function StockEffect({ tr }: { tr: Transfer }) {
  if (tr.status === 'CANCELLED' || tr.lines.every((l) => l.onHandAtSource === undefined))
    return null;
  const sent = ['DISPATCHED', 'RECEIVED', 'RECEIVED_WITH_DISCREPANCY'].includes(tr.status);
  const received = tr.status.startsWith('RECEIVED');
  const arrow = (now: string, change: string, sign: 1 | -1) =>
    `${qty(now)} → ${qty(dec(now).plus(dec(change).times(sign)).toString())}`;
  return (
    <div className="mb-5 rounded-2xl border border-[var(--card-line)] bg-card p-4">
      <h2 className="mb-1 text-[15px] font-semibold">What this does to stock</h2>
      <p className="mb-3 text-sm text-muted-foreground">{stockStory(tr)}</p>
      <Table>
        <thead>
          <tr>
            <Th>Item</Th>
            <Th className="text-right">{tr.fromLocationName}</Th>
            {sent && !received && <Th className="text-right">On the way</Th>}
            <Th className="text-right">{tr.toLocationName}</Th>
          </tr>
        </thead>
        <tbody>
          {tr.lines.map((l) => {
            const out = l.qtySent ?? l.qtyRequested;
            const src = l.onHandAtSource ?? '0';
            const dst = l.onHandAtDestination ?? '0';
            return (
              <tr key={l.id}>
                <Td>{l.product?.name}</Td>
                <Td className="text-right tabular-nums">
                  {sent ? (
                    <>
                      {qty(src)}
                      <div className="text-xs text-muted-foreground">{qty(out)} taken out</div>
                    </>
                  ) : (
                    <>
                      {arrow(src, out, -1)}
                      <div className="text-xs text-muted-foreground">when sent</div>
                    </>
                  )}
                </Td>
                {sent && !received && <Td className="text-right tabular-nums">{qty(out)}</Td>}
                <Td className="text-right tabular-nums">
                  {received ? (
                    <>
                      {qty(dst)}
                      <div className="text-xs text-muted-foreground">
                        {qty(l.qtyReceived ?? '0')} added
                      </div>
                    </>
                  ) : (
                    <>
                      {arrow(dst, out, 1)}
                      <div className="text-xs text-muted-foreground">when received</div>
                    </>
                  )}
                </Td>
              </tr>
            );
          })}
        </tbody>
      </Table>
    </div>
  );
}

export const TransferStatus = ({ status }: { status: string }) => (
  <Badge tone={TONE[status] ?? 'neutral'}>{label(status)}</Badge>
);

export function TransfersPage() {
  const [status, setStatus] = useUrlState('status', '');
  // Requests other places have made of mine, not yet sent (docs/13 C2, docs/14 D12).
  const [incoming, setIncoming] = useUrlState('incoming', false);
  const [page, setPage] = useUrlState('page', 1);
  const list = useGet<Page<TransferRow>>('/transfers', {
    status,
    ...(incoming ? { incoming: 'true' } : {}),
    page,
    pageSize: 25,
  });
  return (
    <section>
      <PageHeader
        title="Transfers"
        description="Stock moving between stores, farms and the supply holding area."
        actions={
          <Button asChild>
            <Link to="/inventory/transfers/new">
              <Plus aria-hidden /> New transfer
            </Link>
          </Button>
        }
      />
      <div className="mb-4 flex max-w-xl flex-wrap gap-3 [&>*]:min-w-48 [&>*]:flex-1">
        <Select
          aria-label="Show"
          value={incoming ? 'incoming' : ''}
          onChange={(e) => {
            setPage(1);
            setIncoming(e.target.value === 'incoming');
          }}
        >
          <option value="">All transfers</option>
          <option value="incoming">Requests waiting on my place</option>
        </Select>
        <Select
          aria-label="Status"
          value={status}
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value);
          }}
        >
          <option value="">All statuses</option>
          {[
            'DRAFT',
            'PENDING_APPROVAL',
            'APPROVED',
            'DISPATCHED',
            'RECEIVED',
            'RECEIVED_WITH_DISCREPANCY',
            'CANCELLED',
          ].map((s) => (
            <option key={s} value={s}>
              {label(s)}
            </option>
          ))}
        </Select>
      </div>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data && list.data.items.length === 0 && (
        <Empty
          title="No transfers yet"
          hint="Create one to move stock from one location to another."
          action={
            <Button asChild>
              <Link to="/inventory/transfers/new">New transfer</Link>
            </Button>
          }
        />
      )}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Number</Th>
              <Th>From</Th>
              <Th>To</Th>
              <Th>Items</Th>
              <Th>Status</Th>
              <Th>Created</Th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((t) => (
              <tr key={t.id}>
                <Td>
                  <Link
                    className="font-medium text-primary underline-offset-4 hover:underline"
                    to={`/inventory/transfers/${t.id}`}
                  >
                    {t.number}
                  </Link>
                </Td>
                <Td>{t.fromLocationName}</Td>
                <Td>{t.toLocationName}</Td>
                <Td>{t.lineCount}</Td>
                <Td>
                  <TransferStatus status={t.status} />
                </Td>
                <Td className="whitespace-nowrap">{dateTime(t.createdAt)}</Td>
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

interface DraftLine {
  product: ProductRow;
  qty: string;
}

export function NewTransferPage() {
  const navigate = useNavigate();
  const { me } = useAuth();
  const { locations } = useLocations();
  // The stock page's "Request transfer" passes what to ask for, and which stores, so the form opens half filled in.
  const prefill = useLocation().state as {
    products?: ProductRow[];
    toLocationId?: string;
    fromLocationId?: string;
  } | null;
  const [from, setFrom] = useState(prefill?.fromLocationId ?? '');
  const [to, setTo] = useState(prefill?.toLocationId ?? '');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>(
    () => prefill?.products?.map((product) => ({ product, qty: '' })) ?? [],
  );
  // A single-location user always sends from or receives at their own place; pre-fill the obvious end.
  const own = me && me.locationIds.length === 1 ? me.locationIds[0]! : '';
  const fromId = from || own;

  const body = {
    fromLocationId: fromId,
    toLocationId: to,
    notes: notes.trim() || undefined,
    lines: lines.map((l) => ({ productId: l.product.id, qtyRequested: l.qty })),
  };
  const create = useAction<{ id: string }, { submit: boolean }>(
    () => ({ path: '/transfers', body }),
    { invalidate: ['/transfers'] },
  );
  const submit = useAction<unknown, string>((id) => ({ path: `/transfers/${id}/submit` }), {
    invalidate: ['/transfers', '/approvals'],
  });
  const busy = create.isPending || submit.isPending;
  const valid =
    !!fromId &&
    !!to &&
    fromId !== to &&
    lines.length > 0 &&
    lines.every((l) => /^\d+(\.\d{1,3})?$/.test(l.qty) && Number(l.qty) > 0);

  const go = async (andSubmit: boolean) => {
    const t = await create.mutateAsync({ submit: andSubmit });
    if (andSubmit) await submit.mutateAsync(t.id);
    void navigate(`/inventory/transfers/${t.id}`);
  };

  return (
    <section className="mx-auto max-w-3xl">
      <PageHeader title="New transfer" back={{ to: '/inventory/transfers', label: 'Transfers' }} />
      <div className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="From" htmlFor="tr-from">
            <LocationSelect id="tr-from" label="From" value={fromId} onChange={setFrom} />
          </Field>
          <Field label="To" htmlFor="tr-to">
            <Select id="tr-to" value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="">Choose…</option>
              {locations
                .filter((l) => l.id !== fromId)
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
            </Select>
          </Field>
        </div>
        <Field label="Add an item" htmlFor="tr-product">
          <ProductPicker
            onPick={(p) =>
              setLines((ls) =>
                ls.some((l) => l.product.id === p.id) ? ls : [...ls, { product: p, qty: '' }],
              )
            }
          />
        </Field>
        {lines.length === 0 ? (
          <Empty title="No items yet" hint="Search above and pick what you want to send." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Item</Th>
                <Th className="w-40">Quantity</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={l.product.id}>
                  <Td>
                    {l.product.name}
                    <div className="text-xs text-muted-foreground">{l.product.sku}</div>
                  </Td>
                  <Td>
                    <div className="flex items-center gap-2">
                      <Input
                        aria-label={`Quantity of ${l.product.name}`}
                        inputMode="decimal"
                        value={l.qty}
                        onChange={(e) =>
                          setLines((ls) =>
                            ls.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)),
                          )
                        }
                      />
                      <span className="text-xs text-muted-foreground">
                        {l.product.baseUom.toLowerCase()}
                      </span>
                    </div>
                  </Td>
                  <Td>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${l.product.name}`}
                      onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                    >
                      <Trash2 />
                    </Button>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        <Field label="Notes" htmlFor="tr-notes">
          <Textarea id="tr-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <ErrorNote error={create.error ?? submit.error} />
        <div className="flex flex-wrap gap-2">
          <Button disabled={!valid || busy} onClick={() => void go(true)}>
            Create and send for approval
          </Button>
          <Button variant="outline" disabled={!valid || busy} onClick={() => void go(false)}>
            Save as draft
          </Button>
        </div>
      </div>
    </section>
  );
}

type Dialog = null | 'cancel' | 'dispatch' | 'receive' | 'reject' | 'approve';

export function TransferDetailPage() {
  const { id = '' } = useParams();
  const { me, can } = useAuth();
  const t = useGet<Transfer>(`/transfers/${id}`);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [reason, setReason] = useState('');
  const [sent, setSent] = useState<Record<string, string>>({});
  const [recv, setRecv] = useState<Record<string, { qty: string; note: string }>>({});
  const key = useRef(newIdempotencyKey());
  const done = () => {
    setDialog(null);
    setReason('');
    key.current = newIdempotencyKey();
  };
  const inv = { invalidate: ['/transfers', '/approvals', '/stock'], onSuccess: done };

  const submit = useAction(() => ({ path: `/transfers/${id}/submit` }), inv);
  const decide = useAction<unknown, 'approve' | 'reject'>(
    (d) => ({ path: `/transfers/${id}/${d}`, body: { note: reason.trim() || undefined } }),
    inv,
  );
  const cancel = useAction(() => ({ path: `/transfers/${id}/cancel`, body: { reason } }), inv);
  const dispatch = useAction(
    () => ({
      path: `/transfers/${id}/dispatch`,
      idempotencyKey: key.current,
      body: {
        lines: t.data?.lines.map((l) => ({ lineId: l.id, qtySent: sent[l.id] ?? l.qtyRequested })),
      },
    }),
    inv,
  );
  const receive = useAction<unknown, { all: boolean }>(
    ({ all }) => ({
      path: `/transfers/${id}/receive`,
      idempotencyKey: key.current,
      body: all
        ? { receiveAll: true }
        : {
            lines: t.data?.lines
              .filter((l) => l.qtySent && Number(l.qtySent) > 0)
              .map((l) => ({
                lineId: l.id,
                qtyReceived: recv[l.id]?.qty ?? l.qtySent!,
                discrepancyNote: recv[l.id]?.note || undefined,
              })),
          },
    }),
    inv,
  );

  if (t.isPending) return <Loading />;
  if (t.error || !t.data) return <ErrorNote error={t.error} />;
  const tr = t.data;
  const atSource = me
    ? ['ADMIN', 'OPS_MANAGER'].includes(me.role) || me.locationIds.includes(tr.fromLocationId)
    : false;
  const atDestination = me
    ? ['ADMIN', 'OPS_MANAGER'].includes(me.role) || me.locationIds.includes(tr.toLocationId)
    : false;
  const showCost = tr.lines.some((l) => l.unitCost !== undefined);
  const mine = me?.id === tr.requestedById;

  return (
    <section>
      <PageHeader
        title={tr.number}
        description={`${tr.fromLocationName} → ${tr.toLocationName}`}
        back={{ to: '/inventory/transfers', label: 'Transfers' }}
        actions={<TransferStatus status={tr.status} />}
      />
      {STEP[tr.status] !== undefined && (
        <div className="mb-4">
          <StepIndicator label="Transfer progress" steps={STEPS} current={STEP[tr.status]!} />
        </div>
      )}
      <StockEffect tr={tr} />
      <dl className="mb-4 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        <div>
          <dt className="inline text-muted-foreground">Requested by </dt>
          <dd className="inline">{tr.requestedByName ?? '—'}</dd>
        </div>
        {tr.approvedByName && (
          <div>
            <dt className="inline text-muted-foreground">Approved by </dt>
            <dd className="inline">{tr.approvedByName}</dd>
          </div>
        )}
        {tr.dispatchedByName && (
          <div>
            <dt className="inline text-muted-foreground">Sent by </dt>
            <dd className="inline">{tr.dispatchedByName}</dd>
          </div>
        )}
        {tr.receivedByName && (
          <div>
            <dt className="inline text-muted-foreground">Received by </dt>
            <dd className="inline">{tr.receivedByName}</dd>
          </div>
        )}
        {tr.notes && (
          <div className="sm:col-span-2">
            <dt className="inline text-muted-foreground">Notes </dt>
            <dd className="inline whitespace-pre-line">{tr.notes}</dd>
          </div>
        )}
      </dl>
      <Table>
        <thead>
          <tr>
            <Th>Item</Th>
            <Th className="text-right">Requested</Th>
            <Th className="text-right">Sent</Th>
            <Th className="text-right">Received</Th>
            {showCost && <Th className="text-right">Unit cost</Th>}
            <Th>Note</Th>
          </tr>
        </thead>
        <tbody>
          {tr.lines.map((l) => (
            <tr key={l.id}>
              <Td>
                {l.product?.name}
                {l.batchNo && (
                  <div className="text-xs text-muted-foreground">Batch {l.batchNo}</div>
                )}
              </Td>
              <Td className="text-right tabular-nums">{qty(l.qtyRequested)}</Td>
              <Td className="text-right tabular-nums">{qty(l.qtySent)}</Td>
              <Td className="text-right tabular-nums">{qty(l.qtyReceived)}</Td>
              {showCost && <Td className="text-right tabular-nums">{naira(l.unitCost)}</Td>}
              <Td>{l.discrepancyNote ?? ''}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
      {tr.status === 'RECEIVED_WITH_DISCREPANCY' && (
        <p className="mt-3 rounded-xl bg-warn-bg text-warn-fg px-3 py-2 text-sm">
          Some stock did not arrive.{' '}
          {tr.pendingApprovalId
            ? 'An Admin or Operations Manager must approve the loss before it is written off.'
            : 'The loss has been reviewed.'}
        </p>
      )}

      <div className="mt-5 flex flex-wrap gap-2">
        {tr.status === 'DRAFT' && (
          <Button onClick={() => submit.mutate()} disabled={submit.isPending}>
            {me?.role === 'ADMIN' ? 'Approve now' : 'Send for approval'}
          </Button>
        )}
        {tr.status === 'PENDING_APPROVAL' && can('approve', 'Approval') && !mine && (
          <>
            <Button onClick={() => setDialog('approve')}>Approve</Button>
            <Button variant="outline" onClick={() => setDialog('reject')}>
              Reject
            </Button>
          </>
        )}
        {tr.status === 'APPROVED' && atSource && (
          <Button onClick={() => setDialog('dispatch')}>Send stock</Button>
        )}
        {tr.status === 'DISPATCHED' && atDestination && (
          <Button onClick={() => setDialog('receive')}>Receive stock</Button>
        )}
        {['DRAFT', 'PENDING_APPROVAL', 'APPROVED'].includes(tr.status) && (
          <Button variant="outline" onClick={() => setDialog('cancel')}>
            Cancel transfer
          </Button>
        )}
      </div>
      <ErrorNote error={submit.error} />

      <ConfirmDialog
        open={dialog === 'approve' || dialog === 'reject'}
        title={dialog === 'approve' ? `Approve ${tr.number}?` : `Reject ${tr.number}?`}
        body="The requester is told your decision."
        confirmLabel={dialog === 'approve' ? 'Approve' : 'Reject'}
        destructive={dialog === 'reject'}
        busy={decide.isPending}
        onCancel={done}
        onConfirm={() => decide.mutate(dialog === 'approve' ? 'approve' : 'reject')}
      >
        <Field
          label={dialog === 'reject' ? 'Reason (required)' : 'Note (optional)'}
          htmlFor="tr-note"
        >
          <Textarea id="tr-note" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ErrorNote error={decide.error} />
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === 'cancel'}
        title={`Cancel ${tr.number}?`}
        body="Nothing has left the source yet, so no stock changes."
        confirmLabel="Cancel transfer"
        destructive
        busy={cancel.isPending}
        onCancel={done}
        onConfirm={() => cancel.mutate()}
      >
        <Field label="Reason (required)" htmlFor="cancel-reason">
          <Textarea id="cancel-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ErrorNote error={cancel.error} />
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === 'dispatch'}
        title={`Send ${tr.number}?`}
        body={`Stock leaves ${tr.fromLocationName} now. Confirm how much you are actually sending.`}
        confirmLabel="Send stock"
        busy={dispatch.isPending}
        onCancel={done}
        onConfirm={() => dispatch.mutate()}
      >
        <div className="grid gap-2">
          {tr.lines.map((l) => (
            <Field
              key={l.id}
              label={`${l.product?.name ?? 'Item'} (requested ${qty(l.qtyRequested)})`}
              htmlFor={`sent-${l.id}`}
            >
              <Input
                id={`sent-${l.id}`}
                inputMode="decimal"
                value={sent[l.id] ?? l.qtyRequested}
                onChange={(e) => setSent((s) => ({ ...s, [l.id]: e.target.value }))}
              />
            </Field>
          ))}
        </div>
        <ErrorNote error={dispatch.error} />
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === 'receive'}
        title={`Receive ${tr.number}?`}
        body={`Stock enters ${tr.toLocationName}. Count what actually arrived. If something is short, say why.`}
        confirmLabel="Receive stock"
        busy={receive.isPending}
        onCancel={done}
        onConfirm={() => receive.mutate({ all: false })}
      >
        <div className="grid gap-3">
          {tr.lines
            .filter((l) => l.qtySent && Number(l.qtySent) > 0)
            .map((l) => {
              const r = recv[l.id] ?? { qty: l.qtySent!, note: '' };
              const short = Number(r.qty) < Number(l.qtySent);
              return (
                <div key={l.id} className="grid gap-2 rounded-md border p-3">
                  <Field
                    label={`${l.product?.name ?? 'Item'} (sent ${qty(l.qtySent)})`}
                    htmlFor={`recv-${l.id}`}
                  >
                    <Input
                      id={`recv-${l.id}`}
                      inputMode="decimal"
                      value={r.qty}
                      onChange={(e) =>
                        setRecv((s) => ({ ...s, [l.id]: { ...r, qty: e.target.value } }))
                      }
                    />
                  </Field>
                  {short && (
                    <Field label="Why is it short?" htmlFor={`note-${l.id}`}>
                      <Input
                        id={`note-${l.id}`}
                        value={r.note}
                        onChange={(e) =>
                          setRecv((s) => ({ ...s, [l.id]: { ...r, note: e.target.value } }))
                        }
                      />
                    </Field>
                  )}
                </div>
              );
            })}
        </div>
        <ErrorNote error={receive.error} />
      </ConfirmDialog>
    </section>
  );
}
