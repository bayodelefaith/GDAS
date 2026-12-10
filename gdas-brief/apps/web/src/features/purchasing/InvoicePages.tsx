import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Plus, Trash2 } from 'lucide-react';
import { businessDate, createVendorInvoiceSchema, dec } from '@gdas/shared';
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
import { apiFetch } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { date, dateTime, naira, qty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { useUploader } from '@/lib/upload';
import { isAmount, linkClass, type Named, Status, VendorSelect } from './shared';
import { useUrlState } from '@/lib/url-state';

export interface InvoiceRow {
  id: string;
  vendor: Named;
  invoiceNo: string;
  invoiceDate: string;
  dueDate: string;
  amount: string;
  amountPaid: string;
  balance: string;
  status: string;
  daysPastDue: number;
  matchStatus: string;
}
interface MatchIssue {
  productId: string;
  packId: string;
  kind: 'QTY' | 'NOT_RECEIVED' | 'PRICE';
  invoicedQty?: string;
  receivedQty?: string;
  invoicedPrice?: string;
  agreedPrice?: string;
  pct?: string;
}
interface Invoice extends InvoiceRow {
  vatAmount: string | null;
  whtAmount: string | null;
  writtenOffAmount: string;
  matchDetail: {
    expected: string | null;
    differencePct: string | null;
    issues: MatchIssue[];
  } | null;
  varianceAcknowledgedAt: string | null;
  fileId: string | null;
  notes: string | null;
  cancelReason: string | null;
  writeOffReason: string | null;
  version: number;
  lines: {
    lineNo: number;
    product: { id: string; name: string };
    pack: { id: string; name: string };
    qtyPacks: string;
    unitPrice: string;
  }[];
  orders: { id: string; number: string }[];
  receipts: { id: string; number: string }[];
}

const STATUSES = ['UNPAID', 'PART_PAID', 'OVERDUE', 'PAID', 'CANCELLED', 'WRITTEN_OFF'];

// ------------------------------------------------------------------------------------------------ list

export function InvoicesPage() {
  const [params] = useSearchParams();
  const [vendorId, setVendorId] = useUrlState('vendorId', '');
  const [status, setStatus] = useUrlState('status', '');
  const [match, setMatch] = useUrlState('match', params.get('matchStatus') ?? '');
  const [openOnly, setOpenOnly] = useUrlState('openOnly', true);
  const [page, setPage] = useUrlState('page', 1);
  const list = useGet<Page<InvoiceRow>>('/vendor-invoices', {
    vendorId,
    status,
    matchStatus: match,
    openOnly: openOnly ? 'true' : undefined,
    page,
    pageSize: 25,
  });
  const reset =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      setPage(1);
      set(v);
    };
  return (
    <section>
      <PageHeader
        title="Vendor invoices"
        description="What vendors have billed, checked against what was ordered and received."
        actions={
          <>
            <Button variant="outline" asChild>
              <Link to="/purchasing/payments/new">Record a payment</Link>
            </Button>
            <Button asChild>
              <Link to="/purchasing/invoices/new">
                <Plus aria-hidden /> New invoice
              </Link>
            </Button>
          </>
        }
      />
      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        <VendorSelect value={vendorId} includeAll="All vendors" onChange={reset(setVendorId)} />
        <Select
          aria-label="Status"
          value={status}
          onChange={(e) => reset(setStatus)(e.target.value)}
        >
          <option value="">Any status</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s === 'PART_PAID'
                ? 'Part paid'
                : s === 'WRITTEN_OFF'
                  ? 'Written off'
                  : s.charAt(0) + s.slice(1).toLowerCase()}
            </option>
          ))}
        </Select>
        <Select aria-label="Match" value={match} onChange={(e) => reset(setMatch)(e.target.value)}>
          <option value="">Any match</option>
          <option value="MATCHED">Matches</option>
          <option value="PRICE_VARIANCE">Price differs</option>
          <option value="QTY_VARIANCE">Quantity differs</option>
          <option value="UNMATCHED">Nothing to match</option>
        </Select>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={openOnly}
            onChange={(e) => reset(setOpenOnly)(e.target.checked)}
          />
          Only what is still owed
        </label>
      </div>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data && list.data.items.length === 0 && (
        <Empty
          title="No invoices found"
          hint="Record a vendor's invoice when it arrives. It is checked against the receipt straight away."
          action={
            <Button asChild>
              <Link to="/purchasing/invoices/new">New invoice</Link>
            </Button>
          }
        />
      )}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Invoice</Th>
              <Th>Vendor</Th>
              <Th>Due</Th>
              <Th className="text-right">Amount</Th>
              <Th className="text-right">Owing</Th>
              <Th>Match</Th>
              <Th>Status</Th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((i) => (
              <tr key={i.id}>
                <Td>
                  <Link className={linkClass} to={`/purchasing/invoices/${i.id}`}>
                    {i.invoiceNo}
                  </Link>
                  <div className="text-xs text-muted-foreground">{date(i.invoiceDate)}</div>
                </Td>
                <Td>{i.vendor.name}</Td>
                <Td className="whitespace-nowrap">
                  {date(i.dueDate)}
                  {i.daysPastDue > 0 && (
                    <div className="text-xs text-destructive">{i.daysPastDue} days late</div>
                  )}
                </Td>
                <Td className="text-right tabular-nums">{naira(i.amount)}</Td>
                <Td className="text-right tabular-nums">{naira(i.balance)}</Td>
                <Td>
                  <Status value={i.matchStatus} />
                </Td>
                <Td>
                  <Status value={i.status} />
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

// ------------------------------------------------------------------------------------------------ new

interface ILine {
  key: string;
  productId: string;
  packId: string;
  name: string;
  packName: string;
  qty: string;
  price: string;
}
let seed = 0;

export function NewInvoicePage() {
  const navigate = useNavigate();
  const today = businessDate();
  // Opened from an order's "Enter the vendor's bill" (D41): that vendor, and that order ticked.
  const [params] = useSearchParams();
  const [vendorId, setVendorId] = useState(params.get('vendorId') ?? '');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(today);
  const [dueDate, setDueDate] = useState('');
  const [amount, setAmount] = useState('');
  const [vat, setVat] = useState('');
  const [wht, setWht] = useState('');
  const [notes, setNotes] = useState('');
  const [grnIds, setGrnIds] = useState<string[]>([]);
  const [poIds, setPoIds] = useState<string[]>(params.get('poId') ? [params.get('poId')!] : []);
  const [lines, setLines] = useState<ILine[]>([]);
  const [fileId, setFileId] = useState<{ id: string; name: string } | null>(null);
  const [shown, setShown] = useState(false);
  const [filling, setFilling] = useState<string | null>(null);
  const uploader = useUploader('vendor-invoice');

  const grns = useGet<Page<{ id: string; number: string; po: { number: string } | null }>>(
    '/goods-receipts',
    { vendorId, status: 'POSTED', pageSize: 50 },
    { enabled: !!vendorId },
  );
  const orders = useGet<Page<{ id: string; number: string; status: string }>>(
    '/purchase-orders',
    { vendorId, pageSize: 50 },
    { enabled: !!vendorId },
  );
  const sentOrders = (orders.data?.items ?? []).filter((o) =>
    ['SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED'].includes(o.status),
  );

  const toggle = (list: string[], set: (v: string[]) => void, id: string) =>
    set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  /** Starts the invoice lines from what was received, so only the prices on the paper need typing. */
  const fillFromReceipts = async () => {
    setFilling(null);
    try {
      const made: ILine[] = [];
      for (const id of grnIds) {
        const g = await apiFetch<{
          lines: {
            product: { id: string; name: string };
            pack: { id: string; name: string };
            qtyPacks: string;
          }[];
        }>(`/goods-receipts/${id}`);
        for (const l of g.lines) {
          if (Number(l.qtyPacks) <= 0) continue;
          const same = made.find((m) => m.productId === l.product.id && m.packId === l.pack.id);
          if (same) same.qty = dec(same.qty).plus(l.qtyPacks).toString();
          else
            made.push({
              key: `i${++seed}`,
              productId: l.product.id,
              packId: l.pack.id,
              name: l.product.name,
              packName: l.pack.name,
              qty: dec(l.qtyPacks).toString(),
              price: '',
            });
        }
      }
      setLines(made);
    } catch (e) {
      setFilling(e instanceof Error ? e.message : 'Could not read the receipts.');
    }
  };

  const body = {
    vendorId,
    invoiceNo: invoiceNo.trim(),
    invoiceDate,
    ...(dueDate ? { dueDate } : {}),
    amount,
    ...(vat ? { vatAmount: vat } : {}),
    ...(wht ? { whtAmount: wht } : {}),
    poIds,
    grnIds,
    ...(fileId ? { fileId: fileId.id } : {}),
    ...(notes.trim() ? { notes: notes.trim() } : {}),
    ...(lines.length > 0
      ? {
          lines: lines.map((l) => ({
            productId: l.productId,
            packId: l.packId,
            qtyPacks: l.qty,
            unitPrice: l.price,
          })),
        }
      : {}),
  };
  const parsed = createVendorInvoiceSchema.safeParse(body);
  const goods = isAmount(amount) ? dec(amount).minus(isAmount(vat) ? vat : 0) : null;
  const linesTotal = lines.reduce(
    (s, l) => (isAmount(l.qty, 3) && isAmount(l.price) ? s.plus(dec(l.qty).times(l.price)) : s),
    dec(0),
  );
  const problem =
    (!vendorId && 'Choose the vendor.') ||
    (!invoiceNo.trim() && "Enter the vendor's invoice number.") ||
    (!isAmount(amount) && 'Enter the invoice total.') ||
    (lines.some((l) => !isAmount(l.qty, 3) || !isAmount(l.price)) &&
      'Give every line a quantity and a price.') ||
    (!parsed.success ? (parsed.error.issues[0]?.message ?? 'Check the form.') : null) ||
    null;

  const create = useAction<{ id: string }>(() => ({ path: '/vendor-invoices', body }), {
    invalidate: ['/vendor-invoices', '/payables'],
    onSuccess: (i) => void navigate(`/purchasing/invoices/${i.id}`),
  });

  return (
    <section className="mx-auto max-w-3xl">
      <PageHeader
        title="New vendor invoice"
        back={{ to: '/purchasing/invoices', label: 'Invoices' }}
      />
      <div className="grid gap-4">
        <Field label="Vendor" htmlFor="vi-vendor">
          <VendorSelect
            id="vi-vendor"
            value={vendorId}
            onChange={(v) => {
              setVendorId(v);
              setGrnIds([]);
              setPoIds([]);
              setLines([]);
            }}
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Invoice number" htmlFor="vi-no">
            <Input id="vi-no" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} />
          </Field>
          <Field label="Invoice date" htmlFor="vi-date">
            <Input
              id="vi-date"
              type="date"
              max={today}
              value={invoiceDate}
              onChange={(e) => setInvoiceDate(e.target.value)}
            />
          </Field>
          <Field
            label="Due date"
            htmlFor="vi-due"
            hint="Leave blank to use the vendor's payment terms."
          >
            <Input
              id="vi-due"
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Invoice total (₦)" htmlFor="vi-amount">
            <Input
              id="vi-amount"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </Field>
          <Field
            label="VAT in the total (₦)"
            htmlFor="vi-vat"
            hint="So the goods can be compared without it."
          >
            <Input
              id="vi-vat"
              inputMode="decimal"
              value={vat}
              onChange={(e) => setVat(e.target.value)}
            />
          </Field>
          <Field label="Withholding tax (₦)" htmlFor="vi-wht">
            <Input
              id="vi-wht"
              inputMode="decimal"
              value={wht}
              onChange={(e) => setWht(e.target.value)}
            />
          </Field>
        </div>

        {vendorId && (
          <fieldset className="grid gap-2 rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">What this invoice is for</legend>
            <p className="text-xs text-muted-foreground">
              Tick the receipts it bills. They are what the invoice is checked against.
            </p>
            {grns.data && grns.data.items.length === 0 && (
              <p className="text-sm text-muted-foreground">No receipts from this vendor yet.</p>
            )}
            <div className="grid gap-1 sm:grid-cols-2">
              {grns.data?.items.map((g) => (
                <label key={g.id} className="flex min-h-9 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={grnIds.includes(g.id)}
                    onChange={() => toggle(grnIds, setGrnIds, g.id)}
                  />
                  {g.number}
                  {g.po ? ` (order ${g.po.number})` : ''}
                </label>
              ))}
            </div>
            {sentOrders.length > 0 && (
              <>
                <p className="mt-2 text-xs text-muted-foreground">Orders it covers (optional):</p>
                <div className="grid gap-1 sm:grid-cols-2">
                  {sentOrders.map((o) => (
                    <label key={o.id} className="flex min-h-9 items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={poIds.includes(o.id)}
                        onChange={() => toggle(poIds, setPoIds, o.id)}
                      />
                      {o.number}
                    </label>
                  ))}
                </div>
              </>
            )}
          </fieldset>
        )}

        <fieldset className="grid gap-3 rounded-lg border p-3">
          <legend className="px-1 text-sm font-medium">Items on the invoice (optional)</legend>
          <p className="text-xs text-muted-foreground">
            Add the items to check quantities and prices one by one. Without them only the total is
            checked.
          </p>
          <div>
            <Button
              type="button"
              variant="outline"
              disabled={grnIds.length === 0}
              onClick={() => void fillFromReceipts()}
            >
              Start from the received items
            </Button>
            {filling && <p className="mt-1 text-sm text-destructive">{filling}</p>}
          </div>
          {lines.length > 0 && (
            <>
              <Table>
                <thead>
                  <tr>
                    <Th>Item</Th>
                    <Th className="w-28">Packs</Th>
                    <Th className="w-36">Price per pack (₦)</Th>
                    <Th />
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.key}>
                      <Td>
                        {l.name}
                        <div className="text-xs text-muted-foreground">{l.packName}</div>
                      </Td>
                      <Td>
                        <Input
                          aria-label={`Packs of ${l.name}`}
                          inputMode="decimal"
                          value={l.qty}
                          onChange={(e) =>
                            setLines(
                              lines.map((x) =>
                                x.key === l.key ? { ...x, qty: e.target.value } : x,
                              ),
                            )
                          }
                        />
                      </Td>
                      <Td>
                        <Input
                          aria-label={`Price of ${l.name}`}
                          inputMode="decimal"
                          value={l.price}
                          onChange={(e) =>
                            setLines(
                              lines.map((x) =>
                                x.key === l.key ? { ...x, price: e.target.value } : x,
                              ),
                            )
                          }
                        />
                      </Td>
                      <Td>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove ${l.name}`}
                          onClick={() => setLines(lines.filter((x) => x.key !== l.key))}
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <p className="text-sm text-muted-foreground">
                The items add up to {naira(linesTotal.toFixed(2))}
                {goods
                  ? `; the invoice less VAT is ${naira(goods.toFixed(2))}. They must be equal.`
                  : '.'}
              </p>
            </>
          )}
        </fieldset>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Photo or scan of the invoice" htmlFor="vi-file">
            <Input
              id="vi-file"
              type="file"
              accept="image/*,application/pdf"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                const up = await uploader.upload(f);
                if (up) setFileId({ id: up.id, name: up.originalName ?? f.name });
              }}
            />
            {uploader.busy && <p className="text-xs text-muted-foreground">Uploading…</p>}
            {fileId && <p className="text-xs text-muted-foreground">Attached: {fileId.name}</p>}
            {uploader.error && (
              <p role="alert" className="text-xs text-destructive">
                {uploader.error}
              </p>
            )}
          </Field>
        </div>
        <Field label="Notes" htmlFor="vi-notes">
          <Textarea id="vi-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>

        {shown && problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
        <ErrorNote error={create.error} />
        <div>
          <Button
            disabled={create.isPending || uploader.busy}
            onClick={() => (problem ? setShown(true) : create.mutate())}
          >
            Save and check the invoice
          </Button>
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ one invoice

function MatchPanel({ inv }: { inv: Invoice }) {
  const names = new Map(inv.lines.map((l) => [l.product.id, l.product.name]));
  const m = inv.matchDetail;
  const nameOf = (id: string) => names.get(id) ?? 'An item';
  return (
    <div className="mb-5 grid gap-2 rounded-lg border p-4">
      <div className="flex items-center gap-2">
        <h2 className="font-semibold">Check against what was received</h2>
        <Status value={inv.matchStatus} />
      </div>
      {inv.matchStatus === 'MATCHED' && (
        <p className="text-sm text-muted-foreground">
          The invoice agrees with what was ordered and received.
        </p>
      )}
      {inv.matchStatus === 'UNMATCHED' && (
        <p className="text-sm text-muted-foreground">
          There was nothing received to compare it with. Add the receipts it bills and check again.
        </p>
      )}
      {m && m.differencePct !== null && (
        <p className="text-sm">
          The goods on the invoice differ from what was received by{' '}
          {Number(m.differencePct).toFixed(2)}%
          {m.expected ? ` (expected ${naira(m.expected)})` : ''}.
        </p>
      )}
      {m && m.issues.length > 0 && (
        <ul className="list-disc pl-5 text-sm">
          {m.issues.map((i, n) => (
            <li key={n}>
              {i.kind === 'QTY' &&
                `${nameOf(i.productId)}: billed for ${qty(i.invoicedQty)} but ${qty(i.receivedQty)} arrived.`}
              {i.kind === 'NOT_RECEIVED' &&
                `${nameOf(i.productId)}: billed for ${qty(i.invoicedQty)} but none arrived.`}
              {i.kind === 'PRICE' &&
                `${nameOf(i.productId)}: billed at ${naira(i.invoicedPrice)} a pack, agreed ${naira(i.agreedPrice)} (${Number(i.pct).toFixed(2)}% over).`}
            </li>
          ))}
        </ul>
      )}
      {inv.varianceAcknowledgedAt && (
        <p className="text-sm text-muted-foreground">
          Someone checked this and agreed to pay it anyway, on{' '}
          {dateTime(inv.varianceAcknowledgedAt)}.
        </p>
      )}
    </div>
  );
}

type Dialog = null | 'cancel' | 'writeoff' | 'edit';

export function InvoiceDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const q = useGet<Invoice>(`/vendor-invoices/${id}`);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [reason, setReason] = useState('');
  const [edit, setEdit] = useState({ dueDate: '', vat: '', wht: '', notes: '' });
  const done = () => {
    setDialog(null);
    setReason('');
  };
  const inv = { invalidate: ['/vendor-invoices', '/payables'], onSuccess: done };
  const match = useAction(() => ({ path: `/vendor-invoices/${id}/match` }), inv);
  const cancel = useAction(
    () => ({ path: `/vendor-invoices/${id}/cancel`, body: { reason: reason.trim() } }),
    inv,
  );
  const writeOff = useAction(
    () => ({ path: `/vendor-invoices/${id}/write-off`, body: { reason: reason.trim() } }),
    inv,
  );
  const save = useAction(
    () => ({
      path: `/vendor-invoices/${id}`,
      method: 'PATCH',
      body: {
        version: q.data!.version,
        ...(edit.dueDate ? { dueDate: edit.dueDate } : {}),
        vatAmount: edit.vat.trim() || null,
        whtAmount: edit.wht.trim() || null,
        notes: edit.notes.trim() || null,
      },
    }),
    inv,
  );

  if (q.isPending) return <Loading />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const i = q.data;
  const open = ['UNPAID', 'PART_PAID', 'OVERDUE'].includes(i.status);
  return (
    <section>
      <PageHeader
        title={`Invoice ${i.invoiceNo}`}
        description={i.vendor.name}
        back={{ to: '/purchasing/invoices', label: 'Invoices' }}
        actions={<Status value={i.status} />}
      />
      <dl className="mb-5 grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
        <Row k="Invoice date" v={date(i.invoiceDate)} />
        <Row
          k="Due"
          v={`${date(i.dueDate)}${i.daysPastDue > 0 ? `, ${i.daysPastDue} days late` : ''}`}
        />
        <Row k="Total" v={naira(i.amount)} />
        {i.vatAmount && <Row k="VAT in the total" v={naira(i.vatAmount)} />}
        {i.whtAmount && <Row k="Withholding tax" v={naira(i.whtAmount)} />}
        <Row k="Paid" v={naira(i.amountPaid)} />
        {Number(i.writtenOffAmount) > 0 && <Row k="Written off" v={naira(i.writtenOffAmount)} />}
        <Row k="Still owing" v={naira(i.balance)} />
        {i.notes && <Row k="Notes" v={i.notes} />}
        {i.cancelReason && <Row k="Cancelled because" v={i.cancelReason} />}
        {i.writeOffReason && <Row k="Written off because" v={i.writeOffReason} />}
        {i.fileId && <Row k="Scan" v="Attached" />}
      </dl>

      <MatchPanel inv={i} />

      {(i.orders.length > 0 || i.receipts.length > 0) && (
        <p className="mb-5 text-sm">
          {i.receipts.length > 0 && (
            <>
              Receipts:{' '}
              {i.receipts.map((g, n) => (
                <span key={g.id}>
                  {n > 0 && ', '}
                  <Link className={linkClass} to={`/purchasing/receiving/${g.id}`}>
                    {g.number}
                  </Link>
                </span>
              ))}
              .{' '}
            </>
          )}
          {i.orders.length > 0 && (
            <>
              Orders:{' '}
              {i.orders.map((o, n) => (
                <span key={o.id}>
                  {n > 0 && ', '}
                  <Link className={linkClass} to={`/purchasing/orders/${o.id}`}>
                    {o.number}
                  </Link>
                </span>
              ))}
              .
            </>
          )}
        </p>
      )}

      {i.lines.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Item</Th>
              <Th className="text-right">Packs</Th>
              <Th className="text-right">Price per pack</Th>
            </tr>
          </thead>
          <tbody>
            {i.lines.map((l) => (
              <tr key={l.lineNo}>
                <Td>
                  {l.product.name}{' '}
                  <span className="text-xs text-muted-foreground">({l.pack.name})</span>
                </Td>
                <Td className="text-right tabular-nums">{qty(l.qtyPacks)}</Td>
                <Td className="text-right tabular-nums">{naira(l.unitPrice)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      <div className="mt-5 flex flex-wrap gap-2">
        {open && (
          <Button asChild>
            <Link to={`/purchasing/payments/new?vendorId=${i.vendor.id}&invoiceId=${i.id}`}>
              Pay this invoice
            </Link>
          </Button>
        )}
        {open && (
          <Button variant="outline" disabled={match.isPending} onClick={() => match.mutate()}>
            Check it again
          </Button>
        )}
        {open && (
          <Button
            variant="outline"
            onClick={() => {
              setEdit({
                dueDate: i.dueDate,
                vat: i.vatAmount ?? '',
                wht: i.whtAmount ?? '',
                notes: i.notes ?? '',
              });
              setDialog('edit');
            }}
          >
            Change details
          </Button>
        )}
        {open && Number(i.amountPaid) === 0 && (
          <Button variant="outline" onClick={() => setDialog('cancel')}>
            Cancel the invoice
          </Button>
        )}
        {open && Number(i.balance) > 0 && can('approve', 'Credit') && (
          <Button variant="outline" onClick={() => setDialog('writeoff')}>
            Write off what is owed
          </Button>
        )}
      </div>
      <div className="mt-3">
        <ErrorNote error={match.error} />
      </div>

      <ConfirmDialog
        open={dialog === 'cancel'}
        title={`Cancel invoice ${i.invoiceNo}?`}
        body="Use this when it was entered by mistake. It stops counting as money owed. An invoice that has had a payment cannot be cancelled."
        confirmLabel="Cancel the invoice"
        destructive
        busy={cancel.isPending}
        onCancel={done}
        onConfirm={() => reason.trim() && cancel.mutate()}
      >
        <Field label="Reason (required)" htmlFor="vi-cancel">
          <Textarea id="vi-cancel" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ErrorNote error={cancel.error} />
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'writeoff'}
        title={`Write off ${naira(i.balance)}?`}
        body={`GDAS gives up on paying this part of invoice ${i.invoiceNo}. It is recorded against your name.`}
        confirmLabel="Write off"
        destructive
        busy={writeOff.isPending}
        onCancel={done}
        onConfirm={() => reason.trim() && writeOff.mutate()}
      >
        <Field label="Reason (required)" htmlFor="vi-writeoff">
          <Textarea id="vi-writeoff" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ErrorNote error={writeOff.error} />
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'edit'}
        title="Change invoice details"
        body="The invoice is checked again after the change."
        confirmLabel="Save"
        busy={save.isPending}
        onCancel={done}
        onConfirm={() => save.mutate()}
      >
        <div className="grid gap-3">
          <Field label="Due date" htmlFor="vi-e-due">
            <Input
              id="vi-e-due"
              type="date"
              value={edit.dueDate}
              onChange={(e) => setEdit({ ...edit, dueDate: e.target.value })}
            />
          </Field>
          <Field label="VAT in the total (₦)" htmlFor="vi-e-vat">
            <Input
              id="vi-e-vat"
              inputMode="decimal"
              value={edit.vat}
              onChange={(e) => setEdit({ ...edit, vat: e.target.value })}
            />
          </Field>
          <Field label="Withholding tax (₦)" htmlFor="vi-e-wht">
            <Input
              id="vi-e-wht"
              inputMode="decimal"
              value={edit.wht}
              onChange={(e) => setEdit({ ...edit, wht: e.target.value })}
            />
          </Field>
          <Field label="Notes" htmlFor="vi-e-notes">
            <Input
              id="vi-e-notes"
              value={edit.notes}
              onChange={(e) => setEdit({ ...edit, notes: e.target.value })}
            />
          </Field>
          <ErrorNote error={save.error} />
        </div>
      </ConfirmDialog>
    </section>
  );
}

const Row = ({ k, v }: { k: string; v: string }) => (
  <div>
    <dt className="inline text-muted-foreground">{k}: </dt>
    <dd className="inline whitespace-pre-line">{v}</dd>
  </div>
);
