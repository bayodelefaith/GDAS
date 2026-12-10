import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  CalendarDays,
  KanbanSquare,
  List,
  Plus,
  Scale,
  ShoppingBasket,
  TriangleAlert,
  UserCheck,
  Trash2,
  Truck,
} from 'lucide-react';
import { SUPPLY_STATUSES, dec } from '@gdas/shared';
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
import { Kpi, LockedField } from '@/components/ui/leaf';
import { ApiError } from '@/lib/api-client';
import { date, label, qty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { cn } from '@/lib/utils';
import { DocumentButton } from '../common/DocumentButton';
import { LocationSelect, ProductPicker, type ProductRow } from '../inventory/shared';
import { Facts, Panel, StatusPill } from '../farms/shared';
import { DeliveryPanel, MoneyPanel, SourcingPanel, TransportPanel } from './OrderPanels';
import { type Order, useBuyers, useIsManager } from './shared';
import { WaitingHere } from '@/offline/FieldUi';
import { useUrlState } from '@/lib/url-state';

/** A board row is the whole order (the list returns lines with what was sourced, trips, waste and acceptance). */
type OrderRow = Order;

/** The board's columns (templates/supply.html): the orders still moving, by where they are. */
const BOARD = [
  { status: 'ORDERED', title: 'Requested' },
  { status: 'SOURCED', title: 'Sourced' },
  { status: 'DISPATCHED', title: 'On a trip' },
  { status: 'DELIVERED', title: 'Delivered' },
] as const;

function useColumn(status: string) {
  return useGet<Page<OrderRow>>('/supply-orders', { status, pageSize: 50 });
}

interface SupplySummary {
  dueSoon: { count: number; toOwnStores: number; toBuyers: number };
  deliveredThisWeek: { kg: string; orders: number };
  sourcingGap: {
    kg: string;
    first: { product: string; kg: string; requiredDate: string | null } | null;
  };
  waste: { pct: string | null; lastWeekPct: string | null };
}

const forWhom = (o: Pick<OrderRow, 'customerName' | 'destinationType'>) =>
  o.customerName ?? (o.destinationType === 'OWN_STORE' ? 'Our own store' : 'Buyer');
const sumKg = (xs: (string | null | undefined)[]) => xs.reduce((s, x) => s.plus(x ?? 0), dec(0));
/** Share of `part` in `whole` as a 0-100 width, for a progress bar (display only). */
const pctOf = (part: ReturnType<typeof dec>, whole: ReturnType<typeof dec>) =>
  whole.isZero() ? 0 : Math.min(100, part.div(whole).times(100).toNumber());

/** A supply order card (template `.task`): number, who it is for, the produce, when it is wanted and how far along. */
function OrderCard({ o, on, onPick }: { o: OrderRow; on: boolean; onPick: () => void }) {
  const asked = sumKg(o.lines.map((l) => l.qtyRequestedKg));
  const sourced = sumKg(o.lines.map((l) => l.qtySourcedKg));
  const trip = o.trips[o.trips.length - 1];
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onPick}
      className={cn('task-card text-left', on && 'border-brand-bright')}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="text-[11.5px] text-ink-3">{o.number}</span>
        <StatusPill status={o.status} />
      </span>
      <span className="text-[13.5px] font-medium">{forWhom(o)}</span>
      <span className="text-xs text-ink-3">
        {o.status === 'DELIVERED' && o.lines.some((l) => l.qtyAcceptedKg !== null)
          ? `${qty(sumKg(o.lines.map((l) => l.qtyAcceptedKg)).toString())} kg accepted · ${qty(sumKg(o.lines.map((l) => l.qtyRejectedKg)).toString())} kg rejected`
          : o.lines.map((l) => `${l.productName} ${qty(l.qtyRequestedKg)} kg`).join(' · ')}
      </span>
      {o.requiredDate && o.status !== 'DELIVERED' && (
        <span className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-2">
          <CalendarDays className="size-3.5" aria-hidden />
          Required {date(o.requiredDate)}
        </span>
      )}
      {o.status === 'ORDERED' && sourced.gt(0) && (
        <span className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-2">
          <ShoppingBasket className="size-3.5" aria-hidden />
          {qty(sourced.toString())} of {qty(asked.toString())} kg sourced
        </span>
      )}
      {o.status === 'DISPATCHED' && trip && (
        <span className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-2">
          <Truck className="size-3.5" aria-hidden />
          {trip.tripNumber}
        </span>
      )}
      {o.status === 'DELIVERED' && o.acceptance && (
        <span className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-2">
          <UserCheck className="size-3.5" aria-hidden />
          Received by {o.acceptance.receivedByName}
        </span>
      )}
      {['ORDERED', 'SOURCED'].includes(o.status) && (
        <span className="progress mt-1" aria-hidden>
          <span style={{ width: `${pctOf(sourced, asked)}%` }} />
        </span>
      )}
    </button>
  );
}

