import { type ReactNode, useState } from 'react';
import { Plus } from 'lucide-react';
import { ErrorNote } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth';
import { NavLink, Outlet } from 'react-router';
import { Field, Select } from '@/components/ui/form';
import { Badge } from '@/components/ui/form';
import { type Page, useAction, useGet } from '@/lib/query';
import { label } from '@/lib/format';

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
  const q = useGet<{ items: CropRow[] }>('/farm-crops');
  return { ...q, crops: q.data?.items ?? [] };
}

/**
 * The crop picker for farm forms. The Admin and Operations Manager can add a crop by name right here (as they add a
 * plot); it is then chosen. Farm managers pick from the list.
 */
export function CropPicker({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (cropId: string) => void;
}) {
  const { me } = useAuth();
  const overseer = me?.role === 'ADMIN' || me?.role === 'OPS_MANAGER';
  const { crops, isPending } = useCrops();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const add = useAction<CropRow>(() => ({ path: '/farm-crops', body: { name: name.trim() } }), {
    invalidate: ['/farm-crops'],
    onSuccess: (crop) => {
      onChange(crop.id);
      setName('');
      setAdding(false);
    },
  });
  const save = () => {
    if (name.trim() && !add.isPending) add.mutate();
  };
  return (
    <div className="grid gap-2">
      <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">
          {!isPending && crops.length === 0 ? 'No crops yet' : 'Choose a crop…'}
        </option>
        {crops.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </Select>
      {!isPending && crops.length === 0 && !overseer && (
        <p className="text-[12.5px] text-ink-3">
          No crops have been added yet. Ask the Admin or Operations Manager to add one.
        </p>
      )}
      {overseer &&
        (adding ? (
          <div className="grid gap-2 rounded-xl border border-line p-3">
            <label htmlFor={`${id}-new`} className="text-[13px] font-medium">
              New crop name
            </label>
            <Input
              id={`${id}-new`}
              value={name}
              maxLength={80}
              autoFocus
              placeholder="e.g. Tomato"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                // This sits inside the page's form: Enter saves the crop, not the whole form.
                if (e.key === 'Enter') {
                  e.preventDefault();
                  save();
                }
              }}
            />
            <ErrorNote error={add.error} />
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                onClick={save}
                disabled={!name.trim() || add.isPending}
              >
                {add.isPending ? 'Adding…' : 'Add crop'}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setAdding(false);
                  setName('');
                  add.reset();
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <div>
            <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>
              <Plus aria-hidden /> Add a crop
            </Button>
          </div>
        ))}
    </div>
  );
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

/** A "which farm" filter for lists, shown only to someone who sees more than one farm (the Admin and Operations Manager). */
export function FarmFilter({
  value,
  onChange,
  id = 'farm-filter',
  children,
}: {
  value: string;
  onChange: (v: string) => void;
  id?: string;
  /** Other filters to show on the same row. */
  children?: ReactNode;
}) {
  const { farms } = useFarms();
  if (farms.length < 2 && !children) return null;
  return (
    <div className="mb-4 flex flex-wrap items-end gap-3">
      {farms.length > 1 && (
        <Field label="Farm" htmlFor={id} className="w-56">
          <FarmSelect id={id} value={value} onChange={onChange} includeAll="Every farm" />
        </Field>
      )}
      {children}
    </div>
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
  { to: '/farms/water', label: 'Water' },
  { to: '/farms/seed-lots', label: 'Seed lots' },
  { to: '/farms/equipment', label: 'Equipment' },
  { to: '/farms/attendance', label: 'Attendance' },
  { to: '/inventory/requisitions', label: 'Requisitions' },
  { to: '/finance/expenses', label: 'Expense reports' },
];

/** Section layout: a tab strip above whichever farm page is open. */
export function FarmsLayout() {
  return (
    <div>
      <nav aria-label="Farm sections" className="tabs mb-[18px]">
        {TABS.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end}>
            {t.label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}
