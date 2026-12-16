import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Plus, Trash2 } from 'lucide-react';
import { ADJUSTMENT_KINDS } from '@gdas/shared';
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
import { useUploader } from '@/lib/upload';
import { BatchSelect, LocationSelect, ProductPicker, type ProductRow } from './shared';
import { useUrlState } from '@/lib/url-state';

interface AdjRow {
  id: string;
  number: string;
  kind: string;
  status: string;
  locationName: string;
  lineCount: number;
  createdAt: string;
  reason: string;
}
interface AdjLine {
  id: string;
  product: { name: string; sku: string; baseUom: string } | null;
  batchNo: string | null;
  qtyChange: string;
  note: string | null;
  valueDelta?: string;
}
interface Adj extends AdjRow {
  requestedById: string;
  pendingApprovalId: string | null;
  decisionNote: string | null;
  lines: AdjLine[];
}

const TONE: Record<string, 'neutral' | 'good' | 'warn' | 'bad'> = {
  DRAFT: 'neutral',
  PENDING_APPROVAL: 'warn',
  APPROVED: 'good',
  REJECTED: 'bad',
};
const KIND_HELP: Record<string, string> = {
  ADJUSTMENT: 'Correct stock up or down (for example after finding a mistake).',
  WASTE: 'Spoiled or lost produce and goods. Reduces stock.',
  EXPIRY_WRITE_OFF: 'Remove batches that have passed their expiry date.',
  DAMAGE_WRITE_OFF: 'Remove goods that were damaged. Reduces stock.',
};

