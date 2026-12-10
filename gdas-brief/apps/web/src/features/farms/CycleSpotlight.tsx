import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import {
  ShoppingBasket,
  CalendarDays,
  Droplets,
  Leaf,
  type LucideIcon,
  Ruler,
  Sprout,
  SprayCan,
  Stethoscope,
} from 'lucide-react';
import { businessDate, dec } from '@gdas/shared';
import { ErrorNote } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Kpi, LockedField } from '@/components/ui/leaf';
import { useAuth } from '@/lib/auth';
import { date, naira, qty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { cn } from '@/lib/utils';
import type { HarvestRow } from './HarvestPanel';
import type { CycleRow } from './shared';

/** What the cycle screen gets from `GET /crop-cycles/:id` (quantities only). */
export interface CycleDetail extends CycleRow {
  plotAreaM2: string;
  notes: string | null;
  pendingAbandonment?: {
    id: string;
    reason: string | null;
    requestedByName: string | null;
    requestedAt: string;
  } | null;
  counts: { nurseries: number; transplantings: number; treatments: number; harvests: number };
  yield: {
    totalMarketable: string;
    totalWaste: string;
    perHectare: string | null;
    wastePct: string | null;
  };
  /** Kilograms shared out from this cycle's harvests, by where they went. */
  sharedOut?: { STORE: string; SUPPLY: string; DIRECT_SALE: string; WASTE: string };
}
export interface CycleMoney {
  cost: { expenses: string; stockUse: string; total: string };
  income: { salesNet: string; transferredAtCost: string; total: string };
  productionCostPerKg: { unitCost: string; costPending: boolean } | null;
  result: { profit: string; costPerHectare: string | null; profitPerHectare: string | null };
}
interface TreatmentRow {
  id: string;
  status: string;
  kind: string;
  productName: string;
  baseUom: string;
  qtyUsedBase: string;
  appliedDate: string;
  plannedFor: string | null;
  problemText: string | null;
}
interface Transplanting {
  id: string;
  date: string;
  totalPopulation: number | null;
}

/** Whole days from one business date (YYYY-MM-DD) to another. */
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** ISO week number of a business date, for "W48". */
function isoWeek(bd: string): number {
  const d = new Date(`${bd}T00:00:00Z`);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return 1 + Math.round((d.getTime() - firstThursday.getTime()) / 604_800_000);
}
/** Monday of the week a business date falls in. */
function weekStart(bd: string): string {
  const d = new Date(`${bd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
const addDays = (bd: string, n: number) => {
  const d = new Date(`${bd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** "Plot A3 · Tomato (Roma VF)", the cycle's name in the templates. */
export const cycleTitle = (c: CycleRow) =>
  `Plot ${c.plotCode} · ${c.cropName}${c.varietyText ? ` (${c.varietyText})` : ''}`;

/** "Akure farm · cycle CC-2026-000031 · started 14 Oct 2026 · 0.50 ha" */
export const cycleLine = (c: CycleDetail) =>
  `${c.farmName} · cycle ${c.number} · started ${date(c.startDate)} · ${dec(c.plotAreaM2).div(10_000).toDecimalPlaces(2).toFixed(2)} ha`;

/** The header buttons on both farm screens (templates/farms.html): advice, a treatment, a harvest. */
export function CycleActions({ c }: { c: CycleRow }) {
  const navigate = useNavigate();
  const advice = useAction<{ id: string }>(
    () => ({ path: `/crop-cycles/${c.id}/advice`, body: {} }),
    { onSuccess: (r) => navigate(`/advisory/consultations/${r.id}`) },
  );
  const finished = c.status === 'CLOSED' || c.status === 'ABANDONED';
  if (finished) return null;
  return (
    <>
      <Button variant="outline" onClick={() => advice.mutate()} disabled={advice.isPending}>
        <Stethoscope aria-hidden /> Get advice
      </Button>
      <Button variant="outline" asChild>
        <Link to={`/farms/cycles/${c.id}#treatments`}>
          <SprayCan aria-hidden /> Add treatment
        </Link>
      </Button>
      {(c.status === 'GROWING' || c.status === 'HARVESTING') && (
        <Button asChild>
          <Link to={`/farms/cycles/${c.id}#harvests`}>
            <ShoppingBasket aria-hidden /> Add harvest
          </Link>
        </Button>
      )}
      <ErrorNote error={advice.error} />
    </>
  );
}

/**
 * The cycle at a glance (templates/farms.html): a drawing of the plot at its stage, the harvest so far, the timeline,
 * the harvest by week, where it went and what was used, and its money for those who may see it. `aside` is put at the
 * top of the right-hand column (the overview's "Due today").
 */
export function CycleSpotlight({ c, aside }: { c: CycleDetail; aside?: ReactNode }) {
  const { me } = useAuth();
  const manager = me?.role === 'ADMIN' || me?.role === 'OPS_MANAGER';
  const harvests = useGet<Page<HarvestRow>>('/harvests', { cropCycleId: c.id, pageSize: 100 });
  const treatments = useGet<Page<TreatmentRow>>('/treatments', {
    cropCycleId: c.id,
    pageSize: 50,
  });
  const transplants = useGet<{ items: Transplanting[] }>(`/crop-cycles/${c.id}/transplanting`);
  const money = useGet<CycleMoney>(`/crop-cycles/${c.id}/money`, undefined, {
    enabled: manager,
  });
  const today = businessDate();
  const day = Math.max(0, daysBetween(c.startDate, today)) + 1;
  const length = c.expectedHarvestDate ? daysBetween(c.startDate, c.expectedHarvestDate) : null;
  const toGo = c.expectedHarvestDate ? daysBetween(today, c.expectedHarvestDate) : null;
  const done = (treatments.data?.items ?? []).filter((t) => t.status === 'DONE');
  const planned = (treatments.data?.items ?? []).filter((t) => t.status === 'PLANNED');
  const lastProblem = [...done].reverse().find((t) => t.problemText)?.problemText;
  const picks = harvests.data?.items ?? [];

  return (
    <div className="mb-4 grid items-start gap-4 lg:grid-cols-12">
      <section className="leaf-card p-[18px] lg:col-span-8" aria-label="The plot">
        <div className="mb-2 flex items-start justify-between gap-2">
          <p className="text-[12.5px] text-ink-3">
            <CalendarDays className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />
            {date(today)}
          </p>
          <span className="chip">{c.farmName}</span>
        </div>
        <div className="plot-scene">
          <PlotDrawing status={c.status} />
          <span className="scene-chip left-[24%] top-[8%]">
            <Sprout className="size-3.5 text-brand-text" aria-hidden />
            Day {day}
            {length ? ` of about ${length}` : ''}
          </span>
          {lastProblem && (
            <span className="scene-chip right-[4%] top-[48%]">
              <Leaf className="size-3.5 text-warn-fg" aria-hidden />
              Last treated for {lastProblem}
            </span>
          )}
          {c.expectedHarvestDate && (
            <span className="scene-chip bottom-[7%] left-[10%]">
              <ShoppingBasket className="size-3.5 text-brand-text" aria-hidden />
              {c.status === 'HARVESTING'
                ? 'Harvesting'
                : `Harvest from ${date(c.expectedHarvestDate)}`}
            </span>
          )}
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi
            tone="brand"
            icon={ShoppingBasket}
            label="Harvest to date"
            value={qty(c.yield.totalMarketable)}
            unit="kg"
            caption={`${c.counts.harvests} ${c.counts.harvests === 1 ? 'pick' : 'picks'}${c.yield.wastePct ? ` · ${c.yield.wastePct}% waste` : ''}`}
          />
          <Kpi
            tone="white"
            icon={CalendarDays}
            label="Expected harvest"
            value={c.expectedHarvestDate ? date(c.expectedHarvestDate).replace(/ \d{4}$/, '') : '—'}
            caption={
              toGo === null
                ? 'No date set'
                : toGo > 0
                  ? `${toGo} days to go`
                  : toGo === 0
                    ? 'Today'
                    : `${-toGo} days ago`
            }
          />
          <Kpi
            tone="white"
            icon={Ruler}
            label="Yield per ha"
            value={c.yield.perHectare ? dec(c.yield.perHectare).div(1000).toFixed(2) : '—'}
            unit={c.yield.perHectare ? 't' : undefined}
            caption="Marketable, so far"
          />
          <Kpi
            tone="white"
            icon={SprayCan}
            label="Treatments"
            value={c.counts.treatments}
            caption={planned.length ? `${planned.length} planned` : 'None planned'}
          />
        </div>
      </section>

      <div className="grid gap-4 lg:col-span-4">
        {aside}
        <Timeline
          c={c}
          treatments={done}
          transplants={transplants.data?.items ?? []}
          harvests={picks}
        />
      </div>

      <HarvestByWeek harvests={picks} plot={c.plotCode} today={today} />
      <Allocation c={c} treatments={done} />
      <section className="leaf-card p-[18px] lg:col-span-4" aria-labelledby="cycle-money">
        <h2 id="cycle-money" className="card-title">
          Cycle money
        </h2>
        <p className="card-sub mb-3">Admin and Operations manager</p>
        {manager ? (
          money.data ? (
            <dl className="kv">
              <dt>Cost so far</dt>
              <dd className="tabular-nums">{naira(money.data.cost.total)}</dd>
              <dt>Income</dt>
              <dd className="tabular-nums">{naira(money.data.income.total)}</dd>
              <dt>Profit</dt>
              <dd className="tabular-nums">{naira(money.data.result.profit)}</dd>
              {money.data.productionCostPerKg && (
                <>
                  <dt>Cost per kg</dt>
                  <dd className="tabular-nums">{naira(money.data.productionCostPerKg.unitCost)}</dd>
                </>
              )}
            </dl>
          ) : (
            <ErrorNote error={money.error} />
          )
        ) : (
          <LockedField>
            <p className="font-medium">Farm costs and profit not shown for your role</p>
            <p className="text-[12.5px] text-ink-3">
              Costs, prices and profit are removed by the server for farm managers. Admin and the
              Operations manager can see them.
            </p>
          </LockedField>
        )}
      </section>
    </div>
  );
}

function Timeline({
  c,
  treatments,
  transplants,
  harvests,
}: {
  c: CycleDetail;
  treatments: TreatmentRow[];
  transplants: Transplanting[];
  harvests: HarvestRow[];
}) {
  const events: { at: string; icon: LucideIcon; title: string; sub: string; now?: boolean }[] = [
    {
      at: c.startDate,
      icon: Sprout,
      title: 'Started',
      sub: `${date(c.startDate)} · plot ${c.plotCode}`,
    },
    ...transplants.map((t) => ({
      at: t.date,
      icon: Sprout,
      title: 'Transplanted',
      sub: `${date(t.date)}${t.totalPopulation ? ` · ${t.totalPopulation.toLocaleString('en-NG')} plants` : ''}`,
    })),
    ...treatments.map((t) => ({
      at: t.appliedDate,
      icon: SprayCan,
      title: `${t.productName} applied`,
      sub: `${date(t.appliedDate)} · ${qty(t.qtyUsedBase, t.baseUom)}`,
    })),
  ];
  if (harvests.length > 0) {
    const first = [...harvests].sort((a, b) => a.date.localeCompare(b.date))[0]!;
    const total = harvests.reduce((s, h) => s.plus(h.marketableQty), dec(0));
    events.push({
      at: first.date,
      icon: ShoppingBasket,
      title: c.status === 'HARVESTING' ? 'Harvesting' : 'Harvested',
      sub: `From ${date(first.date)} · ${qty(total.toString())} kg picked`,
      now: c.status === 'HARVESTING',
    });
  }
  events.sort((a, b) => a.at.localeCompare(b.at));
  const shown = events.slice(-5);
  return (
    <section className="leaf-card p-[18px]" aria-labelledby="cycle-timeline">
      <h2 id="cycle-timeline" className="card-title">
        Cycle timeline
      </h2>
      <p className="card-sub mb-3">Planting to harvest</p>
      <ol className="timeline">
        {shown.map((e, i) => (
          <li key={i} className={cn(e.now && 'now')}>
            <span className="t-dot" aria-hidden>
              <e.icon className="size-3.5" />
            </span>
            <span>
              <span className="block text-[13.5px] font-medium">{e.title}</span>
              <span className="block text-[11.5px] text-ink-3">{e.sub}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function HarvestByWeek({
  harvests,
  plot,
  today,
}: {
  harvests: HarvestRow[];
  plot: string;
  today: string;
}) {
  const thisWeek = weekStart(today);
  const weeks = Array.from({ length: 6 }, (_, i) => addDays(thisWeek, (i - 5) * 7));
  const kg = weeks.map((w) =>
    harvests
      .filter((h) => weekStart(h.date) === w)
      .reduce((s, h) => s.plus(h.marketableQty), dec(0)),
  );
  const top = kg.reduce((m, k) => (k.gt(m) ? k : m), dec(0));
  const best = top.gt(0) ? kg.findIndex((k) => k.eq(top)) : -1;
  return (
    <section className="leaf-card p-[18px] lg:col-span-4" aria-labelledby="harvest-weeks">
      <h2 id="harvest-weeks" className="card-title">
        Harvest by week
      </h2>
      <p className="card-sub mb-3">kg, plot {plot}</p>
      <ol className="week-bars" aria-label="Marketable kilograms by week">
        {weeks.map((w, i) => {
          const h = top.gt(0) ? kg[i]!.div(top).times(100).toNumber() : 0;
          const current = i === weeks.length - 1;
          return (
            <li key={w}>
              <span className="wb-track">
                {kg[i]!.gt(0) && (
                  <span className={cn('wb-val', i === best && 'best')}>
                    {qty(kg[i]!.toString())}
                    {current ? ' so far' : ''}
                  </span>
                )}
                <span
                  className={cn('wb-bar', current ? 'now' : i === best ? 'best' : '')}
                  style={{ height: `${Math.max(h, kg[i]!.gt(0) ? 4 : 2)}%` }}
                />
              </span>
              <span className="wb-label">W{isoWeek(w)}</span>
              <span className="sr-only">: {qty(kg[i]!.toString())} kg</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

const SHARES = [
  ['STORE', 'Stores', 'bg-brand-bright'],
  ['SUPPLY', 'Supply', 'bg-brand-lime'],
  ['DIRECT_SALE', 'Direct sale', 'bg-yellow'],
  ['WASTE', 'Waste', 'bg-danger'],
] as const;

function Allocation({ c, treatments }: { c: CycleDetail; treatments: TreatmentRow[] }) {
  const s = c.sharedOut;
  const total = dec(c.yield.totalMarketable);
  const used = new Map<string, { qty: ReturnType<typeof dec>; uom: string }>();
  for (const t of treatments) {
    const u = used.get(t.productName);
    used.set(t.productName, {
      qty: (u?.qty ?? dec(0)).plus(t.qtyUsedBase),
      uom: t.baseUom,
    });
  }
  return (
    <section className="leaf-card p-[18px] lg:col-span-4" aria-labelledby="harvest-shares">
      <h2 id="harvest-shares" className="card-title">
        Harvest allocation
      </h2>
      <p className="card-sub mb-3">Where the {qty(c.yield.totalMarketable)} kg went</p>
      {s ? (
        <dl className="grid gap-2.5">
          {SHARES.map(([k, name, tone]) => {
            const v = dec(s[k]);
            const w = total.gt(0) ? Math.min(100, v.div(total).times(100).toNumber()) : 0;
            return (
              <div
                key={k}
                className="grid grid-cols-[90px_1fr_auto] items-center gap-3 text-[13px]"
              >
                <dt>{name}</dt>
                <span className="progress" aria-hidden>
                  <span className={tone} style={{ width: `${w}%` }} />
                </span>
                <dd className="text-right tabular-nums">{qty(s[k])} kg</dd>
              </div>
            );
          })}
        </dl>
      ) : (
        <p className="text-[13px] text-ink-3">Nothing shared out yet.</p>
      )}
      <h3 className="mt-5 border-t border-line pt-4 text-[14px] font-semibold">
        Inputs used this cycle
      </h3>
      {used.size === 0 ? (
        <p className="mt-2 text-[13px] text-ink-3">No treatments recorded yet.</p>
      ) : (
        <dl className="kv mt-2">
          {[...used].map(([name, u]) => (
            <div key={name} className="contents">
              <dt>{name}</dt>
              <dd>{qty(u.qty.toString(), u.uom)}</dd>
            </div>
          ))}
        </dl>
      )}
      <p className="mt-3 text-[11.5px] text-ink-3">
        <Droplets className="mr-1 inline size-3 align-[-1px]" aria-hidden />
        Water is recorded for the whole farm, on the Water page.
      </p>
    </section>
  );
}

/**
 * The plot drawn at its stage: an isometric bed of soil with a grid of plants that grow from sprouts (planned,
 * nursery) to full plants (growing) to plants bearing fruit (harvesting); a finished cycle shows bare stubble.
 */
export function PlotDrawing({ status }: { status: string }) {
  const stage =
    status === 'HARVESTING'
      ? 'fruit'
      : status === 'GROWING'
        ? 'leaf'
        : status === 'CLOSED' || status === 'ABANDONED'
          ? 'bare'
          : 'sprout';
  const n = 9;
  const plants: { x: number; y: number; k: number }[] = [];
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++)
      plants.push({ x: 300 + (i - j) * 17, y: 78 + (i + j) * 9.5, k: (i * 7 + j * 3) % 5 });
  return (
    <svg
      viewBox="0 0 600 330"
      role="img"
      aria-label={`Drawing of the plot: ${stage === 'fruit' ? 'plants bearing fruit' : stage === 'leaf' ? 'plants growing' : stage === 'bare' ? 'cleared after the cycle' : 'young sprouts'}`}
    >
      <ellipse className="ps-shadow" cx="300" cy="300" rx="190" ry="22" />
      <polygon className="ps-side-l" points="140,150 300,240 300,282 140,192" />
      <polygon className="ps-side-r" points="300,240 460,150 460,192 300,282" />
      <polygon className="ps-top" points="300,60 460,150 300,240 140,150" />
      {plants.map((p, idx) =>
        stage === 'bare' ? (
          <circle key={idx} className="ps-stubble" cx={p.x} cy={p.y + 6} r={1.8} />
        ) : stage === 'sprout' ? (
          <g key={idx} transform={`translate(${p.x} ${p.y})`}>
            <path className="ps-stem" d="M0 6 V0" />
            <ellipse className="ps-leaf-2" cx="-2.5" cy="0" rx="2.6" ry="1.4" />
            <ellipse className="ps-leaf-1" cx="2.5" cy="-1" rx="2.6" ry="1.4" />
          </g>
        ) : (
          <g key={idx} transform={`translate(${p.x} ${p.y - 4})`}>
            <circle className="ps-leaf-2" cx="0" cy="4" r="8" />
            <circle className="ps-leaf-1" cx="-1.5" cy="1.5" r="6" />
            {stage === 'fruit' && (
              <>
                <circle className={p.k % 2 ? 'ps-fruit-1' : 'ps-fruit-2'} cx="3" cy="5" r="2.2" />
                {p.k > 1 && <circle className="ps-fruit-1" cx="-4" cy="6" r="2" />}
              </>
            )}
          </g>
        ),
      )}
    </svg>
  );
}
