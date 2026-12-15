import { useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Camera, Trash2 } from 'lucide-react';
import { GRN_CONDITIONS, dec, toMoneyString } from '@gdas/shared';
import {
  ConfirmDialog,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
} from '@/components/common/common';
import { DocumentButton } from '@/features/common/DocumentButton';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select, Table, Td, Textarea, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { LocationSelect } from '@/features/inventory/shared';
import { useAuth } from '@/lib/auth';
import { date, dateTime, label, naira, newIdempotencyKey, qty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { useUploader } from '@/lib/upload';
import {
  isAmount,
  linkClass,
  type Named,
  PurchasableItemPicker,
  type PurchasableItem,
  Status,
  useIsManager,
  usePaysVendors,
  VendorSelect,
} from './shared';
import { useUrlState } from '@/lib/url-state';

interface OpenOrder {
  id: string;
  number: string;
  revision: number;
  status: string;
  vendor: Named;
  deliveryLocation: Named | null;
  deliverToPiggery: boolean;
  expectedDate: string | null;
  promisedDate: string | null;
  lines: {
    id: string;
    lineNo: number;
    product: { id: string; name: string; tracksBatch: boolean; tracksExpiry: boolean };
    pack: { id: string; name: string; unitsPerPack: string };
    qtyPacks: string;
    remainingPacks: string;
  }[];
}
interface GrnRow {
  id: string;
  /** Given when the goods are added to stock, so a draft has none yet. */
  number: string | null;
  status: string;
  vendor: Named | null;
  location: Named | null;
  toPiggery: boolean;
  po: { id: string; number: string } | null;
  receivedAt: string | null;
  lineCount: number;
  costConfirmed: boolean;
}
interface GrnLine {
  id: string;
  lineNo: number;
  product: { id: string; name: string };
  pack: { id: string; name: string; unitsPerPack?: string };
  qtyPacks: string;
  batchNo: string | null;
  expiryDate: string | null;
  condition: string;
  note: string | null;
  unitCostPerBase?: string | null;
}
interface Grn extends Omit<GrnRow, 'lineCount'> {
  po: { id: string; number: string; revision: number; status: string } | null;
  vendorInvoiceNo: string | null;
  deliveryNoteNo: string | null;
  notes: string | null;
  overReceiptReason: string | null;
  businessDate: string | null;
  version: number;
  lines: GrnLine[];
}

const placeOf = (o: {
  deliverToPiggery?: boolean;
  toPiggery?: boolean;
  deliveryLocation?: Named | null;
  location?: Named | null;
}) =>
  o.deliverToPiggery || o.toPiggery
    ? 'The piggery'
    : (o.deliveryLocation?.name ?? o.location?.name ?? '—');

// ------------------------------------------------------------------------------------------------ overview

export function ReceivingPage() {
  const { can } = useAuth();
  const manager = useIsManager();
  const [page, setPage] = useUrlState('page', 1);
  const open = useGet<{ items: OpenOrder[] }>('/goods-receipts/open-orders');
  const recent = useGet<Page<GrnRow>>('/goods-receipts', { page, pageSize: 15 });
  return (
    <section>
      <PageHeader
        title="Receiving"
        description="Goods that are on their way, and what has been received."
        actions={
          manager &&
          can('create', 'GoodsReceipt') && (
            <Button variant="outline" asChild>
              <Link to="/purchasing/receiving/new">Receive without an order</Link>
            </Button>
          )
        }
      />
      <h2 className="mb-2 text-lg font-semibold">Expected deliveries</h2>
      {open.isPending && <Loading />}
      <ErrorNote error={open.error} />
      {open.data && open.data.items.length === 0 && (
        <Empty
          title="Nothing is on its way"
          hint="Orders that have been sent to a vendor appear here until they arrive."
        />
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {open.data?.items.map((o) => (
          <div key={o.id} className="rounded-lg border p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-medium">
                  {o.number}
                  {o.revision > 0 ? `/R${o.revision}` : ''} · {o.vendor.name}
                </p>
                <p className="text-sm text-muted-foreground">
                  To {placeOf(o)} · expected {date(o.promisedDate ?? o.expectedDate)}
                </p>
              </div>
              <Status value={o.status} />
            </div>
            <ul className="mt-2 grid gap-0.5 text-sm">
              {o.lines.map((l) => (
                <li key={l.id}>
                  {l.product.name}: {qty(l.remainingPacks)} of {qty(l.qtyPacks)} {l.pack.name} still
                  to come
                </li>
              ))}
            </ul>
            {can('create', 'GoodsReceipt') && (
              <Button className="mt-3" asChild>
                <Link to={`/purchasing/receiving/new?poId=${o.id}`}>Receive</Link>
              </Button>
            )}
          </div>
        ))}
      </div>

      <h2 className="mb-2 mt-8 text-lg font-semibold">Recent receipts</h2>
      {recent.data && recent.data.items.length === 0 && (
        <p className="text-sm text-muted-foreground">Nothing received yet.</p>
      )}
      {recent.data && recent.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Receipt</Th>
              <Th>Order</Th>
              <Th>Vendor</Th>
              <Th>Place</Th>
              <Th>Received</Th>
              <Th>Status</Th>
            </tr>
          </thead>
          <tbody>
            {recent.data.items.map((g) => (
              <tr key={g.id}>
                <Td>
                  <Link className={linkClass} to={`/purchasing/receiving/${g.id}`}>
                    {g.number ?? 'Draft receipt'}
                  </Link>
                </Td>
                <Td>{g.po?.number ?? 'No order'}</Td>
                <Td>{g.vendor?.name ?? '—'}</Td>
                <Td>{placeOf(g)}</Td>
                <Td className="whitespace-nowrap">{dateTime(g.receivedAt)}</Td>
                <Td>
                  <Status value={g.status} />
                  {g.status === 'POSTED' && manager && !g.costConfirmed && (
                    <Badge tone="warn">Cost not confirmed</Badge>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {recent.data && (
        <Pagination page={page} pageSize={15} total={recent.data.total} onPage={setPage} />
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ receive

interface RLine {
  key: string;
  poLineId?: string;
  productId?: string;
  packId?: string;
  name: string;
  packName: string;
  packs?: { id: string; name: string }[];
  remaining?: string;
  qty: string;
  price: string;
  batchNo: string;
  expiry: string;
  condition: string;
  note: string;
  photos: string[];
  tracksBatch: boolean;
  tracksExpiry: boolean;
}

let seed = 0;
const fromOrderLine = (l: OpenOrder['lines'][number]): RLine => ({
  key: `r${++seed}`,
  poLineId: l.id,
  name: l.product.name,
  packName: l.pack.name,
  remaining: l.remainingPacks,
  qty: l.remainingPacks,
  price: '',
  batchNo: '',
  expiry: '',
  condition: 'OK',
  note: '',
  photos: [],
  tracksBatch: l.product.tracksBatch,
  tracksExpiry: l.product.tracksExpiry,
});
const fromItem = (i: PurchasableItem): RLine => ({
  key: `r${++seed}`,
  productId: i.productId,
  packId: i.packs[0]!.id,
  name: i.name,
  packName: i.packs[0]!.name,
  packs: i.packs,
  qty: '',
  price: '',
  batchNo: '',
  expiry: '',
  condition: 'OK',
  note: '',
  photos: [],
  tracksBatch: i.tracksBatch,
  tracksExpiry: i.tracksExpiry,
});

function PhotoButton({ count, onAdd }: { count: number; onAdd: (id: string) => void }) {
  const { upload, busy, error } = useUploader('grn-photo');
  const input = useRef<HTMLInputElement>(null);
  return (
    <div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        aria-label="Add a photo"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          const up = await upload(f);
          if (up) onAdd(up.id);
          e.target.value = '';
        }}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={busy || count >= 6}
        onClick={() => input.current?.click()}
      >
        <Camera aria-hidden />{' '}
        {busy ? 'Uploading…' : count > 0 ? `Photos (${count})` : 'Add a photo'}
      </Button>
      {error && (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

const lineProblem = (l: RLine, withPrice: boolean): string | null => {
  const q = l.qty.trim();
  if (!/^\d{1,15}(\.\d{1,3})?$/.test(q)) return `Enter how many ${l.name} arrived (0 if none).`;
  if (Number(q) === 0 && (l.condition === 'OK' || !l.note.trim()))
    return `${l.name}: for nothing arrived, choose a condition and say what happened.`;
  if (Number(q) > 0 && l.tracksExpiry && !l.expiry) return `${l.name} needs an expiry date.`;
  if (Number(q) > 0 && l.tracksBatch && !l.batchNo.trim()) return `${l.name} needs a batch number.`;
  if (withPrice && !isAmount(l.price)) return `${l.name} needs the price per pack.`;
  return null;
};

/** Receiving against an order (everyone who works at the place), or without one (Admin and Operations Manager only). */
export function ReceiveGoodsPage() {
  const [params] = useSearchParams();
  const poId = params.get('poId') ?? '';
  const navigate = useNavigate();
  const manager = useIsManager();
  const open = useGet<{ items: OpenOrder[] }>('/goods-receipts/open-orders', undefined, {
    enabled: !!poId,
  });
  const order = open.data?.items.find((o) => o.id === poId) ?? null;

  const [lines, setLines] = useState<RLine[] | null>(null);
  const [vendorId, setVendorId] = useState('');
  const [place, setPlace] = useState('');
  const [piggery, setPiggery] = useState(false);
  const [deliveryNote, setDeliveryNote] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [notes, setNotes] = useState('');
  const [overReason, setOverReason] = useState('');
  const [shown, setShown] = useState(false);
  const key = useRef(newIdempotencyKey());

  const rows = lines ?? (order ? order.lines.map(fromOrderLine) : []);
  const set = (k: string, patch: Partial<RLine>) =>
    setLines(rows.map((l) => (l.key === k ? { ...l, ...patch } : l)));
  const over = rows.filter((l) => l.remaining !== undefined && Number(l.qty) > Number(l.remaining));

  const body = {
    ...(poId
      ? { poId }
      : { vendorId, toPiggery: piggery, ...(piggery ? {} : { locationId: place }) }),
    ...(deliveryNote.trim() ? { deliveryNoteNo: deliveryNote.trim() } : {}),
    ...(invoiceNo.trim() ? { vendorInvoiceNo: invoiceNo.trim() } : {}),
    ...(notes.trim() ? { notes: notes.trim() } : {}),
    ...(over.length > 0 && overReason.trim() ? { overReceiptReason: overReason.trim() } : {}),
    lines: rows.map((l) => ({
      ...(l.poLineId ? { poLineId: l.poLineId } : { productId: l.productId, packId: l.packId }),
      qtyPacks: l.qty,
      ...(l.poLineId ? {} : { pricePerPack: l.price }),
      ...(l.batchNo.trim() ? { batchNo: l.batchNo.trim() } : {}),
      ...(l.expiry ? { expiryDate: l.expiry } : {}),
      condition: l.condition,
      ...(l.note.trim() ? { note: l.note.trim() } : {}),
      photoFileIds: l.photos,
    })),
  };
  const problem =
    (!poId && !vendorId && 'Choose the vendor.') ||
    (!poId && !piggery && !place && 'Choose where the goods arrived.') ||
    (rows.length === 0 && 'Add at least one item.') ||
    rows.map((l) => lineProblem(l, !poId)).find(Boolean) ||
    (over.length > 0 &&
      !manager &&
      'More arrived than was ordered. An Admin or Operations Manager has to receive this.') ||
    (over.length > 0 &&
      !overReason.trim() &&
      'You are receiving more than was ordered. Say why.') ||
    null;

  const create = useAction<{ id: string }>(() => ({ path: '/goods-receipts', body }), {
    invalidate: ['/goods-receipts'],
  });
  const post = useAction<{ id: string }, string>(
    (id) => ({ path: `/goods-receipts/${id}/post`, idempotencyKey: key.current }),
    { invalidate: ['/goods-receipts', '/purchase-orders', '/stock', '/inventory'] },
  );
  const go = async (andPost: boolean) => {
    if (problem) return setShown(true);
    const g = await create.mutateAsync();
    if (andPost) await post.mutateAsync(g.id);
    void navigate(`/purchasing/receiving/${g.id}`);
  };
  const busy = create.isPending || post.isPending;

  if (poId && open.isPending) return <Loading />;
  if (poId && !order)
    return (
      <section className="mx-auto max-w-3xl">
        <PageHeader
          title="Receive goods"
          back={{ to: '/purchasing/receiving', label: 'Receiving' }}
        />
        <Empty
          title="That order is not waiting for delivery"
          hint="It may have been received already, or not sent yet."
        />
      </section>
    );

  return (
    <section className="mx-auto max-w-4xl">
      <PageHeader
        title={order ? `Receive ${order.number}` : 'Receive without an order'}
        description={
          order
            ? `${order.vendor.name}, delivering to ${placeOf(order)}. Count what arrived; prices come from the order.`
            : 'For goods bought without an order. Name the vendor and the price you paid per pack.'
        }
        back={{ to: '/purchasing/receiving', label: 'Receiving' }}
      />
      <div className="grid gap-4">
        {!order && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Vendor" htmlFor="rg-vendor">
                <VendorSelect id="rg-vendor" value={vendorId} onChange={setVendorId} />
              </Field>
              <Field label="Arrived at" htmlFor="rg-place">
                <LocationSelect
                  id="rg-place"
                  label="Arrived at"
                  value={place}
                  disabled={piggery}
                  onChange={setPlace}
                />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={piggery}
                onChange={(e) => setPiggery(e.target.checked)}
              />
              It went straight to the piggery
            </label>
            <Field label="Add an item" htmlFor="rg-item">
              <PurchasableItemPicker onPick={(i) => setLines([...rows, fromItem(i)])} />
            </Field>
          </>
        )}

        {rows.length === 0 ? (
          <Empty title="No items yet" hint="Search above and pick what arrived." />
        ) : (
          <div className="grid gap-3">
            {rows.map((l) => (
              <div key={l.key} className="grid gap-3 rounded-lg border p-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">{l.name}</p>
                    <p className="text-sm text-muted-foreground">
                      {l.remaining !== undefined
                        ? `${qty(l.remaining)} ${l.packName} still to come`
                        : l.packName}
                    </p>
                  </div>
                  {!poId && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${l.name}`}
                      onClick={() => setLines(rows.filter((x) => x.key !== l.key))}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  )}
                </div>
                <div className="grid gap-3 sm:grid-cols-4">
                  <Field label={`Packs received`} htmlFor={`rg-q-${l.key}`}>
                    <Input
                      id={`rg-q-${l.key}`}
                      aria-label={`Packs of ${l.name} received`}
                      inputMode="decimal"
                      value={l.qty}
                      onChange={(e) => set(l.key, { qty: e.target.value })}
                    />
                  </Field>
                  {!poId && (
                    <Field label="Price per pack (₦)" htmlFor={`rg-p-${l.key}`}>
                      <Input
                        id={`rg-p-${l.key}`}
                        aria-label={`Price of ${l.name}`}
                        inputMode="decimal"
                        value={l.price}
                        onChange={(e) => set(l.key, { price: e.target.value })}
                      />
                    </Field>
                  )}
                  {(l.tracksBatch || l.tracksExpiry) && (
                    <>
                      <Field label="Batch number" htmlFor={`rg-b-${l.key}`}>
                        <Input
                          id={`rg-b-${l.key}`}
                          aria-label={`Batch of ${l.name}`}
                          value={l.batchNo}
                          onChange={(e) => set(l.key, { batchNo: e.target.value })}
                        />
                      </Field>
                      <Field label="Expiry date" htmlFor={`rg-e-${l.key}`}>
                        <Input
                          id={`rg-e-${l.key}`}
                          aria-label={`Expiry of ${l.name}`}
                          type="date"
                          value={l.expiry}
                          onChange={(e) => set(l.key, { expiry: e.target.value })}
                        />
                      </Field>
                    </>
                  )}
                  <Field label="Condition" htmlFor={`rg-c-${l.key}`}>
                    <Select
                      id={`rg-c-${l.key}`}
                      aria-label={`Condition of ${l.name}`}
                      value={l.condition}
                      onChange={(e) => set(l.key, { condition: e.target.value })}
                    >
                      {GRN_CONDITIONS.map((c) => (
                        <option key={c} value={c}>
                          {c === 'OK' ? 'Good' : label(c)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
                  <Field label="Note (what was wrong, if anything)" htmlFor={`rg-n-${l.key}`}>
                    <Input
                      id={`rg-n-${l.key}`}
                      aria-label={`Note on ${l.name}`}
                      value={l.note}
                      onChange={(e) => set(l.key, { note: e.target.value })}
                    />
                  </Field>
                  <PhotoButton
                    count={l.photos.length}
                    onAdd={(id) => set(l.key, { photos: [...l.photos, id] })}
                  />
                </div>
              </div>
            ))}
          </div>
        )}

        {over.length > 0 && (
          <div className="rounded-xl bg-warn-bg text-warn-fg px-3 py-2 text-sm">
            <p>More arrived than was ordered for {over.map((l) => l.name).join(', ')}.</p>
            {manager ? (
              <Field label="Why are you receiving more? (required)" htmlFor="rg-over">
                <Input
                  id="rg-over"
                  value={overReason}
                  onChange={(e) => setOverReason(e.target.value)}
                />
              </Field>
            ) : (
              <p className="mt-1">An Admin or Operations Manager has to receive this.</p>
            )}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Delivery note number" htmlFor="rg-dn">
            <Input
              id="rg-dn"
              value={deliveryNote}
              onChange={(e) => setDeliveryNote(e.target.value)}
            />
          </Field>
          <Field label="Vendor invoice number" htmlFor="rg-inv">
            <Input id="rg-inv" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} />
          </Field>
        </div>
        <Field label="Notes" htmlFor="rg-notes">
          <Textarea id="rg-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>

        {shown && problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
        <ErrorNote error={create.error ?? post.error} />
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy} onClick={() => void go(true)}>
            Receive and add to stock
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => void go(false)}>
            Save as draft
          </Button>
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ one receipt

export function GrnDetailPage() {
  const { id = '' } = useParams();
  const manager = useIsManager();
  const payer = usePaysVendors();
  const g = useGet<Grn>(`/goods-receipts/${id}`);
  const [dialog, setDialog] = useState<null | 'cancel' | 'cost'>(null);
  const [reason, setReason] = useState('');
  const [costs, setCosts] = useState<Record<string, string>>({});
  const key = useRef(newIdempotencyKey());
  const done = () => {
    setDialog(null);
    setReason('');
  };
  const inv = {
    invalidate: ['/goods-receipts', '/purchase-orders', '/stock', '/inventory'],
    onSuccess: done,
  };
  const post = useAction(
    () => ({ path: `/goods-receipts/${id}/post`, idempotencyKey: key.current }),
    inv,
  );
  const cancel = useAction(() => ({ path: `/goods-receipts/${id}/cancel` }), inv);
  const confirmCost = useAction(
    () => ({
      path: `/goods-receipts/${id}/confirm-cost`,
      body: {
        reason: reason.trim(),
        lines: (g.data?.lines ?? [])
          .filter((l) => costs[l.id])
          .map((l) => ({ lineId: l.id, pricePerPack: costs[l.id] })),
      },
    }),
    inv,
  );

  if (g.isPending) return <Loading />;
  if (g.error || !g.data) return <ErrorNote error={g.error} />;
  const r = g.data;
  const name = r.number ?? 'this draft receipt';
  const showCost = r.lines.some((l) => l.unitCostPerBase !== undefined);
  const perPack = (l: GrnLine) =>
    l.unitCostPerBase && l.pack.unitsPerPack
      ? toMoneyString(dec(l.unitCostPerBase).times(l.pack.unitsPerPack))
      : '';

  return (
    <section>
      <PageHeader
        title={r.number ?? 'Draft receipt'}
        description={`${r.vendor?.name ?? 'No vendor'} · received at ${placeOf(r)}`}
        back={{ to: '/purchasing/receiving', label: 'Receiving' }}
        actions={
          <>
            <Status value={r.status} />
            {r.status === 'POSTED' && (
              <DocumentButton kind="GOODS_RECEIVED" entityId={id}>
                Receipt PDF
              </DocumentButton>
            )}
          </>
        }
      />
      <dl className="mb-4 grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
        {r.po && (
          <div>
            <dt className="inline text-muted-foreground">Order: </dt>
            <dd className="inline">
              {manager ? (
                <Link className={linkClass} to={`/purchasing/orders/${r.po.id}`}>
                  {r.po.number}
                </Link>
              ) : (
                r.po.number
              )}
            </dd>
          </div>
        )}
        {r.businessDate && (
          <div>
            <dt className="inline text-muted-foreground">Received on: </dt>
            <dd className="inline">{date(r.businessDate)}</dd>
          </div>
        )}
        {r.deliveryNoteNo && (
          <div>
            <dt className="inline text-muted-foreground">Delivery note: </dt>
            <dd className="inline">{r.deliveryNoteNo}</dd>
          </div>
        )}
        {r.vendorInvoiceNo && (
          <div>
            <dt className="inline text-muted-foreground">Vendor invoice: </dt>
            <dd className="inline">{r.vendorInvoiceNo}</dd>
          </div>
        )}
        {r.overReceiptReason && (
          <div className="sm:col-span-2">
            <dt className="inline text-muted-foreground">More than ordered because: </dt>
            <dd className="inline">{r.overReceiptReason}</dd>
          </div>
        )}
        {r.notes && (
          <div className="sm:col-span-2">
            <dt className="inline text-muted-foreground">Notes: </dt>
            <dd className="inline whitespace-pre-line">{r.notes}</dd>
          </div>
        )}
      </dl>
      <Table>
        <thead>
          <tr>
            <Th>Item</Th>
            <Th className="text-right">Packs</Th>
            <Th>Batch</Th>
            <Th>Expires</Th>
            <Th>Condition</Th>
            {showCost && <Th className="text-right">Cost per pack</Th>}
          </tr>
        </thead>
        <tbody>
          {r.lines.map((l) => (
            <tr key={l.id}>
              <Td>
                {l.product.name}
                {l.note && <div className="text-xs text-muted-foreground">{l.note}</div>}
              </Td>
              <Td className="text-right tabular-nums">
                {qty(l.qtyPacks)} {l.pack.name}
              </Td>
              <Td>{l.batchNo ?? '—'}</Td>
              <Td>{l.expiryDate ? date(l.expiryDate) : '—'}</Td>
              <Td>{l.condition === 'OK' ? 'Good' : label(l.condition)}</Td>
              {showCost && (
                <Td className="text-right tabular-nums">{perPack(l) ? naira(perPack(l)) : '—'}</Td>
              )}
            </tr>
          ))}
        </tbody>
      </Table>
      {manager && r.status === 'POSTED' && !r.costConfirmed && (
        <p className="mt-3 rounded-xl bg-warn-bg text-warn-fg px-3 py-2 text-sm">
          The cost on this receipt is the order price. When the vendor&apos;s invoice arrives with
          different prices, confirm the real cost.
        </p>
      )}
      <div className="mt-5 flex flex-wrap gap-2">
        {r.status === 'DRAFT' && (
          <>
            <Button disabled={post.isPending} onClick={() => post.mutate()}>
              Add to stock
            </Button>
            <Button variant="outline" onClick={() => setDialog('cancel')}>
              Cancel the receipt
            </Button>
          </>
        )}
        {manager && r.status === 'POSTED' && !r.costConfirmed && (
          <Button
            variant="outline"
            onClick={() => {
              setCosts(Object.fromEntries(r.lines.map((l) => [l.id, perPack(l)])));
              setDialog('cost');
            }}
          >
            Confirm the cost
          </Button>
        )}
        {payer && r.status === 'POSTED' && (
          <Button variant="outline" asChild>
            <Link to={`/purchasing/returns/new?grnId=${id}`}>Return goods to the vendor</Link>
          </Button>
        )}
      </div>
      <div className="mt-3">
        <ErrorNote error={post.error} />
      </div>

      <ConfirmDialog
        open={dialog === 'cancel'}
        title={`Cancel ${name}?`}
        body="Nothing was added to stock, so no stock changes."
        confirmLabel="Cancel the receipt"
        destructive
        busy={cancel.isPending}
        onCancel={done}
        onConfirm={() => cancel.mutate()}
      >
        <ErrorNote error={cancel.error} />
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'cost'}
        title="Confirm what the goods really cost"
        body="Type the price per pack from the vendor's invoice. Stock still on hand is revalued; anything already sold is recorded as a price difference."
        confirmLabel="Confirm cost"
        busy={confirmCost.isPending}
        onCancel={done}
        onConfirm={() => reason.trim() && confirmCost.mutate()}
      >
        <div className="grid gap-3">
          {r.lines.map((l) => (
            <Field
              key={l.id}
              label={`${l.product.name}: price per ${l.pack.name} (₦)`}
              htmlFor={`cc-${l.id}`}
            >
              <Input
                id={`cc-${l.id}`}
                inputMode="decimal"
                value={costs[l.id] ?? ''}
                onChange={(e) => setCosts({ ...costs, [l.id]: e.target.value })}
              />
            </Field>
          ))}
          <Field label="Reason (required)" htmlFor="cc-reason">
            <Input id="cc-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <ErrorNote error={confirmCost.error} />
        </div>
      </ConfirmDialog>
    </section>
  );
}
