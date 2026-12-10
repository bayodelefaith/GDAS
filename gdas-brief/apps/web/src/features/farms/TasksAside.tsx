import { Link } from 'react-router';
import { businessDate, dec } from '@gdas/shared';
import { date, qty } from '@/lib/format';
import { type Page, useGet } from '@/lib/query';
import { cn } from '@/lib/utils';
import { cycleTitle, daysBetween, PlotDrawing } from './CycleSpotlight';
import type { HarvestRow } from './HarvestPanel';
import type { CycleRow } from './shared';

const addDays = (bd: string, n: number) => {
  const d = new Date(`${bd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const monday = (bd: string) => addDays(bd, -((new Date(`${bd}T00:00:00Z`).getUTCDay() + 6) % 7));
function isoWeek(bd: string): number {
  const d = new Date(`${bd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + 3);
  const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return 1 + Math.round((d.getTime() - firstThursday.getTime()) / 604_800_000);
}

/** "Week 50 · 7 Dec – 13 Dec" for the week a business date falls in. */
export function weekOf(bd: string): string {
  const from = monday(bd);
  const short = (d: string) => date(d).replace(/ \d{4}$/, '');
  return `Week ${isoWeek(from)} · ${short(from)} – ${short(addDays(from, 6))}`;
}

const STAGE_ORDER = ['HARVESTING', 'GROWING', 'NURSERY', 'PLANNED'];
const TICKS = 36;

/** The right-hand column of the task board (templates/farm-tasks.html): the main cycle's progress, this week's harvest, the reports. */
export function TasksAside({ farmId }: { farmId: string }) {
  return (
    <aside className="grid gap-4" aria-label="This week on the farm">
      <CycleProgress farmId={farmId} />
      <HarvestThisWeek farmId={farmId} />
      <section className="leaf-card leaf-card-hero relative overflow-hidden p-[18px]">
        <h2 className="card-title">Farm reports</h2>
        <p className="mt-1 max-w-[220px] text-[13px] text-white/85">
          Harvests, yield, treatments, tasks and water, by farm and period.
        </p>
        <Link
          to="/reports?key=farm.cycle-summary"
          className="mt-3 inline-flex min-h-10 items-center rounded-[10px] bg-surface px-3.5 text-[13px] font-medium text-brand-text no-underline hover:bg-surface-2"
        >
          View reports
        </Link>
        <div
          className="pointer-events-none absolute -bottom-6 -right-6 w-[150px] opacity-95"
          aria-hidden
        >
          <span className="plot-scene block bg-none">
            <PlotDrawing status="HARVESTING" />
          </span>
        </div>
      </section>
    </aside>
  );
}

/** A half-ring of ticks: done, this week, still to come (template "Cycle progress"). */
function CycleProgress({ farmId }: { farmId: string }) {
  const q = useGet<Page<CycleRow>>('/crop-cycles', {
    active: 'true',
    farmId: farmId || undefined,
    pageSize: 50,
  });
  const c = [...(q.data?.items ?? [])].sort(
    (a, b) => STAGE_ORDER.indexOf(a.status) - STAGE_ORDER.indexOf(b.status),
  )[0];
  const today = businessDate();
  if (!c) {
    return (
      <section className="leaf-card p-[18px]" aria-labelledby="cycle-progress">
        <h2 id="cycle-progress" className="card-title">
          Cycle progress
        </h2>
        <p className="mt-2 text-[13px] text-ink-3">
          {q.isPending ? 'Loading…' : 'No crop is growing right now.'}
        </p>
      </section>
    );
  }
  const day = Math.max(0, daysBetween(c.startDate, today)) + 1;
  const length = c.expectedHarvestDate ? daysBetween(c.startDate, c.expectedHarvestDate) : null;
  const pct = length && length > 0 ? Math.min(100, Math.round((day / length) * 100)) : null;
  const doneTicks = pct === null ? 0 : Math.round((pct / 100) * TICKS);
  const weekTicks = length && length > 0 ? Math.max(1, Math.round((7 / length) * TICKS)) : 0;
  return (
    <section className="leaf-card p-[18px]" aria-labelledby="cycle-progress">
      <h2 id="cycle-progress" className="card-title">
        Cycle progress
      </h2>
      <p className="card-sub">
        <Link to={`/farms/cycles/${c.id}`} className="hover:underline">
          {cycleTitle(c)}
        </Link>
      </p>
      <div className="relative mx-auto mt-2 max-w-[260px]">
        <svg viewBox="0 0 260 150" aria-hidden className="block w-full">
          {Array.from({ length: TICKS }, (_, i) => {
            const a = Math.PI - (i / (TICKS - 1)) * Math.PI;
            const x1 = 130 + Math.cos(a) * 92;
            const y1 = 138 - Math.sin(a) * 92;
            const x2 = 130 + Math.cos(a) * 124;
            const y2 = 138 - Math.sin(a) * 124;
            return (
              <line
                key={i}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                strokeWidth={7}
                strokeLinecap="round"
                className={cn(
                  'gauge-tick',
                  i < doneTicks ? 'done' : i < doneTicks + weekTicks ? 'week' : '',
                )}
              />
            );
          })}
        </svg>
        <div className="absolute inset-x-0 bottom-1 text-center">
          <p className="text-[30px] font-medium leading-none tabular-nums">
            {pct === null ? '—' : pct}
            {pct !== null && <span className="text-[13px] text-ink-3">%</span>}
          </p>
          <p className="mt-1 text-[11.5px] text-ink-3">
            Day {day}
            {length ? ` of about ${length}` : ''}
          </p>
        </div>
      </div>
      <p className="mt-3 flex justify-center gap-4 text-[11.5px] text-ink-2">
        <span className="inline-flex items-center gap-1.5">
          <span className="gauge-key done" /> Done
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="gauge-key week" /> This week
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="gauge-key" /> To come
        </span>
      </p>
    </section>
  );
}

/** Kilograms picked each day this week, every plot (template "Harvest this week"). */
function HarvestThisWeek({ farmId }: { farmId: string }) {
  const q = useGet<Page<HarvestRow>>('/harvests', { farmId: farmId || undefined, pageSize: 100 });
  const from = monday(businessDate());
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  const kg = days.map((d) =>
    (q.data?.items ?? [])
      .filter((h) => h.date.slice(0, 10) === d)
      .reduce((s, h) => s.plus(h.marketableQty), dec(0)),
  );
  const top = kg.reduce((m, k) => (k.gt(m) ? k : m), dec(0));
  const best = top.gt(0) ? kg.findIndex((k) => k.eq(top)) : -1;
  const total = kg.reduce((s, k) => s.plus(k), dec(0));
  return (
    <section className="leaf-card p-[18px]" aria-labelledby="harvest-week">
      <h2 id="harvest-week" className="card-title">
        Harvest this week
      </h2>
      <p className="card-sub mb-3">kg per day, all plots · {qty(total.toString())} kg in all</p>
      <ol
        className="week-bars h-[170px]"
        style={{ gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 6 }}
      >
        {days.map((d, i) => (
          <li key={d}>
            <span className="wb-track">
              {i === best && <span className="wb-val best">{qty(kg[i]!.toString())} kg</span>}
              <span
                className={cn('wb-bar', i === best && 'best')}
                style={{
                  height: `${top.gt(0) ? Math.max(kg[i]!.div(top).times(100).toNumber(), kg[i]!.gt(0) ? 4 : 2) : 2}%`,
                }}
              />
            </span>
            <span className="wb-label">
              {new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', {
                weekday: 'short',
                timeZone: 'UTC',
              })}
            </span>
            <span className="sr-only">: {qty(kg[i]!.toString())} kg</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
