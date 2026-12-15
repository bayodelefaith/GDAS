import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Plus } from 'lucide-react';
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
import { BatchSelect, LocationSelect, ProductPicker, type ProductRow } from './shared';
import { useUrlState } from '@/lib/url-state';

interface CountRow {
  id: string;
  number: string;
  status: string;
  scope: string;
  locationName: string;
  lineCount: number;
  createdAt: string;
}
interface CountLine {
  id: string;
  productId: string;
  batchId: string | null;
  product: { name: string; sku: string; baseUom: string } | null;
  batchNo: string | null;
  countedQty: string | null;
  note: string | null;
  expectedQty?: string;
  varianceQty?: string | null;
  varianceValue?: string | null;
}
interface Count extends CountRow {
  locationId: string;
  blind: boolean;
  startedById: string;
  pendingApprovalId: string | null;
  notes: string | null;
  lines: CountLine[];
}

const TONE: Record<string, 'neutral' | 'good' | 'warn' | 'bad'> = {
  OPEN: 'warn',
  SUBMITTED: 'warn',
  APPROVED: 'good',
  REJECTED: 'bad',
  CANCELLED: 'neutral',
};

export function CountsPage() {
  const [status, setStatus] = useUrlState('status', '');
  const [page, setPage] = useUrlState('page', 1);
  const list = useGet<Page<CountRow>>('/stock-counts', { status, page, pageSize: 25 });
  return (
    <section>
      <PageHeader
        title="Stock counts"
        description="Count what is on the shelf. Differences are reviewed by a manager before the books change."
        actions={
          <Button asChild>
            <Link to="/inventory/counts/new">
              <Plus aria-hidden /> Start a count
            </Link>
          </Button>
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
          <option value="">All statuses</option>
          {['OPEN', 'SUBMITTED', 'APPROVED', 'REJECTED', 'CANCELLED'].map((s) => (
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
          title="No counts yet"
          hint="Start a count at your location to check the books against the shelf."
        />
      )}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Number</Th>
              <Th>Location</Th>
              <Th>Scope</Th>
              <Th>Items</Th>
              <Th>Status</Th>
              <Th>Started</Th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((c) => (
              <tr key={c.id}>
                <Td>
                  <Link
                    className="font-medium text-primary underline-offset-4 hover:underline"
                    to={`/inventory/counts/${c.id}`}
                  >
                    {c.number}
                  </Link>
                </Td>
                <Td>{c.locationName}</Td>
                <Td>{c.scope === 'SELECTED' ? 'Chosen products' : label(c.scope)}</Td>
                <Td>{c.lineCount}</Td>
                <Td>
                  <Badge tone={TONE[c.status] ?? 'neutral'}>{label(c.status)}</Badge>
                </Td>
                <Td className="whitespace-nowrap">{dateTime(c.createdAt)}</Td>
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

export function NewCountPage() {
  const navigate = useNavigate();
  const { me } = useAuth();
  const [location, setLocation] = useState('');
  const [scope, setScope] = useState<'FULL' | 'CATEGORY' | 'SELECTED'>('FULL');
  const [categoryId, setCategoryId] = useState('');
  const [picked, setPicked] = useState<ProductRow[]>([]);
  const categories = useGet<{ items: { id: string; name: string }[] }>('/categories');
  const locationId = location || (me && me.locationIds.length === 1 ? me.locationIds[0]! : '');
  const start = useAction<{ id: string }>(
    () => ({
      path: '/stock-counts',
      body: {
        locationId,
        scope,
        ...(scope === 'CATEGORY' ? { categoryId } : {}),
        ...(scope === 'SELECTED' ? { productIds: picked.map((p) => p.id) } : {}),
      },
    }),
    {
      invalidate: ['/stock-counts'],
      onSuccess: (c) => void navigate(`/inventory/counts/${c.id}`),
    },
  );
  const ok =
    !!locationId &&
    (scope === 'FULL' ||
      (scope === 'CATEGORY' && !!categoryId) ||
      (scope === 'SELECTED' && picked.length > 0));
  return (
    <section className="mx-auto max-w-2xl">
      <PageHeader
        title="Start a stock count"
        back={{ to: '/inventory/counts', label: 'Stock counts' }}
      />
      <div className="grid gap-4">
        <Field label="Location" htmlFor="count-location">
          <LocationSelect
            id="count-location"
            label="Location"
            value={locationId}
            onChange={setLocation}
          />
        </Field>
        <Field
          label="What to count"
          htmlFor="count-scope"
          hint="You count what the books say is here. Sales can carry on while you count."
        >
          <Select
            id="count-scope"
            value={scope}
            onChange={(e) => setScope(e.target.value as typeof scope)}
          >
            <option value="FULL">Everything at this location</option>
            <option value="CATEGORY">One category</option>
            <option value="SELECTED">Chosen products (one or a few)</option>
          </Select>
        </Field>
        {scope === 'CATEGORY' && (
          <Field label="Category" htmlFor="count-category">
            <Select
              id="count-category"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
            >
              <option value="">Choose…</option>
              {categories.data?.items.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {scope === 'SELECTED' && (
          <div className="grid gap-2">
            <Field
              label="Find a product to count"
              htmlFor="count-product"
              hint="Add as many as you like. Only these products are counted."
            >
              <ProductPicker
                onPick={(p) => setPicked((ps) => (ps.some((x) => x.id === p.id) ? ps : [...ps, p]))}
              />
            </Field>
            <ul className="flex flex-wrap gap-2">
              {picked.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className="rounded-[10px] border px-3 py-1 text-sm hover:bg-accent"
                    onClick={() => setPicked((ps) => ps.filter((x) => x.id !== p.id))}
                    aria-label={`Remove ${p.name}`}
                  >
                    {p.name} ✕
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <ErrorNote error={start.error} />
        <div>
          <Button disabled={!ok || start.isPending} onClick={() => start.mutate()}>
            Start count
          </Button>
        </div>
      </div>
    </section>
  );
}

export function CountDetailPage() {
  const { id = '' } = useParams();
  const { me, can } = useAuth();
  const q = useGet<Count>(`/stock-counts/${id}`);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [dialog, setDialog] = useState<null | 'approve' | 'reject' | 'cancel' | 'submit'>(null);
  const [reason, setReason] = useState('');
  const [adding, setAdding] = useState<ProductRow | null>(null);
  const [addBatch, setAddBatch] = useState('');
  const done = {
    invalidate: ['/stock-counts', '/approvals', '/stock'],
    onSuccess: () => {
      setDialog(null);
      setReason('');
      setEdits({});
    },
  };

  const save = useAction(
    () => ({
      path: `/stock-counts/${id}/lines`,
      method: 'PUT',
      body: {
        lines: Object.entries(edits).map(([lineId, v]) => ({
          lineId,
          countedQty: v.trim() === '' ? null : v.trim(),
        })),
      },
    }),
    done,
  );
  const submit = useAction(() => ({ path: `/stock-counts/${id}/submit` }), done);
  const decide = useAction<unknown, 'approve' | 'reject'>(
    (d) => ({ path: `/stock-counts/${id}/${d}`, body: { note: reason.trim() || undefined } }),
    done,
  );
  const cancel = useAction(() => ({ path: `/stock-counts/${id}/cancel`, body: { reason } }), done);
  const addItem = useAction(
    () => ({
      path: `/stock-counts/${id}/items`,
      body: { productId: adding!.id, batchId: addBatch || undefined },
    }),
    {
      invalidate: ['/stock-counts'],
      onSuccess: () => {
        setAdding(null);
        setAddBatch('');
      },
    },
  );

  if (q.isPending) return <Loading />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const c = q.data;
  const open = c.status === 'OPEN';
  const reviewer = can('approve', 'Approval');
  const showExpected = c.lines.some((l) => l.expectedQty !== undefined);
  const showValue = c.lines.some((l) => l.varianceValue !== undefined && l.varianceValue !== null);
  const countedNow = (l: CountLine) => edits[l.id] ?? l.countedQty ?? '';
  const dirty = Object.keys(edits).length > 0;

  return (
    <section>
      <PageHeader
        title={c.number}
        description={`${c.locationName} · ${label(c.scope)}`}
        back={{ to: '/inventory/counts', label: 'Stock counts' }}
        actions={<Badge tone={TONE[c.status] ?? 'neutral'}>{label(c.status)}</Badge>}
      />
      {c.blind && open && (
        <p className="mb-3 rounded-md bg-muted px-3 py-2 text-sm">
          This is a blind count: the system quantities are hidden so you count what you really see.
        </p>
      )}
      <Table>
        <thead>
          <tr>
            <Th>Item</Th>
            {showExpected && <Th className="text-right">Books say</Th>}
            <Th className="w-36 text-right">Counted</Th>
            {showExpected && <Th className="text-right">Difference</Th>}
            {showValue && <Th className="text-right">Value</Th>}
          </tr>
        </thead>
        <tbody>
          {c.lines.map((l) => {
            const v = l.varianceQty ? Number(l.varianceQty) : 0;
            return (
              <tr key={l.id}>
                <Td>
                  {l.product?.name}
                  {l.batchNo && (
                    <div className="text-xs text-muted-foreground">Batch {l.batchNo}</div>
                  )}
                  <div className="text-xs text-muted-foreground">{l.product?.sku}</div>
                </Td>
                {showExpected && <Td className="text-right tabular-nums">{qty(l.expectedQty)}</Td>}
                <Td className="text-right">
                  {open ? (
                    <Input
                      aria-label={`Counted ${l.product?.name}${l.batchNo ? ` batch ${l.batchNo}` : ''}`}
                      className="text-right"
                      inputMode="decimal"
                      value={countedNow(l)}
                      onChange={(e) => setEdits((s) => ({ ...s, [l.id]: e.target.value }))}
                    />
                  ) : (
                    <span className="tabular-nums">{qty(l.countedQty)}</span>
                  )}
                </Td>
                {showExpected && (
                  <Td className={`text-right tabular-nums ${v < 0 ? 'text-destructive' : ''}`}>
                    {l.varianceQty === null || l.varianceQty === undefined
                      ? '—'
                      : `${v > 0 ? '+' : ''}${qty(l.varianceQty)}`}
                  </Td>
                )}
                {showValue && <Td className="text-right tabular-nums">{naira(l.varianceValue)}</Td>}
              </tr>
            );
          })}
        </tbody>
      </Table>

      {open && (
        <div className="mt-4 grid gap-3">
          <div className="grid max-w-xl gap-2">
            <Field label="Found something that is not listed?" htmlFor="count-add">
              <ProductPicker
                onPick={(p) => {
                  setAdding(p);
                  setAddBatch('');
                }}
              />
            </Field>
            {adding && (
              <div className="grid gap-2 rounded-md border p-3">
                <p className="text-sm font-medium">{adding.name}</p>
                {adding.tracksBatch && (
                  <BatchSelect
                    productId={adding.id}
                    locationId={c.locationId}
                    value={addBatch}
                    onChange={setAddBatch}
                    includeEmpty
                  />
                )}
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    disabled={addItem.isPending || (adding.tracksBatch && !addBatch)}
                    onClick={() => addItem.mutate()}
                  >
                    Add to count
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setAdding(null)}>
                    Cancel
                  </Button>
                </div>
                <ErrorNote error={addItem.error} />
              </div>
            )}
          </div>
          <ErrorNote error={save.error} />
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={!dirty || save.isPending}
              onClick={() => save.mutate()}
            >
              Save counts
            </Button>
            <Button
              disabled={dirty || save.isPending || c.lines.every((l) => l.countedQty === null)}
              onClick={() => setDialog('submit')}
            >
              Submit for review
            </Button>
            <Button variant="ghost" onClick={() => setDialog('cancel')}>
              Cancel count
            </Button>
          </div>
          {dirty && (
            <p className="text-xs text-muted-foreground">Save your counts before you submit.</p>
          )}
        </div>
      )}
      {c.status === 'SUBMITTED' && (
        <div className="mt-4 flex flex-wrap gap-2">
          {reviewer && c.startedById !== me?.id ? (
            <>
              <Button onClick={() => setDialog('approve')}>Approve and adjust stock</Button>
              <Button variant="outline" onClick={() => setDialog('reject')}>
                Reject and recount
              </Button>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              Waiting for a manager to review the differences.
            </p>
          )}
          {(c.startedById === me?.id || reviewer) && (
            <Button variant="ghost" onClick={() => setDialog('cancel')}>
              Cancel count
            </Button>
          )}
        </div>
      )}

      <ConfirmDialog
        open={dialog === 'submit'}
        title="Submit this count?"
        body="A manager will review the differences. Stock changes only after they approve. You cannot edit counts after this."
        confirmLabel="Submit"
        busy={submit.isPending}
        onCancel={() => setDialog(null)}
        onConfirm={() => submit.mutate()}
      >
        <ErrorNote error={submit.error} />
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'approve' || dialog === 'reject'}
        title={dialog === 'approve' ? 'Approve this count?' : 'Reject this count?'}
        body={
          dialog === 'approve'
            ? 'The differences are posted to stock as adjustments.'
            : 'No stock changes. The count is closed and a new one should be started.'
        }
        confirmLabel={dialog === 'approve' ? 'Approve' : 'Reject'}
        destructive={dialog === 'reject'}
        busy={decide.isPending}
        onCancel={() => setDialog(null)}
        onConfirm={() => decide.mutate(dialog === 'approve' ? 'approve' : 'reject')}
      >
        <Field
          label={dialog === 'reject' ? 'Reason (required)' : 'Note (optional)'}
          htmlFor="count-note"
        >
          <Textarea id="count-note" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ErrorNote error={decide.error} />
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'cancel'}
        title="Cancel this count?"
        body="Nothing is changed in stock."
        confirmLabel="Cancel count"
        destructive
        busy={cancel.isPending}
        onCancel={() => setDialog(null)}
        onConfirm={() => cancel.mutate()}
      >
        <Field label="Reason (required)" htmlFor="count-cancel">
          <Textarea id="count-cancel" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ErrorNote error={cancel.error} />
      </ConfirmDialog>
    </section>
  );
}