export function AdjustmentsPage() {
  const [status, setStatus] = useUrlState('status', '');
  const [page, setPage] = useUrlState('page', 1);
  const list = useGet<Page<AdjRow>>('/stock-adjustments', { status, page, pageSize: 25 });
  return (
    <section>
      <PageHeader
        title="Adjustments and write-offs"
        description="Every change to stock outside normal buying and selling is recorded here with a reason and approved by a manager."
        actions={
          <Button asChild>
            <Link to="/inventory/adjustments/new">
              <Plus aria-hidden /> New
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
          {['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED'].map((s) => (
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
          title="Nothing recorded"
          hint="Use New to record spoilage, damage, expired stock or a correction."
        />
      )}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Number</Th>
              <Th>Kind</Th>
              <Th>Location</Th>
              <Th>Reason</Th>
              <Th>Status</Th>
              <Th>Created</Th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((a) => (
              <tr key={a.id}>
                <Td>
                  <Link
                    className="font-medium text-primary underline-offset-4 hover:underline"
                    to={`/inventory/adjustments/${a.id}`}
                  >
                    {a.number}
                  </Link>
                </Td>
                <Td>{label(a.kind)}</Td>
                <Td>{a.locationName}</Td>
                <Td className="max-w-xs truncate">{a.reason}</Td>
                <Td>
                  <Badge tone={TONE[a.status] ?? 'neutral'}>{label(a.status)}</Badge>
                </Td>
                <Td className="whitespace-nowrap">{dateTime(a.createdAt)}</Td>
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
  batchId: string;
}

export function NewAdjustmentPage() {
  const navigate = useNavigate();
  const { me } = useAuth();
  const [location, setLocation] = useState('');
  const [kind, setKind] = useState<(typeof ADJUSTMENT_KINDS)[number]>('WASTE');
  const [reason, setReason] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [photos, setPhotos] = useState<{ id: string; name: string }[]>([]);
  const uploader = useUploader('adjustment-photo');
  const locationId = location || (me && me.locationIds.length === 1 ? me.locationIds[0]! : '');
  const decrease = kind !== 'ADJUSTMENT';

  const create = useAction<{ id: string }>(
    () => ({
      path: '/stock-adjustments',
      body: {
        locationId,
        kind,
        reason: reason.trim(),
        photoFileIds: photos.map((p) => p.id),
        submit: true,
        lines: lines.map((l) => ({
          productId: l.product.id,
          batchId: l.batchId || undefined,
          qtyChange: decrease && !l.qty.startsWith('-') ? `-${l.qty}` : l.qty,
        })),
      },
    }),
    {
      invalidate: ['/stock-adjustments', '/approvals'],
      onSuccess: (a) => void navigate(`/inventory/adjustments/${a.id}`),
    },
  );

  const valid =
    !!locationId &&
    reason.trim().length >= 3 &&
    lines.length > 0 &&
    lines.every(
      (l) =>
        /^-?\d+(\.\d{1,3})?$/.test(l.qty) &&
        Number(l.qty) !== 0 &&
        (!l.product.tracksBatch || l.batchId),
    );
  return (
    <section className="mx-auto max-w-3xl">
      <PageHeader
        title="Record an adjustment or write-off"
        back={{ to: '/inventory/adjustments', label: 'Adjustments' }}
      />
      <div className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Location" htmlFor="adj-location">
            <LocationSelect
              id="adj-location"
              label="Location"
              value={locationId}
              onChange={(v) => {
                setLocation(v);
                setLines([]);
              }}
            />
          </Field>
          <Field label="What kind" htmlFor="adj-kind" hint={KIND_HELP[kind]}>
            <Select
              id="adj-kind"
              value={kind}
              onChange={(e) => setKind(e.target.value as typeof kind)}
            >
              {ADJUSTMENT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {label(k)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Why is this needed?" htmlFor="adj-reason">
          <Textarea id="adj-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <Field label="Add an item" htmlFor="adj-product">
          <ProductPicker
            onPick={(p) => setLines((ls) => [...ls, { product: p, qty: '', batchId: '' }])}
          />
        </Field>
        {lines.length === 0 ? (
          <Empty title="No items yet" hint="Search above and pick what changed." />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Item</Th>
                <Th className="w-44">{decrease ? 'Quantity removed' : 'Change (+ or −)'}</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={`${l.product.id}-${i}`}>
                  <Td>
                    {l.product.name}
                    {l.product.tracksBatch && locationId && (
                      <div className="mt-1">
                        <BatchSelect
                          productId={l.product.id}
                          locationId={locationId}
                          value={l.batchId}
                          onChange={(v) =>
                            setLines((ls) => ls.map((x, j) => (j === i ? { ...x, batchId: v } : x)))
                          }
                        />
                      </div>
                    )}
                  </Td>
                  <Td>
                    <Input
                      aria-label={`Quantity for ${l.product.name}`}
                      inputMode="decimal"
                      value={l.qty}
                      onChange={(e) =>
                        setLines((ls) =>
                          ls.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)),
                        )
                      }
                    />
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
        <div className="grid gap-2">
          <Field
            label="Photos (optional)"
            htmlFor="adj-photo"
            hint="A photo of damaged or spoiled goods helps the approver."
          >
            <Input
              id="adj-photo"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              disabled={uploader.busy || photos.length >= 5}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                const up = await uploader.upload(f);
                if (up) setPhotos((p) => [...p, { id: up.id, name: f.name }]);
              }}
            />
          </Field>
          {uploader.busy && (
            <p role="status" className="text-sm text-muted-foreground">
              Uploading…
            </p>
          )}
          {uploader.error && (
            <p role="alert" className="text-sm text-destructive">
              {uploader.error}
            </p>
          )}
          <ul className="flex flex-wrap gap-2">
            {photos.map((p) => (
              <li key={p.id} className="rounded-[10px] border px-3 py-1 text-sm">
                {p.name}
              </li>
            ))}
          </ul>
        </div>
        <ErrorNote error={create.error} />
        <div>
          <Button
            disabled={!valid || create.isPending || uploader.busy}
            onClick={() => create.mutate()}
          >
            {me?.role === 'ADMIN' ? 'Save and approve' : 'Send for approval'}
          </Button>
        </div>
      </div>
    </section>
  );
}

export function AdjustmentDetailPage() {
  const { id = '' } = useParams();
  const { me, can } = useAuth();
  const q = useGet<Adj>(`/stock-adjustments/${id}`);
  const [dialog, setDialog] = useState<null | 'approve' | 'reject'>(null);
  const [note, setNote] = useState('');
  const done = {
    invalidate: ['/stock-adjustments', '/approvals', '/stock'],
    onSuccess: () => {
      setDialog(null);
      setNote('');
    },
  };
  const submit = useAction(() => ({ path: `/stock-adjustments/${id}/submit` }), done);
  const decide = useAction<unknown, 'approve' | 'reject'>(
    (d) => ({ path: `/stock-adjustments/${id}/${d}`, body: { note: note.trim() || undefined } }),
    done,
  );
  if (q.isPending) return <Loading />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const a = q.data;
  const showValue = a.lines.some((l) => l.valueDelta !== undefined);
  return (
    <section>
      <PageHeader
        title={a.number}
        description={`${label(a.kind)} · ${a.locationName}`}
        back={{ to: '/inventory/adjustments', label: 'Adjustments' }}
        actions={<Badge tone={TONE[a.status] ?? 'neutral'}>{label(a.status)}</Badge>}
      />
      <p className="mb-3 text-sm">
        <span className="text-muted-foreground">Reason: </span>
        {a.reason}
      </p>
      {a.decisionNote && (
        <p className="mb-3 text-sm">
          <span className="text-muted-foreground">Decision note: </span>
          {a.decisionNote}
        </p>
      )}
      <Table>
        <thead>
          <tr>
            <Th>Item</Th>
            <Th className="text-right">Change</Th>
            {showValue && <Th className="text-right">Value</Th>}
            <Th>Note</Th>
          </tr>
        </thead>
        <tbody>
          {a.lines.map((l) => (
            <tr key={l.id}>
              <Td>
                {l.product?.name}
                {l.batchNo && (
                  <div className="text-xs text-muted-foreground">Batch {l.batchNo}</div>
                )}
              </Td>
              <Td
                className={`text-right tabular-nums ${l.qtyChange.startsWith('-') ? 'text-destructive' : ''}`}
              >
                {l.qtyChange.startsWith('-') ? '' : '+'}
                {qty(l.qtyChange, l.product?.baseUom)}
              </Td>
              {showValue && <Td className="text-right tabular-nums">{naira(l.valueDelta)}</Td>}
              <Td>{l.note ?? ''}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
      <div className="mt-5 flex flex-wrap gap-2">
        {a.status === 'DRAFT' && (
          <Button onClick={() => submit.mutate()} disabled={submit.isPending}>
            {me?.role === 'ADMIN' ? 'Approve now' : 'Send for approval'}
          </Button>
        )}
        {a.status === 'PENDING_APPROVAL' &&
          can('approve', 'Approval') &&
          (a.requestedById !== me?.id || me?.role === 'ADMIN') && (
            <>
              <Button onClick={() => setDialog('approve')}>Approve</Button>
              <Button variant="outline" onClick={() => setDialog('reject')}>
                Reject
              </Button>
            </>
          )}
      </div>
      <ErrorNote error={submit.error} />
      <ConfirmDialog
        open={!!dialog}
        title={dialog === 'approve' ? `Approve ${a.number}?` : `Reject ${a.number}?`}
        body={
          dialog === 'approve'
            ? 'Stock is changed now and cannot be edited afterwards. A mistake is fixed with a new, opposite entry.'
            : 'No stock changes.'
        }
        confirmLabel={dialog === 'approve' ? 'Approve' : 'Reject'}
        destructive={dialog === 'reject'}
        busy={decide.isPending}
        onCancel={() => setDialog(null)}
        onConfirm={() => decide.mutate(dialog === 'approve' ? 'approve' : 'reject')}
      >
        <Field
          label={dialog === 'reject' ? 'Reason (required)' : 'Note (optional)'}
          htmlFor="adj-note"
        >
          <Textarea id="adj-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <ErrorNote error={decide.error} />
      </ConfirmDialog>
    </section>
  );
}
