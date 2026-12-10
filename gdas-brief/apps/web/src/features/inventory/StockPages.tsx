import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CalendarClock,
  ClipboardCheck,
  Download,
  Lock,
  Package,
  RotateCcw,
  TrendingDown,
  Truck,
  Wallet,
} from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ConfirmDialog,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
} from '@/components/common/common';
import { Badge, Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ScanButton } from '@/components/common/ScanSheet';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { LockedField, LeafBadge } from '@/components/ui/leaf';
import { apiFetch } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { date, dateTime, label, naira, qty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { cn } from '@/lib/utils';
import { LocationSelect, useLocations } from './shared';
import { WhereElseButton } from './WhereElse';
import { useUrlState } from '@/lib/url-state';

interface StockItem {
  productId: string;
  name: string;
  sku: string;
  category: string;
  baseUom: string;
  locationId: string;
  locationName: string;
  qtyOnHand: string;
  packBreakdown: string;
  minLevel: string | null;
  isLow: boolean;
  /** How worried to be, from the server: out, out soon, low, or null (fine, or no reorder level set). */
  level?: 'OUT' | 'OUT_SOON' | 'LOW' | null;
  /** The selling price and what the other stores have. Quantities and selling prices only. */
  sellingPrice?: string | null;
  otherStores?: { locationName: string; qtyOnHand: string }[];
  /** Sent by a transfer and not yet received: coming here, and leaving here. */
  onTheWayIn?: string;
  onTheWayOut?: string;
  expiredBatchCount: number;
  nearExpiryBatchCount: number;
  hasBlockedBatch: boolean;
  nearestExpiry: string | null;
  avgCost?: string;
  stockValue?: string;
}

type Status = '' | 'OK' | 'LOW' | 'OUT_SOON' | 'ATTENTION';
interface Counts {
  all: number;
  ok: number;
  low: number;
  outSoon: number;
  /** Products whose nearest batch expires within 30 days. */
  expiring?: number;
}

/**
 * The four tiles across the top (templates/inventory.html): products in stock, low stock and expiring in 30 days filter the
 * list, and their counts do not change with the filter; stock value at cost is the green tile, for roles that get cost.
 */
function StatusTiles({
  status,
  expiring,
  counts,
  onPick,
  onExpiring,
  value,
}: {
  status: Status;
  expiring: boolean;
  counts: Counts | undefined;
  onPick: (s: Status) => void;
  onExpiring: () => void;
  /** The stock value at cost; null while it loads. Undefined for a role that does not get cost. */
  value: string | null | undefined;
}) {
  const tile = (pressed: boolean) =>
    cn(
      'kpi white min-h-[96px] items-start text-left transition-colors',
      pressed
        ? 'border-brand-bright shadow-[0_0_0_3px_rgba(76,174,27,.22)]'
        : 'hover:border-line-2',
    );
  return (
    <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
      <div role="group" aria-label="Show items by status" className="contents">
        <button
          type="button"
          aria-pressed={status === '' && !expiring}
          onClick={() => onPick('')}
          className={tile(status === '' && !expiring)}
        >
          <span className="kpi-label">
            <span className="kpi-ico">
              <Package className="size-3.5" aria-hidden />
            </span>
            Products in stock
          </span>
          <span className="kpi-value my-2.5">{counts ? counts.all : '—'}</span>
          <span className="kpi-cap">Everything you can see</span>
        </button>
        <button
          type="button"
          aria-pressed={status === 'ATTENTION' || status === 'LOW' || status === 'OUT_SOON'}
          onClick={() => onPick('ATTENTION')}
          className={tile(status === 'ATTENTION' || status === 'LOW' || status === 'OUT_SOON')}
        >
          <span className="kpi-label text-warn-fg">
            <span className="kpi-ico">
              <TrendingDown className="size-3.5" aria-hidden />
            </span>
            ▲ Low stock
          </span>
          <span className="kpi-value my-2.5">{counts ? counts.low + counts.outSoon : '—'}</span>
          <span className="kpi-cap">
            At or below the reorder level
            {counts?.outSoon ? ` · ${counts.outSoon} out or out soon` : ''}
          </span>
        </button>
        <button
          type="button"
          aria-pressed={expiring}
          onClick={onExpiring}
          className={tile(expiring)}
        >
          <span className="kpi-label">
            <span className="kpi-ico">
              <CalendarClock className="size-3.5" aria-hidden />
            </span>
            ! Expiring in 30 days
          </span>
          <span className="kpi-value my-2.5">{counts?.expiring ?? '—'}</span>
          <span className="kpi-cap">Sell first (FEFO)</span>
        </button>
      </div>
      {value !== undefined ? (
        <Link to="/inventory/valuation" className="kpi brand min-h-[96px] no-underline">
          <span className="kpi-label">
            <span className="kpi-ico">
              <Wallet className="size-3.5" aria-hidden />
            </span>
            Stock value at cost
          </span>
          <span className="kpi-value my-2.5">{value === null ? '—' : naira(value)}</span>
          <span className="kpi-cap">Weighted average cost</span>
        </Link>
      ) : (
        <div className="kpi white min-h-[96px]">
          <span className="kpi-label">
            <span className="kpi-ico">
              <Lock className="size-3.5" aria-hidden />
            </span>
            Stock value
          </span>
          <span className="kpi-cap mt-2.5">
            Cost and stock value aren&apos;t sent to your role.
          </span>
        </div>
      )}
    </div>
  );
}

const SEG: { status: Status; label: string }[] = [
  { status: '', label: 'All' },
  { status: 'LOW', label: '▲ Low' },
  { status: 'OUT_SOON', label: '● Out soon' },
];

/** The newest stock movements here (templates/inventory.html "Recent movements"): the ledger, append-only. Quantities only. */
function RecentMovements({ locationId }: { locationId?: string }) {
  const q = useGet<{
    items: {
      id: string;
      at: string;
      type: string;
      qty: string;
      isReversal: boolean;
      productId: string;
      productName: string;
      baseUom: string;
      locationName: string;
      createdByName: string | null;
    }[];
  }>('/stock/recent-movements', { locationId: locationId || undefined, limit: 6 });
  const items = q.data?.items ?? [];
  return (
    <section className="leaf-card p-[18px]" aria-labelledby="recent-moves">
      <div className="card-head mb-2">
        <div>
          <h2 id="recent-moves" className="card-title">
            Recent movements
          </h2>
          <p className="card-sub">Ledger · append-only</p>
        </div>
      </div>
      {q.isPending && <Loading />}
      {q.data && items.length === 0 && (
        <p className="text-[13px] text-ink-3">Nothing has moved yet.</p>
      )}
      <ol className="grid">
        {items.map((m) => {
          const up = !m.qty.startsWith('-');
          return (
            <li key={m.id} className="flex gap-3 py-2">
              <span
                className={cn(
                  'grid size-8 shrink-0 place-items-center rounded-full',
                  m.isReversal
                    ? 'bg-dark text-on-dark'
                    : up
                      ? 'bg-brand-bright text-white'
                      : 'bg-surface-3 text-ink-2',
                )}
                aria-hidden="true"
              >
                {m.isReversal ? (
                  <RotateCcw className="size-4" />
                ) : up ? (
                  <ArrowDownLeft className="size-4" />
                ) : (
                  <ArrowUpRight className="size-4" />
                )}
              </span>
              <span className="min-w-0">
                <Link
                  to={`/inventory/products/${m.productId}`}
                  className="block text-[13px] font-medium text-ink no-underline hover:underline"
                >
                  {m.isReversal ? 'Reversal · ' : ''}
                  {label(m.type)} {up ? '+' : '−'}
                  {qty(m.qty.replace('-', ''), m.baseUom)} {m.productName}
                </Link>
                <span className="block text-[11.5px] text-ink-3">
                  {m.locationName} · {dateTime(m.at)}
                  {m.createdByName ? ` · ${m.createdByName}` : ''}
                </span>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

const levelBadge = (i: StockItem) => {
  const level = i.level === undefined ? (i.isLow ? 'LOW' : null) : i.level;
  if (level === 'OUT') return <LeafBadge tone="out">Out</LeafBadge>;
  if (level === 'OUT_SOON') return <LeafBadge tone="out">Out soon</LeafBadge>;
  if (level === 'LOW') return <LeafBadge tone="low">Low</LeafBadge>;
  return <LeafBadge tone="ok">OK</LeafBadge>;
};

/** Transfers on the road now (templates/inventory.html "Transfers in transit"). Hidden when there are none. */
function TransfersInTransit() {
  const { can } = useAuth();
  const q = useGet<
    Page<{
      id: string;
      number: string;
      fromLocationName: string;
      toLocationName: string;
      lineCount: number;
    }>
  >('/transfers', { status: 'DISPATCHED', pageSize: 4 }, { enabled: can('read', 'Transfer') });
  const items = q.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <section className="leaf-card p-[18px]" aria-labelledby="in-transit">
      <div className="card-head mb-1">
        <div>
          <h2 id="in-transit" className="card-title">
            Transfers in transit
          </h2>
          <p className="card-sub">Sent, not yet received</p>
        </div>
        <Link
          to="/inventory/transfers"
          className="inline-flex min-h-10 items-center rounded-[9px] border border-line-2 bg-surface px-3 text-[12.5px] font-medium hover:bg-surface-2"
        >
          All transfers
        </Link>
      </div>
      <ul className="grid">
        {items.map((t) => (
          <li key={t.id} className="list-row">
            <span className="list-ico brand">
              <Truck className="size-4" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <Link
                to={`/inventory/transfers/${t.id}`}
                className="block text-[13px] font-medium text-brand-text underline-offset-4 hover:underline"
              >
                {t.number}
              </Link>
              <span className="block text-[11.5px] text-ink-3">
                {t.fromLocationName} → {t.toLocationName} · {t.lineCount}{' '}
                {t.lineCount === 1 ? 'item' : 'items'}
              </span>
            </span>
            <span className="chip info">→ In transit</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const keyOf = (i: Pick<StockItem, 'productId' | 'locationId'>) => `${i.productId}|${i.locationId}`;

/** What the selected rows can be turned into. A purchase order is drafted from the reorder list, so the products travel in the address. */
function BulkBar({
  rows,
  onClear,
  onDone,
}: {
  rows: StockItem[];
  onClear: () => void;
  onDone: () => void;
}) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const { locations } = useLocations();
  const qc = useQueryClient();
  const [setting, setSetting] = useState(false);
  const [level, setLevel] = useState('');

  const apply = useMutation({
    mutationFn: async () => {
      // Each product's reorder settings are replaced as a whole by the server, so read what is there and change only the chosen places.
      const byProduct = new Map<string, Set<string>>();
      for (const r of rows)
        byProduct.set(r.productId, (byProduct.get(r.productId) ?? new Set()).add(r.locationId));
      for (const [productId, places] of byProduct) {
        const current = await apiFetch<{
          items: {
            locationId: string;
            minLevel: string;
            reorderQty: string | null;
            coverDays: number | null;
          }[];
        }>(`/products/${productId}/reorder-settings`);
        const keep = current.items.filter((s) => !places.has(s.locationId));
        const kept = current.items.filter((s) => places.has(s.locationId));
        await apiFetch(`/products/${productId}/reorder-settings`, {
          method: 'PUT',
          body: {
            settings: [
              ...keep.map((s) => ({
                locationId: s.locationId,
                minLevel: s.minLevel,
                reorderQty: s.reorderQty,
                coverDays: s.coverDays,
              })),
              ...[...places].map((locationId) => {
                const was = kept.find((s) => s.locationId === locationId);
                return {
                  locationId,
                  minLevel: level,
                  reorderQty: was?.reorderQty ?? null,
                  coverDays: was?.coverDays ?? null,
                };
              }),
            ],
          },
        });
      }
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['/stock'] });
      setSetting(false);
      setLevel('');
      onDone();
    },
  });
  const validLevel = /^\d{1,12}(\.\d{1,3})?$/.test(level);

  const requestTransfer = () => {
    const stores = locations.filter((l) => l.type === 'STORE');
    const mine = [...new Set(rows.map((r) => r.locationId))];
    const here = mine.length === 1 ? mine[0]! : '';
    const others = stores.filter((l) => l.id !== here);
    void navigate('/inventory/transfers/new', {
      state: {
        // The form only needs to know what to ask for; the quantity is typed there.
        products: [...new Map(rows.map((r) => [r.productId, r])).values()].map((r) => ({
          id: r.productId,
          sku: r.sku,
          name: r.name,
          baseUom: r.baseUom,
          tracksBatch: false,
          allowDecimalQty: false,
          isActive: true,
          type: '',
          category: { id: '', name: r.category, kind: '' },
        })),
        toLocationId: here,
        fromLocationId: here && others.length === 1 ? others[0]!.id : '',
      },
    });
  };

  return (
    <div
      role="region"
      aria-label="Bulk actions"
      className="leaf-card mb-4 flex flex-wrap items-center gap-2.5 bg-primary px-3.5 py-2.5 text-primary-foreground"
    >
      <b>{rows.length} selected</b>
      {can('create', 'PurchaseOrder') && (
        <Button
          variant="cta"
          size="sm"
          onClick={() =>
            void navigate(
              `/purchasing/reorder?products=${[...new Set(rows.map((r) => r.productId))].join(',')}`,
            )
          }
        >
          Draft purchase order
        </Button>
      )}
      {can('create', 'Transfer') && (
        <Button variant="outline" size="sm" onClick={requestTransfer}>
          Request transfer
        </Button>
      )}
      {can('update', 'Product') && (
        <Button variant="outline" size="sm" onClick={() => setSetting(true)}>
          Set reorder level
        </Button>
      )}
      <Button
        variant="ghost"
        size="sm"
        className="text-primary-foreground hover:text-accent-foreground"
        onClick={onClear}
      >
        Clear
      </Button>
      <ConfirmDialog
        open={setting}
        title="Set reorder level"
        body={`The level applies to the ${rows.length} selected ${rows.length === 1 ? 'row' : 'rows'}, in each item's own unit. Stock at or below it shows as low.`}
        confirmLabel="Save level"
        busy={apply.isPending || !validLevel}
        onConfirm={() => apply.mutate()}
        onCancel={() => setSetting(false)}
      >
        <Field label="Reorder level" htmlFor="bulk-level">
          <Input
            id="bulk-level"
            inputMode="decimal"
            value={level}
            onChange={(e) => setLevel(e.target.value)}
          />
        </Field>
        <ErrorNote error={apply.error} />
      </ConfirmDialog>
    </div>
  );
}

/** Stock on hand (templates/inventory.html). Cost columns appear only when the server sent them (Admin and Ops). */
export function StockPage() {
  const { can } = useAuth();
  const [search] = useSearchParams();
  // The dashboard links here with ?status=ATTENTION (or the older ?lowOnly=true): everything at or below its reorder level.
  const { params, set } = useFilters(
    search.get('status') ?? (search.get('lowOnly') === 'true' ? 'ATTENTION' : ''),
  );
  const [page, setPage] = useUrlState('page', 1);
  const [picked, setPicked] = useState<Record<string, StockItem>>({});
  const { locations } = useLocations();
  const categories = useGet<{ items: { id: string; name: string }[] }>('/categories');
  const status = (params.status ?? '') as Status;
  const list = useGet<Page<StockItem> & { counts?: Counts }>('/stock', {
    q: params.q,
    locationId: params.locationId,
    categoryId: params.categoryId,
    status: status || undefined,
    expiringWithinDays: params.expiring ? Number(params.expiring) : undefined,
    page,
    pageSize: 50,
  });
  const items = list.data?.items ?? [];
  const showCost = items.some((i) => i.avgCost !== undefined);
  // The green tile: what the stock is worth at cost. Asked for only by roles that may see cost; the server checks again.
  const value = useGet<Valuation>(
    '/inventory/valuation',
    { locationId: params.locationId || undefined },
    { enabled: showCost },
  );
  const manyPlaces = new Set(items.map((i) => i.locationId)).size > 1;
  // One other store gets its own column, named after it, as in the design; more than one share an "Other stores" column.
  const otherNames = [
    ...new Set(items.flatMap((i) => (i.otherStores ?? []).map((o) => o.locationName))),
  ];
  const otherHeader = otherNames.length === 1 ? otherNames[0]! : 'Other stores';
  const place = locations.find((l) => l.id === params.locationId)?.name ?? 'All my locations';
  const chosen = Object.values(picked);
  const onPage = items.map(keyOf);
  const allOnPage = onPage.length > 0 && onPage.every((k) => picked[k]);
  const someOnPage = onPage.some((k) => picked[k]);
  const toggle = (i: StockItem) =>
    setPicked((p) => {
      const next = { ...p };
      if (next[keyOf(i)]) delete next[keyOf(i)];
      else next[keyOf(i)] = i;
      return next;
    });
  const toggleAll = () =>
    setPicked((p) => {
      const next = { ...p };
      for (const i of items)
        if (allOnPage) delete next[keyOf(i)];
        else next[keyOf(i)] = i;
      return next;
    });
  const pick = (s: Status) => {
    setPage(1);
    set({ status: s });
  };

  return (
    <section>
      <PageHeader
        title="Stock on hand"
        description="Calculated from the stock movement ledger. Stock is never typed in: corrections are reversing movements."
        actions={
          <>
            {can('create', 'StockCount') && (
              <Button variant="outline" size="sm" asChild>
                <Link to="/inventory/counts/new">
                  <ClipboardCheck aria-hidden />
                  Start stock count
                </Link>
              </Button>
            )}
            {can('create', 'Transfer') && (
              <Button variant="outline" size="sm" asChild>
                <Link to="/inventory/transfers/new">
                  <ArrowLeftRight aria-hidden />
                  New transfer
                </Link>
              </Button>
            )}
            {can('read', 'GoodsReceipt') && (
              <Button variant="outline" size="sm" asChild>
                <Link to="/purchasing/receiving">
                  <Truck aria-hidden />
                  Receive goods
                </Link>
              </Button>
            )}
            <Button
              size="sm"
              disabled={items.length === 0}
              onClick={() => downloadCsv(items, showCost)}
            >
              <Download aria-hidden />
              Export
            </Button>
          </>
        }
      />
      {locations.length > 1 && (
        <nav aria-label="Location" className="tabs mb-4">
          <button
            type="button"
            aria-pressed={!params.locationId}
            className={!params.locationId ? 'on' : undefined}
            onClick={() => {
              setPage(1);
              set({ locationId: '' });
            }}
          >
            All my locations
          </button>
          {locations.map((l) => (
            <button
              key={l.id}
              type="button"
              aria-pressed={params.locationId === l.id}
              className={params.locationId === l.id ? 'on' : undefined}
              onClick={() => {
                setPage(1);
                set({ locationId: l.id });
              }}
            >
              {l.name}
            </button>
          ))}
        </nav>
      )}
      <StatusTiles
        status={status}
        expiring={params.expiring === '30'}
        counts={list.data?.counts}
        onPick={(st) => {
          set({ expiring: '' });
          pick(st);
        }}
        onExpiring={() => {
          setPage(1);
          set({ status: '', expiring: '30' });
        }}
        value={!showCost ? undefined : (value.data?.valuation.total ?? null)}
      />
      {status === 'ATTENTION' && (
        <p className="mb-4 flex flex-wrap items-center gap-3 text-sm font-bold">
          Showing everything at or below its reorder level.
          <Button variant="outline" size="sm" onClick={() => pick('')}>
            Show all
          </Button>
        </p>
      )}
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0">
          <div className="mb-4 flex flex-wrap items-end gap-3">
            <Field label="Search" htmlFor="stock-q" className="min-w-64 flex-1">
              <Input
                id="stock-q"
                value={params.q ?? ''}
                onChange={(e) => {
                  setPage(1);
                  set({ q: e.target.value });
                }}
                placeholder="Name, SKU or barcode"
              />
            </Field>
            <ScanButton
              onCode={(code) => {
                setPage(1);
                set({ q: code });
              }}
            />
            {locations.length <= 1 && (
              <Field label="Location" htmlFor="stock-location">
                <LocationSelect
                  id="stock-location"
                  label="Location"
                  includeAll="All my locations"
                  value={params.locationId ?? ''}
                  onChange={(v) => {
                    setPage(1);
                    set({ locationId: v });
                  }}
                />
              </Field>
            )}
            <Field label="Category" htmlFor="stock-category">
              <Select
                id="stock-category"
                value={params.categoryId ?? ''}
                onChange={(e) => {
                  setPage(1);
                  set({ categoryId: e.target.value });
                }}
              >
                <option value="">All categories</option>
                {categories.data?.items.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <div role="group" aria-label="Show" className="seg self-end">
              {SEG.map((o) => (
                <button
                  key={o.label}
                  type="button"
                  aria-pressed={status === o.status}
                  onClick={() => pick(o.status)}
                >
                  {o.label}
                </button>
              ))}
            </div>
            <Field label="Expiring within" htmlFor="stock-expiring">
              <Select
                id="stock-expiring"
                value={params.expiring ?? ''}
                onChange={(e) => {
                  setPage(1);
                  set({ expiring: e.target.value });
                }}
              >
                <option value="">Any time</option>
                <option value="30">30 days</option>
                <option value="90">90 days</option>
                <option value="0">Already expired or today</option>
              </Select>
            </Field>
          </div>
          {chosen.length > 0 && (
            <BulkBar rows={chosen} onClear={() => setPicked({})} onDone={() => setPicked({})} />
          )}
          {list.isPending && <Loading />}
          <ErrorNote error={list.error} />
          {list.data && items.length === 0 && (
            <Empty
              title="No stock matches"
              hint="Try clearing a filter. Stock appears here after opening stock is imported or goods are received."
            />
          )}
          {items.length > 0 && !showCost && (
            <LockedField className="mb-4">
              Average cost and stock value aren&apos;t sent to your role.
            </LockedField>
          )}
          {items.length > 0 && (
            <Table>
              <caption className="p-3 text-left text-sm font-bold">
                {place} · stock is calculated from movements, never typed in
              </caption>
              <thead>
                <tr>
                  <Th className="w-12">
                    <label className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center">
                      <input
                        type="checkbox"
                        className="size-5 accent-primary"
                        aria-label="Select all on this page"
                        checked={allOnPage}
                        ref={(el) => {
                          if (el) el.indeterminate = someOnPage && !allOnPage;
                        }}
                        onChange={toggleAll}
                      />
                    </label>
                  </Th>
                  <Th>Product</Th>
                  <Th className="text-right">On hand</Th>
                  <Th className="text-right">Reorder at</Th>
                  <Th>Nearest expiry</Th>
                  <Th>Status</Th>
                  <Th className="text-right">{otherHeader}</Th>
                  {showCost && <Th className="text-right">Average cost</Th>}
                  {showCost && <Th className="text-right">Value</Th>}
                  <Th className="text-right">Price</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={keyOf(i)} className={cn(picked[keyOf(i)] && 'bg-accent/40')}>
                    <Td>
                      <label className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center">
                        <input
                          type="checkbox"
                          className="size-5 accent-primary"
                          aria-label={`Select ${i.name}${manyPlaces ? ` at ${i.locationName}` : ''}`}
                          checked={Boolean(picked[keyOf(i)])}
                          onChange={() => toggle(i)}
                        />
                      </label>
                    </Td>
                    <Td>
                      <Link
                        className="font-semibold text-primary underline-offset-4 hover:underline"
                        to={`/inventory/products/${i.productId}`}
                      >
                        {i.name}
                      </Link>
                      <div className="text-[11.5px] text-ink-3">
                        {manyPlaces && (
                          <span className="font-medium text-ink-2">{i.locationName} · </span>
                        )}
                        {i.category} · <span className="tabular-nums">{i.sku}</span>
                      </div>
                    </Td>
                    <Td className="text-right tabular-nums">
                      <div className="font-semibold">{qty(i.qtyOnHand, i.baseUom)}</div>
                      {i.packBreakdown &&
                        i.packBreakdown !== `${i.qtyOnHand} ${i.baseUom.toLowerCase()}` && (
                          <div className="text-xs text-muted-foreground">{i.packBreakdown}</div>
                        )}
                      {i.onTheWayIn && Number(i.onTheWayIn) > 0 && (
                        <div className="text-xs font-semibold text-info-fg">
                          +{qty(i.onTheWayIn)} on the way in
                        </div>
                      )}
                      {i.onTheWayOut && Number(i.onTheWayOut) > 0 && (
                        <div className="text-xs text-muted-foreground">
                          {qty(i.onTheWayOut)} sent, not yet received
                        </div>
                      )}
                    </Td>
                    <Td className="text-right tabular-nums">
                      {i.minLevel ? qty(i.minLevel) : '—'}
                    </Td>
                    <Td className="whitespace-nowrap">
                      {i.nearestExpiry ? date(i.nearestExpiry) : '—'}
                    </Td>
                    <Td>
                      <div className="flex flex-wrap gap-1">
                        {levelBadge(i)}
                        {i.expiredBatchCount > 0 && (
                          <Badge tone="bad">{i.expiredBatchCount} expired</Badge>
                        )}
                        {i.nearExpiryBatchCount > 0 && (
                          <Badge tone="warn">{i.nearExpiryBatchCount} expiring soon</Badge>
                        )}
                        {i.hasBlockedBatch && <Badge tone="bad">Blocked batch</Badge>}
                      </div>
                    </Td>
                    <Td className="text-right tabular-nums">
                      {(i.otherStores ?? []).length === 0
                        ? '—'
                        : otherNames.length === 1
                          ? qty(i.otherStores![0]!.qtyOnHand)
                          : i
                              .otherStores!.map((o) => `${o.locationName} ${qty(o.qtyOnHand)}`)
                              .join(', ')}
                    </Td>
                    {showCost && <Td className="text-right tabular-nums">{naira(i.avgCost)}</Td>}
                    {showCost && <Td className="text-right tabular-nums">{naira(i.stockValue)}</Td>}
                    <Td className="text-right tabular-nums">
                      {i.sellingPrice ? naira(i.sellingPrice) : '—'}
                    </Td>
                    <Td className="text-right">
                      <WhereElseButton
                        productId={i.productId}
                        productName={i.name}
                        here={i.locationId}
                        label="Where else?"
                      />{' '}
                      <Link
                        className="font-bold text-primary underline underline-offset-4"
                        to={`/inventory/products/${i.productId}`}
                      >
                        Ledger
                        <span className="sr-only"> for {i.name}</span>
                      </Link>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          {list.data && (
            <Pagination page={page} pageSize={50} total={list.data.total} onPage={setPage} />
          )}
        </div>
        <aside className="grid gap-4" aria-label="Movements and transfers">
          <RecentMovements locationId={params.locationId} />
          <TransfersInTransit />
        </aside>
      </div>
    </section>
  );
}

/** The rows on screen as a CSV file: quantities always, cost and value only when the server sent them. */
function downloadCsv(items: StockItem[], withCost: boolean) {
  const head = [
    'Product',
    'SKU',
    'Category',
    'Location',
    'On hand',
    'Unit',
    'Reorder at',
    'Nearest expiry',
  ];
  if (withCost) head.push('Average cost', 'Value');
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = [head.join(',')].concat(
    items.map((i) =>
      [
        i.name,
        i.sku,
        i.category,
        i.locationName,
        i.qtyOnHand,
        i.baseUom.toLowerCase(),
        i.minLevel ?? '',
        i.nearestExpiry ? String(i.nearestExpiry).slice(0, 10) : '',
        ...(withCost ? [i.avgCost ?? '', i.stockValue ?? ''] : []),
      ]
        .map((v) => esc(String(v)))
        .join(','),
    ),
  );
  const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'stock-on-hand.csv';
  a.click();
  URL.revokeObjectURL(url);
}

/** Filter choices are kept while you stay on the page. */
function useFilters(initialStatus = '') {
  const [state, setState] = useState<Record<string, string>>(
    initialStatus ? { status: initialStatus } : {},
  );
  return { params: state, set: (p: Record<string, string>) => setState((s) => ({ ...s, ...p })) };
}

interface StockCardData {
  product: {
    id: string;
    name: string;
    sku: string;
    baseUom: string;
    category: string;
    tracksBatch: boolean;
  };
  locations: {
    locationId: string;
    locationName: string;
    qtyOnHand: string;
    packBreakdown: string;
    minLevel: string | null;
    isLow: boolean;
    avgCost?: string;
    stockValue?: string;
    batches: {
      batchId: string;
      batchNo: string;
      expiryDate: string | null;
      qty: string;
      isBlocked: boolean;
      blockedReason: string | null;
      isExpired: boolean;
    }[];
  }[];
}
interface Movement {
  id: string;
  at: string;
  type: string;
  qty: string;
  balanceAfter: string;
  locationName: string;
  batchNo: string | null;
  refType: string;
  reason: string | null;
  createdByName: string | null;
  unitCost?: string;
  totalCost?: string;
}

/** Product stock card: balances per location with batches, then the full movement history. */
export function ProductStockCardPage() {
  const { productId = '' } = useParams();
  const { can } = useAuth();
  const [page, setPage] = useUrlState('page', 1);
  const [locationId, setLocationId] = useUrlState('locationId', '');
  const card = useGet<StockCardData>(`/stock/${productId}/locations`);
  const moves = useGet<Page<Movement>>(`/stock/${productId}/movements`, {
    locationId,
    page,
    pageSize: 25,
  });
  const canBlock = can('update', 'Batch');
  const [blocking, setBlocking] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const block = useAction<unknown, { id: string; block: boolean }>(
    ({ id, block: b }) => ({ path: `/batches/${id}/${b ? 'block' : 'unblock'}`, body: { reason } }),
    {
      invalidate: ['/stock', '/batches'],
      onSuccess: () => {
        setBlocking(null);
        setReason('');
      },
    },
  );
  const showCost = moves.data?.items.some((m) => m.unitCost !== undefined) ?? false;

  return (
    <section>
      <PageHeader
        title={card.data?.product.name ?? 'Stock card'}
        description={
          card.data ? `${card.data.product.sku} · ${card.data.product.category}` : undefined
        }
        back={{ to: '/inventory', label: 'Stock' }}
      />
      {card.isPending && <Loading />}
      <ErrorNote error={card.error} />
      <div className="grid gap-4">
        {card.data?.locations.length === 0 && <Empty title="No stock at your locations" />}
        {card.data?.locations.map((l) => (
          <Card key={l.locationId}>
            <CardHeader className="pb-2">
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                {l.locationName}
                {l.isLow && <Badge tone="warn">Low stock</Badge>}
              </CardTitle>
              <p className="text-2xl font-semibold tabular-nums">
                {qty(l.qtyOnHand, card.data!.product.baseUom)}
              </p>
              {l.packBreakdown && (
                <p className="text-sm text-muted-foreground">{l.packBreakdown}</p>
              )}
              {l.avgCost !== undefined && (
                <p className="text-sm text-muted-foreground">
                  Average cost {naira(l.avgCost)} · value {naira(l.stockValue)}
                </p>
              )}
            </CardHeader>
            {l.batches.length > 0 && (
              <CardContent>
                <Table>
                  <thead>
                    <tr>
                      <Th>Batch</Th>
                      <Th>Expiry</Th>
                      <Th className="text-right">Quantity</Th>
                      <Th>Status</Th>
                      {canBlock && <Th />}
                    </tr>
                  </thead>
                  <tbody>
                    {l.batches.map((b) => (
                      <tr key={b.batchId}>
                        <Td>{b.batchNo}</Td>
                        <Td>{date(b.expiryDate)}</Td>
                        <Td className="text-right tabular-nums">{qty(b.qty)}</Td>
                        <Td>
                          {b.isBlocked ? (
                            <Badge tone="bad">
                              Blocked{b.blockedReason ? `: ${b.blockedReason}` : ''}
                            </Badge>
                          ) : b.isExpired ? (
                            <Badge tone="bad">Expired</Badge>
                          ) : (
                            <span className="text-muted-foreground">OK</span>
                          )}
                        </Td>
                        {canBlock && (
                          <Td>
                            {blocking === b.batchId ? (
                              <div className="flex min-w-60 gap-2">
                                <Input
                                  aria-label="Reason"
                                  placeholder="Reason"
                                  value={reason}
                                  onChange={(e) => setReason(e.target.value)}
                                />
                                <Button
                                  size="sm"
                                  disabled={reason.trim().length < 3 || block.isPending}
                                  onClick={() =>
                                    block.mutate({ id: b.batchId, block: !b.isBlocked })
                                  }
                                >
                                  {b.isBlocked ? 'Unblock' : 'Block'}
                                </Button>
                                <Button size="sm" variant="ghost" onClick={() => setBlocking(null)}>
                                  Cancel
                                </Button>
                              </div>
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setBlocking(b.batchId)}
                              >
                                {b.isBlocked ? 'Unblock' : 'Block batch'}
                              </Button>
                            )}
                          </Td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </Table>
                {blocking && <ErrorNote error={block.error} />}
              </CardContent>
            )}
          </Card>
        ))}
      </div>

      <h2 className="mb-3 mt-8 text-lg font-semibold">Movement history</h2>
      <div className="mb-3 max-w-xs">
        <LocationSelect
          id="move-location"
          label="Location"
          includeAll="All my locations"
          value={locationId}
          onChange={(v) => {
            setPage(1);
            setLocationId(v);
          }}
        />
      </div>
      {moves.isPending && <Loading />}
      <ErrorNote error={moves.error} />
      {moves.data && moves.data.items.length === 0 && <Empty title="No movements yet" />}
      {moves.data && moves.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>When</Th>
              <Th>Type</Th>
              <Th>Location</Th>
              <Th className="text-right">Change</Th>
              <Th className="text-right">Balance</Th>
              {showCost && <Th className="text-right">Unit cost</Th>}
              {showCost && <Th className="text-right">Total cost</Th>}
              <Th>By</Th>
            </tr>
          </thead>
          <tbody>
            {moves.data.items.map((m) => (
              <tr key={m.id}>
                <Td className="whitespace-nowrap">{dateTime(m.at)}</Td>
                <Td>
                  {label(m.type)}
                  {m.batchNo && (
                    <div className="text-xs text-muted-foreground">Batch {m.batchNo}</div>
                  )}
                  {m.reason && <div className="text-xs text-muted-foreground">{m.reason}</div>}
                </Td>
                <Td>{m.locationName}</Td>
                <Td
                  className={`text-right tabular-nums ${m.qty.startsWith('-') ? 'text-destructive' : ''}`}
                >
                  {m.qty.startsWith('-') ? '' : '+'}
                  {qty(m.qty)}
                </Td>
                <Td className="text-right tabular-nums">{qty(m.balanceAfter)}</Td>
                {showCost && <Td className="text-right tabular-nums">{naira(m.unitCost)}</Td>}
                {showCost && <Td className="text-right tabular-nums">{naira(m.totalCost)}</Td>}
                <Td>{m.createdByName ?? '—'}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {moves.data && (
        <Pagination page={page} pageSize={25} total={moves.data.total} onPage={setPage} />
      )}
    </section>
  );
}

interface BatchRow {
  batchId: string;
  batchNo: string;
  product: { id: string; sku: string; name: string };
  locationName: string;
  qty: string;
  expiryDate: string | null;
  isBlocked: boolean;
  blockedReason: string | null;
  isExpired: boolean;
}

export function BatchesPage() {
  const [filter, setFilter] = useUrlState('filter', 'expiring');
  const [page, setPage] = useUrlState('page', 1);
  const q = useGet<Page<BatchRow>>('/batches', {
    expiringWithinDays: filter === 'expiring' ? 90 : undefined,
    expired: filter === 'expired' ? true : undefined,
    blocked: filter === 'blocked' ? true : undefined,
    page,
    pageSize: 50,
  });
  return (
    <section>
      <PageHeader
        title="Batches"
        description="Batches with stock on hand. Expired and blocked batches cannot be sold; they can only be written off or returned to the vendor."
      />
      <div className="mb-4 max-w-xs">
        <Select
          aria-label="Show"
          value={filter}
          onChange={(e) => {
            setPage(1);
            setFilter(e.target.value);
          }}
        >
          <option value="expiring">Expiring in 90 days</option>
          <option value="expired">Expired</option>
          <option value="blocked">Blocked</option>
          <option value="all">All batches</option>
        </Select>
      </div>
      {q.isPending && <Loading />}
      <ErrorNote error={q.error} />
      {q.data && q.data.items.length === 0 && <Empty title="No batches match" />}
      {q.data && q.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Product</Th>
              <Th>Batch</Th>
              <Th>Location</Th>
              <Th>Expiry</Th>
              <Th className="text-right">Quantity</Th>
              <Th>Status</Th>
            </tr>
          </thead>
          <tbody>
            {q.data.items.map((b) => (
              <tr key={`${b.batchId}-${b.locationName}`}>
                <Td>
                  <Link
                    className="text-primary underline-offset-4 hover:underline"
                    to={`/inventory/products/${b.product.id}`}
                  >
                    {b.product.name}
                  </Link>
                </Td>
                <Td>{b.batchNo}</Td>
                <Td>{b.locationName}</Td>
                <Td>{date(b.expiryDate)}</Td>
                <Td className="text-right tabular-nums">{qty(b.qty)}</Td>
                <Td>
                  {b.isBlocked ? (
                    <Badge tone="bad">Blocked</Badge>
                  ) : b.isExpired ? (
                    <Badge tone="bad">Expired</Badge>
                  ) : (
                    <span className="text-muted-foreground">OK</span>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {q.data && <Pagination page={page} pageSize={50} total={q.data.total} onPage={setPage} />}
    </section>
  );
}

interface Valuation {
  asOf: string;
  valuation: {
    total: string;
    byLocation: { locationId: string; locationName: string; value: string }[];
    byCategory: { category: string; value: string }[];
  };
}

export function ValuationPage() {
  const [asOf, setAsOf] = useState('');
  const [locationId, setLocationId] = useState('');
  const q = useGet<Valuation>('/inventory/valuation', { asOf: asOf || undefined, locationId });
  return (
    <section>
      <PageHeader
        title="Stock value"
        description="Quantity on hand times average cost, now or as of an earlier date."
      />
      <div className="mb-4 grid max-w-xl gap-3 sm:grid-cols-2">
        <Field label="Location" htmlFor="val-location">
          <LocationSelect
            id="val-location"
            label="Location"
            includeAll="All locations"
            value={locationId}
            onChange={setLocationId}
          />
        </Field>
        <Field label="As of" htmlFor="val-date" hint="Leave blank for today.">
          <Input id="val-date" type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
        </Field>
      </div>
      {q.isPending && <Loading />}
      <ErrorNote error={q.error} />
      {q.data && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card className="md:col-span-2">
            <CardContent className="p-5">
              <p className="text-sm text-muted-foreground">Total stock value</p>
              <p className="text-3xl font-semibold tabular-nums">{naira(q.data.valuation.total)}</p>
            </CardContent>
          </Card>
          <Table>
            <thead>
              <tr>
                <Th>Location</Th>
                <Th className="text-right">Value</Th>
              </tr>
            </thead>
            <tbody>
              {q.data.valuation.byLocation.map((r) => (
                <tr key={r.locationId}>
                  <Td>{r.locationName}</Td>
                  <Td className="text-right tabular-nums">{naira(r.value)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Table>
            <thead>
              <tr>
                <Th>Category</Th>
                <Th className="text-right">Value</Th>
              </tr>
            </thead>
            <tbody>
              {q.data.valuation.byCategory.map((r) => (
                <tr key={r.category}>
                  <Td>{r.category}</Td>
                  <Td className="text-right tabular-nums">{naira(r.value)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </section>
  );
}
