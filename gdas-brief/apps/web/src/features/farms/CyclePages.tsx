import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Plus } from 'lucide-react';
import { CROP_CYCLE_STATUSES, type CropCycleStatusName, canMoveCycle } from '@gdas/shared';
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
import { useAuth } from '@/lib/auth';
import { date, dateTime, label, naira, qty } from '@/lib/format';
import { celebrate } from '@/lib/success';
import { type Page, useAction, useGet } from '@/lib/query';
import { HarvestPanel } from './HarvestPanel';
import {
  type CycleRow,
  Facts,
  FarmSelect,
  Panel,
  PlotSelect,
  StatusPill,
  CropPicker,
} from './shared';
import { TreatmentPanel } from './TreatmentPanel';
import { PhotoPicker } from '@/components/common/PhotoPicker';
import { type PendingFile, pendingFiles } from '@/offline/queue';
import { useUrlState } from '@/lib/url-state';

export function CyclesPage() {
  const [status, setStatus] = useUrlState('status', '');
  const [farmId, setFarmId] = useUrlState('farmId', '');
  const [active, setActive] = useUrlState('active', 'true');
  const [page, setPage] = useUrlState('page', 1);
  const list = useGet<Page<CycleRow>>('/crop-cycles', {
    status,
    farmId,
    active: active || undefined,
    page,
    pageSize: 25,
  });
  return (
    <section>
      <PageHeader
        title="Crop cycles"
        description="One crop on one plot, from planting to the last harvest."
        actions={
          <Button asChild>
            <Link to="/farms/cycles/new">
              <Plus aria-hidden /> Start a crop cycle
            </Link>
          </Button>
        }
      />
      <div className="mb-4 grid max-w-2xl gap-3 sm:grid-cols-3">
        <FarmSelect value={farmId} onChange={setFarmId} includeAll="Every farm" />
        <Select
          aria-label="Stage"
          value={status}
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value);
          }}
        >
          <option value="">Any stage</option>
          {CROP_CYCLE_STATUSES.map((s) => (
            <option key={s} value={s}>
              {label(s)}
            </option>
          ))}
        </Select>
        <Select aria-label="Show" value={active} onChange={(e) => setActive(e.target.value)}>
          <option value="true">Still going</option>
          <option value="">All, including finished</option>
        </Select>
      </div>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data?.items.length === 0 && (
        <Empty
          title="No crop cycles"
          hint="Start one on a plot to record what happens to the crop."
        />
      )}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Cycle</Th>
              <Th>Farm</Th>
              <Th>Plot</Th>
              <Th>Crop</Th>
              <Th>Stage</Th>
              <Th>Started</Th>
              <Th>Expected harvest</Th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((c) => (
              <tr key={c.id}>
                <Td>
                  <Link
                    className="font-medium text-primary underline-offset-4 hover:underline"
                    to={`/farms/cycles/${c.id}`}
                  >
                    {c.number}
                  </Link>
                </Td>
                <Td>{c.farmName}</Td>
                <Td>{c.plotCode}</Td>
                <Td>
                  {c.cropName}
                  {c.varietyText ? ` (${c.varietyText})` : ''}
                </Td>
                <Td>
                  <StatusPill status={c.status} />
                </Td>
                <Td>{date(c.startDate)}</Td>
                <Td>{c.expectedHarvestDate ? date(c.expectedHarvestDate) : '—'}</Td>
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

export function NewCyclePage() {
  const navigate = useNavigate();
  const [farmId, setFarmId] = useState('');
  const [plotId, setPlotId] = useState('');
  const [cropId, setCropId] = useState('');
  const [variety, setVariety] = useState('');
  const [start, setStart] = useState(new Date().toISOString().slice(0, 10));
  const [expected, setExpected] = useState('');
  const create = useAction<{ id: string }>(
    () => ({
      path: '/crop-cycles',
      body: {
        plotId,
        cropId,
        startDate: start,
        ...(variety.trim() ? { varietyText: variety.trim() } : {}),
        ...(expected ? { expectedHarvestDate: expected } : {}),
      },
    }),
    { invalidate: ['/crop-cycles', '/farms'], onSuccess: (r) => navigate(`/farms/cycles/${r.id}`) },
  );
  return (
    <section className="max-w-xl">
      <PageHeader title="Start a crop cycle" back={{ to: '/farms/cycles', label: 'Crop cycles' }} />
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <Field label="Farm" htmlFor="farm">
          <FarmSelect
            value={farmId}
            onChange={(v) => {
              setFarmId(v);
              setPlotId('');
            }}
          />
        </Field>
        <Field label="Plot" htmlFor="plot">
          <PlotSelect farmId={farmId} value={plotId} onChange={setPlotId} />
        </Field>
        <Field label="Crop" htmlFor="crop">
          <CropPicker id="crop" value={cropId} onChange={setCropId} />
        </Field>
        <Field label="Variety" htmlFor="variety">
          <Input id="variety" value={variety} onChange={(e) => setVariety(e.target.value)} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Start date" htmlFor="start">
            <Input
              id="start"
              type="date"
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </Field>
          <Field
            label="Expected harvest"
            htmlFor="expected"
            hint="Optional. Used to check waiting periods."
          >
            <Input
              id="expected"
              type="date"
              value={expected}
              onChange={(e) => setExpected(e.target.value)}
            />
          </Field>
        </div>
        <ErrorNote error={create.error} />
        <div>
          <Button type="submit" disabled={!plotId || !cropId || !start || create.isPending}>
            {create.isPending ? 'Saving…' : 'Start crop cycle'}
          </Button>
        </div>
      </form>
    </section>
  );
}

interface PendingAbandonment {
  id: string;
  reason: string | null;
  requestedByName: string | null;
  requestedAt: string;
}
interface CycleDetail extends CycleRow {
  plotAreaM2: string;
  notes: string | null;
  /** A farm manager's request to abandon this cycle, waiting for the Admin or Operations Manager. */
  pendingAbandonment?: PendingAbandonment | null;
  counts: { nurseries: number; transplantings: number; treatments: number; harvests: number };
  yield: {
    totalMarketable: string;
    totalWaste: string;
    perHectare: string | null;
    wastePct: string | null;
  };
}
interface Money {
  cost: { expenses: string; stockUse: string; total: string };
  income: { salesNet: string; transferredAtCost: string; total: string };
  productionCostPerKg: { unitCost: string; costPending: boolean } | null;
  result: { profit: string; costPerHectare: string | null; profitPerHectare: string | null };
}
interface Transplanting {
  id: string;
  date: string;
  noOfBeds: number | null;
  populationPerBed: number | null;
  totalPopulation: number | null;
  observations: string | null;
}

export function CycleDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { me } = useAuth();
  const manager = me?.role === 'ADMIN' || me?.role === 'OPS_MANAGER';
  const q = useGet<CycleDetail>(`/crop-cycles/${id}`);
  const money = useGet<Money>(`/crop-cycles/${id}/money`, undefined, { enabled: manager });
  const transplants = useGet<{ items: Transplanting[] }>(`/crop-cycles/${id}/transplanting`);
  const [move, setMove] = useState<CropCycleStatusName | null>(null);
  const [reason, setReason] = useState('');
  const [tDate, setTDate] = useState(new Date().toISOString().slice(0, 10));
  const [beds, setBeds] = useState('');
  const [perBed, setPerBed] = useState('');

  const c = q.data;
  const status = useAction<{ pendingAbandonment?: PendingAbandonment | null }, CropCycleStatusName>(
    (to) => ({
      path: `/crop-cycles/${id}/status`,
      body: {
        version: c!.version,
        status: to,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      },
    }),
    {
      invalidate: ['/crop-cycles', '/approvals'],
      onSuccess: (r) => {
        setMove(null);
        setReason('');
        if (r?.pendingAbandonment)
          celebrate({
            title: 'Sent for approval',
            body: 'The Admin or Operations Manager will decide. The cycle carries on until then.',
          });
      },
    },
  );
  const advice = useAction<{ id: string }>(
    () => ({ path: `/crop-cycles/${id}/advice`, body: {} }),
    {
      onSuccess: (r) => navigate(`/advisory/consultations/${r.id}`),
    },
  );
  const [tPhotos, setTPhotos] = useState<string[]>([]);
  const [tKept, setTKept] = useState<PendingFile[]>([]);
  const clearTransplant = () => {
    setBeds('');
    setPerBed('');
    setTPhotos([]);
    setTKept([]);
  };
  const transplant = useAction(
    () => ({
      path: `/crop-cycles/${id}/transplanting`,
      body: {
        date: tDate,
        ...(beds && perBed ? { noOfBeds: Number(beds), populationPerBed: Number(perBed) } : {}),
        photoFileIds: tPhotos,
      },
    }),
    {
      invalidate: ['/crop-cycles'],
      onSuccess: clearTransplant,
      offline: {
        label: () =>
          `Transplanting${c ? ` of ${c.number} ${c.cropName}` : ''} on ${date(tDate)}${beds ? `, ${beds} beds` : ''}`,
        files: () => pendingFiles('photoFileIds', 'farm-photo', tKept),
        onQueued: clearTransplant,
      },
    },
  );

  if (q.isPending) return <Loading />;
  if (!c) return <ErrorNote error={q.error} />;
  const next = CROP_CYCLE_STATUSES.filter((s) => canMoveCycle(c.status as CropCycleStatusName, s));
  const finished = c.status === 'CLOSED' || c.status === 'ABANDONED';
  const asking = c.pendingAbandonment ?? null;
  return (
    <section>
      <PageHeader
        title={`${c.number}: ${c.cropName}`}
        description={`${c.farmName}, plot ${c.plotCode}`}
        back={{ to: '/farms/cycles', label: 'Crop cycles' }}
        actions={
          <>
            <StatusPill status={c.status} />
            {!finished && (
              <Button variant="outline" onClick={() => advice.mutate()} disabled={advice.isPending}>
                Get advice
              </Button>
            )}
            {next
              .filter((s) => !(s === 'ABANDONED' && asking && !manager))
              .map((s) => (
                <Button
                  key={s}
                  variant={s === 'ABANDONED' ? 'destructive' : 'outline'}
                  onClick={() => setMove(s)}
                >
                  {s === 'ABANDONED' && !manager
                    ? 'Ask to abandon'
                    : `Move to ${label(s).toLowerCase()}`}
                </Button>
              ))}
          </>
        }
      />
      <ErrorNote error={advice.error} />
      {asking && !finished && (
        <div role="status" className="banner warn mb-4 grid gap-1 text-[13px]">
          <p className="font-medium">Waiting for approval to abandon this cycle</p>
          <p>
            {asking.requestedByName ?? 'The farm manager'} asked on {dateTime(asking.requestedAt)}
            {asking.reason ? `: ${asking.reason}` : '.'}
          </p>
          {manager ? (
            <p>
              <Link to={`/approvals?id=${asking.id}`} className="underline underline-offset-4">
                Approve or reject it
              </Link>
            </p>
          ) : (
            <p>The cycle carries on as normal until the Admin or Operations Manager decides.</p>
          )}
        </div>
      )}
      <Panel title="About this crop cycle">
        <Facts
          items={[
            ['Variety', c.varietyText],
            ['Started', date(c.startDate)],
            ['Expected harvest', c.expectedHarvestDate ? date(c.expectedHarvestDate) : null],
            ['Plot area', `${qty(c.plotAreaM2)} m²`],
            ['Treatments done', c.counts.treatments],
            ['Nursery sowings', c.counts.nurseries],
          ]}
        />
        {c.notes && <p className="mt-3 text-sm text-muted-foreground">{c.notes}</p>}
      </Panel>

      <Panel title="Yield so far">
        <Facts
          items={[
            ['Marketable', `${qty(c.yield.totalMarketable)} kg`],
            ['Waste', `${qty(c.yield.totalWaste)} kg`],
            ['Per hectare', c.yield.perHectare ? `${qty(c.yield.perHectare)} kg` : null],
            ['Waste share', c.yield.wastePct ? `${c.yield.wastePct}%` : null],
          ]}
        />
      </Panel>

      {manager && money.data && (
        <Panel title="Cost, income and profit">
          <Facts
            items={[
              ['Approved expenses', naira(money.data.cost.expenses)],
              ['Stock used', naira(money.data.cost.stockUse)],
              ['Cost so far', naira(money.data.cost.total)],
              ['Sales, after agent and transport', naira(money.data.income.salesNet)],
              ['Moved to stores and supply, at cost', naira(money.data.income.transferredAtCost)],
              ['Profit', naira(money.data.result.profit)],
              [
                'Production cost per kg',
                money.data.productionCostPerKg
                  ? naira(money.data.productionCostPerKg.unitCost)
                  : null,
              ],
              [
                'Profit per hectare',
                money.data.result.profitPerHectare
                  ? naira(money.data.result.profitPerHectare)
                  : null,
              ],
            ]}
          />
        </Panel>
      )}

      <TreatmentPanel cycleId={c.id} active={!finished} />
      <HarvestPanel cycleId={c.id} status={c.status} cycle={`${c.number} ${c.cropName}`} />

      <Panel title="Transplanting">
        {transplants.data?.items.length === 0 && (
          <p className="text-sm text-muted-foreground">Nothing transplanted yet.</p>
        )}
        {transplants.data && transplants.data.items.length > 0 && (
          <Table>
            <thead>
              <tr>
                <Th>Date</Th>
                <Th>Beds</Th>
                <Th>Plants per bed</Th>
                <Th>Plants in all</Th>
              </tr>
            </thead>
            <tbody>
              {transplants.data.items.map((t) => (
                <tr key={t.id}>
                  <Td>{date(t.date)}</Td>
                  <Td>{t.noOfBeds ?? '—'}</Td>
                  <Td>{t.populationPerBed ?? '—'}</Td>
                  <Td>{t.totalPopulation ?? '—'}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        {!finished && (
          <form
            className="mt-3 grid items-end gap-3 sm:grid-cols-4"
            onSubmit={(e) => {
              e.preventDefault();
              transplant.mutate();
            }}
          >
            <Field label="Date" htmlFor="t-date">
              <Input
                id="t-date"
                type="date"
                value={tDate}
                onChange={(e) => setTDate(e.target.value)}
              />
            </Field>
            <Field label="Beds" htmlFor="t-beds">
              <Input
                id="t-beds"
                inputMode="numeric"
                value={beds}
                onChange={(e) => setBeds(e.target.value)}
              />
            </Field>
            <Field label="Plants per bed" htmlFor="t-per">
              <Input
                id="t-per"
                inputMode="numeric"
                value={perBed}
                onChange={(e) => setPerBed(e.target.value)}
              />
            </Field>
            <Button type="submit" disabled={transplant.isPending || !!beds !== !!perBed}>
              Record transplanting
            </Button>
          </form>
        )}
        <PhotoPicker
          purpose="farm-photo"
          label="Photos of the transplanting (optional)"
          value={tPhotos}
          onChange={setTPhotos}
          pending={tKept}
          onPending={setTKept}
        />
        <ErrorNote error={transplant.error} />
      </Panel>

      <ConfirmDialog
        open={move !== null}
        title={
          move === 'ABANDONED' && !manager
            ? 'Ask to abandon this cycle?'
            : move
              ? `Move to ${label(move).toLowerCase()}?`
              : ''
        }
        body={
          move === 'ABANDONED' && !manager
            ? 'The Admin or Operations Manager must approve this. Once approved, the crop cycle ends and cannot be reopened. Say why.'
            : move === 'ABANDONED'
              ? 'The crop cycle ends and cannot be reopened. Say why.'
              : move === 'CLOSED'
                ? 'The crop cycle is finished and can no longer be changed.'
                : 'The crop cycle moves to the next stage.'
        }
        confirmLabel={move === 'ABANDONED' && !manager ? 'Ask for approval' : 'Move'}
        destructive={move === 'ABANDONED'}
        busy={status.isPending}
        onConfirm={() => move && status.mutate(move)}
        onCancel={() => setMove(null)}
      >
        {move === 'ABANDONED' && (
          <Field label="Why" htmlFor="why">
            <Textarea id="why" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
        <ErrorNote error={status.error} />
      </ConfirmDialog>
    </section>
  );
}
