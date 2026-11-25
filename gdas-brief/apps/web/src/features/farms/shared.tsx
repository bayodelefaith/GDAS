import type { ReactNode } from 'react';
import { NavLink, Outlet } from 'react-router';
import { Select } from '@/components/ui/form';
import { Badge } from '@/components/ui/form';
import { type Page, useGet } from '@/lib/query';
import { label } from '@/lib/format';
import { cn } from '@/lib/utils';

export interface FarmRow {
  id: string;
  name: string;
  locationId: string;
  sizeHa: string | null;
  isActive: boolean;
}
export interface PlotRow {
  id: string;
  code: string;
  name: string | null;
  areaM2: string;
  type: string;
  status: string;
  beds: number | null;
  allowMultipleCycles: boolean;
  activeCycles?: number;
}
export interface CropRow {
  id: string;
  name: string;
}
export interface CycleRow {
  id: string;
  number: string;
  status: string;
  version: number;
  farmId: string;
  farmName: string;
  plotId: string;
  plotCode: string;
  cropId: string;
  cropName: string;
  varietyText: string | null;
  startDate: string;
  expectedHarvestDate: string | null;
}

/** The farms the caller may work with: a farm manager gets their own, the Admin and Operations Manager both. */
export function useFarms() {
  const q = useGet<{ items: FarmRow[] }>('/farms');
  return { ...q, farms: q.data?.items ?? [] };
}

export function usePlots(farmId: string) {
  const q = useGet<Page<PlotRow>>(
    `/farms/${farmId}/plots`,
    { pageSize: 200 },
    { enabled: !!farmId },
  );
  return { ...q, plots: q.data?.items ?? [] };
}

export function useCrops() {
  const q = useGet<{ items: CropRow[] }>('/advisory/crops');
  return { ...q, crops: q.data?.items ?? [] };
}

export function FarmSelect({
  value,
  onChange,
  includeAll,
  id = 'farm',
}: {
  value: string;
  onChange: (v: string) => void;
  includeAll?: string;
  id?: string;
}) {
  const { farms } = useFarms();
  return (
    <Select id={id} aria-label="Farm" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{includeAll ?? 'Choose a farm…'}</option>
      {farms.map((f) => (
        <option key={f.id} value={f.id}>
          {f.name}
        </option>
      ))}
    </Select>
  );
}

export function PlotSelect({
  farmId,
  value,
  onChange,
  id = 'plot',
}: {
  farmId: string;
  value: string;
  onChange: (v: string) => void;
  id?: string;
}) {
  const { plots } = usePlots(farmId);
  return (
    <Select
      id={id}
      aria-label="Plot"
      value={value}
      disabled={!farmId}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{farmId ? 'Choose a plot…' : 'Choose a farm first'}</option>
      {plots
        .filter((p) => p.status !== 'RETIRED')
        .map((p) => (
          <option key={p.id} value={p.id}>
            {p.code}
            {p.name ? ` · ${p.name}` : ''}
          </option>
        ))}
    </Select>
  );
}

const TONE: Record<string, 'neutral' | 'good' | 'warn' | 'bad' | 'info'> = {
  PLANNED: 'neutral',
  NURSERY: 'info',
  GROWING: 'good',
  HARVESTING: 'good',
  CLOSED: 'neutral',
  ABANDONED: 'bad',
  DONE: 'good',
  OPEN: 'info',
  CANCELLED: 'neutral',
  RECORDED: 'info',
  PRICED: 'good',
  ACTIVE: 'good',
  UNDER_REPAIR: 'warn',
  RETIRED: 'neutral',
  DRAFT: 'neutral',
  SUBMITTED: 'info',
  QUERIED: 'warn',
  CONFIRMED: 'info',
  PENDING_APPROVAL: 'warn',
  APPROVED: 'good',
  REJECTED: 'bad',
  PARTIALLY_ISSUED: 'info',
  ISSUED: 'good',
  ORDERED: 'neutral',
  SOURCED: 'info',
  DISPATCHED: 'info',
  DELIVERED: 'good',
  INVOICED: 'info',
  PAID: 'good',
};
export const StatusPill = ({ status }: { status: string }) => (
  <Badge tone={TONE[status] ?? 'neutral'}>{label(status)}</Badge>
);

/** A titled block on a detail page. */
export function Panel({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="mb-6 rounded-lg border bg-card p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/** A plain list of facts: term on the left, value on the right. */
export function Facts({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
      {items.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-3 border-b py-1">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="text-right font-medium">{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

const TABS = [
  { to: '/farms', label: 'Overview', end: true },
  { to: '/farms/cycles', label: 'Crop cycles' },
  { to: '/farms/tasks', label: 'Tasks' },
  { to: '/farms/calendar', label: 'Calendar' },
  { to: '/farms/harvests', label: 'Harvests' },
  { to: '/farms/sales', label: 'Farm sales' },
  { to: '/farms/plots', label: 'Plots' },
  { to: '/farms/nursery', label: 'Nursery' },
  { to: '/farms/soil', label: 'Soil' },
  { to: '/farms/seed-lots', label: 'Seed lots' },
  { to: '/farms/equipment', label: 'Equipment' },
  { to: '/inventory/requisitions', label: 'Requisitions' },
  { to: '/finance/expenses', label: 'Expense reports' },
];

/** Section layout: a tab strip above whichever farm page is open. */
export function FarmsLayout() {
  return (
    <div>
      <nav
        aria-label="Farm sections"
        className="-mx-1 mb-5 flex gap-1 overflow-x-auto border-b px-1"
      >
        {TABS.map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            end={t.end}
            className={({ isActive }) =>
              cn(
                'flex min-h-11 items-center whitespace-nowrap border-b-[3px] px-3 text-sm font-bold',
                isActive
                  ? 'border-primary text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )
            }
          >
            {t.label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}
