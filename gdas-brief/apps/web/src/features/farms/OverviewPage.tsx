import { useState } from 'react';
import { Link } from 'react-router';
import { ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { ClipboardList, Droplets, Plus } from 'lucide-react';
import { businessDate } from '@gdas/shared';
import { Button } from '@/components/ui/button';
import { Table, Td, Th } from '@/components/ui/form';
import { useAuth } from '@/lib/auth';
import { date, label, qty } from '@/lib/format';
import { type Page, useGet } from '@/lib/query';
import { cn } from '@/lib/utils';
import {
  type CycleDetail,
  CycleActions,
  CycleSpotlight,
  cycleLine,
  cycleTitle,
  daysBetween,
} from './CycleSpotlight';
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

/** Order of interest for the cycle shown first: the one being picked, then growing, then the rest. */
const STAGE_ORDER = ['HARVESTING', 'GROWING', 'NURSERY', 'PLANNED'];

/** Every cycle going, one row each (templates/farms.html "Crop cycles at a glance"); picking one shows it above. */
function CyclesAtAGlance({
  cycles,
  picked,
  onPick,
}: {
  cycles: CycleRow[];
  picked: string | undefined;
  onPick: (id: string) => void;
}) {
  const { can } = useAuth();
  const today = businessDate();
  return (
    <section className="leaf-card mb-4 overflow-hidden p-0" aria-labelledby="farm-cycles">
      <div className="card-head px-[18px] pt-[18px]">
        <div>
          <h2 id="farm-cycles" className="card-title">
            Crop cycles at a glance
          </h2>
          <p className="card-sub">{[...new Set(cycles.map((c) => c.farmName))].join(' · ')}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link to="/farms/cycles">All cycles</Link>
          </Button>
          {can('create', 'CropCycle') && (
            <Button variant="outline" size="sm" asChild>
              <Link to="/farms/cycles/new">
                <Plus aria-hidden /> New cycle
              </Link>
            </Button>
          )}
        </div>
      </div>
      <Table className="rounded-none border-0 shadow-none">
        <thead>
          <tr>
            <Th>Plot</Th>
            <Th>Crop</Th>
            <Th>Stage</Th>
            <Th className="text-right">Day</Th>
            <Th>Expected harvest</Th>
            <Th>Cycle</Th>
          </tr>
        </thead>
        <tbody>
          {cycles.map((c) => (
            <tr
              key={c.id}
              className={cn(picked === c.id && 'sel', 'cursor-pointer')}
              onClick={() => onPick(c.id)}
            >
              <Td className="font-medium">
                <button
                  type="button"
                  className="min-h-11 text-left font-medium hover:underline"
                  aria-pressed={picked === c.id}
                  onClick={() => onPick(c.id)}
                >
                  {c.plotCode}
                  {cycles.some((x) => x.farmId !== c.farmId) ? ` · ${c.farmName}` : ''}
                </button>
              </Td>
              <Td>
                {c.cropName}
                {c.varietyText ? ` (${c.varietyText})` : ''}
              </Td>
              <Td>
                <StatusPill status={c.status} />
              </Td>
              <Td className="text-right tabular-nums">
                {Math.max(0, daysBetween(c.startDate, today)) + 1}
              </Td>
              <Td>{c.expectedHarvestDate ? date(c.expectedHarvestDate) : '—'}</Td>
              <Td>
                <Link
                  to={`/farms/cycles/${c.id}`}
                  className="font-medium text-brand-text hover:underline"
                >
                  {c.number}
                </Link>
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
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
    <section className="leaf-card leaf-card-hero p-[18px]" aria-labelledby="farm-due">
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
    <section className="leaf-card mb-4 p-[18px]" aria-labelledby="farm-water">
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
  const cycles = useGet<Page<CycleRow>>('/crop-cycles', { active: 'true', pageSize: 50 });
  const going = [...(cycles.data?.items ?? [])].sort(
    (a, b) => STAGE_ORDER.indexOf(a.status) - STAGE_ORDER.indexOf(b.status),
  );
  const [pickedId, setPickedId] = useState<string | null>(null);
  const picked = going.find((c) => c.id === pickedId) ?? going[0];
  const detail = useGet<CycleDetail>(`/crop-cycles/${picked?.id ?? ''}`, undefined, {
    enabled: !!picked,
  });
  const c = detail.data?.id === picked?.id ? detail.data : undefined;
  return (
    <section>
      {c ? (
        <PageHeader
          title={cycleTitle(c)}
          badge={<StatusPill status={c.status} />}
          description={cycleLine(c)}
          actions={<CycleActions c={c} />}
        />
      ) : (
        <PageHeader
          title="Farms"
          description="What is growing, what is due, and what needs doing today."
        />
      )}
      {(q.isPending || cycles.isPending) && <Loading />}
      <ErrorNote error={q.error ?? cycles.error ?? detail.error} />
      {c ? (
        <CycleSpotlight c={c} aside={<DueToday />} />
      ) : (
        cycles.data && (
          <div className="mb-4 grid items-start gap-4 lg:grid-cols-12">
            <section className="leaf-card p-[18px] lg:col-span-8">
              <h2 className="card-title">Crop cycles going</h2>
              <p className="mt-1 text-[13px] text-ink-3">No crop is growing right now.</p>
            </section>
            <div className="lg:col-span-4">
              <DueToday />
            </div>
          </div>
        )
      )}
      {going.length > 0 && (
        <CyclesAtAGlance cycles={going} picked={picked?.id} onPick={setPickedId} />
      )}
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
