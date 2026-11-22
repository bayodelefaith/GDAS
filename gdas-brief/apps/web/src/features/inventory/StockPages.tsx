import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Empty, ErrorNote, Loading, PageHeader, Pagination } from '@/components/common/common';
import { Badge, Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuth } from '@/lib/auth';
import { date, dateTime, label, naira, qty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { LocationSelect } from './shared';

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
  expiredBatchCount: number;
  nearExpiryBatchCount: number;
  hasBlockedBatch: boolean;
  nearestExpiry: string | null;
  avgCost?: string;
  stockValue?: string;
}

/** Stock on hand. Cost columns appear only when the server sent them (Admin and Ops). */
export function StockPage() {
  const { params, set } = useFilters();
  const [page, setPage] = useState(1);
  const categories = useGet<{ items: { id: string; name: string }[] }>('/categories');
  const list = useGet<Page<StockItem>>('/stock', {
    q: params.q,
    locationId: params.locationId,
    categoryId: params.categoryId,
    lowOnly: params.lowOnly === 'true' ? true : undefined,
    expiringWithinDays: params.expiring ? Number(params.expiring) : undefined,
    page,
    pageSize: 50,
  });
  const showCost = list.data?.items.some((i) => i.avgCost !== undefined) ?? false;

  return (
    <section>
      <PageHeader
        title="Stock on hand"
        description="What is on the shelves, by location. Counts here come from the movement ledger, never typed in."
      />
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="Search" htmlFor="stock-q">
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
        <label className="flex items-end gap-2 pb-2 text-sm">
          <input
            type="checkbox"
            checked={params.lowOnly === 'true'}
            onChange={(e) => {
              setPage(1);
              set({ lowOnly: e.target.checked ? 'true' : '' });
            }}
          />
          Low stock only
        </label>
      </div>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data && list.data.items.length === 0 && (
        <Empty
          title="No stock matches"
          hint="Try clearing a filter. Stock appears here after opening stock is imported or goods are received."
        />
      )}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Product</Th>
              <Th>Location</Th>
              <Th className="text-right">On hand</Th>
              <Th>Status</Th>
              {showCost && <Th className="text-right">Average cost</Th>}
              {showCost && <Th className="text-right">Value</Th>}
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((i) => (
              <tr key={`${i.productId}-${i.locationId}`}>
                <Td>
                  <Link
                    className="font-medium text-primary underline-offset-4 hover:underline"
                    to={`/inventory/products/${i.productId}`}
                  >
                    {i.name}
                  </Link>
                  <div className="text-xs text-muted-foreground">
                    {i.sku} · {i.category}
                  </div>
                </Td>
                <Td>{i.locationName}</Td>
                <Td className="text-right tabular-nums">
                  <div>{qty(i.qtyOnHand, i.baseUom)}</div>
                  {i.packBreakdown &&
                    i.packBreakdown !== `${i.qtyOnHand} ${i.baseUom.toLowerCase()}` && (
                      <div className="text-xs text-muted-foreground">{i.packBreakdown}</div>
                    )}
                </Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    {i.isLow && <Badge tone="warn">Low stock</Badge>}
                    {i.expiredBatchCount > 0 && (
                      <Badge tone="bad">{i.expiredBatchCount} expired</Badge>
                    )}
                    {i.nearExpiryBatchCount > 0 && (
                      <Badge tone="warn">{i.nearExpiryBatchCount} expiring soon</Badge>
                    )}
                    {i.hasBlockedBatch && <Badge tone="bad">Blocked batch</Badge>}
                    {!i.isLow &&
                      !i.expiredBatchCount &&
                      !i.nearExpiryBatchCount &&
                      !i.hasBlockedBatch && <span className="text-muted-foreground">OK</span>}
                  </div>
                </Td>
                {showCost && <Td className="text-right tabular-nums">{naira(i.avgCost)}</Td>}
                {showCost && <Td className="text-right tabular-nums">{naira(i.stockValue)}</Td>}
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {list.data && (
        <Pagination page={page} pageSize={50} total={list.data.total} onPage={setPage} />
      )}
    </section>
  );
}

/** Filter choices are kept while you stay on the page. */
function useFilters() {
  const [state, setState] = useState<Record<string, string>>({});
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
  const [page, setPage] = useState(1);
  const [locationId, setLocationId] = useState('');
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
  const [filter, setFilter] = useState('expiring');
  const [page, setPage] = useState(1);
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
