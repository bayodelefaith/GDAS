import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Printer } from 'lucide-react';
import { HARVEST_DESTINATIONS, businessDate } from '@gdas/shared';
import { Empty, ErrorNote, Loading, PageHeader, Pagination } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { LockedField } from '@/components/ui/leaf';
import { useAuth } from '@/lib/auth';
import { date, label, naira, qty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { sentAny } from '@/lib/utils';
import { ProductPicker, type ProductRow, useLocations } from '../inventory/shared';
import type { HarvestRow } from './HarvestPanel';
import { Facts, FarmSelect, Panel, StatusPill } from './shared';
import { useUrlState } from '@/lib/url-state';

export function HarvestsPage() {
  const [farmId, setFarmId] = useUrlState('farmId', '');
  const [page, setPage] = useUrlState('page', 1);
  const list = useGet<Page<HarvestRow>>('/harvests', { farmId, page, pageSize: 25 });
  return (
    <section>
      <PageHeader
        title="Harvests"
        description="What came in from each crop cycle, and where it went. Record a harvest from its crop cycle."
      />
      <div className="mb-4 max-w-xs">
        <FarmSelect value={farmId} onChange={setFarmId} includeAll="Every farm" />
      </div>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data?.items.length === 0 && <Empty title="No harvests yet" />}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Harvest</Th>
              <Th>Date</Th>
              <Th>Farm</Th>
              <Th>Crop</Th>
              <Th>Marketable (kg)</Th>
              <Th>Still to share out (kg)</Th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((h) => (
              <tr key={h.id}>
                <Td>
                  <Link
                    className="font-medium text-primary underline-offset-4 hover:underline"
                    to={`/farms/harvests/${h.id}`}
                  >
                    {h.number}
                  </Link>
                </Td>
                <Td>{date(h.date)}</Td>
                <Td>{h.farmName}</Td>
                <Td>
                  {h.cropName}, plot {h.plotCode}
                </Td>
                <Td>{qty(h.marketableQty)}</Td>
                <Td>{qty(h.remaining)}</Td>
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

interface Allocation {
  id: string;
  destination: string;
  /** The day it was shared out (older rows: the day they were recorded). */
  date?: string;
  qty: string;
  locationName: string | null;
  transferId: string | null;
  transferNumber: string | null;
  transferStatus: string | null;
  farmSaleId: string | null;
  /** Managers only. */
  unitCost?: string | null;
  costPending?: boolean;
  value?: string | null;
}
interface HarvestDetail extends HarvestRow {
  cropCycleId: string;
  plantMortality: number | null;
  notes: string | null;
  allocations: Allocation[];
}
interface Trace {
  harvest: { number: string; date: string; marketableQty: string };
  farmName: string;
  plot: { code: string; areaM2: string };
  cycle: { number: string; crop: string; variety: string | null; startDate: string };
  seedLots: {
    nursery: string;
    sowDate: string;
    seedProduct: string | null;
    lotNo: string | null;
    purityPct: string | null;
    germinationRatePct: string | null;
    seedSource: string | null;
  }[];
  treatments: {
    number: string;
    date: string;
    kind: string;
    product: string;
    lotNo: string | null;
    qtyUsed: string;
    uom: string;
    operator: string | null;
    daysBeforeHarvest: number;
    waitingPeriodDays: number | null;
    waitingPeriod: string;
  }[];
}

const WAITING: Record<string, string> = {
  OK: 'Waiting period passed',
  TOO_SOON: 'Harvested too soon after spraying',
  UNKNOWN: 'No waiting period on record',
};

export function HarvestDetailPage() {
  const { id = '' } = useParams();
  const { me } = useAuth();
  const manager = me?.role === 'ADMIN' || me?.role === 'OPS_MANAGER';
  const q = useGet<HarvestDetail>(`/harvests/${id}`);
  const trace = useGet<Trace>(`/harvests/${id}/traceability`);
  const { locations } = useLocations();
  const [dest, setDest] = useState<string>('STORE');
  const [amount, setAmount] = useState('');
  const [storeId, setStoreId] = useState('');
  const [product, setProduct] = useState<ProductRow | null>(null);
  const [buyer, setBuyer] = useState('');
  const [market, setMarket] = useState('');
  const [day, setDay] = useState(businessDate());
  const [costFor, setCostFor] = useState<string | null>(null);
  const [cost, setCost] = useState('');
  const [why, setWhy] = useState('');

  const allocate = useAction(
    () => ({
      path: `/harvests/${id}/allocations`,
      body: {
        destination: dest,
        qty: amount,
        date: day,
        ...(dest === 'STORE' ? { locationId: storeId, productId: product?.id } : {}),
        ...(dest === 'DIRECT_SALE'
          ? {
              buyerName: buyer.trim(),
              ...(market.trim() ? { marketDestination: market.trim() } : {}),
            }
          : {}),
      },
    }),
    {
      invalidate: ['/harvests', '/farm-', '/transfers'],
      onSuccess: () => {
        setAmount('');
        setProduct(null);
        setBuyer('');
        setMarket('');
      },
    },
  );
  const setUnitCost = useAction(
    () => ({
      path: `/harvest-allocations/${costFor}/cost`,
      method: 'PATCH',
      body: { unitCost: cost, reason: why },
    }),
    {
      invalidate: ['/harvests'],
      onSuccess: () => {
        setCostFor(null);
        setCost('');
        setWhy('');
      },
    },
  );

  const h = q.data;
  if (q.isPending) return <Loading />;
  if (!h) return <ErrorNote error={q.error} />;
  const stores = locations.filter((l) => l.type === 'STORE');
  // Costs come from the API only for roles that may see them: follow what arrived, not the role.
  const showMoney = sentAny(h.allocations, 'unitCost', 'value');
  const left = Number(h.remaining);
  const valid =
    !!amount &&
    Number(amount) > 0 &&
    (dest !== 'STORE' || (!!storeId && !!product)) &&
    (dest !== 'DIRECT_SALE' || !!buyer.trim());
  return (
    <section>
      <PageHeader
        title={`Harvest ${h.number}`}
        description={`${h.cropName}, ${h.farmName}, plot ${h.plotCode}`}
        back={{ to: '/farms/harvests', label: 'Harvests' }}
      />
      <Panel title="What came in">
        <Facts
          items={[
            ['Day', date(h.date)],
            [
              'Crop cycle',
              <Link key="c" className="underline" to={`/farms/cycles/${h.cropCycleId}`}>
                {h.cycleNumber}
              </Link>,
            ],
            ['Marketable', `${qty(h.marketableQty)} kg`],
            ['Waste', `${qty(h.wasteQty)} kg`],
            ['Plants lost', h.plantMortality],
            ['Shared out so far', `${qty(h.allocated)} kg`],
            ['Still to share out', `${qty(h.remaining)} kg`],
          ]}
        />
      </Panel>

      <Panel title="Where it went">
        {h.allocations.length === 0 && (
          <p className="text-sm text-muted-foreground">Nothing shared out yet.</p>
        )}
        {h.allocations.length > 0 && !showMoney && (
          <LockedField className="mb-4">
            Cost per kilogram and worth aren&apos;t sent to your role.
          </LockedField>
        )}
        {h.allocations.length > 0 && (
          <Table>
            <thead>
              <tr>
                <Th>To</Th>
                <Th>Day</Th>
                <Th>Kilograms</Th>
                <Th>Detail</Th>
                {showMoney && <Th>Cost per kg</Th>}
                {showMoney && <Th>Worth</Th>}
                {manager && <Th />}
              </tr>
            </thead>
            <tbody>
              {h.allocations.map((a) => (
                <tr key={a.id}>
                  <Td>{label(a.destination)}</Td>
                  <Td>{a.date ? date(a.date) : '—'}</Td>
                  <Td>{qty(a.qty)}</Td>
                  <Td>
                    {a.locationName}
                    {a.transferNumber && (
                      <>
                        {' '}
                        <Link className="underline" to={`/inventory/transfers/${a.transferId}`}>
                          {a.transferNumber}
                        </Link>{' '}
                        {a.transferStatus && <StatusPill status={a.transferStatus} />}
                      </>
                    )}
                    {a.farmSaleId && 'Recorded as a farm sale'}
                  </Td>
                  {showMoney && (
                    <Td>
                      {a.unitCost ? naira(a.unitCost) : '—'}
                      {a.costPending && (
                        <span className="ml-1 text-xs text-warn-fg">no cost yet</span>
                      )}
                    </Td>
                  )}
                  {showMoney && <Td>{a.value ? naira(a.value) : '—'}</Td>}
                  {manager && (
                    <Td className="text-right">
                      {(a.destination === 'STORE' || a.destination === 'SUPPLY') && (
                        <Button size="sm" variant="ghost" onClick={() => setCostFor(a.id)}>
                          Set cost
                        </Button>
                      )}
                    </Td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        {costFor && (
          <form
            className="mt-3 grid items-end gap-3 border-t pt-3 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              setUnitCost.mutate();
            }}
          >
            <Field label="Cost per kg (₦)" htmlFor="uc">
              <Input
                id="uc"
                inputMode="decimal"
                value={cost}
                onChange={(e) => setCost(e.target.value)}
              />
            </Field>
            <Field label="Why" htmlFor="uc-why">
              <Input id="uc-why" value={why} onChange={(e) => setWhy(e.target.value)} />
            </Field>
            <div className="flex gap-2">
              <Button type="submit" disabled={!cost || !why.trim() || setUnitCost.isPending}>
                Save cost
              </Button>
              <Button type="button" variant="ghost" onClick={() => setCostFor(null)}>
                Cancel
              </Button>
            </div>
            <div className="sm:col-span-3">
              <ErrorNote error={setUnitCost.error} />
            </div>
          </form>
        )}
      </Panel>

      {left > 0 && (
        <Panel title="Share out what is left">
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              allocate.mutate();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Send to" htmlFor="a-dest">
                <Select id="a-dest" value={dest} onChange={(e) => setDest(e.target.value)}>
                  {HARVEST_DESTINATIONS.map((d) => (
                    <option key={d} value={d}>
                      {label(d)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field
                label="Day sent"
                htmlFor="a-day"
                hint={`From ${date(h.date)}, the harvest day, to today.`}
              >
                <Input
                  id="a-day"
                  type="date"
                  min={h.date.slice(0, 10)}
                  max={businessDate()}
                  value={day}
                  onChange={(e) => setDay(e.target.value)}
                />
              </Field>
              <Field label="Kilograms" htmlFor="a-qty" hint={`Up to ${qty(h.remaining)} kg.`}>
                <Input
                  id="a-qty"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </Field>
              {dest === 'STORE' && (
                <Field label="Store" htmlFor="a-store">
                  <Select id="a-store" value={storeId} onChange={(e) => setStoreId(e.target.value)}>
                    <option value="">Choose a store…</option>
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              {dest === 'DIRECT_SALE' && (
                <Field label="Who bought it" htmlFor="a-buyer">
                  <Input id="a-buyer" value={buyer} onChange={(e) => setBuyer(e.target.value)} />
                </Field>
              )}
            </div>
            {dest === 'STORE' &&
              (product ? (
                <p className="text-sm">
                  The store holds it as <strong>{product.name}</strong>{' '}
                  <button type="button" className="underline" onClick={() => setProduct(null)}>
                    change
                  </button>
                </p>
              ) : (
                <div>
                  <p className="mb-1 text-sm text-muted-foreground">
                    Which produce item does the store sell it as?
                  </p>
                  <ProductPicker onPick={setProduct} placeholder="Search for the produce item" />
                </div>
              ))}
            {dest === 'DIRECT_SALE' && (
              <Field label="Market or place" htmlFor="a-market">
                <Input id="a-market" value={market} onChange={(e) => setMarket(e.target.value)} />
              </Field>
            )}
            <ErrorNote error={allocate.error} />
            <div>
              <Button type="submit" disabled={!valid || allocate.isPending}>
                {allocate.isPending ? 'Saving…' : 'Share it out'}
              </Button>
            </div>
          </form>
        </Panel>
      )}

      {trace.data && (
        <Panel
          title="Where this harvest came from"
          actions={
            <Button size="sm" variant="outline" onClick={() => window.print()}>
              <Printer aria-hidden /> Print
            </Button>
          }
        >
          <Facts
            items={[
              [
                'Farm and plot',
                `${trace.data.farmName}, plot ${trace.data.plot.code} (${qty(trace.data.plot.areaM2)} m²)`,
              ],
              [
                'Crop cycle',
                `${trace.data.cycle.number}, ${trace.data.cycle.crop}${trace.data.cycle.variety ? ` (${trace.data.cycle.variety})` : ''}`,
              ],
              ['Planted', date(trace.data.cycle.startDate)],
            ]}
          />
          <h3 className="mb-1 mt-4 text-sm font-medium">Seed</h3>
          {trace.data.seedLots.length === 0 && (
            <p className="text-sm text-muted-foreground">No nursery sowing is linked.</p>
          )}
          {trace.data.seedLots.map((s) => (
            <p key={s.nursery} className="text-sm">
              {s.nursery}, sown {date(s.sowDate)}: {s.seedProduct ?? 'seed not recorded'}
              {s.lotNo ? `, lot ${s.lotNo}` : ''}
              {s.germinationRatePct ? `, germination ${s.germinationRatePct}%` : ''}
              {s.seedSource ? `, from ${s.seedSource}` : ''}
            </p>
          ))}
          <h3 className="mb-1 mt-4 text-sm font-medium">Treatments</h3>
          {trace.data.treatments.length === 0 ? (
            <p className="text-sm text-muted-foreground">None recorded.</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Date</Th>
                  <Th>Product</Th>
                  <Th>Used</Th>
                  <Th>By</Th>
                  <Th>Before harvest</Th>
                </tr>
              </thead>
              <tbody>
                {trace.data.treatments.map((t) => (
                  <tr key={t.number}>
                    <Td>{date(t.date)}</Td>
                    <Td>
                      {t.product}
                      {t.lotNo ? `, lot ${t.lotNo}` : ''}
                    </Td>
                    <Td>
                      {qty(t.qtyUsed)} {t.uom}
                    </Td>
                    <Td>{t.operator ?? '—'}</Td>
                    <Td>
                      {t.daysBeforeHarvest} days. {WAITING[t.waitingPeriod]}
                      {t.waitingPeriodDays !== null ? ` (${t.waitingPeriodDays} days)` : ''}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Panel>
      )}
    </section>
  );
}
