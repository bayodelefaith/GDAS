import { useState } from 'react';
import { Plus } from 'lucide-react';
import { PLOT_TYPES } from '@gdas/shared';
import { Empty, ErrorNote, Loading, PageHeader, Pagination } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Field, Select, Table, Td, Textarea, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth';
import { date, label, qty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { ProductPicker, type ProductRow } from '../inventory/shared';
import {
  CropPicker,
  FarmFilter,
  FarmSelect,
  Panel,
  PlotSelect,
  StatusPill,
  useFarms,
  usePlots,
} from './shared';
import { PhotoPicker, PhotoStrip } from '@/components/common/PhotoPicker';
import { type PendingFile, pendingFiles } from '@/offline/queue';
import { useUrlState } from '@/lib/url-state';

// ------------------------------------------------------------------------------------------------ plots

export function PlotsPage() {
  const { me } = useAuth();
  const overseer = me?.role === 'ADMIN' || me?.role === 'OPS_MANAGER';
  const { farms } = useFarms();
  const [farmId, setFarmId] = useState('');
  const farm = farmId || (farms.length === 1 ? farms[0]!.id : '');
  const { plots, isPending, error } = usePlots(farm);
  const [adding, setAdding] = useState(false);
  const [code, setCode] = useState('');
  const [area, setArea] = useState('');
  const [type, setType] = useState<string>('OPEN_FIELD');
  const create = useAction(
    () => ({ path: `/farms/${farm}/plots`, body: { code: code.trim(), areaM2: area, type } }),
    {
      invalidate: [`/farms/${farm}`],
      onSuccess: () => {
        setAdding(false);
        setCode('');
        setArea('');
      },
    },
  );
  return (
    <section>
      <PageHeader
        title="Plots"
        description="The fields, greenhouses and beds on each farm."
        actions={
          overseer &&
          farm && (
            <Button onClick={() => setAdding(true)}>
              <Plus aria-hidden /> Add a plot
            </Button>
          )
        }
      />
      {farms.length > 1 && (
        <div className="mb-4 max-w-xs">
          <FarmSelect value={farmId} onChange={setFarmId} />
        </div>
      )}
      {adding && (
        <Panel title="New plot">
          <form
            className="grid gap-3 sm:grid-cols-4"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            <Field label="Code" htmlFor="p-code" hint="For example A-01.">
              <Input id="p-code" value={code} onChange={(e) => setCode(e.target.value)} />
            </Field>
            <Field label="Area (m²)" htmlFor="p-area">
              <Input
                id="p-area"
                inputMode="decimal"
                value={area}
                onChange={(e) => setArea(e.target.value)}
              />
            </Field>
            <Field label="Kind" htmlFor="p-type">
              <Select id="p-type" value={type} onChange={(e) => setType(e.target.value)}>
                {PLOT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {label(t)}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="flex items-end gap-2">
              <Button type="submit" disabled={!code.trim() || !area || create.isPending}>
                Save plot
              </Button>
              <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
            <div className="sm:col-span-4">
              <ErrorNote error={create.error} />
            </div>
          </form>
        </Panel>
      )}
      {!farm && <Empty title="Choose a farm" />}
      {farm && isPending && <Loading />}
      <ErrorNote error={error} />
      {farm && plots.length === 0 && !isPending && <Empty title="No plots on this farm yet" />}
      {plots.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Plot</Th>
              <Th>Kind</Th>
              <Th>Area (m²)</Th>
              <Th>Beds</Th>
              <Th>Crops growing</Th>
              <Th>Status</Th>
            </tr>
          </thead>
          <tbody>
            {plots.map((p) => (
              <tr key={p.id}>
                <Td>
                  {p.code}
                  {p.name ? ` · ${p.name}` : ''}
                </Td>
                <Td>{label(p.type)}</Td>
                <Td>{qty(p.areaM2)}</Td>
                <Td>{p.beds ?? '—'}</Td>
                <Td>{p.activeCycles ?? 0}</Td>
                <Td>
                  <StatusPill status={p.status} />
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ nursery

interface Nursery {
  id: string;
  number: string;
  cropName: string | null;
  farmName: string;
  varietyText: string | null;
  sowDate: string;
  qtySown: number;
  numberGerminated: number | null;
  germinationPct: string | null;
  expectedTransplantDate: string | null;
  cropCycleNumber: string | null;
}

export function NurseryPage() {
  const { farms } = useFarms();
  const [page, setPage] = useUrlState('page', 1);
  const [farmFilter, setFarmFilter] = useUrlState('farmFilter', '');
  const list = useGet<Page<Nursery>>('/nursery-batches', {
    ...(farmFilter ? { farmId: farmFilter } : {}),
    page,
    pageSize: 25,
  });
  const [adding, setAdding] = useState(false);
  const [farmId, setFarmId] = useState('');
  const [cropId, setCropId] = useState('');
  const [sown, setSown] = useState('');
  const [sowDate, setSowDate] = useState(new Date().toISOString().slice(0, 10));
  const [seed, setSeed] = useState<ProductRow | null>(null);
  const [seedQty, setSeedQty] = useState('');
  const [counting, setCounting] = useState<string | null>(null);
  const [germinated, setGerminated] = useState('');
  const farm = farmId || (farms.length === 1 ? farms[0]!.id : '');
  const clearSowing = () => {
    setAdding(false);
    setSown('');
    setSeed(null);
    setSeedQty('');
  };
  const create = useAction(
    () => ({
      path: '/nursery-batches',
      body: {
        farmId: farm,
        cropId,
        sowDate,
        qtySown: Number(sown),
        ...(seed && seedQty ? { seedProductId: seed.id, seedQtyBase: seedQty } : {}),
      },
    }),
    {
      invalidate: ['/nursery-batches', '/stock', '/crop-cycles'],
      onSuccess: () => clearSowing(),
      offline: {
        label: () => `Nursery sowing: ${sown} sown on ${date(sowDate)}`,
        onQueued: () => clearSowing(),
      },
    },
  );
  const count = useAction(
    () => ({
      path: `/nursery-batches/${counting}`,
      method: 'PATCH',
      body: { numberGerminated: Number(germinated) },
    }),
    {
      invalidate: ['/nursery-batches'],
      onSuccess: () => {
        setCounting(null);
        setGerminated('');
      },
      offline: {
        label: () => `Nursery count: ${germinated} came up`,
        onQueued: () => {
          setCounting(null);
          setGerminated('');
        },
      },
    },
  );
  return (
    <section>
      <PageHeader
        title="Nursery"
        description="Seed sown in the nursery. The seed leaves the farm's stock, and how well it came up is worked out from the counts."
        actions={
          !adding && (
            <Button onClick={() => setAdding(true)}>
              <Plus aria-hidden /> Record a sowing
            </Button>
          )
        }
      />
      <FarmFilter
        value={farmFilter}
        onChange={(v) => {
          setFarmFilter(v);
          setPage(1);
        }}
      />
      {adding && (
        <Panel title="New sowing">
          <form
            className="grid gap-3 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            {farms.length > 1 && (
              <Field label="Farm" htmlFor="farm">
                <FarmSelect value={farm} onChange={setFarmId} />
              </Field>
            )}
            <Field label="Crop" htmlFor="n-crop">
              <CropPicker id="n-crop" value={cropId} onChange={setCropId} />
            </Field>
            <Field label="Sown on" htmlFor="n-date">
              <Input
                id="n-date"
                type="date"
                value={sowDate}
                onChange={(e) => setSowDate(e.target.value)}
              />
            </Field>
            <Field label="Seeds sown" htmlFor="n-sown">
              <Input
                id="n-sown"
                inputMode="numeric"
                value={sown}
                onChange={(e) => setSown(e.target.value)}
              />
            </Field>
            <div className="sm:col-span-2">
              {seed ? (
                <div className="grid items-end gap-3 sm:grid-cols-2">
                  <p className="text-sm">
                    Seed used: <strong>{seed.name}</strong>{' '}
                    <button type="button" className="underline" onClick={() => setSeed(null)}>
                      change
                    </button>
                  </p>
                  <Field label={`Seed used (${seed.baseUom})`} htmlFor="n-seedqty">
                    <Input
                      id="n-seedqty"
                      inputMode="decimal"
                      value={seedQty}
                      onChange={(e) => setSeedQty(e.target.value)}
                    />
                  </Field>
                </div>
              ) : (
                <div>
                  <p className="mb-1 text-sm text-muted-foreground">
                    Seed taken from the farm's stock (optional)
                  </p>
                  <ProductPicker onPick={setSeed} placeholder="Search for the seed" />
                </div>
              )}
            </div>
            <div className="sm:col-span-3">
              <ErrorNote error={create.error} />
            </div>
            <div className="flex gap-2 sm:col-span-3">
              <Button
                type="submit"
                disabled={!farm || !cropId || !sown || (!!seed && !seedQty) || create.isPending}
              >
                Save sowing
              </Button>
              <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Panel>
      )}
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data?.items.length === 0 && <Empty title="No sowings yet" />}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Batch</Th>
              <Th>Crop</Th>
              <Th>Sown</Th>
              <Th>Seeds</Th>
              <Th>Germinated</Th>
              <Th>Germination</Th>
              <Th>Transplant by</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((n) => (
              <tr key={n.id}>
                <Td>
                  {n.number}
                  <div className="text-xs text-muted-foreground">{n.farmName}</div>
                </Td>
                <Td>
                  {n.cropName}
                  {n.varietyText ? ` (${n.varietyText})` : ''}
                </Td>
                <Td>{date(n.sowDate)}</Td>
                <Td>{n.qtySown}</Td>
                <Td>{n.numberGerminated ?? '—'}</Td>
                <Td>{n.germinationPct ? `${n.germinationPct}%` : '—'}</Td>
                <Td>{n.expectedTransplantDate ? date(n.expectedTransplantDate) : '—'}</Td>
                <Td className="text-right">
                  {n.numberGerminated === null && (
                    <Button size="sm" variant="outline" onClick={() => setCounting(n.id)}>
                      Count germinated
                    </Button>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {counting && (
        <form
          className="mt-4 grid max-w-md items-end gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            count.mutate();
          }}
        >
          <Field label="How many came up" htmlFor="n-count">
            <Input
              id="n-count"
              inputMode="numeric"
              value={germinated}
              onChange={(e) => setGerminated(e.target.value)}
            />
          </Field>
          <div className="flex gap-2">
            <Button type="submit" disabled={!germinated || count.isPending}>
              Save
            </Button>
            <Button type="button" variant="ghost" onClick={() => setCounting(null)}>
              Cancel
            </Button>
          </div>
          <div className="sm:col-span-2">
            <ErrorNote error={count.error} />
          </div>
        </form>
      )}
      {list.data && (
        <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} />
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ soil

interface SoilRecord {
  id: string;
  date: string;
  plotCode: string;
  observation: string;
  operatorName: string | null;
  applications: { id: string; productName?: string; qtyBase: string }[];
  testResultFileIds?: string[];
}

export function SoilPage() {
  const { farms } = useFarms();
  const [page, setPage] = useUrlState('page', 1);
  const [farmFilter, setFarmFilter] = useUrlState('farmFilter', '');
  const list = useGet<Page<SoilRecord>>('/soil-records', {
    ...(farmFilter ? { farmId: farmFilter } : {}),
    page,
    pageSize: 25,
  });
  const [adding, setAdding] = useState(false);
  const [farmId, setFarmId] = useState('');
  const [plotId, setPlotId] = useState('');
  const [day, setDay] = useState(new Date().toISOString().slice(0, 10));
  const [obs, setObs] = useState('');
  const [prod, setProd] = useState<ProductRow | null>(null);
  const [amount, setAmount] = useState('');
  const [files, setFiles] = useState<string[]>([]);
  const [kept, setKept] = useState<PendingFile[]>([]);
  const farm = farmId || (farms.length === 1 ? farms[0]!.id : '');
  const clearSoil = () => {
    setAdding(false);
    setObs('');
    setFiles([]);
    setKept([]);
    setProd(null);
    setAmount('');
  };
  const create = useAction(
    () => ({
      path: '/soil-records',
      body: {
        plotId,
        date: day,
        observation: obs.trim(),
        applications: prod && amount ? [{ productId: prod.id, qtyBase: amount }] : [],
        testResultFileIds: files,
      },
    }),
    {
      invalidate: ['/soil-records', '/stock'],
      onSuccess: () => clearSoil(),
      offline: {
        label: () => `Soil record, ${date(day)}: ${obs.trim().slice(0, 60)}`,
        files: () => pendingFiles('testResultFileIds', 'farm-document', kept),
        onQueued: () => clearSoil(),
      },
    },
  );
  return (
    <section>
      <PageHeader
        title="Soil records"
        description="What was seen in the soil and what was put on it. Fertilizer comes out of the farm's stock."
        actions={
          !adding && (
            <Button onClick={() => setAdding(true)}>
              <Plus aria-hidden /> Add a soil record
            </Button>
          )
        }
      />
      <FarmFilter
        value={farmFilter}
        onChange={(v) => {
          setFarmFilter(v);
          setPage(1);
        }}
      />
      {adding && (
        <Panel title="New soil record">
          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            {farms.length > 1 && (
              <Field label="Farm" htmlFor="farm">
                <FarmSelect
                  value={farm}
                  onChange={(v) => {
                    setFarmId(v);
                    setPlotId('');
                  }}
                />
              </Field>
            )}
            <Field label="Plot" htmlFor="plot">
              <PlotSelect farmId={farm} value={plotId} onChange={setPlotId} />
            </Field>
            <Field label="Day" htmlFor="s-day">
              <Input id="s-day" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
            </Field>
            <Field label="What was seen" htmlFor="s-obs" className="sm:col-span-2">
              <Textarea id="s-obs" value={obs} onChange={(e) => setObs(e.target.value)} />
            </Field>
            <div className="sm:col-span-2">
              {prod ? (
                <div className="grid items-end gap-3 sm:grid-cols-2">
                  <p className="text-sm">
                    Put on: <strong>{prod.name}</strong>{' '}
                    <button type="button" className="underline" onClick={() => setProd(null)}>
                      change
                    </button>
                  </p>
                  <Field label={`Quantity (${prod.baseUom})`} htmlFor="s-amount">
                    <Input
                      id="s-amount"
                      inputMode="decimal"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                    />
                  </Field>
                </div>
              ) : (
                <div>
                  <p className="mb-1 text-sm text-muted-foreground">
                    Fertilizer or amendment put on (optional)
                  </p>
                  <ProductPicker onPick={setProd} />
                </div>
              )}
            </div>
            <div className="sm:col-span-2">
              <PhotoPicker
                purpose="farm-document"
                documents
                label="Soil test result (photo or PDF)"
                value={files}
                onChange={setFiles}
                pending={kept}
                onPending={setKept}
              />
              <ErrorNote error={create.error} />
            </div>
            <div className="flex gap-2 sm:col-span-2">
              <Button
                type="submit"
                disabled={!plotId || !obs.trim() || (!!prod && !amount) || create.isPending}
              >
                Save record
              </Button>
              <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Panel>
      )}
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data?.items.length === 0 && <Empty title="No soil records yet" />}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Day</Th>
              <Th>Plot</Th>
              <Th>What was seen</Th>
              <Th>Put on</Th>
              <Th>By</Th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((r) => (
              <tr key={r.id}>
                <Td>{date(r.date)}</Td>
                <Td>{r.plotCode}</Td>
                <Td>
                  {r.observation}
                  <PhotoStrip ids={r.testResultFileIds} label="Test result" />
                </Td>
                <Td>
                  {r.applications.length
                    ? r.applications
                        .map((a) => `${a.productName ?? ''} ${qty(a.qtyBase)}`)
                        .join(', ')
                    : '—'}
                </Td>
                <Td>{r.operatorName ?? '—'}</Td>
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

// ------------------------------------------------------------------------------------------------ seed lots

interface SeedLot {
  batchId: string;
  batchNo: string;
  productName: string;
  baseUom: string;
  locationName: string;
  qty: string;
  expiryDate: string | null;
  purityPct: string | null;
  germinationRatePct: string | null;
  testDate: string | null;
  seedSource: string | null;
}

export function SeedLotsPage() {
  const list = useGet<{ items: SeedLot[] }>('/seed-lots');
  return (
    <section>
      <PageHeader
        title="Seed lots"
        description="The seed on hand, with what is known about each lot."
      />
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data?.items.length === 0 && <Empty title="No seed on hand" />}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Seed</Th>
              <Th>Lot</Th>
              <Th>Where</Th>
              <Th>On hand</Th>
              <Th>Expires</Th>
              <Th>Purity</Th>
              <Th>Germination</Th>
              <Th>Source</Th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((l) => (
              <tr key={`${l.batchId}-${l.locationName}`}>
                <Td>{l.productName}</Td>
                <Td>{l.batchNo}</Td>
                <Td>{l.locationName}</Td>
                <Td>
                  {qty(l.qty)} {l.baseUom}
                </Td>
                <Td>{l.expiryDate ? date(l.expiryDate) : '—'}</Td>
                <Td>{l.purityPct ? `${l.purityPct}%` : '—'}</Td>
                <Td>
                  {l.germinationRatePct ? `${l.germinationRatePct}%` : '—'}
                  {l.testDate ? ` (tested ${date(l.testDate)})` : ''}
                </Td>
                <Td>{l.seedSource ?? '—'}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </section>
  );
}
