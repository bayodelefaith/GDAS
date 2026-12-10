import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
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
import { dateTime, label, naira, qty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { LocationSelect, ProductPicker, type ProductRow } from './shared';
import { useUrlState } from '@/lib/url-state';

const TONE: Record<string, 'neutral' | 'good' | 'warn' | 'bad' | 'info'> = {
  DRAFT: 'neutral',
  PENDING_APPROVAL: 'warn',
  ISSUED: 'good',
  CANCELLED: 'neutral',
};
const Status = ({ status }: { status: string }) => (
  <Badge tone={TONE[status] ?? 'neutral'}>{label(status)}</Badge>
);

interface IssueRow {
  id: string;
  number: string;
  status: string;
  sourceLocationName: string | null;
  issuedAt: string | null;
  createdAt: string;
  /** Admin and Operations Manager only. */
  totalCost?: string | null;
}
interface Issue extends IssueRow {
  notes: string | null;
  lines: {
    id: string;
    productName: string | null;
    baseUom: string | null;
    qty: string;
    withdrawalNote: string | null;
    unitCost?: string | null;
    lineCost?: string | null;
  }[];
  expenses: { id: string; number: string; category: string }[];
}

export function PiggeryIssuesPage() {
  const { me, can } = useAuth();
  const manager = me?.role === 'ADMIN' || me?.role === 'OPS_MANAGER';
  const [status, setStatus] = useUrlState('status', '');
  const [page, setPage] = useUrlState('page', 1);
  const list = useGet<Page<IssueRow>>('/piggery-issues', { status, page, pageSize: 25 });
  return (
    <section>
      <PageHeader
        title="Issue to piggery"
        description="Feed and drugs moved from a store to the piggery. The cost is booked to the piggery as an expense."
        actions={
          <>
            {can('read', 'Finance') && (
              <Button asChild variant="outline">
                <Link to="/finance/piggery">Pig sales and the month</Link>
              </Button>
            )}
            {can('create', 'PiggeryIssue') && (
              <Button asChild>
                <Link to="/inventory/piggery/new">
                  <Plus aria-hidden /> New issue
                </Link>
              </Button>
            )}
          </>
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
          {['DRAFT', 'PENDING_APPROVAL', 'ISSUED', 'CANCELLED'].map((s) => (
            <option key={s} value={s}>
              {label(s)}
            </option>
          ))}
        </Select>
      </div>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data?.items.length === 0 && <Empty title="No issues yet" />}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Issue</Th>
              <Th>From</Th>
              <Th>Status</Th>
              <Th>Issued</Th>
              {manager && <Th>Cost</Th>}
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((i) => (
              <tr key={i.id}>
                <Td>
                  <Link
                    className="font-medium text-primary underline-offset-4 hover:underline"
                    to={`/inventory/piggery/${i.id}`}
                  >
                    {i.number}
                  </Link>
                </Td>
                <Td>{i.sourceLocationName}</Td>
                <Td>
                  <Status status={i.status} />
                </Td>
                <Td>{i.issuedAt ? dateTime(i.issuedAt) : '—'}</Td>
                {manager && <Td>{i.totalCost ? naira(i.totalCost) : '—'}</Td>}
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

export function NewPiggeryIssuePage() {
  const navigate = useNavigate();
  const { me } = useAuth();
  const [from, setFrom] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<Draft[]>([]);
  const own = me && me.locationIds.length === 1 ? me.locationIds[0]! : '';
  const source = from || own;
  const create = useAction<{ id: string }>(
    () => ({
      path: '/piggery-issues',
      body: {
        sourceLocationId: source,
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        lines: lines.map((l) => ({ productId: l.product.id, qty: l.qty })),
      },
    }),
    { invalidate: ['/piggery-issues'] },
  );
  const submit = useAction<unknown, string>((id) => ({ path: `/piggery-issues/${id}/submit` }), {
    invalidate: ['/piggery-issues', '/approvals', '/stock'],
  });
  const valid =
    !!source &&
    lines.length > 0 &&
    lines.every((l) => /^\d+(\.\d{1,3})?$/.test(l.qty) && Number(l.qty) > 0);
  const go = async (send: boolean) => {
    const r = await create.mutateAsync();
    if (send) await submit.mutateAsync(r.id);
    navigate(`/inventory/piggery/${r.id}`);
  };
  return (
    <section className="max-w-2xl">
      <PageHeader
        title="New issue to the piggery"
        back={{ to: '/inventory/piggery', label: 'Issues to piggery' }}
      />
      <div className="grid gap-4">
        <Field label="Issue from" htmlFor="pi-from">
          <LocationSelect
            id="pi-from"
            label="From"
            value={source}
            onChange={setFrom}
            disabled={!!own}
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
        <Field label="Notes" htmlFor="pi-notes">
          <Textarea id="pi-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <ErrorNote error={create.error ?? submit.error} />
        <div className="flex gap-2">
          <Button disabled={!valid || create.isPending} onClick={() => void go(true)}>
            {me?.role === 'ADMIN' || me?.role === 'OPS_MANAGER' ? 'Issue now' : 'Send for approval'}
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

export function PiggeryIssueDetailPage() {
  const { id = '' } = useParams();
  const { me } = useAuth();
  const manager = me?.role === 'ADMIN' || me?.role === 'OPS_MANAGER';
  const q = useGet<Issue>(`/piggery-issues/${id}`);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const refresh = { invalidate: ['/piggery-issues', '/approvals', '/stock'] };
  const submit = useAction(() => ({ path: `/piggery-issues/${id}/submit` }), refresh);
  const cancel = useAction(() => ({ path: `/piggery-issues/${id}/cancel`, body: { reason } }), {
    ...refresh,
    onSuccess: () => setCancelling(false),
  });
  const i = q.data;
  if (q.isPending) return <Loading />;
  if (!i) return <ErrorNote error={q.error} />;
  return (
    <section>
      <PageHeader
        title={`Issue ${i.number}`}
        description={`From ${i.sourceLocationName} to the piggery`}
        back={{ to: '/inventory/piggery', label: 'Issues to piggery' }}
        actions={
          <>
            <Status status={i.status} />
            {i.status === 'DRAFT' && (
              <Button onClick={() => submit.mutate()} disabled={submit.isPending}>
                {manager ? 'Issue now' : 'Send for approval'}
              </Button>
            )}
            {(i.status === 'DRAFT' || i.status === 'PENDING_APPROVAL') && (
              <Button variant="ghost" onClick={() => setCancelling(true)}>
                Cancel
              </Button>
            )}
          </>
        }
      />
      <ErrorNote error={submit.error} />
      {i.status === 'PENDING_APPROVAL' && (
        <p className="mb-4 text-sm text-muted-foreground">
          Waiting for the Operations Manager or Admin. Nothing has left the store yet.
        </p>
      )}
      <Table>
        <thead>
          <tr>
            <Th>Item</Th>
            <Th>Quantity</Th>
            <Th>Note</Th>
            {manager && <Th>Cost</Th>}
          </tr>
        </thead>
        <tbody>
          {i.lines.map((l) => (
            <tr key={l.id}>
              <Td>{l.productName}</Td>
              <Td>
                {qty(l.qty)} {l.baseUom}
              </Td>
              <Td>{l.withdrawalNote ?? '—'}</Td>
              {manager && <Td>{l.lineCost ? naira(l.lineCost) : '—'}</Td>}
            </tr>
          ))}
        </tbody>
      </Table>
      {manager && i.totalCost && <p className="mt-3 text-sm">Total cost {naira(i.totalCost)}</p>}
      {i.expenses.length > 0 && (
        <p className="mt-3 text-sm text-muted-foreground">
          Booked to the piggery as{' '}
          {i.expenses.map((e) => `${e.category} (${e.number})`).join(' and ')}.
        </p>
      )}
      <ConfirmDialog
        open={cancelling}
        title="Cancel this issue"
        body="Nothing has left the store, so nothing is put back."
        confirmLabel="Cancel the issue"
        destructive
        busy={cancel.isPending}
        onConfirm={() => cancel.mutate()}
        onCancel={() => setCancelling(false)}
      >
        <Field label="Why" htmlFor="pi-why">
          <Textarea id="pi-why" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ErrorNote error={cancel.error} />
      </ConfirmDialog>
    </section>
  );
}
