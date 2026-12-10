import { useState } from 'react';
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
import { Field, Select, Table, Td, Textarea, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  BatchSelect,
  LocationSelect,
  ProductPicker,
  type ProductRow,
} from '@/features/inventory/shared';
import { dateTime, naira, qty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { isAmount, linkClass, type Named, Status, VendorSelect } from './shared';
import { useUrlState } from '@/lib/url-state';

interface ReturnView {
  id: string;
  /** Given when the return is sent for approval, so a draft has none yet. */
  number: string | null;
  status: string;
  vendor: Named;
  location: Named;
  grnId: string | null;
  reason: string;
  creditAmount: string | null;
  createdById: string;
  createdAt: string;
  lines: {
    id: string;
    product: { id: string; name: string };
    batch: { id: string; batchNo: string } | null;
    qtyBase: string;
    unitCost?: string | null;
  }[];
  creditNotes: { id: string; amount: string; appliedAmount: string }[];
}

export function ReturnsPage() {
  const [status, setStatus] = useUrlState('status', '');
  const [page, setPage] = useUrlState('page', 1);
  const list = useGet<Page<ReturnView>>('/vendor-returns', { status, page, pageSize: 25 });
  return (
    <section>
      <PageHeader
        title="Returns to vendors"
        description="Goods sent back, and the credit the vendor gives for them."
        actions={
          <Button asChild>
            <Link to="/purchasing/returns/new">
              <Plus aria-hidden /> New return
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
          <option value="">All returns</option>
          <option value="DRAFT">Drafts</option>
          <option value="PENDING_APPROVAL">Waiting for approval</option>
          <option value="COMPLETED">Completed</option>
          <option value="CANCELLED">Cancelled</option>
        </Select>
      </div>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data && list.data.items.length === 0 && (
        <Empty
          title="No returns yet"
          hint="Return damaged, wrong or expired goods and the vendor credits your account."
        />
      )}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Return</Th>
              <Th>Vendor</Th>
              <Th>Taken from</Th>
              <Th>Reason</Th>
              <Th className="text-right">Credit</Th>
              <Th>Status</Th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((r) => (
              <tr key={r.id}>
                <Td>
                  <Link className={linkClass} to={`/purchasing/returns/${r.id}`}>
                    {r.number ?? 'Draft return'}
                  </Link>
                </Td>
                <Td>{r.vendor.name}</Td>
                <Td>{r.location.name}</Td>
                <Td>{r.reason}</Td>
                <Td className="text-right tabular-nums">{naira(r.creditAmount)}</Td>
                <Td>
                  <Status value={r.status} />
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

interface RLine {
  key: string;
  productId: string;
  name: string;
  batchId: string;
  qty: string;
  unitCost: string;
}
let seed = 0;

export function NewReturnPage() {
  const [params] = useSearchParams();
  const grnId = params.get('grnId') ?? '';
  const navigate = useNavigate();
  const grn = useGet<{
    vendor: Named | null;
    location: Named | null;
    lines: { product: { id: string; name: string } }[];
  }>(`/goods-receipts/${grnId}`, undefined, { enabled: !!grnId });
  const [vendorId, setVendorId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [reason, setReason] = useState('');
  const [lines, setLines] = useState<RLine[] | null>(null);
  const [shown, setShown] = useState(false);

  const vendor = vendorId || grn.data?.vendor?.id || '';
  const place = locationId || grn.data?.location?.id || '';
  const rows =
    lines ??
    (grn.data?.lines ?? []).map((l) => ({
      key: `r${++seed}`,
      productId: l.product.id,
      name: l.product.name,
      batchId: '',
      qty: '',
      unitCost: '',
    }));
  const set = (k: string, patch: Partial<RLine>) =>
    setLines(rows.map((l) => (l.key === k ? { ...l, ...patch } : l)));

  const problem =
    (!vendor && 'Choose the vendor.') ||
    (!place && 'Choose where the goods are being taken from.') ||
    (rows.length === 0 && 'Add at least one item.') ||
    (rows.some((l) => !isAmount(l.qty, 3)) && 'Give every item a quantity above zero.') ||
    (rows.some((l) => l.unitCost && !isAmount(l.unitCost, 4)) &&
      'A credit per unit must be a number above zero.') ||
    (reason.trim().length < 3 && 'Say why the goods are going back.') ||
    null;
  const create = useAction<{ id: string }>(
    () => ({
      path: '/vendor-returns',
      body: {
        vendorId: vendor,
        ...(grnId ? { grnId } : {}),
        locationId: place,
        reason: reason.trim(),
        lines: rows
          .filter((l) => l.productId)
          .map((l) => ({
            productId: l.productId,
            ...(l.batchId ? { batchId: l.batchId } : {}),
            qtyBase: l.qty,
            ...(l.unitCost ? { unitCost: l.unitCost } : {}),
          })),
      },
    }),
    {
      invalidate: ['/vendor-returns'],
      onSuccess: (r) => void navigate(`/purchasing/returns/${r.id}`),
    },
  );

  if (grnId && grn.isPending) return <Loading />;
  return (
    <section className="mx-auto max-w-3xl">
      <PageHeader title="New return" back={{ to: '/purchasing/returns', label: 'Returns' }} />
      <div className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Vendor" htmlFor="rt-vendor">
            <VendorSelect id="rt-vendor" value={vendor} onChange={setVendorId} />
          </Field>
          <Field label="Take the goods from" htmlFor="rt-place">
            <LocationSelect
              id="rt-place"
              label="Take the goods from"
              value={place}
              onChange={setLocationId}
            />
          </Field>
        </div>
        <Field label="Add an item" htmlFor="rt-item">
          <ProductPicker
            onPick={(p: ProductRow) =>
              setLines([
                ...rows,
                {
                  key: `r${++seed}`,
                  productId: p.id,
                  name: p.name,
                  batchId: '',
                  qty: '',
                  unitCost: '',
                },
              ])
            }
          />
        </Field>
        {rows.length === 0 ? (
          <Empty title="No items yet" hint="Search above and pick what is going back." />
        ) : (
          <div className="grid gap-3">
            {rows.map((l) => (
              <div key={l.key} className="grid gap-3 rounded-lg border p-3">
                <div className="flex items-center justify-between">
                  <p className="font-medium">{l.name}</p>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${l.name}`}
                    onClick={() => setLines(rows.filter((x) => x.key !== l.key))}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Quantity going back" htmlFor={`rt-q-${l.key}`}>
                    <Input
                      id={`rt-q-${l.key}`}
                      aria-label={`Quantity of ${l.name}`}
                      inputMode="decimal"
                      value={l.qty}
                      onChange={(e) => set(l.key, { qty: e.target.value })}
                    />
                  </Field>
                  <Field
                    label="Credit per unit (₦)"
                    htmlFor={`rt-c-${l.key}`}
                    hint="Leave blank for what it cost."
                  >
                    <Input
                      id={`rt-c-${l.key}`}
                      aria-label={`Credit for ${l.name}`}
                      inputMode="decimal"
                      value={l.unitCost}
                      onChange={(e) => set(l.key, { unitCost: e.target.value })}
                    />
                  </Field>
                  {place && (
                    <Field label="Batch" htmlFor={`rt-b-${l.key}`}>
                      <BatchSelect
                        productId={l.productId}
                        locationId={place}
                        value={l.batchId}
                        onChange={(v) => set(l.key, { batchId: v })}
                        includeEmpty
                      />
                    </Field>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        <Field label="Why are they going back? (required)" htmlFor="rt-reason">
          <Textarea id="rt-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {shown && problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
        <ErrorNote error={create.error} />
        <div>
          <Button
            disabled={create.isPending}
            onClick={() => (problem ? setShown(true) : create.mutate())}
          >
            Save as draft
          </Button>
        </div>
      </div>
    </section>
  );
}

type Dialog = null | 'approve' | 'reject' | 'cancel';

export function ReturnDetailPage() {
  const { id = '' } = useParams();
  const r = useGet<ReturnView>(`/vendor-returns/${id}`);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [note, setNote] = useState('');
  const [credit, setCredit] = useState('');
  const done = () => {
    setDialog(null);
    setNote('');
    setCredit('');
  };
  const inv = {
    invalidate: ['/vendor-returns', '/stock', '/inventory', '/vendors', '/approvals'],
    onSuccess: done,
  };
  const submit = useAction(() => ({ path: `/vendor-returns/${id}/submit` }), inv);
  const cancel = useAction(() => ({ path: `/vendor-returns/${id}/cancel` }), inv);
  const approve = useAction(
    () => ({
      path: `/vendor-returns/${id}/approve`,
      idempotencyKey: `approve-${id}`,
      body: {
        ...(credit ? { creditAmount: credit } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      },
    }),
    inv,
  );
  const reject = useAction(
    () => ({ path: `/vendor-returns/${id}/reject`, body: { note: note.trim() } }),
    inv,
  );

  if (r.isPending) return <Loading />;
  if (r.error || !r.data) return <ErrorNote error={r.error} />;
  const v = r.data;
  const name = v.number ?? 'this draft return';
  return (
    <section>
      <PageHeader
        title={v.number ?? 'Draft return'}
        description={`${v.vendor.name} · from ${v.location.name}`}
        back={{ to: '/purchasing/returns', label: 'Returns' }}
        actions={<Status value={v.status} />}
      />
      <p className="mb-4 text-sm">
        <span className="text-muted-foreground">Why: </span>
        {v.reason}
      </p>
      <Table>
        <thead>
          <tr>
            <Th>Item</Th>
            <Th>Batch</Th>
            <Th className="text-right">Quantity</Th>
            {v.lines.some((l) => l.unitCost !== undefined) && (
              <Th className="text-right">Credit per unit</Th>
            )}
          </tr>
        </thead>
        <tbody>
          {v.lines.map((l) => (
            <tr key={l.id}>
              <Td>{l.product.name}</Td>
              <Td>{l.batch?.batchNo ?? '—'}</Td>
              <Td className="text-right tabular-nums">{qty(l.qtyBase)}</Td>
              {v.lines.some((x) => x.unitCost !== undefined) && (
                <Td className="text-right tabular-nums">{naira(l.unitCost ?? null)}</Td>
              )}
            </tr>
          ))}
        </tbody>
      </Table>
      {v.creditAmount && (
        <p className="mt-3 text-sm">
          Credit from the vendor: <strong>{naira(v.creditAmount)}</strong>
          {v.creditNotes.map((c) => (
            <span key={c.id} className="ml-2 text-muted-foreground">
              ({naira(c.appliedAmount)} used)
            </span>
          ))}
        </p>
      )}
      <p className="mt-1 text-xs text-muted-foreground">Started {dateTime(v.createdAt)}</p>

      <div className="mt-5 flex flex-wrap gap-2">
        {v.status === 'DRAFT' && (
          <Button disabled={submit.isPending} onClick={() => submit.mutate()}>
            Send for approval
          </Button>
        )}
        {v.status === 'PENDING_APPROVAL' && (
          <>
            <Button onClick={() => setDialog('approve')}>Approve</Button>
            <Button variant="outline" onClick={() => setDialog('reject')}>
              Reject
            </Button>
          </>
        )}
        {['DRAFT', 'PENDING_APPROVAL'].includes(v.status) && (
          <Button variant="outline" onClick={() => setDialog('cancel')}>
            Cancel the return
          </Button>
        )}
      </div>
      <div className="mt-3">
        <ErrorNote error={submit.error} />
      </div>

      <ConfirmDialog
        open={dialog === 'approve'}
        title={`Approve ${name}?`}
        body="The goods leave stock now and the vendor is credited. Someone other than the person who made the return has to approve it."
        confirmLabel="Approve"
        busy={approve.isPending}
        onCancel={done}
        onConfirm={() => approve.mutate()}
      >
        <div className="grid gap-3">
          <Field
            label="Credit amount (₦)"
            htmlFor="rt-credit"
            hint="Leave blank for what the goods cost."
          >
            <Input
              id="rt-credit"
              inputMode="decimal"
              value={credit}
              onChange={(e) => setCredit(e.target.value)}
            />
          </Field>
          <Field label="Note (optional)" htmlFor="rt-note">
            <Input id="rt-note" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <ErrorNote error={approve.error} />
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'reject'}
        title={`Reject ${name}?`}
        body="The return goes back to a draft so it can be changed."
        confirmLabel="Reject"
        destructive
        busy={reject.isPending}
        onCancel={done}
        onConfirm={() => note.trim() && reject.mutate()}
      >
        <Field label="Reason (required)" htmlFor="rt-reject">
          <Textarea id="rt-reject" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <ErrorNote error={reject.error} />
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'cancel'}
        title={`Cancel ${name}?`}
        body="Nothing has left stock yet."
        confirmLabel="Cancel the return"
        destructive
        busy={cancel.isPending}
        onCancel={done}
        onConfirm={() => cancel.mutate()}
      >
        <ErrorNote error={cancel.error} />
      </ConfirmDialog>
    </section>
  );
}
