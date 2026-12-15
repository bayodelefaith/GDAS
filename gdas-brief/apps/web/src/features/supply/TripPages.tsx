import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Plus } from 'lucide-react';
import { Empty, ErrorNote, Loading, PageHeader, Pagination } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { date, label, naira, qty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { Facts, Panel } from '../farms/shared';
import { type Order, useIsManager } from './shared';
import { PhotoPicker } from '@/components/common/PhotoPicker';
import { useUrlState } from '@/lib/url-state';
import { businessDate } from '@gdas/shared';

interface Trip {
  id: string;
  number: string;
  tripDate: string;
  vehicle: string | null;
  driverName: string | null;
  routeNote: string | null;
  departedAt: string | null;
  arrivedAt: string | null;
  /** Fuel and road receipts (docs/14 A2). */
  receiptFileIds?: string[];
  allocationBasis: string;
  /** Admin and Operations Manager only. */
  cost?: string | null;
  orders: {
    supplyOrderId: string;
    orderNumber: string;
    dispatchedKg: string;
    allocatedCost?: string | null;
  }[];
}

export function TripsPage() {
  const manager = useIsManager();
  const [page, setPage] = useUrlState('page', 1);
  const list = useGet<Page<Trip>>('/delivery-trips', { page, pageSize: 25 });
  return (
    <section>
      <PageHeader
        title="Trips"
        description="Loads going out to buyers. The cost of a trip is shared over the orders it carried."
        actions={
          <Button asChild>
            <Link to="/supply/trips/new">
              <Plus aria-hidden /> Start a trip
            </Link>
          </Button>
        }
      />
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data?.items.length === 0 && <Empty title="No trips yet" />}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Trip</Th>
              <Th>Day</Th>
              <Th>Vehicle and driver</Th>
              <Th>Orders</Th>
              {manager && <Th>Cost</Th>}
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((t) => (
              <tr key={t.id}>
                <Td>
                  <Link
                    className="font-medium text-primary underline-offset-4 hover:underline"
                    to={`/supply/trips/${t.id}`}
                  >
                    {t.number}
                  </Link>
                </Td>
                <Td>{date(t.tripDate)}</Td>
                <Td>{[t.vehicle, t.driverName].filter(Boolean).join(', ') || '—'}</Td>
                <Td>{t.orders.map((o) => o.orderNumber).join(', ')}</Td>
                {manager && <Td>{t.cost ? naira(t.cost) : 'Not entered'}</Td>}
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

interface Pick {
  kg: string;
  fromHolding: boolean;
}

export function NewTripPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const orders = useGet<Page<Order>>('/supply-orders', { pageSize: 100 });
  const ready = (orders.data?.items ?? []).filter(
    (o) => o.status === 'SOURCED' || o.status === 'DISPATCHED',
  );
  const [chosen, setChosen] = useState<string[]>(params.get('order') ? [params.get('order')!] : []);
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [day, setDay] = useState(businessDate());
  const [vehicle, setVehicle] = useState('');
  const [driver, setDriver] = useState('');
  const [route, setRoute] = useState('');
  const body = {
    tripDate: day,
    ...(vehicle.trim() ? { vehicle: vehicle.trim() } : {}),
    ...(driver.trim() ? { driverName: driver.trim() } : {}),
    ...(route.trim() ? { routeNote: route.trim() } : {}),
    orders: ready
      .filter((o) => chosen.includes(o.id))
      .map((o) => ({
        supplyOrderId: o.id,
        lines: o.lines
          .filter((l) => Number(picks[l.id]?.kg) > 0)
          .map((l) => ({
            lineId: l.id,
            kg: picks[l.id]!.kg,
            fromHolding: picks[l.id]!.fromHolding,
          })),
      }))
      .filter((o) => o.lines.length > 0),
  };
  const create = useAction<{ id: string }>(() => ({ path: '/delivery-trips', body }), {
    invalidate: ['/delivery-trips', '/supply-orders'],
    onSuccess: (r) => navigate(`/supply/trips/${r.id}`),
    offline: {
      label: () =>
        `Trip on ${date(body.tripDate)}${body.vehicle ? ` in ${body.vehicle}` : ''}: ${body.orders.length} order${body.orders.length === 1 ? '' : 's'}`,
      onQueued: () => navigate('/supply/trips'),
    },
  });
  return (
    <section className="max-w-3xl">
      <PageHeader title="Start a trip" back={{ to: '/supply/trips', label: 'Trips' }} />
      <div className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="Day" htmlFor="t-day">
            <Input id="t-day" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
          </Field>
          <Field label="Vehicle" htmlFor="t-veh">
            <Input id="t-veh" value={vehicle} onChange={(e) => setVehicle(e.target.value)} />
          </Field>
          <Field label="Driver" htmlFor="t-drv">
            <Input id="t-drv" value={driver} onChange={(e) => setDriver(e.target.value)} />
          </Field>
          <Field label="Route" htmlFor="t-route">
            <Input id="t-route" value={route} onChange={(e) => setRoute(e.target.value)} />
          </Field>
        </div>
        {orders.isPending && <Loading />}
        {ready.length === 0 && !orders.isPending && (
          <Empty
            title="No orders are ready to go out"
            hint="An order is ready once it has been sourced."
          />
        )}
        {ready.map((o) => (
          <div key={o.id} className="rounded-lg border bg-card p-3">
            <label className="flex items-center gap-2 font-medium">
              <input
                type="checkbox"
                checked={chosen.includes(o.id)}
                onChange={(e) =>
                  setChosen((c) => (e.target.checked ? [...c, o.id] : c.filter((x) => x !== o.id)))
                }
              />
              {o.number}: {o.customerName ?? 'our own store'}
            </label>
            {chosen.includes(o.id) && (
              <ul className="mt-2 grid gap-2">
                {o.lines.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="min-w-40">{l.productName}</span>
                    <span className="text-muted-foreground">
                      {qty(l.qtySourcedKg)} kg good, {qty(l.qtyDispatchedKg)} kg already sent
                    </span>
                    <Input
                      aria-label={`Kilograms of ${l.productName} for ${o.number}`}
                      className="w-24"
                      inputMode="decimal"
                      value={picks[l.id]?.kg ?? ''}
                      onChange={(e) =>
                        setPicks((p) => ({
                          ...p,
                          [l.id]: {
                            kg: e.target.value,
                            fromHolding: p[l.id]?.fromHolding ?? false,
                          },
                        }))
                      }
                    />
                    <label className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={picks[l.id]?.fromHolding ?? false}
                        onChange={(e) =>
                          setPicks((p) => ({
                            ...p,
                            [l.id]: { kg: p[l.id]?.kg ?? '', fromHolding: e.target.checked },
                          }))
                        }
                      />
                      from holding
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
        <ErrorNote error={create.error} />
        <div>
          <Button
            disabled={body.orders.length === 0 || create.isPending}
            onClick={() => create.mutate()}
          >
            {create.isPending ? 'Sending…' : 'Send the trip out'}
          </Button>
        </div>
      </div>
    </section>
  );
}

export function TripDetailPage() {
  const { id = '' } = useParams();
  const manager = useIsManager();
  const q = useGet<Trip>(`/delivery-trips/${id}`);
  const [cost, setCost] = useState('');
  const [basis, setBasis] = useState('WEIGHT');
  const [shares, setShares] = useState<Record<string, string>>({});
  const save = useAction(
    () => ({
      path: `/delivery-trips/${id}/cost`,
      body: {
        cost,
        allocationBasis: basis,
        ...(basis === 'MANUAL'
          ? {
              manual: Object.entries(shares).map(([supplyOrderId, amount]) => ({
                supplyOrderId,
                amount,
              })),
            }
          : {}),
      },
    }),
    { invalidate: ['/delivery-trips', '/supply-orders'] },
  );
  const arrive = useAction(
    () => ({
      path: `/delivery-trips/${id}`,
      method: 'PATCH',
      body: { arrivedAt: new Date().toISOString() },
    }),
    { invalidate: ['/delivery-trips'] },
  );
  const t = q.data;
  if (q.isPending) return <Loading />;
  if (!t) return <ErrorNote error={q.error} />;
  return (
    <section>
      <PageHeader
        title={`Trip ${t.number}`}
        description={[t.vehicle, t.driverName, t.routeNote].filter(Boolean).join(', ')}
        back={{ to: '/supply/trips', label: 'Trips' }}
        actions={
          !t.arrivedAt && (
            <Button variant="outline" onClick={() => arrive.mutate()} disabled={arrive.isPending}>
              It has arrived
            </Button>
          )
        }
      />
      <TripReceipts tripId={t.id} saved={t.receiptFileIds ?? []} />
      <Panel title="What it carried">
        <Table>
          <thead>
            <tr>
              <Th>Order</Th>
              <Th>Kilograms</Th>
              {manager && <Th>Share of the cost</Th>}
            </tr>
          </thead>
          <tbody>
            {t.orders.map((o) => (
              <tr key={o.supplyOrderId}>
                <Td>
                  <Link className="underline" to={`/supply/orders/${o.supplyOrderId}`}>
                    {o.orderNumber}
                  </Link>
                </Td>
                <Td>{qty(o.dispatchedKg)}</Td>
                {manager && <Td>{o.allocatedCost ? naira(o.allocatedCost) : '—'}</Td>}
              </tr>
            ))}
          </tbody>
        </Table>
        <div className="mt-3">
          <Facts
            items={[
              ['Left', t.departedAt ? date(t.departedAt) : null],
              ['Arrived', t.arrivedAt ? date(t.arrivedAt) : null],
            ]}
          />
        </div>
      </Panel>
      {manager && (
        <Panel title="What the trip cost">
          <p className="mb-3 text-sm text-muted-foreground">
            {t.cost
              ? `Entered: ${naira(t.cost)}, shared by ${label(t.allocationBasis).toLowerCase()}.`
              : 'Not entered yet.'}
          </p>
          <form
            className="grid gap-3 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate();
            }}
          >
            <Field label="Cost (₦)" htmlFor="tc-cost">
              <Input
                id="tc-cost"
                inputMode="decimal"
                value={cost}
                onChange={(e) => setCost(e.target.value)}
              />
            </Field>
            <Field label="Share it" htmlFor="tc-basis">
              <Select id="tc-basis" value={basis} onChange={(e) => setBasis(e.target.value)}>
                <option value="WEIGHT">By the kilograms carried</option>
                <option value="EQUAL">Equally</option>
                <option value="MANUAL">By amounts I enter</option>
              </Select>
            </Field>
            {basis === 'MANUAL' &&
              t.orders.map((o) => (
                <Field
                  key={o.supplyOrderId}
                  label={`${o.orderNumber} (₦)`}
                  htmlFor={`tc-${o.supplyOrderId}`}
                >
                  <Input
                    id={`tc-${o.supplyOrderId}`}
                    inputMode="decimal"
                    value={shares[o.supplyOrderId] ?? ''}
                    onChange={(e) =>
                      setShares((s) => ({ ...s, [o.supplyOrderId]: e.target.value }))
                    }
                  />
                </Field>
              ))}
            <div className="sm:col-span-3">
              <ErrorNote error={save.error} />
            </div>
            <div className="sm:col-span-3">
              <Button type="submit" disabled={!cost || save.isPending}>
                Save cost
              </Button>
            </div>
          </form>
        </Panel>
      )}
    </section>
  );
}

/** The trip's receipts (fuel, tolls): photos or PDFs, saved on the trip (docs/14 A2). */
function TripReceipts({ tripId, saved }: { tripId: string; saved: string[] }) {
  const [ids, setIds] = useState<string[]>(saved);
  const save = useAction(
    () => ({ path: `/delivery-trips/${tripId}`, method: 'PATCH', body: { receiptFileIds: ids } }),
    { invalidate: ['/delivery-trips'] },
  );
  const changed = ids.join() !== saved.join();
  return (
    <Panel title="Receipts">
      <PhotoPicker
        purpose="trip-receipt"
        documents
        label="Fuel and road receipts"
        value={ids}
        onChange={setIds}
      />
      <ErrorNote error={save.error} />
      {changed && (
        <div className="mt-2">
          <Button onClick={() => save.mutate()} disabled={save.isPending}>
            Save receipts
          </Button>
        </div>
      )}
    </Panel>
  );
}
