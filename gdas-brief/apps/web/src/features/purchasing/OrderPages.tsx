import { useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Plus, Trash2 } from 'lucide-react';
import { Role, amendPoSchema, createPoSchema } from '@gdas/shared';
import {
  ConfirmDialog,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
} from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { SendButton } from '@/components/ui/send-button';
import { Badge, Field, Select, Table, Td, Textarea, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth';
import { date, dateTime, naira, qty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { LocationSelect } from '@/features/inventory/shared';
import {
  isAmount,
  linkClass,
  type Named,
  PurchasableItemPicker,
  type PurchasableItem,
  Status,
  useIsManager,
  VendorSelect,
} from './shared';

interface OrderRow {
  id: string;
  number: string;
  displayNumber: string;
  status: string;
  vendor: Named;
  deliveryLocation: Named | null;
  deliverToPiggery: boolean;
  orderDate: string;
  expectedDate: string | null;
  /** Absent for roles that may not see prices. */
  total?: string;
  lineCount: number;
  splitFlagged: boolean;
  createdById: string;
}
interface OrderLine {
  id: string;
  lineNo: number;
  product: { id: string; name: string; sku: string; baseUom: string };
  pack: { id: string; name: string; unitsPerPack: string };
  qtyPacks: string;
  unitPrice?: string | null;
  lineTotal?: string | null;
  qtyReceivedPacks: string;
  note: string | null;
}
export interface Order extends Omit<OrderRow, 'lineCount'> {
  revision: number;
  promisedDate: string | null;
  notes: string | null;
  subtotal?: string;
  version: number;
  approvedAt: string | null;
  sentAt: string | null;
  confirmedAt: string | null;
  cancelReason: string | null;
  unpricedLines: number;
  lines: OrderLine[];
  needsAdmin?: boolean;
  openApprovalId?: string | null;
}

export const deliverTo = (o: Pick<OrderRow, 'deliverToPiggery' | 'deliveryLocation'>) =>
  o.deliverToPiggery ? 'The piggery' : (o.deliveryLocation?.name ?? '—');

// ------------------------------------------------------------------------------------------------ list

const ORDER_STATUSES = [
  'DRAFT',
  'PENDING_APPROVAL',
  'APPROVED',
  'SENT',
  'CONFIRMED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'CLOSED',
  'CANCELLED',
];

export function OrdersPage() {
  const manager = useIsManager();
  const { can } = useAuth();
  const [params] = useSearchParams();
  const [status, setStatus] = useState(params.get('status') ?? '');
  const [vendorId, setVendorId] = useState('');
  const [page, setPage] = useState(1);
  const list = useGet<Page<OrderRow>>('/purchase-orders', { status, vendorId, page, pageSize: 25 });
  const showTotals = list.data?.items.some((o) => o.total !== undefined) ?? false;
  return (
    <section>
      <PageHeader
        title={manager ? 'Purchase orders' : 'My order drafts'}
        description={
          manager
            ? 'Orders to vendors, from draft to delivered.'
            : 'Orders you started from the reorder list. An Admin or Operations Manager prices, approves and sends them.'
        }
        actions={
          <>
            {can('create', 'PurchaseOrder') && (
              <Button variant="outline" asChild>
                <Link to="/purchasing/reorder">Reorder list</Link>
              </Button>
            )}
            {can('read', 'Vendor') && (
              <Button asChild>
                <Link to="/purchasing/orders/new">
                  <Plus aria-hidden /> New order
                </Link>
              </Button>
            )}
          </>
        }
      />
      <div className="mb-4 grid max-w-xl gap-3 sm:grid-cols-2">
        <Select
          aria-label="Status"
          value={status}
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value);
          }}
        >
          <option value="">All statuses</option>
          {ORDER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s === 'PENDING_APPROVAL'
                ? 'Waiting for approval'
                : s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ')}
            </option>
          ))}
        </Select>
        {manager && (
          <VendorSelect
            labelText="Vendor"
            value={vendorId}
            includeAll="All vendors"
            onChange={(v) => {
              setPage(1);
              setVendorId(v);
            }}
          />
        )}
      </div>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data && list.data.items.length === 0 && (
        <Empty
          title="No orders yet"
          hint="Start from the reorder list: it suggests what to buy and makes one draft per vendor."
          action={
            can('create', 'PurchaseOrder') ? (
              <Button asChild>
                <Link to="/purchasing/reorder">Open the reorder list</Link>
              </Button>
            ) : undefined
          }
        />
      )}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Order</Th>
              <Th>Vendor</Th>
              <Th>Deliver to</Th>
              <Th>Expected</Th>
              <Th>Items</Th>
              {showTotals && <Th className="text-right">Total</Th>}
              <Th>Status</Th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((o) => (
              <tr key={o.id}>
                <Td>
                  <Link className={linkClass} to={`/purchasing/orders/${o.id}`}>
                    {o.displayNumber}
                  </Link>
                  {o.splitFlagged && <Badge tone="warn">Split order</Badge>}
                </Td>
                <Td>{o.vendor.name}</Td>
                <Td>{deliverTo(o)}</Td>
                <Td className="whitespace-nowrap">{date(o.expectedDate)}</Td>
                <Td>{o.lineCount}</Td>
                {showTotals && <Td className="text-right tabular-nums">{naira(o.total)}</Td>}
                <Td>
                  <Status value={o.status} />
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

// ------------------------------------------------------------------------------------------------ lines editor

export interface EditorLine {
  key: string;
  productId: string;
  name: string;
  packs: { id: string; name: string }[];
  packId: string;
  qty: string;
  price: string;
}

let keySeed = 0;
export const editorLineFrom = (item: PurchasableItem): EditorLine => ({
  key: `l${++keySeed}`,
  productId: item.productId,
  name: item.name,
  packs: item.packs,
  packId: item.packs[0]!.id,
  qty: '',
  price: '',
});
const editorLineOf = (l: OrderLine): EditorLine => ({
  key: `l${++keySeed}`,
  productId: l.product.id,
  name: l.product.name,
  packs: [{ id: l.pack.id, name: l.pack.name }],
  packId: l.pack.id,
  qty: l.qtyPacks,
  price: l.unitPrice ?? '',
});
export const linesBody = (ls: EditorLine[], withPrices: boolean) =>
  ls.map((l) => ({
    productId: l.productId,
    packId: l.packId,
    qtyPacks: l.qty,
    ...(withPrices && l.price ? { unitPrice: l.price } : {}),
  }));

/** The items on an order: pick, choose the pack, type the quantity (and, for managers, a price). */
export function LinesEditor({
  lines,
  onChange,
  showPrices,
}: {
  lines: EditorLine[];
  onChange: (l: EditorLine[]) => void;
  showPrices: boolean;
}) {
  const set = (key: string, patch: Partial<EditorLine>) =>
    onChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  return (
    <div className="grid gap-3">
      <Field label="Add an item" htmlFor="po-item">
        <PurchasableItemPicker
          onPick={(item) =>
            onChange(
              lines.some((l) => l.productId === item.productId && l.packId === item.packs[0]?.id)
                ? lines
                : [...lines, editorLineFrom(item)],
            )
          }
        />
      </Field>
      {lines.length === 0 ? (
        <Empty title="No items yet" hint="Search above and pick what you want to order." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Item</Th>
              <Th className="w-40">Pack</Th>
              <Th className="w-32">Packs</Th>
              {showPrices && <Th className="w-40">Price per pack (₦)</Th>}
              <Th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.key}>
                <Td>{l.name}</Td>
                <Td>
                  {l.packs.length > 1 ? (
                    <Select
                      aria-label={`Pack of ${l.name}`}
                      value={l.packId}
                      onChange={(e) => set(l.key, { packId: e.target.value })}
                    >
                      {l.packs.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    (l.packs[0]?.name ?? '')
                  )}
                </Td>
                <Td>
                  <Input
                    aria-label={`Packs of ${l.name}`}
                    inputMode="decimal"
                    value={l.qty}
                    onChange={(e) => set(l.key, { qty: e.target.value })}
                  />
                </Td>
                {showPrices && (
                  <Td>
                    <Input
                      aria-label={`Price of ${l.name}`}
                      inputMode="decimal"
                      placeholder="From vendor list"
                      value={l.price}
                      onChange={(e) => set(l.key, { price: e.target.value })}
                    />
                  </Td>
                )}
                <Td>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${l.name}`}
                    onClick={() => onChange(lines.filter((x) => x.key !== l.key))}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}

const linesProblem = (ls: EditorLine[], showPrices: boolean): string | null => {
  if (ls.length === 0) return 'Add at least one item.';
  if (ls.some((l) => !isAmount(l.qty, 3))) return 'Give every item a quantity above zero.';
  if (showPrices && ls.some((l) => l.price && !isAmount(l.price)))
    return 'A price must be a naira amount such as 1250 or 1250.50.';
  return null;
};

// ------------------------------------------------------------------------------------------------ new and edit

export function NewOrderPage() {
  const navigate = useNavigate();
  const manager = useIsManager();
  const [vendorId, setVendorId] = useState('');
  const [place, setPlace] = useState('');
  const [piggery, setPiggery] = useState(false);
  const [expected, setExpected] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<EditorLine[]>([]);
  const [shown, setShown] = useState(false);

  const body = {
    vendorId,
    ...(piggery ? { deliverToPiggery: true } : { deliveryLocationId: place || undefined }),
    expectedDate: expected || undefined,
    notes: notes.trim() || undefined,
    lines: linesBody(lines, manager),
  };
  const problem =
    (!vendorId && 'Choose a vendor.') ||
    (!piggery && !place && 'Choose where the goods should be delivered.') ||
    linesProblem(lines, manager) ||
    (!createPoSchema.safeParse(body).success ? 'Check the quantities and prices.' : null);
  const create = useAction<{ id: string }>(() => ({ path: '/purchase-orders', body }), {
    invalidate: ['/purchase-orders'],
    onSuccess: (o) => void navigate(`/purchasing/orders/${o.id}`),
  });

  return (
    <section className="mx-auto max-w-3xl">
      <PageHeader title="New order" back={{ to: '/purchasing/orders', label: 'Orders' }} />
      <div className="grid gap-4">
        <Field label="Vendor" htmlFor="po-vendor">
          <VendorSelect id="po-vendor" value={vendorId} onChange={setVendorId} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Deliver to" htmlFor="po-place">
            <LocationSelect
              id="po-place"
              label="Deliver to"
              value={place}
              disabled={piggery}
              onChange={setPlace}
            />
          </Field>
          <Field
            label="Expected on"
            htmlFor="po-expected"
            hint="Leave blank to use the vendor's lead time."
          >
            <Input
              id="po-expected"
              type="date"
              value={expected}
              onChange={(e) => setExpected(e.target.value)}
            />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={piggery} onChange={(e) => setPiggery(e.target.checked)} />
          Deliver straight to the piggery
        </label>
        <LinesEditor lines={lines} onChange={setLines} showPrices={manager} />
        <Field label="Notes for the order" htmlFor="po-notes">
          <Textarea id="po-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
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

export function EditOrderPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const manager = useIsManager();
  const po = useGet<Order>(`/purchase-orders/${id}`);
  const [lines, setLines] = useState<EditorLine[] | null>(null);
  const [expected, setExpected] = useState<string | null>(null);
  const [notes, setNotes] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const save = useAction(
    () => ({
      path: `/purchase-orders/${id}`,
      method: 'PATCH',
      body: {
        version: po.data!.version,
        expectedDate: (expected ?? po.data!.expectedDate) || null,
        notes: (notes ?? po.data!.notes ?? '').trim() || null,
        lines: linesBody(lines ?? po.data!.lines.map(editorLineOf), manager),
      },
    }),
    {
      invalidate: ['/purchase-orders'],
      onSuccess: () => void navigate(`/purchasing/orders/${id}`),
    },
  );
  if (po.isPending) return <Loading />;
  if (po.error || !po.data) return <ErrorNote error={po.error} />;
  const current = lines ?? po.data.lines.map(editorLineOf);
  const problem = linesProblem(current, manager);
  return (
    <section className="mx-auto max-w-3xl">
      <PageHeader
        title={`Change ${po.data.displayNumber}`}
        description="A draft can be changed freely. Once it is approved the items are locked."
        back={{ to: `/purchasing/orders/${id}`, label: po.data.displayNumber }}
      />
      <div className="grid gap-4">
        <LinesEditor lines={current} onChange={setLines} showPrices={manager} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Expected on" htmlFor="eo-expected">
            <Input
              id="eo-expected"
              type="date"
              value={expected ?? po.data.expectedDate ?? ''}
              onChange={(e) => setExpected(e.target.value)}
            />
          </Field>
        </div>
        <Field label="Notes for the order" htmlFor="eo-notes">
          <Textarea
            id="eo-notes"
            value={notes ?? po.data.notes ?? ''}
            onChange={(e) => setNotes(e.target.value)}
          />
        </Field>
        {shown && problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
        <ErrorNote error={save.error} />
        <div>
          <Button
            disabled={save.isPending}
            onClick={() => (problem ? setShown(true) : save.mutate())}
          >
            Save changes
          </Button>
        </div>
      </div>
    </section>
  );
}

/** After an order has gone out: change the items, say why. A new revision is made and it must be sent again. */
export function AmendOrderPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const manager = useIsManager();
  const po = useGet<Order>(`/purchase-orders/${id}`);
  const [lines, setLines] = useState<EditorLine[] | null>(null);
  const [reason, setReason] = useState('');
  const [shown, setShown] = useState(false);
  const save = useAction<Order>(
    () => ({
      path: `/purchase-orders/${id}/amend`,
      body: {
        version: po.data!.version,
        lines: linesBody(lines ?? po.data!.lines.map(editorLineOf), manager),
        reason: reason.trim(),
      },
    }),
    {
      invalidate: ['/purchase-orders', '/approvals'],
      onSuccess: () => void navigate(`/purchasing/orders/${id}`),
    },
  );
  if (po.isPending) return <Loading />;
  if (po.error || !po.data) return <ErrorNote error={po.error} />;
  const current = lines ?? po.data.lines.map(editorLineOf);
  const problem =
    linesProblem(current, manager) ||
    (reason.trim().length < 3 && 'Say why the order is changing.') ||
    (!amendPoSchema.safeParse({
      version: po.data.version,
      lines: linesBody(current, manager),
      reason,
    }).success
      ? 'Check the quantities and prices.'
      : null);
  return (
    <section className="mx-auto max-w-3xl">
      <PageHeader
        title={`Change ${po.data.displayNumber}`}
        description="This makes a new revision. The vendor gets a revised order, and you will need to send it."
        back={{ to: `/purchasing/orders/${id}`, label: po.data.displayNumber }}
      />
      <div className="grid gap-4">
        <LinesEditor lines={current} onChange={setLines} showPrices={manager} />
        <Field label="Why is it changing? (required)" htmlFor="am-reason">
          <Textarea id="am-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {shown && problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
        <ErrorNote error={save.error} />
        <div>
          <Button
            disabled={save.isPending}
            onClick={() => (problem ? setShown(true) : save.mutate())}
          >
            Save the new revision
          </Button>
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ one order

type Dialog = null | 'approve' | 'cancel' | 'confirm' | 'close';

interface Revision {
  id: string;
  revision: number;
  changedAt: string;
  reason: string;
}
interface MessageRow {
  id: string;
  channel: string;
  toAddress: string;
  subject: string | null;
  status: string;
  lastError: string | null;
  createdAt: string;
}

export function OrderDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { me, can } = useAuth();
  const manager = useIsManager();
  const po = useGet<Order>(`/purchase-orders/${id}`);
  const revisions = useGet<{ items: Revision[] }>(`/purchase-orders/${id}/revisions`, undefined, {
    enabled: manager,
  });
  const messages = useGet<{ items: MessageRow[] }>(`/purchase-orders/${id}/messages`, undefined, {
    enabled: manager,
  });
  const [dialog, setDialog] = useState<Dialog>(null);
  const [reason, setReason] = useState('');
  const [promised, setPromised] = useState('');
  const [prices, setPrices] = useState<Record<number, string>>({});
  const [toldVendor, setToldVendor] = useState(false);
  const key = useRef(0);
  const done = () => {
    setDialog(null);
    setReason('');
    key.current++;
  };
  const inv = {
    invalidate: ['/purchase-orders', '/approvals', '/goods-receipts'],
    onSuccess: done,
  };

  const submit = useAction(() => ({ path: `/purchase-orders/${id}/submit` }), inv);
  const approve = useAction(() => ({ path: `/purchase-orders/${id}/approve` }), inv);
  const fill = useAction(() => ({ path: `/purchase-orders/${id}/fill-prices` }), inv);
  const setPrice = useAction(
    () => ({
      path: `/purchase-orders/${id}/prices`,
      body: {
        prices: Object.entries(prices)
          .filter(([, v]) => v)
          .map(([lineNo, unitPrice]) => ({ lineNo: Number(lineNo), unitPrice })),
      },
    }),
    { ...inv, onSuccess: () => setPrices({}) },
  );
  const cancel = useAction<{ vendorShouldBeTold?: boolean }>(
    () => ({ path: `/purchase-orders/${id}/cancel`, body: { reason: reason.trim() } }),
    {
      invalidate: inv.invalidate,
      onSuccess: (r) => {
        setToldVendor(Boolean(r?.vendorShouldBeTold));
        done();
      },
    },
  );
  const confirm = useAction(
    () => ({
      path: `/purchase-orders/${id}/confirm`,
      body: promised ? { promisedDate: promised } : {},
    }),
    inv,
  );
  const close = useAction(
    () => ({
      path: `/purchase-orders/${id}/close`,
      body: reason.trim() ? { reason: reason.trim() } : {},
    }),
    inv,
  );

  if (po.isPending) return <Loading />;
  if (po.error || !po.data) return <ErrorNote error={po.error} />;
  const o = po.data;
  const showPrices = o.total !== undefined;
  const mine = me?.id === o.createdById;
  // Above the Operations Manager's limit only an Admin may approve or send (docs/11 D21).
  const overLimit = manager && me?.role === Role.OPS_MANAGER && o.needsAdmin === true;
  const out = ['SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED'].includes(o.status);
  const unpriced = o.lines.filter(
    (l) => showPrices && (l.unitPrice === null || l.unitPrice === undefined),
  );

  return (
    <section>
      <PageHeader
        title={o.displayNumber}
        description={`${o.vendor.name} · deliver to ${deliverTo(o)}`}
        back={{ to: '/purchasing/orders', label: 'Orders' }}
        actions={
          <>
            {o.splitFlagged && <Badge tone="warn">Split order: flagged to Admin</Badge>}
            <Status value={o.status} />
          </>
        }
      />
      <dl className="mb-4 grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
        <Meta k="Ordered" v={date(o.orderDate)} />
        <Meta k="Expected" v={date(o.expectedDate)} />
        {o.promisedDate && <Meta k="Vendor promised" v={date(o.promisedDate)} />}
        {o.sentAt && <Meta k="Sent" v={dateTime(o.sentAt)} />}
        {o.cancelReason && <Meta k="Cancelled because" v={o.cancelReason} />}
        {o.notes && <Meta k="Notes" v={o.notes} />}
      </dl>

      <Table>
        <thead>
          <tr>
            <Th>Item</Th>
            <Th>Pack</Th>
            <Th className="text-right">Ordered</Th>
            <Th className="text-right">Received</Th>
            {showPrices && <Th className="text-right">Price per pack</Th>}
            {showPrices && <Th className="text-right">Total</Th>}
          </tr>
        </thead>
        <tbody>
          {o.lines.map((l) => (
            <tr key={l.id}>
              <Td>{l.product.name}</Td>
              <Td>{l.pack.name}</Td>
              <Td className="text-right tabular-nums">{qty(l.qtyPacks)}</Td>
              <Td className="text-right tabular-nums">{qty(l.qtyReceivedPacks)}</Td>
              {showPrices && (
                <Td className="text-right tabular-nums">
                  {l.unitPrice !== null && l.unitPrice !== undefined ? (
                    naira(l.unitPrice)
                  ) : o.status === 'DRAFT' ? (
                    <Input
                      aria-label={`Price for ${l.product.name}`}
                      className="ml-auto w-32 text-right"
                      inputMode="decimal"
                      placeholder="₦ per pack"
                      value={prices[l.lineNo] ?? ''}
                      onChange={(e) => setPrices({ ...prices, [l.lineNo]: e.target.value })}
                    />
                  ) : (
                    'Not priced'
                  )}
                </Td>
              )}
              {showPrices && <Td className="text-right tabular-nums">{naira(l.lineTotal)}</Td>}
            </tr>
          ))}
        </tbody>
        {showPrices && (
          <tfoot>
            <tr>
              <Td colSpan={5} className="text-right font-medium">
                Total
              </Td>
              <Td className="text-right font-semibold tabular-nums">{naira(o.total)}</Td>
            </tr>
          </tfoot>
        )}
      </Table>

      {overLimit && ['DRAFT', 'PENDING_APPROVAL', 'APPROVED'].includes(o.status) && (
        <p className="mt-3 rounded-md bg-amber-500/10 px-3 py-2 text-sm">
          This order is above the Operations Manager&apos;s limit, so an Admin has to approve and
          send it.
        </p>
      )}
      {o.status === 'PENDING_APPROVAL' && (
        <p className="mt-3 rounded-md bg-muted px-3 py-2 text-sm">
          Waiting for approval. Approving does not send the order to the vendor: that is a separate
          step.
        </p>
      )}
      {toldVendor && (
        <p className="mt-3 rounded-md bg-amber-500/10 px-3 py-2 text-sm">
          The vendor had already been sent this order.{' '}
          <Link className={linkClass} to={`/purchasing/orders/${id}/send?mode=cancel`}>
            Tell them it is cancelled
          </Link>
        </p>
      )}

      <div className="mt-5 flex flex-wrap gap-2">
        {o.status === 'DRAFT' && (mine || manager) && (
          <Button variant="outline" asChild>
            <Link to={`/purchasing/orders/${id}/edit`}>Change items</Link>
          </Button>
        )}
        {o.status === 'DRAFT' && manager && unpriced.length > 0 && (
          <>
            <Button variant="outline" disabled={fill.isPending} onClick={() => fill.mutate()}>
              Fill prices from the vendor list
            </Button>
            <Button
              variant="outline"
              disabled={setPrice.isPending || !Object.values(prices).some((v) => isAmount(v))}
              onClick={() => setPrice.mutate()}
            >
              Save the prices I typed
            </Button>
          </>
        )}
        {o.status === 'DRAFT' && !manager && mine && (
          <Button disabled={submit.isPending} onClick={() => submit.mutate()}>
            Send for approval
          </Button>
        )}
        {o.status === 'DRAFT' && manager && overLimit && (
          <Button disabled={submit.isPending} onClick={() => submit.mutate()}>
            Send for Admin approval
          </Button>
        )}
        {manager && ['DRAFT', 'PENDING_APPROVAL'].includes(o.status) && !overLimit && (
          <Button onClick={() => setDialog('approve')}>Approve</Button>
        )}
        {manager && ['DRAFT', 'PENDING_APPROVAL', 'APPROVED'].includes(o.status) && (
          <SendButton
            label="Send to the vendor"
            ready={o.status === 'APPROVED' && !overLimit}
            notReady={overLimit ? 'an Admin has to send it' : 'approve first'}
            onClick={() => void navigate(`/purchasing/orders/${id}/send`)}
          />
        )}
        {manager && o.sentAt && out && (
          <SendButton label="Send to the vendor" ready sentAt={o.sentAt} />
        )}
        {manager && out && (
          <Button variant="outline" asChild>
            <Link to={`/purchasing/orders/${id}/send`}>Send again</Link>
          </Button>
        )}
        {manager && o.status === 'SENT' && (
          <Button variant="outline" onClick={() => setDialog('confirm')}>
            Vendor confirmed
          </Button>
        )}
        {manager && out && (
          <Button variant="outline" asChild>
            <Link to={`/purchasing/orders/${id}/amend`}>Change the order</Link>
          </Button>
        )}
        {out && can('create', 'GoodsReceipt') && (
          <Button asChild>
            <Link to={`/purchasing/receiving/new?poId=${id}`}>Receive goods</Link>
          </Button>
        )}
        {manager && ['PARTIALLY_RECEIVED', 'RECEIVED'].includes(o.status) && (
          <Button variant="outline" onClick={() => setDialog('close')}>
            {o.status === 'RECEIVED' ? 'Close the order' : 'Close what is still owed'}
          </Button>
        )}
        {manager && o.status === 'CANCELLED' && o.sentAt && (
          <Button variant="outline" asChild>
            <Link to={`/purchasing/orders/${id}/send?mode=cancel`}>Tell the vendor</Link>
          </Button>
        )}
        {['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'CONFIRMED'].includes(o.status) &&
          (manager || (mine && o.status === 'DRAFT')) && (
            <Button variant="outline" onClick={() => setDialog('cancel')}>
              Cancel the order
            </Button>
          )}
      </div>
      <div className="mt-3 grid gap-2">
        <ErrorNote error={submit.error ?? fill.error ?? setPrice.error} />
      </div>

      {manager && (
        <>
          <h2 className="mb-2 mt-8 text-lg font-semibold">Messages to the vendor</h2>
          {messages.data && messages.data.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nothing has been sent for this order yet.
            </p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>How</Th>
                  <Th>To</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {messages.data?.items.map((m) => (
                  <tr key={m.id}>
                    <Td className="whitespace-nowrap">{dateTime(m.createdAt)}</Td>
                    <Td>{m.channel === 'SMS' ? 'SMS' : 'Email'}</Td>
                    <Td>{m.toAddress}</Td>
                    <Td>
                      <Status value={m.status} />
                      {m.lastError && (
                        <div className="text-xs text-muted-foreground">{m.lastError}</div>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          {revisions.data && revisions.data.items.length > 0 && (
            <>
              <h2 className="mb-2 mt-8 text-lg font-semibold">Changes since it was sent</h2>
              <ul className="grid gap-1 text-sm">
                {revisions.data.items.map((r) => (
                  <li key={r.id}>
                    Revision {r.revision + 1}, {dateTime(r.changedAt)}: {r.reason}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}

      <ConfirmDialog
        open={dialog === 'approve'}
        title={`Approve ${o.displayNumber}?`}
        body={`${o.vendor.name}${showPrices ? `, ${naira(o.total)}` : ''}. Approving locks the items. It does not send the order.`}
        confirmLabel="Approve"
        busy={approve.isPending}
        onCancel={done}
        onConfirm={() => approve.mutate()}
      >
        <ErrorNote error={approve.error} />
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'cancel'}
        title={`Cancel ${o.displayNumber}?`}
        body="The order stops here. If it was already sent you will be offered a notice to the vendor."
        confirmLabel="Cancel the order"
        destructive
        busy={cancel.isPending}
        onCancel={done}
        onConfirm={() => reason.trim() && cancel.mutate()}
      >
        <Field label="Reason (required)" htmlFor="po-cancel-reason">
          <Textarea
            id="po-cancel-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <ErrorNote error={cancel.error} />
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'confirm'}
        title="Vendor confirmed"
        body="Record that the vendor has confirmed the order, and the date they promised."
        confirmLabel="Save"
        busy={confirm.isPending}
        onCancel={done}
        onConfirm={() => confirm.mutate()}
      >
        <Field label="Promised delivery date" htmlFor="po-promised">
          <Input
            id="po-promised"
            type="date"
            value={promised}
            onChange={(e) => setPromised(e.target.value)}
          />
        </Field>
        <ErrorNote error={confirm.error} />
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'close'}
        title={
          o.status === 'RECEIVED'
            ? `Close ${o.displayNumber}?`
            : `Close what is still owed on ${o.displayNumber}?`
        }
        body={
          o.status === 'RECEIVED'
            ? 'Everything arrived. Closing finishes the order.'
            : 'The rest of the order will not arrive. It is closed short and no more can be received.'
        }
        confirmLabel="Close"
        busy={close.isPending}
        onCancel={done}
        onConfirm={() => close.mutate()}
      >
        {o.status !== 'RECEIVED' && (
          <Field label="Reason (required)" htmlFor="po-close-reason">
            <Textarea
              id="po-close-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
        )}
        <ErrorNote error={close.error} />
      </ConfirmDialog>
    </section>
  );
}

const Meta = ({ k, v }: { k: string; v: string }) => (
  <div>
    <dt className="inline text-muted-foreground">{k}: </dt>
    <dd className="inline whitespace-pre-line">{v}</dd>
  </div>
);
