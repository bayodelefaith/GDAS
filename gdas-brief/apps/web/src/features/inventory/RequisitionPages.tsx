import { useState } from 'react';
import { dec } from '@gdas/shared';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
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
import { useAuth } from '@/lib/auth';
import { date, label, qty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { BatchSelect, LocationSelect, ProductPicker, type ProductRow } from './shared';
import type { WhereItem } from './WhereElse';
import { useUrlState } from '@/lib/url-state';

const QTY = /^\d{1,15}(\.\d{1,3})?$/;

const TONE: Record<string, 'neutral' | 'good' | 'warn' | 'bad' | 'info'> = {
  DRAFT: 'neutral',
  SUBMITTED: 'warn',
  APPROVED: 'info',
  PARTIALLY_ISSUED: 'info',
  ISSUED: 'good',
  REJECTED: 'bad',
  CANCELLED: 'neutral',
};
const Status = ({ status }: { status: string }) => (
  <Badge tone={TONE[status] ?? 'neutral'}>{label(status)}</Badge>
);

interface ReqRow {
  id: string;
  number: string;
  status: string;
  requestingLocationName: string | null;
  sourceLocationName: string | null;
  neededBy: string | null;
  createdAt: string;
}
interface ReqLine {
  id: string;
  productId: string;
  productName: string | null;
  baseUom: string | null;
  qtyRequested: string;
  qtyApproved: string | null;
  qtyIssued: string;
  /** Sent back to the store (docs/13 #2), and what the farm kept. */
  qtyReturned?: string;
  qtyNet?: string;
  tracksBatch?: boolean;
  note: string | null;
}
interface Req extends ReqRow {
  requestingLocationId: string;
  sourceLocationId: string;
  version: number;
  notes: string | null;
  requestedById: string;
  lines: ReqLine[];
  transfers: { id: string; number: string; status: string }[];
}

export function RequisitionsPage() {
  const [status, setStatus] = useUrlState('status', '');
  const [page, setPage] = useUrlState('page', 1);
  const { can } = useAuth();
  const list = useGet<Page<ReqRow>>('/requisitions', { status, page, pageSize: 25 });
  return (
    <section>
      <PageHeader
        title="Requisitions"
        description="A farm asks a store for inputs. The office approves, the store sends, the farm receives."
        actions={
          can('create', 'Requisition') && (
            <Button asChild>
              <Link to="/inventory/requisitions/new">
                <Plus aria-hidden /> New requisition
              </Link>
            </Button>
          )
        }
      />
      <div className="mb-4 max-w-xs">
        <Select
          aria-label="Status"
          value={status}
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value);
          }}
        >
          <option value="">All</option>
          {[
            'DRAFT',
            'SUBMITTED',
            'APPROVED',
            'PARTIALLY_ISSUED',
            'ISSUED',
            'REJECTED',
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
      {list.data?.items.length === 0 && <Empty title="No requisitions" />}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Requisition</Th>
              <Th>For</Th>
              <Th>Asked of</Th>
              <Th>Needed by</Th>
              <Th>Status</Th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((r) => (
              <tr key={r.id}>
                <Td>
                  <Link
                    className="font-medium text-primary underline-offset-4 hover:underline"
                    to={`/inventory/requisitions/${r.id}`}
                  >
                    {r.number}
                  </Link>
                </Td>
                <Td>{r.requestingLocationName}</Td>
                <Td>{r.sourceLocationName}</Td>
                <Td>{r.neededBy ? date(r.neededBy) : '—'}</Td>
                <Td>
                  <Status status={r.status} />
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

interface Draft {
  product: ProductRow;
  qty: string;
}

export function NewRequisitionPage() {
  const navigate = useNavigate();
  const { me } = useAuth();
  const [forId, setForId] = useState('');
  const [from, setFrom] = useState('');
  const [needed, setNeeded] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Draft[]>([]);
  const overseer = me?.role === 'ADMIN' || me?.role === 'OPS_MANAGER';
  // How much the chosen store holds of each item, quantities only (docs/13 C4, docs/14 D13).
  const held = useGet<{ items: WhereItem[] }>(
    '/stock/where',
    { productIds: lines.map((l) => l.product.id).join(',') },
    { enabled: lines.length > 0 },
  );
  const atSource = (productId: string) =>
    held.data?.items
      .find((i) => i.productId === productId)
      ?.places.find((p) => p.locationId === from)?.qtyOnHand ?? (held.data ? '0' : null);
  const create = useAction<{ id: string }, boolean>(
    () => ({
      path: '/requisitions',
      body: {
        sourceLocationId: from,
        ...(overseer ? { requestingLocationId: forId } : {}),
        ...(needed ? { neededBy: needed } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        lines: lines.map((l) => ({ productId: l.product.id, qtyRequested: l.qty })),
      },
    }),
    { invalidate: ['/requisitions'] },
  );
  const submit = useAction<unknown, string>((id) => ({ path: `/requisitions/${id}/submit` }), {
    invalidate: ['/requisitions', '/approvals'],
  });
  const go = async (send: boolean) => {
    const r = await create.mutateAsync(send);
    if (send) await submit.mutateAsync(r.id);
    navigate(`/inventory/requisitions/${r.id}`);
  };
  const valid =
    !!from &&
    (!overseer || !!forId) &&
    lines.length > 0 &&
    lines.every((l) => /^\d+(\.\d{1,3})?$/.test(l.qty) && Number(l.qty) > 0);
  return (
    <section className="max-w-2xl">
      <PageHeader
        title="New requisition"
        back={{ to: '/inventory/requisitions', label: 'Requisitions' }}
      />
      <div className="grid gap-4">
        {overseer && (
          <Field label="For which farm's store" htmlFor="r-for">
            <LocationSelect id="r-for" label="For" value={forId} onChange={setForId} />
          </Field>
        )}
        <Field label="Ask which store" htmlFor="r-from">
          <LocationSelect id="r-from" label="From" value={from} onChange={setFrom} />
        </Field>
        <Field label="Needed by" htmlFor="r-needed">
          <Input
            id="r-needed"
            type="date"
            value={needed}
            onChange={(e) => setNeeded(e.target.value)}
          />
        </Field>
        <div>
          <h2 className="mb-2 text-sm font-medium">Items</h2>
          <ProductPicker
            onPick={(p) =>
              setLines((ls) =>
                ls.some((l) => l.product.id === p.id) ? ls : [...ls, { product: p, qty: '' }],
              )
            }
          />
          <ul className="mt-3 grid gap-2">
            {lines.map((l, i) => (
              <li key={l.product.id} className="flex items-center gap-2">
                <span className="flex-1 text-sm">
                  {l.product.name}{' '}
                  <span className="text-muted-foreground">({l.product.baseUom})</span>
                  {from && atSource(l.product.id) !== null && (
                    <span className="block text-xs text-muted-foreground">
                      The store has {qty(atSource(l.product.id)!)} {l.product.baseUom.toLowerCase()}
                      {QTY.test(l.qty) && dec(l.qty).gt(atSource(l.product.id)!) && (
                        <span className="ml-1 font-medium text-warn-fg">
                          <span aria-hidden="true">▲ </span>more than it holds
                        </span>
                      )}
                    </span>
                  )}
                </span>
                <Input
                  aria-label={`Quantity of ${l.product.name}`}
                  className="w-28"
                  inputMode="decimal"
                  value={l.qty}
                  onChange={(e) =>
                    setLines((ls) =>
                      ls.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)),
                    )
                  }
                />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove ${l.product.name}`}
                  onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                >
                  <Trash2 aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        </div>
        <Field label="Notes" htmlFor="r-notes">
          <Textarea id="r-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <ErrorNote error={create.error ?? submit.error} />
        <div className="flex gap-2">
          <Button disabled={!valid || create.isPending} onClick={() => void go(true)}>
            {me?.role === 'ADMIN' ? 'Save and approve' : 'Send for approval'}
          </Button>
          <Button
            variant="outline"
            disabled={!valid || create.isPending}
            onClick={() => void go(false)}
          >
            Save as draft
          </Button>
        </div>
      </div>
    </section>
  );
}

export function RequisitionDetailPage() {
  const { id = '' } = useParams();
  const { me } = useAuth();
  const overseer = me?.role === 'ADMIN' || me?.role === 'OPS_MANAGER';
  const q = useGet<Req>(`/requisitions/${id}`);
  const [approved, setApproved] = useState<Record<string, string>>({});
  const [issuing, setIssuing] = useState<Record<string, string>>({});
  const [dialog, setDialog] = useState<'reject' | 'cancel' | null>(null);
  const [reason, setReason] = useState('');
  const refresh = { invalidate: ['/requisitions', '/approvals', '/transfers'] };
  // "Return to store" (docs/14 D2): the farm sends back what it did not use. ?return=<lineId> opens it on that line.
  const [params] = useSearchParams();
  const [returning, setReturning] = useState(Boolean(params.get('return')));
  const [back, setBack] = useState<Record<string, string>>({});
  const [backBatch, setBackBatch] = useState<Record<string, string>>({});
  const sendBack = useAction<{ id: string }>(
    () => ({
      path: `/requisitions/${id}/returns`,
      body: {
        lines: Object.entries(back)
          .filter(([, v]) => QTY.test(v) && dec(v).gt(0))
          .map(([lineId, q]) => ({
            lineId,
            qty: q,
            ...(backBatch[lineId] ? { batchId: backBatch[lineId] } : {}),
          })),
      },
    }),
    {
      ...refresh,
      onSuccess: () => {
        setReturning(false);
        setBack({});
        setBackBatch({});
      },
    },
  );

  const submit = useAction(() => ({ path: `/requisitions/${id}/submit` }), refresh);
  const approve = useAction(
    () => ({
      path: `/requisitions/${id}/approve`,
      body: {
        lines: Object.entries(approved)
          .filter(([, v]) => v !== '')
          .map(([lineId, qtyApproved]) => ({ lineId, qtyApproved })),
      },
    }),
    refresh,
  );
  const reject = useAction(() => ({ path: `/requisitions/${id}/reject`, body: { note: reason } }), {
    ...refresh,
    onSuccess: () => {
      setDialog(null);
      setReason('');
    },
  });
  const cancel = useAction(() => ({ path: `/requisitions/${id}/cancel`, body: { reason } }), {
    ...refresh,
    onSuccess: () => {
      setDialog(null);
      setReason('');
    },
  });
  const issue = useAction(
    () => ({
      path: `/requisitions/${id}/issue`,
      body: {
        lines: Object.entries(issuing)
          .filter(([, v]) => v !== '' && Number(v) > 0)
          .map(([lineId, q]) => ({ lineId, qty: q })),
      },
    }),
    { ...refresh, onSuccess: () => setIssuing({}) },
  );

  const r = q.data;
  if (q.isPending) return <Loading />;
  if (!r) return <ErrorNote error={q.error} />;
  const canIssue = r.status === 'APPROVED' || r.status === 'PARTIALLY_ISSUED';
  const atFarm = overseer || (me?.locationIds ?? []).includes(r.requestingLocationId);
  const canReturn = atFarm && (r.status === 'PARTIALLY_ISSUED' || r.status === 'ISSUED');
  const anyIssued = r.lines.some((l) => dec(l.qtyIssued).gt(0));
  return (
    <section>
      <PageHeader
        title={`Requisition ${r.number}`}
        description={`${r.requestingLocationName} asks ${r.sourceLocationName}${r.neededBy ? `, needed by ${date(r.neededBy)}` : ''}`}
        back={{ to: '/inventory/requisitions', label: 'Requisitions' }}
        actions={
          <>
            <Status status={r.status} />
            {r.status === 'DRAFT' && (
              <Button onClick={() => submit.mutate()} disabled={submit.isPending}>
                {me?.role === 'ADMIN' ? 'Approve now' : 'Send for approval'}
              </Button>
            )}
            {r.status === 'SUBMITTED' && overseer && (
              <>
                <Button onClick={() => approve.mutate()} disabled={approve.isPending}>
                  Approve
                </Button>
                <Button variant="outline" onClick={() => setDialog('reject')}>
                  Reject
                </Button>
              </>
            )}
            {canReturn && !returning && (
              <Button variant="outline" onClick={() => setReturning(true)}>
                Return to store
              </Button>
            )}
            {['DRAFT', 'SUBMITTED', 'APPROVED'].includes(r.status) && (
              <Button variant="ghost" onClick={() => setDialog('cancel')}>
                Cancel
              </Button>
            )}
          </>
        }
      />
      <ErrorNote error={submit.error ?? approve.error ?? issue.error ?? sendBack.error} />
      {r.notes && <p className="mb-4 text-sm text-muted-foreground">{r.notes}</p>}
      <Table>
        <thead>
          <tr>
            <Th>Item</Th>
            <Th>Asked for</Th>
            <Th>Approved</Th>
            <Th>Sent so far</Th>
            {anyIssued && <Th>Sent back</Th>}
            {anyIssued && <Th>Kept at the farm</Th>}
            {r.status === 'SUBMITTED' && overseer && <Th>Approve only</Th>}
            {canIssue && <Th>Send now</Th>}
            {returning && <Th>Send back now</Th>}
          </tr>
        </thead>
        <tbody>
          {r.lines.map((l) => (
            <tr key={l.id}>
              <Td>
                {l.productName}
                {l.note && <div className="text-xs text-muted-foreground">{l.note}</div>}
              </Td>
              <Td>
                {qty(l.qtyRequested)} {l.baseUom}
              </Td>
              <Td>{l.qtyApproved === null ? '—' : `${qty(l.qtyApproved)} ${l.baseUom}`}</Td>
              <Td>{qty(l.qtyIssued)}</Td>
              {anyIssued && <Td>{qty(l.qtyReturned ?? '0')}</Td>}
              {anyIssued && <Td>{qty(l.qtyNet ?? l.qtyIssued)}</Td>}
              {r.status === 'SUBMITTED' && overseer && (
                <Td>
                  <Input
                    aria-label={`Approve only of ${l.productName}`}
                    className="w-24"
                    inputMode="decimal"
                    placeholder={qty(l.qtyRequested)}
                    value={approved[l.id] ?? ''}
                    onChange={(e) => setApproved((a) => ({ ...a, [l.id]: e.target.value }))}
                  />
                </Td>
              )}
              {canIssue && (
                <Td>
                  <Input
                    aria-label={`Send now of ${l.productName}`}
                    className="w-24"
                    inputMode="decimal"
                    value={issuing[l.id] ?? ''}
                    onChange={(e) => setIssuing((a) => ({ ...a, [l.id]: e.target.value }))}
                  />
                </Td>
              )}
              {returning && (
                <Td>
                  {dec(l.qtyNet ?? l.qtyIssued).gt(0) ? (
                    <div className="grid gap-1">
                      <Input
                        aria-label={`Send back of ${l.productName}`}
                        className="w-24"
                        inputMode="decimal"
                        placeholder={`up to ${qty(l.qtyNet ?? l.qtyIssued)}`}
                        value={back[l.id] ?? ''}
                        onChange={(e) => setBack((a) => ({ ...a, [l.id]: e.target.value }))}
                      />
                      {l.tracksBatch && (
                        <BatchSelect
                          productId={l.productId}
                          locationId={r.requestingLocationId}
                          value={backBatch[l.id] ?? ''}
                          onChange={(v) => setBackBatch((a) => ({ ...a, [l.id]: v }))}
                          label={`Batch of ${l.productName}`}
                        />
                      )}
                    </div>
                  ) : (
                    '—'
                  )}
                </Td>
              )}
            </tr>
          ))}
        </tbody>
      </Table>
      {canIssue && (
        <div className="mt-3">
          <Button
            onClick={() => issue.mutate()}
            disabled={issue.isPending || !Object.values(issuing).some((v) => Number(v) > 0)}
          >
            Issue what is entered
          </Button>
          <p className="mt-1 text-xs text-muted-foreground">
            This makes a transfer the store then sends and the farm receives.
          </p>
        </div>
      )}
      {returning && (
        <div className="mt-3">
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() => sendBack.mutate()}
              disabled={
                sendBack.isPending || !Object.values(back).some((v) => QTY.test(v) && dec(v).gt(0))
              }
            >
              Send back to {r.sourceLocationName}
            </Button>
            <Button variant="ghost" onClick={() => setReturning(false)}>
              Cancel
            </Button>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            This makes a return transfer: the farm sends it and the store receives it. Expired or
            blocked batches cannot go back on the shelf; write them off at the farm instead.
          </p>
        </div>
      )}
      {r.transfers.length > 0 && (
        <div className="mt-6">
          <h2 className="mb-2 text-base font-semibold">Transfers</h2>
          <ul className="grid gap-1 text-sm">
            {r.transfers.map((t) => (
              <li key={t.id}>
                <Link className="underline" to={`/inventory/transfers/${t.id}`}>
                  {t.number}
                </Link>{' '}
                <Badge>{label(t.status)}</Badge>
              </li>
            ))}
          </ul>
        </div>
      )}
      <ConfirmDialog
        open={dialog !== null}
        title={dialog === 'reject' ? 'Reject this requisition' : 'Cancel this requisition'}
        body="Say why. The farm is told."
        confirmLabel={dialog === 'reject' ? 'Reject' : 'Cancel it'}
        destructive
        busy={reject.isPending || cancel.isPending}
        onConfirm={() => (dialog === 'reject' ? reject.mutate() : cancel.mutate())}
        onCancel={() => setDialog(null)}
      >
        <Field label="Why" htmlFor="rq-why">
          <Textarea id="rq-why" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ErrorNote error={reject.error ?? cancel.error} />
      </ConfirmDialog>
    </section>
  );
}
