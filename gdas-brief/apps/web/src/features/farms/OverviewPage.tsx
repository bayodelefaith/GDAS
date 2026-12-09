import { Link } from 'react-router';
import { ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { ClipboardList, Droplets, Sprout } from 'lucide-react';
import { businessDate } from '@gdas/shared';
import { date, label, qty } from '@/lib/format';
import { type Page, useGet } from '@/lib/query';
import { type CycleRow, StatusPill } from './shared';
import { UnusedInputsCard } from './UnusedInputs';

interface FarmCard {
  activeCycles: number;
  cyclesByStage: Record<string, number>;
  tasksDueToday: number;
  tasksOverdue: number;
  treatmentsPlannedThisWeek: number;
  equipmentDueForService: number;
  harvestedKg: string;
  toShareOutKg: string;
  requisitionsOpen: number;
  expenseReportsToConfirm?: number;
  expenseReportsQueried?: number;
}

function Tile({
  to,
  label,
  value,
  warn,
}: {
  to: string;
  label: string;
  value: string | number;
  warn?: boolean;
}) {
  return (
    <Link
      to={to}
      className="kpi white min-h-[104px] no-underline transition-colors hover:border-line-2"
    >
      <div className="kpi-label">{label}</div>
      <div className={warn ? 'kpi-value my-2.5 text-bad-fg' : 'kpi-value my-2.5'}>{value}</div>
    </Link>
  );
}

/** Whole days from one business date (YYYY-MM-DD) to another. */
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** The crop cycles going now (templates/farms.html "cycle" view): plot, crop, stage, and how far along each is. */
function ActiveCycles() {
  const q = useGet<Page<CycleRow>>('/crop-cycles', { active: 'true', pageSize: 8 });
  const today = businessDate();
  return (
    <section className="nb-card p-[18px] lg:col-span-8" aria-labelledby="farm-cycles">
      <div className="card-head">
        <div>
          <h2 id="farm-cycles" className="card-title">
            Crop cycles going
          </h2>
          <p className="card-sub">Planting to last harvest, by plot</p>
        </div>
        <Link
          to="/farms/cycles"
          className="inline-flex min-h-10 items-center rounded-[9px] border border-line-2 bg-surface px-3 text-[12.5px] font-medium hover:bg-surface-2"
        >
          All cycles
        </Link>
      </div>
      {q.isPending && <Loading />}
      {q.data && q.data.items.length === 0 && (
        <p className="text-[13px] text-ink-3">No crop is growing right now.</p>
      )}
      <ul className="grid gap-2.5 sm:grid-cols-2">
        {q.data?.items.map((c) => {
          const day = Math.max(0, daysBetween(c.startDate, today)) + 1;
          const length = c.expectedHarvestDate
            ? daysBetween(c.startDate, c.expectedHarvestDate)
            : null;
          const pct = length && length > 0 ? Math.min(100, Math.round((day / length) * 100)) : null;
          return (
            <li key={c.id}>
              <Link
                to={`/farms/cycles/${c.id}`}
                className="kpi h-full gap-2 no-underline transition-colors hover:bg-surface-3"
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 text-[13.5px] font-medium">
                      <Sprout className="size-4 text-brand-text" aria-hidden />
                      {c.cropName}
                      {c.varietyText ? ` (${c.varietyText})` : ''}
                    </span>
                    <span className="block text-[11.5px] text-ink-3">
                      {c.farmName} · plot {c.plotCode} · {c.number}
                    </span>
                  </span>
                  <StatusPill status={c.status} />
                </span>
                <span className="text-[12px] text-ink-2">
                  Day {day}
                  {length ? ` of about ${length}` : ''}
                  {c.expectedHarvestDate ? ` · harvest from ${date(c.expectedHarvestDate)}` : ''}
                </span>
                {pct !== null && (
                  <span className="progress" aria-hidden="true">
                    <span style={{ width: `${pct}%` }} />
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

interface TaskRow {
  id: string;
  title: string;
  type: string;
  dueDate: string;
  overdue: boolean;
  farmName: string;
}

/** The green "Due today" card: tasks due today and those already late. */
function DueToday() {
  const q = useGet<Page<TaskRow>>('/farm-tasks', { status: 'OPEN', pageSize: 50 });
  const today = businessDate();
  const due = (q.data?.items ?? []).filter((t) => t.overdue || t.dueDate <= today).slice(0, 6);
  return (
    <section className="nb-card nb-card-hero p-[18px] lg:col-span-4" aria-labelledby="farm-due">
      <div className="card-head">
        <div>
          <h2 id="farm-due" className="card-title">
            Due today
          </h2>
          <p className="card-sub text-white/80">Tasks and planned treatments</p>
        </div>
        <span className="chip bg-white/20 text-white">{due.length}</span>
      </div>
      {q.isPending && <p className="text-[13px] text-white/85">Loading…</p>}
      {q.data && due.length === 0 && (
        <p className="text-[13px] text-white/85">Nothing is due today.</p>
      )}
      <ul className="grid gap-2">
        {due.map((t) => (
          <li key={t.id}>
            <Link
              to="/farms/tasks"
              className="flex items-center gap-3 rounded-xl bg-white/12 px-3 py-2.5 text-white no-underline hover:bg-white/20"
            >
              <span className="list-ico bg-white text-brand">
                <ClipboardList className="size-4" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[11.5px] text-white/85">
                  {label(t.type)} · {t.farmName}
                </span>
                <span className="block font-medium">{t.title}</span>
              </span>
              {t.overdue && <span className="chip bg-white text-bad-fg">Late</span>}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

interface WaterSummary {
  thisMonth: { from: string; litres: string; minutes: number; entries: number };
  lastMonth: { from: string; litres: string; entries: number };
  last7Days: { litres: string; entries: number };
  lastRecorded: string | null;
  byFarm: { farmId: string; farmName: string; thisMonthLitres: string; lastMonthLitres: string }[];
}
const litres = (v: string) =>
  `${Number(v).toLocaleString('en-NG', { maximumFractionDigits: 0 })} L`;
const cubic = (v: string) =>
  `${(Number(v) / 1000).toLocaleString('en-NG', { maximumFractionDigits: 1 })} m³`;

/** D40: water pumped this month, with last month and the last 7 days, and each farm's share for the Admin and Ops. */
function WaterCard() {
  const q = useGet<WaterSummary>('/water-pumping/summary');
  const w = q.data;
  return (
    <section className="nb-card mb-4 p-[18px]" aria-labelledby="farm-water">
      <div className="card-head">
        <div>
          <h2 id="farm-water" className="card-title flex items-center gap-2">
            <Droplets className="size-4 text-brand-text" aria-hidden /> Water pumped
          </h2>
          <p className="card-sub">
            {w?.lastRecorded ? `Last recorded ${date(w.lastRecorded)}` : 'Nothing recorded yet'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/reports?key=farm.water"
            className="inline-flex min-h-10 items-center rounded-[9px] border border-line-2 bg-surface px-3 text-[12.5px] font-medium hover:bg-surface-2"
          >
            Water report
          </Link>
          <Link
            to="/farms/water"
            className="inline-flex min-h-10 items-center rounded-[9px] border border-line-2 bg-surface px-3 text-[12.5px] font-medium hover:bg-surface-2"
          >
            Record or see entries
          </Link>
        </div>
      </div>
      {q.isPending && <Loading />}
      <ErrorNote error={q.error} />
      {w && (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <dl className="grid grid-cols-3 gap-3">
            <div className="kpi">
              <dt className="kpi-label">This month</dt>
              <dd className="kpi-value my-1.5">{litres(w.thisMonth.litres)}</dd>
              <dd className="kpi-cap">
                {cubic(w.thisMonth.litres)} · {w.thisMonth.entries}{' '}
                {w.thisMonth.entries === 1 ? 'entry' : 'entries'}
              </dd>
            </div>
            <div className="kpi">
              <dt className="kpi-label">Last 7 days</dt>
              <dd className="kpi-value my-1.5">{litres(w.last7Days.litres)}</dd>
              <dd className="kpi-cap">{cubic(w.last7Days.litres)}</dd>
            </div>
            <div className="kpi">
              <dt className="kpi-label">Last month</dt>
              <dd className="kpi-value my-1.5">{litres(w.lastMonth.litres)}</dd>
              <dd className="kpi-cap">{cubic(w.lastMonth.litres)}</dd>
            </div>
          </dl>
          {w.byFarm.length > 1 && (
            <table className="w-full text-sm" aria-label="Water pumped by farm">
              <thead>
                <tr className="text-left text-[12px] text-ink-3">
                  <th className="py-1 font-medium">Farm</th>
                  <th className="py-1 text-right font-medium">This month</th>
                  <th className="py-1 text-right font-medium">Last month</th>
                </tr>
              </thead>
              <tbody>
                {w.byFarm.map((f) => (
                  <tr key={f.farmId} className="border-t border-line">
                    <td className="py-1.5">{f.farmName}</td>
                    <td className="py-1.5 text-right tabular-nums">{litres(f.thisMonthLitres)}</td>
                    <td className="py-1.5 text-right tabular-nums">{litres(f.lastMonthLitres)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
}

/** The farm's day at a glance: what is growing, what is late, what is waiting. Counts and kilograms only. */
export function FarmsOverviewPage() {
  const q = useGet<{ sections?: { farm?: FarmCard } }>('/dashboards/me', { period: 'month' });
  const f = q.data?.sections?.farm;
  return (
    <section>
      <PageHeader
        title="Farms"
        description="What is growing, what is due, and what needs doing today."
      />
      {q.isPending && <Loading />}
      <ErrorNote error={q.error} />
      <div className="mb-4 grid items-start gap-4 lg:grid-cols-12">
        <ActiveCycles />
        <DueToday />
      </div>
      <WaterCard />
      <UnusedInputsCard />
      {f && (
        <div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
            <Tile to="/farms/cycles" label="Crop cycles going" value={f.activeCycles} />
            <Tile to="/farms/tasks" label="Tasks due today" value={f.tasksDueToday} />
            <Tile
              to="/farms/tasks"
              label="Tasks that are late"
              value={f.tasksOverdue}
              warn={f.tasksOverdue > 0}
            />
            <Tile
              to="/farms/calendar"
              label="Treatments planned this week"
              value={f.treatmentsPlannedThisWeek}
            />
            <Tile
              to="/farms/equipment?due=true"
              label="Equipment due for service"
              value={f.equipmentDueForService}
              warn={f.equipmentDueForService > 0}
            />
            <Tile
              to="/farms/harvests"
              label="Harvested this month (kg)"
              value={qty(f.harvestedKg)}
            />
            <Tile
              to="/farms/harvests"
              label="Not yet shared out (kg)"
              value={qty(f.toShareOutKg)}
            />
            <Tile
              to="/inventory/requisitions"
              label="Requisitions in progress"
              value={f.requisitionsOpen}
            />
            {f.expenseReportsToConfirm !== undefined && (
              <Tile
                to="/finance/expenses?status=SUBMITTED"
                label="Expense reports to confirm"
                value={f.expenseReportsToConfirm}
              />
            )}
            {f.expenseReportsQueried !== undefined && (
              <Tile
                to="/finance/expenses?status=QUERIED"
                label="Your expense reports that were queried"
                value={f.expenseReportsQueried}
                warn={f.expenseReportsQueried > 0}
              />
            )}
          </div>
        </div>
      )}
    </section>
  );
}
