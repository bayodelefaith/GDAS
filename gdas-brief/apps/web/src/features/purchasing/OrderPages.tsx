import { useDeferredValue, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  ArrowUpRight,
  Check,
  Clock,
  FileText,
  Plus,
  Search,
  Send,
  SlidersHorizontal,
  Trash2,
  TriangleAlert,
  Users,
  Wallet,
} from 'lucide-react';
import { Role, amendPoSchema, businessDate, createPoSchema } from '@gdas/shared';
import {
  ConfirmDialog,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
} from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Kpi, LeafBadge, LeafCard, LeafTitle } from '@/components/ui/leaf';
import { cn } from '@/lib/utils';
import { SendButton } from '@/components/ui/send-button';
import { StepIndicator } from '@/components/ui/step-indicator';
import { Badge, Field, Select, Table, Td, Textarea, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth';
import { useUploader } from '@/lib/upload';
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
  usePaysVendors,
  VendorSelect,
} from './shared';
import { useUrlState } from '@/lib/url-state';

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
  /** Admin and Operations Manager only (D41). */
  paymentStatus?: string;
  lpoCount?: number;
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
  /** Admin and Operations Manager only: the price last billed for this item, and whether today's price has risen beyond tolerance. */
  lastPaid?: string | null;
  lastPaidOn?: string | null;
  priceRise?: boolean;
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
  createdByName?: string | null;
  /** Managers only. */
  approvalLimit?: { amount: string; effectiveFrom: string } | null;
  trail?: { at: string; actor: string; text: string }[];
  sendTo?: { email: string | null; sms: string | null };
  /** Managers only (D41): the signed LPOs kept on the order, and how far it has been paid. */
  lpos?: { id: string; name: string | null; uploadedAt: string; uploadedByName: string | null }[];
  payment?: OrderPayment;
}
interface OrderPayment {
  status: string;
  billed: string;
  paid: string;
  outstanding: string;
  notBilled: string;
  bills: {
    id: string;
    invoiceNo: string;
    invoiceDate: string;
    dueDate: string;
    amount: string;
    amountPaid: string;
    status: string;
    sharedWithOtherOrders: boolean;
  }[];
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

/** The list's quick filter (templates/purchasing.html): still with GDAS, with the vendor, delivered. */
const STAGES = [
  ['', 'All'],
  ['NEEDS_ACTION', 'Needs action'],
  ['SENT', 'Sent'],
  ['RECEIVED', 'Received'],
] as const;
const WITH_VENDOR = ['SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED'];

/** Whole days an order with the vendor is past its expected date (0 when it is not late). */
function daysLate(o: Pick<OrderRow, 'status' | 'expectedDate'>, today = businessDate()): number {
  if (!o.expectedDate || !WITH_VENDOR.includes(o.status) || o.expectedDate >= today) return 0;
  return Math.round((Date.parse(today) - Date.parse(o.expectedDate)) / 86_400_000);
}

interface OrdersSummary {
  approvalLimit: string;
  open: { count: number; total?: string };
  approvedNotSent: number;
  late: { count: number; oldest: { vendor: string; daysLate: number } | null };
  /** Admin and Operations Manager only (D42). */
  payablesDue?: { count: number; total?: string; weekEnds: string };
}

export function OrdersPage() {
  const manager = useIsManager();
  const payer = usePaysVendors();
  const { can } = useAuth();
  const [params] = useSearchParams();
  const [status, setStatus] = useUrlState('status', params.get('status') ?? '');
  const [stage, setStage] = useUrlState('stage', '');
  const [vendorId, setVendorId] = useUrlState('vendorId', '');
  const [payment, setPayment] = useUrlState('payment', params.get('payment') ?? '');
  const [page, setPage] = useUrlState('page', 1);
  const [text, setText] = useState('');
  const q = useDeferredValue(text.trim());
  const list = useGet<Page<OrderRow>>('/purchase-orders', {
    status,
    stage,
    vendorId,
    q: q || undefined,
    ...(payer && payment ? { payment } : {}),
    page,
    pageSize: 25,
  });
  const summary = useGet<OrdersSummary>('/purchase-orders/summary', undefined, {
    enabled: manager,
  });
  const showTotals = list.data?.items.some((o) => o.total !== undefined) ?? false;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = list.data?.items.find((o) => o.id === selectedId) ?? list.data?.items[0];
  const extraFilters = [status, vendorId, payment].filter(Boolean).length;
  const filtered = !!(status || stage || vendorId || payment || q);
  const limit = summary.data?.approvalLimit;
  return (
    <section>
      <PageHeader
        title={manager ? 'Purchase orders' : 'My order drafts'}
        description={
          manager
            ? `POs up to ${limit ? naira(limit) : 'the limit'}: Operations Manager or Admin approves and sends. Above that: Admin only. Nothing is sent automatically.`
            : 'Orders you started from the reorder list. An Admin or Operations Manager prices, approves and sends them.'
        }
        actions={
          <>
            {can('read', 'Vendor') && (
              <Button variant="outline" asChild>
                <Link to="/purchasing/vendors">
                  <Users aria-hidden /> Vendors
                </Link>
              </Button>
            )}
            {!can('read', 'Vendor') && can('create', 'PurchaseOrder') && (
              <Button variant="outline" asChild>
                <Link to="/purchasing/reorder">Reorder list</Link>
              </Button>
            )}
            {can('read', 'Vendor') && (
              <Button asChild>
                <Link to="/purchasing/orders/new">
                  <Plus aria-hidden /> New purchase order
                </Link>
              </Button>
            )}
          </>
        }
      />
      {manager && (
        <OrderTiles
          s={summary.data?.open ? summary.data : undefined}
          onPick={(next) => {
            setPage(1);
            setStatus(next.status ?? '');
            setStage(next.stage ?? '');
          }}
        />
      )}
      <ErrorNote error={list.error} />
      <div className="grid items-start gap-4 xl:grid-cols-12">
        <section
          className="leaf-card min-w-0 overflow-hidden p-0 xl:col-span-5"
          aria-label="Orders"
        >
          <div className="grid gap-3 p-4 pb-2">
            <label className="flex min-h-11 items-center gap-2.5 rounded-[10px] border border-line bg-surface-2 px-3.5 focus-within:border-brand-bright">
              <Search className="size-4 shrink-0 text-ink-3" aria-hidden />
              <span className="sr-only">Search PO number or vendor</span>
              <input
                type="search"
                placeholder="Search PO number or vendor"
                className="leaf-bare min-h-10 min-w-0 flex-1 bg-transparent text-[13.5px] outline-none placeholder:text-ink-3"
                value={text}
                onChange={(e) => {
                  setPage(1);
                  setText(e.target.value);
                }}
              />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <div role="group" aria-label="Show orders" className="seg">
                {STAGES.map(([v, name]) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={stage === v}
                    onClick={() => {
                      setPage(1);
                      setStage(v);
                    }}
                  >
                    {name}
                  </button>
                ))}
              </div>
              <details className="group ml-auto" open={extraFilters > 0 || undefined}>
                <summary className="inline-flex min-h-10 cursor-pointer list-none items-center gap-1.5 rounded-[9px] px-2.5 text-[12.5px] font-medium text-ink-2 hover:bg-surface-2">
                  <SlidersHorizontal className="size-3.5" aria-hidden /> More filters
                  {extraFilters > 0 && <span className="count-dot">{extraFilters}</span>}
                </summary>
                <div className="mt-2 grid gap-2">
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
                  {payer && (
                    <Select
                      aria-label="Payment"
                      value={payment}
                      onChange={(e) => {
                        setPage(1);
                        setPayment(e.target.value);
                      }}
                    >
                      <option value="">Any payment</option>
                      <option value="OWED">Not fully paid</option>
                      <option value="NOT_BILLED">Not billed yet</option>
                      <option value="UNPAID">Billed, unpaid</option>
                      <option value="PART_PAID">Part paid</option>
                      <option value="PAID">Paid</option>
                    </Select>
                  )}
                </div>
              </details>
            </div>
          </div>
          {list.isPending && <Loading />}
          {list.data && list.data.items.length === 0 && (
            <Empty
              title={filtered ? 'No orders match' : 'No orders yet'}
              hint={
                filtered
                  ? 'Try another search or filter.'
                  : 'Start from the reorder list: it suggests what to buy and makes one draft per vendor.'
              }
              action={
                !filtered && can('create', 'PurchaseOrder') ? (
                  <Button asChild>
                    <Link to="/purchasing/reorder">Open the reorder list</Link>
                  </Button>
                ) : undefined
              }
            />
          )}
          {list.data && list.data.items.length > 0 && (
            <Table className="rounded-none border-0 shadow-none">
              <thead>
                <tr>
                  <Th>PO</Th>
                  <Th>Status</Th>
                  {showTotals && <Th className="text-right">Total</Th>}
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((o) => {
                  const late = daysLate(o);
                  return (
                    <tr
                      key={o.id}
                      className={selected?.id === o.id ? 'sel' : undefined}
                      onClick={() => setSelectedId(o.id)}
                    >
                      <Td>
                        <span className="flex flex-wrap items-center gap-1.5">
                          <Link
                            className="whitespace-nowrap font-medium hover:underline"
                            to={`/purchasing/orders/${o.id}`}
                          >
                            {o.displayNumber}
                          </Link>
                          {o.splitFlagged && <Badge tone="warn">Split order</Badge>}
                        </span>
                        <span className="mt-0.5 block text-xs text-ink-3">
                          {o.vendor.name} · {date(o.orderDate)}
                        </span>
                      </Td>
                      <Td>
                        <Status value={o.status} />
                        {late > 0 && (
                          <span className="mt-1 block text-xs text-bad-fg">
                            {late} {late === 1 ? 'day' : 'days'} late
                          </span>
                        )}
                        {o.paymentStatus &&
                          !['DRAFT', 'PENDING_APPROVAL', 'CANCELLED'].includes(o.status) && (
                            <span className="mt-1 flex items-center gap-1.5 text-xs">
                              <span className="sr-only">Payment: </span>
                              <Status value={o.paymentStatus} />
                              {!!o.lpoCount && <span className="text-ink-3">· LPO</span>}
                            </span>
                          )}
                      </Td>
                      {showTotals && <Td className="text-right tabular-nums">{naira(o.total)}</Td>}
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          )}
        </section>
        {selected && <OrderPane id={selected.id} row={selected} />}
      </div>
      {list.data && (
        <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} />
      )}
    </section>
  );
}

const SUMMARY_STEPS = ['Draft', 'Pending approval', 'Approved', 'Sent', 'Received'] as const;
const SUMMARY_STEP: Record<string, number> = {
  DRAFT: 0,
  PENDING_APPROVAL: 1,
  APPROVED: 2,
  SENT: 3,
  CONFIRMED: 3,
  PARTIALLY_RECEIVED: 3,
  RECEIVED: 5,
  CLOSED: 5,
};

/**
 * The order picked in the list (templates/purchasing.html): where it is on its way, its lines and total, the next step,
 * and what was sent and done. Deciding, pricing and amending stay on the order screen.
 */
function OrderPane({ id, row }: { id: string; row: OrderRow }) {
  const { me } = useAuth();
  const manager = useIsManager();
  const po = useGet<Order>(`/purchase-orders/${id}`);
  const messages = useGet<{ items: MessageRow[] }>(`/purchase-orders/${id}/messages`, undefined, {
    enabled: manager,
  });
  const o = po.data;
  const at = SUMMARY_STEP[row.status] ?? -1;
  const showPrices = (o ?? row).total !== undefined;
  const overLimit = me?.role !== Role.ADMIN && o?.needsAdmin === true;
  const canSend = manager && row.status === 'APPROVED' && !overLimit;
  return (
    <div className="grid min-w-0 gap-4 xl:col-span-7">
      <section className="leaf-card p-[18px]" aria-label="Selected order">
        <div className="flex flex-wrap items-start gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="flex flex-wrap items-center gap-2 text-[19px] font-semibold">
              {row.displayNumber} <Status value={row.status} />
            </h2>
            <p className="card-sub">
              {row.vendor.name} → {deliverTo(row)}
              {o?.createdByName ? ` · raised by ${o.createdByName}` : ''}
              {o ? ` · revision ${o.revision}` : ''}
            </p>
          </div>
          <Button variant="outline" size="sm" asChild>
            <Link to={`/purchasing/orders/${id}`}>
              Open order <ArrowUpRight aria-hidden />
            </Link>
          </Button>
        </div>
        {row.status !== 'CANCELLED' && (
          <ol className="status-line my-4" aria-label="Order progress">
            {SUMMARY_STEPS.map((s, i) => (
              <li
                key={s}
                className={cn('sl-step', i < at && 'done', i === at && 'now')}
                aria-current={i === at ? 'step' : undefined}
              >
                <span className="sl-dot" aria-hidden="true">
                  {i < at ? '✓' : ''}
                </span>
                {s}
              </li>
            ))}
          </ol>
        )}
        {row.splitFlagged && (
          <p className="banner warn mb-3">
            Flagged as a possible split order: check it was not broken up to stay under the approval
            limit.
          </p>
        )}
        {po.isPending && <Loading />}
        <ErrorNote error={po.error} />
        {o && (
          <>
            <Table className="rounded-none border-0 shadow-none">
              <thead>
                <tr>
                  <Th>Product</Th>
                  <Th>Pack</Th>
                  <Th className="text-right">Qty</Th>
                  {showPrices && <Th className="text-right">Unit price</Th>}
                  {showPrices && <Th className="text-right">Total</Th>}
                </tr>
              </thead>
              <tbody>
                {o.lines.map((l) => (
                  <tr key={l.id}>
                    <Td className="font-medium">{l.product.name}</Td>
                    <Td>{l.pack.name}</Td>
                    <Td className="text-right tabular-nums">{qty(l.qtyPacks)}</Td>
                    {showPrices && (
                      <Td className="text-right tabular-nums">
                        {l.unitPrice ? naira(l.unitPrice) : 'Not priced'}
                      </Td>
                    )}
                    {showPrices && (
                      <Td className="text-right tabular-nums">{naira(l.lineTotal)}</Td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
            <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
              <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5 text-[13px]">
                <dt className="text-ink-3">Ordered</dt>
                <dd>{date(o.orderDate)}</dd>
                <dt className="text-ink-3">Expected</dt>
                <dd>
                  {o.expectedDate ? date(o.expectedDate) : '—'}
                  {daysLate(o) > 0 && (
                    <span className="text-bad-fg"> · {daysLate(o)} days late</span>
                  )}
                </dd>
                {o.approvedAt && (
                  <>
                    <dt className="text-ink-3">Approved</dt>
                    <dd>{dateTime(o.approvedAt)}</dd>
                  </>
                )}
                {o.sentAt && (
                  <>
                    <dt className="text-ink-3">Sent</dt>
                    <dd>{dateTime(o.sentAt)}</dd>
                  </>
                )}
              </dl>
              {showPrices && o.total !== undefined && (
                <div className="text-right">
                  <p className="text-xs text-ink-3">Total</p>
                  <p className="text-[26px] font-semibold tabular-nums">{naira(o.total)}</p>
                  {o.approvalLimit && (
                    <p
                      className={cn(
                        'text-xs font-medium',
                        o.needsAdmin ? 'text-warn-fg' : 'text-brand-text',
                      )}
                    >
                      {o.needsAdmin ? 'Above' : 'Within'} {naira(o.approvalLimit.amount)} threshold
                      {o.needsAdmin ? ': Admin approves and sends' : ''}
                    </p>
                  )}
                </div>
              )}
            </div>
            {canSend && (
              <div className="mt-4 flex justify-end">
                <Button variant="cta" size="lg" asChild>
                  <Link to={`/purchasing/orders/${id}/send`}>
                    <Send aria-hidden /> Send to vendor
                  </Link>
                </Button>
              </div>
            )}
          </>
        )}
      </section>
      {manager && o && (
        <div className="grid gap-4 md:grid-cols-2">
          <section className="leaf-card p-[18px]" aria-label="Message log">
            <h3 className="card-title">Message log</h3>
            {(messages.data?.items.length ?? 0) === 0 ? (
              <p className="mt-2 text-[13px] text-ink-3">
                Nothing sent yet. Messages appear here with delivery status after someone presses
                Send.
              </p>
            ) : (
              <ul className="mt-2 grid gap-2.5">
                {messages.data!.items.map((m) => (
                  <li key={m.id} className="text-[13px]">
                    <span className="flex flex-wrap items-center gap-1.5 font-medium">
                      {m.channel === 'SMS' ? 'SMS' : 'Email'} to {m.toAddress}{' '}
                      <Status value={m.status} />
                    </span>
                    <span className="block text-xs text-ink-3">
                      {dateTime(m.createdAt)}
                      {m.lastError ? ` · ${m.lastError}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="leaf-card p-[18px]" aria-label="History">
            <h3 className="card-title">History</h3>
            {(o.trail?.length ?? 0) === 0 ? (
              <p className="mt-2 text-[13px] text-ink-3">Nothing recorded yet.</p>
            ) : (
              <ol className="mt-2 grid gap-3">
                {o.trail!.map((e, i) => (
                  <li key={i} className="flex items-start gap-3 text-[13px]">
                    <span className="list-ico brand size-8" aria-hidden>
                      <Check className="size-3.5" />
                    </span>
                    <span>
                      <span className="block font-medium">
                        {e.text.charAt(0).toUpperCase() + e.text.slice(1)}
                      </span>
                      <span className="block text-xs text-ink-3">
                        {e.actor} · {dateTime(e.at)}
                      </span>
                    </span>
                  </li>
                ))}
              </ol>
            )}
            <p className="mt-3 text-xs text-ink-3">Every action is written to the audit log.</p>
          </section>
        </div>
      )}
    </div>
  );
}

/** The four figures above the list for the Admin and Operations Manager; pressing one filters the list. */
function OrderTiles({
  s,
  onPick,
}: {
  s: OrdersSummary | undefined;
  onPick: (f: { status?: string; stage?: string }) => void;
}) {
  return (
    <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
      <button type="button" className="text-left" onClick={() => onPick({ stage: 'NEEDS_ACTION' })}>
        <Kpi
          icon={FileText}
          tone="white"
          label="Open POs"
          value={s?.open.count ?? '…'}
          caption={
            s?.open.total !== undefined ? `${naira(s.open.total)} total` : 'Not yet received'
          }
          className="h-full"
        />
      </button>
      <button type="button" className="text-left" onClick={() => onPick({ status: 'APPROVED' })}>
        <Kpi
          icon={Send}
          tone="brand"
          label="Approved, not sent"
          value={s?.approvedNotSent ?? '…'}
          caption="Waiting for someone to press Send"
          className="h-full"
        />
      </button>
      <button type="button" className="text-left" onClick={() => onPick({ stage: 'SENT' })}>
        <Kpi
          icon={Clock}
          tone="white"
          label="Late deliveries"
          value={s?.late.count ?? '…'}
          caption={
            s?.late.oldest
              ? `${s.late.oldest.vendor} · ${s.late.oldest.daysLate} days late`
              : 'Nothing overdue'
          }
          className="h-full"
        />
      </button>
      {(!s || s.payablesDue) && (
        <Link to="/purchasing/payables" className="text-left">
          <Kpi
            icon={Wallet}
            tone="white"
            label="Payables due this week"
            value={
              s?.payablesDue
                ? s.payablesDue.total !== undefined
                  ? naira(s.payablesDue.total)
                  : '—'
                : '…'
            }
            caption={
              s?.payablesDue
                ? `${s.payablesDue.count} vendor ${s.payablesDue.count === 1 ? 'invoice' : 'invoices'}`
                : undefined
            }
            className="h-full"
          />
        </Link>
      )}
    </div>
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
  const payer = usePaysVendors();
  const [vendorId, setVendorId] = useState('');
  const [place, setPlace] = useState('');
  const [piggery, setPiggery] = useState(false);
  const [expected, setExpected] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<EditorLine[]>([]);
  const [shown, setShown] = useState(false);
  const [lpos, setLpos] = useState<{ id: string; name: string }[]>([]);
  const lpoInput = useRef<HTMLInputElement>(null);
  const lpoUploader = useUploader('lpo');

  const body = {
    vendorId,
    ...(payer && lpos.length ? { lpoFileIds: lpos.map((f) => f.id) } : {}),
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
        {payer && (
          <div className="grid gap-2">
            <p className="text-[13px] font-medium">Signed LPO (optional)</p>
            <p className="text-sm text-muted-foreground">
              If the vendor already has a signed LPO for this order, upload it here (PDF or photo).
              You can also add it later on the order.
            </p>
            {lpos.length > 0 && (
              <ul className="grid gap-1 text-sm">
                {lpos.map((f) => (
                  <li key={f.id} className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate">{f.name}</span>
                    <Button
                      variant="ghost"
                      onClick={() => setLpos(lpos.filter((x) => x.id !== f.id))}
                    >
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <input
              ref={lpoInput}
              type="file"
              aria-label="LPO file"
              accept="application/pdf,image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={async (e) => {
                const picked = Array.from(e.target.files ?? []);
                for (const f of picked) {
                  const up = await lpoUploader.upload(f);
                  if (up) setLpos((l) => [...l, { id: up.id, name: up.originalName ?? f.name }]);
                }
                if (lpoInput.current) lpoInput.current.value = '';
              }}
            />
            <div>
              <Button
                variant="outline"
                disabled={lpoUploader.busy || lpos.length >= 5}
                onClick={() => lpoInput.current?.click()}
              >
                {lpoUploader.busy ? 'Uploading…' : 'Upload the LPO'}
              </Button>
            </div>
            {lpoUploader.error && (
              <p role="alert" className="text-sm text-destructive">
                {lpoUploader.error}
              </p>
            )}
          </div>
        )}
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

/** Where an order is in its life (templates/purchasing.html). A cancelled order has no progress to show. */
const PO_STEPS = ['Drafted', 'Approve', 'Send to vendor', 'Receive goods', 'Match invoice'];
const PO_STEP_OF: Record<string, number> = {
  DRAFT: 0,
  PENDING_APPROVAL: 1,
  APPROVED: 2,
  SENT: 3,
  CONFIRMED: 3,
  PARTIALLY_RECEIVED: 3,
  RECEIVED: 4,
  CLOSED: 5,
};

/**
 * D41: the signed LPO GDAS gave the vendor, kept on the order, and how far the order has been paid from the vendor's bills
 * entered against it. Admin and Operations Manager only (the server sends none of it to anyone else).
 */
function LpoAndPayment({ o }: { o: Order }) {
  const p = o.payment!;
  const input = useRef<HTMLInputElement>(null);
  const uploader = useUploader('lpo');
  const [removing, setRemoving] = useState<string | null>(null);
  const attach = useAction<unknown, string>(
    (fileId) => ({ path: `/purchase-orders/${o.id}/lpo`, body: { fileId } }),
    { invalidate: ['/purchase-orders'] },
  );
  const remove = useAction<unknown, string>(
    (fileId) => ({ path: `/purchase-orders/${o.id}/lpo/${fileId}`, method: 'DELETE' }),
    { invalidate: ['/purchase-orders'], onSuccess: () => setRemoving(null) },
  );
  const pick = async (files: FileList | null) => {
    for (const f of Array.from(files ?? [])) {
      const up = await uploader.upload(f);
      if (up) await attach.mutateAsync(up.id).catch(() => undefined);
    }
    if (input.current) input.current.value = '';
  };
  const canBill = !['DRAFT', 'PENDING_APPROVAL', 'CANCELLED'].includes(o.status);
  return (
    <LeafCard aria-label="LPO and payment" className="gap-3 text-sm">
      <LeafTitle>LPO and payment</LeafTitle>
      <div className="grid gap-1.5">
        <p className="font-semibold">Signed LPO</p>
        {o.lpos && o.lpos.length > 0 ? (
          <ul className="grid gap-1.5">
            {o.lpos.map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-2">
                <span className="min-w-0">
                  <LpoLink id={f.id} name={f.name} />
                  <span className="block text-xs text-muted-foreground">
                    {dateTime(f.uploadedAt)}
                    {f.uploadedByName ? ` · ${f.uploadedByName}` : ''}
                  </span>
                </span>
                <Button variant="ghost" onClick={() => setRemoving(f.id)}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">No LPO uploaded yet.</p>
        )}
        {o.status !== 'CANCELLED' && (
          <>
            <input
              ref={input}
              id="lpo-file"
              aria-label="LPO file"
              type="file"
              accept="application/pdf,image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={(e) => void pick(e.target.files)}
            />
            <Button
              variant="outline"
              disabled={uploader.busy || attach.isPending}
              onClick={() => input.current?.click()}
            >
              {uploader.busy || attach.isPending ? 'Uploading…' : 'Upload the LPO (PDF or photo)'}
            </Button>
          </>
        )}
        {uploader.error && (
          <p role="alert" className="text-destructive">
            {uploader.error}
          </p>
        )}
        <ErrorNote error={attach.error ?? remove.error} />
      </div>

      <div className="grid gap-1.5 border-t border-line pt-3">
        <div className="flex items-center justify-between gap-2">
          <p className="font-semibold">Payment</p>
          <Status value={p.status} />
        </div>
        <dl className="grid gap-1">
          <Meta k="Order total" v={naira(o.total)} />
          <Meta k="Billed by the vendor" v={naira(p.billed)} />
          <Meta k="Paid" v={naira(p.paid)} />
          <Meta k="Still owed on bills" v={naira(p.outstanding)} />
          {p.notBilled !== '0.00' && p.status !== 'NOT_BILLED' && (
            <Meta k="Not billed yet" v={naira(p.notBilled)} />
          )}
        </dl>
        {p.bills.length > 0 && (
          <ul className="grid gap-1">
            {p.bills.map((b) => (
              <li key={b.id}>
                <Link className={linkClass} to={`/purchasing/invoices/${b.id}`}>
                  Bill {b.invoiceNo}
                </Link>{' '}
                · {naira(b.amount)} · due {date(b.dueDate)} · <Status value={b.status} />
                {b.sharedWithOtherOrders && (
                  <span className="block text-xs text-muted-foreground">
                    This bill also covers other orders.
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-2">
          {canBill && (
            <Button variant="outline" asChild>
              <Link to={`/purchasing/invoices/new?vendorId=${o.vendor.id}&poId=${o.id}`}>
                Enter the vendor&apos;s bill
              </Link>
            </Button>
          )}
          {p.outstanding !== '0.00' && (
            <Button asChild>
              <Link
                to={`/purchasing/payments/new?vendorId=${o.vendor.id}${
                  p.bills.find((b) => b.status !== 'PAID' && b.status !== 'CANCELLED')
                    ? `&invoiceId=${p.bills.find((b) => b.status !== 'PAID' && b.status !== 'CANCELLED')!.id}`
                    : ''
                }`}
              >
                Record a payment
              </Link>
            </Button>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={removing !== null}
        title="Remove this LPO from the order?"
        body="Use this when the wrong file was uploaded. The removal is kept in the audit log."
        confirmLabel="Remove"
        destructive
        busy={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing)}
        onCancel={() => setRemoving(null)}
      />
    </LeafCard>
  );
}

function LpoLink({ id, name }: { id: string; name: string | null }) {
  const url = useGet<{ url: string }>(`/files/${id}/url`);
  return (
    <a
      className={linkClass}
      href={url.data?.url}
      target="_blank"
      rel="noopener noreferrer"
      aria-disabled={!url.data}
    >
      {name ?? 'LPO'}
    </a>
  );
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
  const [note, setNote] = useState('');
  // Rejecting goes through the approval request the order is waiting on; it sends the order back to its draft.
  const reject = useAction<unknown, string>(
    (approvalId) => ({ path: `/approvals/${approvalId}/reject`, body: { note: note.trim() } }),
    { invalidate: inv.invalidate, onSuccess: () => setNote('') },
  );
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
  const overLimit = manager && me?.role !== Role.ADMIN && o.needsAdmin === true;
  const out = ['SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED'].includes(o.status);
  const unpriced = o.lines.filter(
    (l) => showPrices && (l.unitPrice === null || l.unitPrice === undefined),
  );

  const showLast = o.lines.some((l) => l.lastPaid !== undefined);
  const cols = 4 + (showPrices ? 1 : 0) + (showLast ? 1 : 0) + (showPrices ? 0 : 0);
  const canDecide = manager && ['DRAFT', 'PENDING_APPROVAL'].includes(o.status) && !overLimit;
  const sendable =
    manager &&
    ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED'].includes(
      o.status,
    );
  const step = PO_STEP_OF[o.status];
  const rejectLabel = !o.openApprovalId
    ? 'Reject · not sent for approval'
    : !note.trim()
      ? 'Reject · write a note'
      : 'Reject';

  return (
    <section>
      <PageHeader
        title={o.displayNumber}
        description={`${o.vendor.name} · for ${deliverTo(o)}${o.createdByName ? ` · raised by ${o.createdByName}` : ''} on ${date(o.orderDate)}`}
        back={{ to: '/purchasing/orders', label: 'Orders' }}
        actions={
          <>
            {o.splitFlagged && <Badge tone="warn">Split order: flagged to Admin</Badge>}
            {canDecide && o.status === 'PENDING_APPROVAL' ? (
              <LeafBadge tone="low">Awaiting your approval</LeafBadge>
            ) : (
              <Status value={o.status} />
            )}
          </>
        }
      />
      {step !== undefined && (
        <div className="mb-5">
          <StepIndicator label="Purchase order progress" steps={PO_STEPS} current={step} />
        </div>
      )}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:items-start">
        <div className="grid min-w-0 gap-5">
          {overLimit && ['DRAFT', 'PENDING_APPROVAL', 'APPROVED'].includes(o.status) && (
            <div role="note" className="leaf-card flex items-start gap-3 px-4 py-3.5 text-[15px]">
              <TriangleAlert className="mt-0.5 size-6 shrink-0 text-warning" aria-hidden />
              {o.approvalLimit ? (
                <p>
                  <b>Over the {naira(o.approvalLimit.amount)} limit for the Operations Manager.</b>{' '}
                  It needs an Admin&apos;s approval before it can be sent. The limit is a setting
                  (effective from {date(o.approvalLimit.effectiveFrom)}).
                </p>
              ) : (
                <p>
                  This order is above the Operations Manager&apos;s limit, so an Admin has to
                  approve and send it.
                </p>
              )}
            </div>
          )}
          {o.status === 'PENDING_APPROVAL' && (
            <p className="text-sm font-semibold">
              Waiting for approval. Approving does not send the order to the vendor: that is a
              separate step.
            </p>
          )}
          {toldVendor && (
            <p className="leaf-card px-4 py-3 text-sm font-semibold">
              The vendor had already been sent this order.{' '}
              <Link className={linkClass} to={`/purchasing/orders/${id}/send?mode=cancel`}>
                Tell them it is cancelled
              </Link>
            </p>
          )}
          <dl className="grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
            <Meta k="Ordered" v={date(o.orderDate)} />
            <Meta k="Expected" v={date(o.expectedDate)} />
            {o.promisedDate && <Meta k="Vendor promised" v={date(o.promisedDate)} />}
            {o.sentAt && <Meta k="Sent" v={dateTime(o.sentAt)} />}
            {o.cancelReason && <Meta k="Cancelled because" v={o.cancelReason} />}
            {o.notes && <Meta k="Notes" v={o.notes} />}
          </dl>
          {o.payment && <LpoAndPayment o={o} />}

          <Table>
            <caption className="leaf-heading p-3 text-left text-[13px]">
              Items · {o.lines.length} {o.lines.length === 1 ? 'line' : 'lines'}
            </caption>
            <thead>
              <tr>
                <Th>Item</Th>
                <Th>Pack</Th>
                <Th className="text-right">Ordered</Th>
                <Th className="text-right">Received</Th>
                {showPrices && <Th className="text-right">Price per pack</Th>}
                {showLast && <Th className="text-right">Last paid</Th>}
                {showPrices && <Th className="text-right">Total</Th>}
              </tr>
            </thead>
            <tbody>
              {o.lines.map((l) => (
                <tr key={l.id}>
                  <Td className="font-bold">{l.product.name}</Td>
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
                  {showLast && (
                    <Td className="whitespace-nowrap text-right tabular-nums">
                      {l.lastPaid ? (
                        l.priceRise ? (
                          <span className="font-semibold text-warning">
                            {naira(l.lastPaid)} <span aria-hidden="true">▲</span>
                            <span className="sr-only"> (today&apos;s price is higher)</span>
                          </span>
                        ) : (
                          naira(l.lastPaid)
                        )
                      ) : (
                        '—'
                      )}
                    </Td>
                  )}
                  {showPrices && (
                    <Td className="text-right font-bold tabular-nums">{naira(l.lineTotal)}</Td>
                  )}
                </tr>
              ))}
            </tbody>
            {showPrices && (
              <tfoot>
                {o.subtotal !== undefined && o.subtotal !== o.total && (
                  <tr>
                    <Td colSpan={cols} className="text-right">
                      Subtotal
                    </Td>
                    <Td className="text-right tabular-nums">{naira(o.subtotal)}</Td>
                  </tr>
                )}
                <tr>
                  <Td colSpan={cols} className="text-right text-lg font-semibold">
                    Total
                  </Td>
                  <Td className="text-right text-lg font-semibold tabular-nums">
                    {naira(o.total)}
                  </Td>
                </tr>
              </tfoot>
            )}
          </Table>

          <div className="flex flex-wrap gap-2">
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
                <Button variant="destructive-outline" onClick={() => setDialog('cancel')}>
                  Cancel the order
                </Button>
              )}
          </div>
          <div className="grid gap-2">
            <ErrorNote error={submit.error ?? fill.error ?? setPrice.error} />
          </div>

          {manager && (
            <>
              <h2 className="leaf-heading text-[13px]">Messages to the vendor</h2>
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
                  <h2 className="leaf-heading text-[13px]">Changes since it was sent</h2>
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
        </div>

        {manager && (
          <aside className="grid min-w-0 gap-5">
            {(canDecide || sendable) && (
              <LeafCard aria-label={canDecide ? 'Your decision' : 'Sending'} className="gap-3">
                <LeafTitle>{canDecide ? 'Your decision' : 'Sending'}</LeafTitle>
                {canDecide && (
                  <>
                    <Field label="Note (required if you reject)" htmlFor="po-decision-note">
                      <Textarea
                        id="po-decision-note"
                        rows={3}
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                      />
                    </Field>
                    <div className="grid grid-cols-2 gap-2.5">
                      <Button
                        className="min-h-[52px] text-base"
                        onClick={() => setDialog('approve')}
                      >
                        Approve
                      </Button>
                      <Button
                        variant="destructive-outline"
                        className="min-h-[52px] whitespace-normal text-base"
                        disabled={!o.openApprovalId || !note.trim() || reject.isPending}
                        onClick={() => o.openApprovalId && reject.mutate(o.openApprovalId)}
                      >
                        {rejectLabel}
                      </Button>
                    </div>
                    <ErrorNote error={reject.error} />
                  </>
                )}
                {sendable && (
                  <div
                    className={canDecide ? 'grid gap-2 bordert- border-line pt-3' : 'grid gap-2'}
                  >
                    <p className="font-semibold">
                      {canDecide ? 'Then send to vendor' : 'Send to vendor'}
                    </p>
                    {o.sendTo && (o.sendTo.email || o.sendTo.sms) ? (
                      <ul className="grid gap-1 text-[15px]">
                        {o.sendTo.email && (
                          <li>
                            <span aria-hidden="true">✓ </span>Email · {o.sendTo.email}
                          </li>
                        )}
                        {o.sendTo.sms && (
                          <li>
                            <span aria-hidden="true">✓ </span>SMS notice · {o.sendTo.sms}
                          </li>
                        )}
                      </ul>
                    ) : (
                      <p className="text-sm font-semibold">
                        The vendor has no email address or phone number yet.
                      </p>
                    )}
                    {['DRAFT', 'PENDING_APPROVAL', 'APPROVED'].includes(o.status) && (
                      <SendButton
                        label="Send to the vendor"
                        ready={o.status === 'APPROVED' && !overLimit}
                        notReady={overLimit ? 'an Admin has to send it' : 'approve first'}
                        onClick={() => void navigate(`/purchasing/orders/${id}/send`)}
                      />
                    )}
                    {o.sentAt && out && (
                      <SendButton label="Send to the vendor" ready sentAt={o.sentAt} />
                    )}
                    <p className="text-[13px] font-semibold">
                      Nothing is sent automatically. You choose who it goes to and check the message
                      on the next screen, then you&apos;ll see &quot;Sending…&quot; and
                      &quot;Sent&quot; with the time.
                    </p>
                  </div>
                )}
              </LeafCard>
            )}
            {o.trail && (
              <LeafCard aria-label="Audit trail" className="gap-2 text-sm">
                <LeafTitle>Audit trail</LeafTitle>
                {o.trail.length === 0 ? (
                  <p>Nothing has been recorded yet.</p>
                ) : (
                  <ul className="grid gap-2">
                    {o.trail.map((e, i) => (
                      <li key={`${e.at}-${i}`}>
                        <b className="tabular-nums">{dateTime(e.at)}</b> · {e.actor} {e.text}
                      </li>
                    ))}
                  </ul>
                )}
              </LeafCard>
            )}
          </aside>
        )}
      </div>
      {manager && (
        <p className="mt-5 text-[13px] font-semibold">
          Prices, last paid and totals are visible to purchasing, finance and the managing director
          only.
        </p>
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