/** The order picked on the board (templates/supply.html right-hand panel): its lines, sourcing and waste, and the next step. */
function OrderPanel({ o }: { o: OrderRow }) {
  const [tab, setTab] = useState<'lines' | 'sourcing' | 'waste'>('lines');
  const sourcings = o.lines.flatMap((l) =>
    l.sourcings.map((x) => ({ ...x, product: l.productName })),
  );
  const trip = o.trips[o.trips.length - 1];
  const kgOrDash = (xs: (string | null)[]) =>
    xs.every((x) => x === null) ? '—' : `${qty(sumKg(xs).toString())} kg`;
  return (
    <aside
      className="leaf-card p-[18px] xl:sticky xl:top-[76px]"
      aria-label="Selected supply order"
    >
      <div className="card-head">
        <div className="min-w-0">
          <p className="text-[11.5px] text-ink-3">{o.number}</p>
          <h2 className="text-[17px] font-semibold">{forWhom(o)}</h2>
          <p className="card-sub">
            {o.requiredDate ? `Required ${date(o.requiredDate)}` : 'No date given'} ·{' '}
            {o.destinationType === 'OWN_STORE' ? 'our own store' : 'external buyer'}
          </p>
        </div>
        <StatusPill status={o.status} />
      </div>
      <nav aria-label="Order details" className="tabs mb-3">
        {(
          [
            ['lines', 'Lines'],
            ['sourcing', 'Sourcing'],
            ['waste', 'Waste'],
          ] as const
        ).map(([k, name]) => (
          <button
            key={k}
            type="button"
            aria-pressed={tab === k}
            className={tab === k ? 'on' : undefined}
            onClick={() => setTab(k)}
          >
            {name}
          </button>
        ))}
      </nav>
      {tab === 'lines' && (
        <ul className="grid gap-3">
          {o.lines.map((l) => {
            const asked = dec(l.qtyRequestedKg);
            const got = dec(l.qtySourcedKg);
            return (
              <li key={l.id} className="text-[13px]">
                <span className="flex justify-between gap-2">
                  <span className="font-medium">{l.productName}</span>
                  <span className="tabular-nums">
                    {qty(l.qtySourcedKg)} / {qty(l.qtyRequestedKg)} kg
                  </span>
                </span>
                <span className={cn('progress mt-1.5 block', got.lt(asked) && 'warn')} aria-hidden>
                  <span style={{ width: `${pctOf(got, asked)}%` }} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {tab === 'sourcing' &&
        (sourcings.length === 0 ? (
          <p className="text-[13px] text-ink-3">Nothing collected yet.</p>
        ) : (
          <ul className="grid">
            {sourcings.map((x) => (
              <li key={x.id} className="list-row py-2 text-[13px]">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{x.sourceName}</span>
                  <span className="block text-xs text-ink-3">
                    {x.product} · {date(x.collectedAt)}
                  </span>
                </span>
                <span className="tabular-nums">{qty(x.goodKg)} kg</span>
              </li>
            ))}
          </ul>
        ))}
      {tab === 'waste' &&
        (o.waste.length === 0 ? (
          <p className="text-[13px] text-ink-3">No waste recorded.</p>
        ) : (
          <ul className="grid">
            {o.waste.map((w) => (
              <li key={w.id} className="list-row py-2 text-[13px]">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{label(w.stage)}</span>
                  <span className="block text-xs text-ink-3">{w.reason}</span>
                </span>
                <span className="tabular-nums">{qty(w.qtyKg)} kg</span>
              </li>
            ))}
          </ul>
        ))}
      <dl className="kv mt-4 border-t border-line pt-3">
        <dt>Dispatched</dt>
        <dd>{qty(sumKg(o.lines.map((l) => l.qtyDispatchedKg)).toString())} kg</dd>
        <dt>Delivered</dt>
        <dd>{kgOrDash(o.lines.map((l) => l.qtyDeliveredKg))}</dd>
        <dt>Accepted</dt>
        <dd>{kgOrDash(o.lines.map((l) => l.qtyAcceptedKg))}</dd>
        <dt>Trip</dt>
        <dd>{trip ? trip.tripNumber : 'Not assigned'}</dd>
      </dl>
      <div className="mt-4 grid gap-2">
        {o.status === 'SOURCED' && (
          <Button asChild>
            <Link to="/supply/trips/new">
              <Truck aria-hidden /> Assign to trip
            </Link>
          </Button>
        )}
        {o.status === 'ORDERED' && (
          <Button asChild>
            <Link to={`/supply/orders/${o.id}`}>
              <ShoppingBasket aria-hidden /> Record collection
            </Link>
          </Button>
        )}
        <Button variant={['ORDERED', 'SOURCED'].includes(o.status) ? 'outline' : 'default'} asChild>
          <Link to={`/supply/orders/${o.id}`}>Open order</Link>
        </Button>
      </div>
    </aside>
  );
}

/** The four figures above the board (templates/supply.html). Quantities only. */
function SupplyTiles({ s }: { s: SupplySummary | undefined }) {
  const gap = s?.sourcingGap.first;
  const delta =
    s?.waste.pct && s.waste.lastWeekPct ? dec(s.waste.pct).minus(s.waste.lastWeekPct) : null;
  return (
    <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
      <Kpi
        tone="brand"
        icon={Truck}
        label="Due today and tomorrow"
        value={s?.dueSoon.count ?? '…'}
        caption={
          s ? `${s.dueSoon.toOwnStores} to own stores · ${s.dueSoon.toBuyers} to buyers` : undefined
        }
      />
      <Kpi
        tone="white"
        icon={Scale}
        label="Delivered this week"
        value={s ? qty(s.deliveredThisWeek.kg) : '…'}
        unit="kg"
        caption={
          s
            ? `${s.deliveredThisWeek.orders} ${s.deliveredThisWeek.orders === 1 ? 'order' : 'orders'}`
            : undefined
        }
      />
      <Kpi
        tone="white"
        icon={TriangleAlert}
        label="Sourcing gap"
        value={s ? qty(s.sourcingGap.kg) : '…'}
        unit="kg"
        caption={
          gap
            ? `${gap.product}${gap.requiredDate ? `, for ${date(gap.requiredDate)}` : ''}`
            : s
              ? 'Everything ordered is found'
              : undefined
        }
      />
      <Kpi
        tone="white"
        icon={Trash2}
        label="Waste this week"
        value={s ? (s.waste.pct ?? '—') : '…'}
        unit={s?.waste.pct ? '%' : undefined}
        caption={
          delta
            ? `${delta.isNegative() ? '▼' : delta.isZero() ? '■' : '▲'} ${delta.abs().toFixed(1)} pts vs last week`
            : s
              ? 'Nothing to compare with last week'
              : undefined
        }
      />
    </div>
  );
}

export function OrdersPage() {
  const [status, setStatus] = useUrlState('status', '');
  const [page, setPage] = useUrlState('page', 1);
  const [view, setView] = useUrlState<'board' | 'list'>('view', 'board');
  const list = useGet<Page<OrderRow>>(
    '/supply-orders',
    { status, page, pageSize: 25 },
    { enabled: view === 'list' },
  );
  const columns = [
    useColumn('ORDERED'),
    useColumn('SOURCED'),
    useColumn('DISPATCHED'),
    useColumn('DELIVERED'),
  ];
  const summary = useGet<SupplySummary>('/supply-orders/summary');
  const [pickedId, setPickedId] = useState<string | null>(null);
  const boardItems = columns.flatMap((c) => c.data?.items ?? []);
  const picked = boardItems.find((o) => o.id === pickedId) ?? boardItems[0];
  const toCollect = columns[0]!.data?.items[0];
  return (
    <section>
      <PageHeader
        title="Supply orders"
        description="Vegetables sourced from farmers and GDAS farms, delivered to buyers and to our own stores."
        actions={
          <>
            <div role="group" aria-label="View" className="seg">
              <button
                type="button"
                aria-pressed={view === 'board'}
                onClick={() => setView('board')}
              >
                <KanbanSquare className="size-3.5" aria-hidden /> Board
              </button>
              <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>
                <List className="size-3.5" aria-hidden /> List
              </button>
            </div>
            {toCollect && (
              <Button variant="outline" asChild>
                <Link to={`/supply/orders/${toCollect.id}`}>
                  <ShoppingBasket aria-hidden /> Record collection
                </Link>
              </Button>
            )}
            <Button variant="outline" asChild>
              <Link to="/supply/trips/new">
                <Truck aria-hidden /> New trip
              </Link>
            </Button>
            <Button asChild>
              <Link to="/supply/orders/new">
                <Plus aria-hidden /> New order
              </Link>
            </Button>
          </>
        }
      />
      <SupplyTiles s={summary.data?.dueSoon ? summary.data : undefined} />
      {view === 'board' && (
        <>
          {columns.map((c, i) => (
            <ErrorNote key={BOARD[i]!.status} error={c.error} />
          ))}
          <div
            className={cn('grid items-start gap-4', picked && 'xl:grid-cols-[minmax(0,1fr)_320px]')}
          >
            <div className="board min-w-0">
              {BOARD.map((b, i) => {
                const items = columns[i]!.data?.items ?? [];
                return (
                  <section key={b.status} className="board-col" aria-label={b.title}>
                    <h2 className="board-col-head">
                      <span>
                        {b.title}
                        <span className="n">{columns[i]!.data?.total ?? 0}</span>
                      </span>
                    </h2>
                    {columns[i]!.isPending ? (
                      <Loading />
                    ) : items.length === 0 ? (
                      <p className="px-1 text-[12.5px] text-ink-3">None right now.</p>
                    ) : (
                      items.map((o) => (
                        <OrderCard
                          key={o.id}
                          o={o}
                          on={picked?.id === o.id}
                          onPick={() => setPickedId(o.id)}
                        />
                      ))
                    )}
                  </section>
                );
              })}
            </div>
            {picked && <OrderPanel o={picked} />}
          </div>
        </>
      )}
      {view === 'list' && (
        <>
          <div className="mb-4 max-w-xs">
            <Select
              aria-label="Status"
              value={status}
              onChange={(e) => {
                setPage(1);
                setStatus(e.target.value);
              }}
            >
              <option value="">All orders</option>
              {SUPPLY_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {label(s)}
                </option>
              ))}
            </Select>
          </div>
          {list.isPending && <Loading />}
          <ErrorNote error={list.error} />
          {list.data?.items.length === 0 && <Empty title="No supply orders" />}
          {list.data && list.data.items.length > 0 && (
            <Table>
              <thead>
                <tr>
                  <Th>Order</Th>
                  <Th>For</Th>
                  <Th>Produce</Th>
                  <Th>Wanted by</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((o) => (
                  <tr key={o.id}>
                    <Td>
                      <Link
                        className="font-medium text-primary underline-offset-4 hover:underline"
                        to={`/supply/orders/${o.id}`}
                      >
                        {o.number}
                      </Link>
                    </Td>
                    <Td>{forWhom(o)}</Td>
                    <Td>
                      {o.lines
                        .map((l) => `${l.productName} ${qty(l.qtyRequestedKg)} kg`)
                        .join(', ')}
                    </Td>
                    <Td>{o.requiredDate ? date(o.requiredDate) : '—'}</Td>
                    <Td>
                      <StatusPill status={o.status} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          {list.data && (
            <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} />
          )}
        </>
      )}
    </section>
  );
}

interface Draft {
  product: ProductRow;
  kg: string;
}

export function NewOrderPage() {
  const navigate = useNavigate();
  const manager = useIsManager();
  const { buyers } = useBuyers();
  const [kind, setKind] = useState<'EXTERNAL_BUYER' | 'OWN_STORE'>('EXTERNAL_BUYER');
  const [customerId, setCustomerId] = useState('');
  const [storeId, setStoreId] = useState('');
  const [needed, setNeeded] = useState('');
  const [address, setAddress] = useState('');
  const [instructions, setInstructions] = useState('');
  const [lines, setLines] = useState<Draft[]>([]);
  const [override, setOverride] = useState(false);
  const create = useAction<{ id: string }>(
    () => ({
      path: '/supply-orders',
      body: {
        destinationType: kind,
        ...(kind === 'EXTERNAL_BUYER' ? { customerId } : { destinationLocationId: storeId }),
        ...(needed ? { requiredDate: needed } : {}),
        ...(address.trim() ? { deliveryAddress: address.trim() } : {}),
        ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
        ...(override ? { overrideCreditHold: true } : {}),
        lines: lines.map((l) => ({ productId: l.product.id, qtyRequestedKg: l.kg })),
      },
    }),
    { invalidate: ['/supply-orders'], onSuccess: (r) => navigate(`/supply/orders/${r.id}`) },
  );
  const held = create.error instanceof ApiError && create.error.details?.creditHold === true;
  const valid =
    (kind === 'EXTERNAL_BUYER' ? !!customerId : !!storeId) &&
    lines.length > 0 &&
    lines.every((l) => /^\d+(\.\d{1,3})?$/.test(l.kg) && Number(l.kg) > 0);
  return (
    <section className="max-w-2xl">
      <PageHeader title="New supply order" back={{ to: '/supply', label: 'Supply orders' }} />
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <Field label="Supply to" htmlFor="o-kind">
          <Select id="o-kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="EXTERNAL_BUYER">A buyer (invoiced)</option>
            <option value="OWN_STORE">Our own store (at cost)</option>
          </Select>
        </Field>
        {kind === 'EXTERNAL_BUYER' ? (
          <Field label="Buyer" htmlFor="o-buyer">
            <Select id="o-buyer" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
              <option value="">Choose a buyer…</option>
              {buyers.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
        ) : (
          <Field label="Store" htmlFor="o-store">
            <LocationSelect id="o-store" label="Store" value={storeId} onChange={setStoreId} />
          </Field>
        )}
        <Field label="Wanted by" htmlFor="o-needed">
          <Input
            id="o-needed"
            type="date"
            value={needed}
            onChange={(e) => setNeeded(e.target.value)}
          />
        </Field>
        <Field label="Delivery address" htmlFor="o-addr">
          <Input id="o-addr" value={address} onChange={(e) => setAddress(e.target.value)} />
        </Field>
        <div>
          <h2 className="mb-2 text-sm font-medium">Produce wanted</h2>
          <ProductPicker
            placeholder="Search for the produce"
            onPick={(p) =>
              setLines((ls) =>
                ls.some((l) => l.product.id === p.id) ? ls : [...ls, { product: p, kg: '' }],
              )
            }
          />
          <ul className="mt-3 grid gap-2">
            {lines.map((l, i) => (
              <li key={l.product.id} className="flex items-center gap-2">
                <span className="flex-1 text-sm">{l.product.name}</span>
                <Input
                  aria-label={`Kilograms of ${l.product.name}`}
                  className="w-28"
                  inputMode="decimal"
                  value={l.kg}
                  onChange={(e) =>
                    setLines((ls) => ls.map((x, j) => (j === i ? { ...x, kg: e.target.value } : x)))
                  }
                />
                <span className="text-sm text-muted-foreground">kg</span>
                <Button
                  type="button"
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
        <Field label="Instructions" htmlFor="o-instr">
          <Textarea
            id="o-instr"
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
          />
        </Field>
        <ErrorNote error={create.error} />
        {held && manager && (
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={override}
              onChange={(e) => setOverride(e.target.checked)}
            />
            Take the order although the buyer's credit is on hold
          </label>
        )}
        <div>
          <Button type="submit" disabled={!valid || create.isPending}>
            {create.isPending ? 'Saving…' : 'Create order'}
          </Button>
        </div>
      </form>
    </section>
  );
}

export function OrderDetailPage() {
  const { id = '' } = useParams();
  const manager = useIsManager();
  const q = useGet<Order>(`/supply-orders/${id}`);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const refresh = { invalidate: ['/supply-orders', '/delivery-trips', '/invoices'] };
  const cancel = useAction(
    () => ({ path: `/supply-orders/${id}/cancel`, body: { version: q.data!.version, reason } }),
    { ...refresh, onSuccess: () => setCancelling(false) },
  );
  const complete = useAction(
    () => ({ path: `/supply-orders/${id}/complete-sourcing`, body: { version: q.data!.version } }),
    refresh,
  );
  const invoice = useAction(() => ({ path: `/supply-orders/${id}/invoice` }), refresh);

  const o = q.data;
  if (q.isPending) return <Loading />;
  if (!o) return <ErrorNote error={q.error} />;
  const early = o.status === 'ORDERED' || o.status === 'SOURCED';
  return (
    <section>
      <PageHeader
        title={`Order ${o.number}`}
        description={`For ${o.customerName ?? 'our own store'}${o.requiredDate ? `, wanted by ${date(o.requiredDate)}` : ''}`}
        back={{ to: '/supply', label: 'Supply orders' }}
        actions={
          <>
            <StatusPill status={o.status} />
            {o.status === 'ORDERED' && o.lines.some((l) => l.sourcings.length) && (
              <Button
                variant="outline"
                onClick={() => complete.mutate()}
                disabled={complete.isPending}
              >
                Sourcing is done
              </Button>
            )}
            {o.status !== 'CANCELLED' && (
              <DocumentButton kind="SUPPLY_ORDER" entityId={o.id}>
                {manager ? 'Order PDF (with amounts)' : 'Order PDF'}
              </DocumentButton>
            )}
            {o.acceptance && (
              <DocumentButton kind="DELIVERY_NOTE" entityId={o.id}>
                Delivery note
              </DocumentButton>
            )}
            {manager && o.status === 'DELIVERED' && o.destinationType === 'EXTERNAL_BUYER' && (
              <Button onClick={() => invoice.mutate()} disabled={invoice.isPending}>
                Invoice the buyer
              </Button>
            )}
            {early && (
              <Button variant="ghost" onClick={() => setCancelling(true)}>
                Cancel
              </Button>
            )}
          </>
        }
      />
      <ErrorNote error={cancel.error ?? complete.error ?? invoice.error} />
      <div className="mb-4">
        <WaitingHere path={`/supply-orders/${o.id}/`} startsWith />
      </div>
      {o.status === 'CANCELLED' && o.cancelledReason && (
        <p className="mb-4 text-sm text-muted-foreground">Cancelled: {o.cancelledReason}</p>
      )}
      <Panel title="The order">
        <Facts
          items={[
            ['For', o.customerName ?? 'Our own store'],
            ['Ordered', date(o.orderDate)],
            ['Delivery address', o.deliveryAddress],
            ['Instructions', o.instructions],
          ]}
        />
      </Panel>

      <SourcingPanel order={o} />
      <TransportPanel order={o} />
      <DeliveryPanel order={o} />
      {o.purchaseCost !== undefined || o.result !== undefined ? (
        <MoneyPanel order={o} />
      ) : (
        <LockedField>
          Prices, costs and the result of this order aren&apos;t sent to your role.
        </LockedField>
      )}

      <ConfirmDialog
        open={cancelling}
        title="Cancel this order"
        body="Produce already collected from the farms goes back to what is available."
        confirmLabel="Cancel the order"
        destructive
        busy={cancel.isPending}
        onConfirm={() => cancel.mutate()}
        onCancel={() => setCancelling(false)}
      >
        <Field label="Why" htmlFor="oc-why">
          <Textarea id="oc-why" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </ConfirmDialog>
    </section>
  );
}
