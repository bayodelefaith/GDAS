import {
  ClipboardCheck,
  PackagePlus,
  PauseCircle,
  Route,
  ShoppingCart,
  Sprout,
  Stethoscope,
  Trash2,
  Truck,
} from 'lucide-react';
import { businessDate } from '@gdas/shared';
import { Link } from 'react-router';
import { QuickAction } from '@/features/counter/CounterPage';
import { daysBetween } from '@/features/farms/CycleSpotlight';
import type { CycleRow } from '@/features/farms/shared';
import { useAuth } from '@/lib/auth';
import { date, label } from '@/lib/format';
import { type Page, useGet } from '@/lib/query';
import { cn } from '@/lib/utils';

/**
 * The quick actions for a person's job (docs/modules/dashboards-reports §2): a store attendant sells, advises, receives and
 * records spoilage; a supply officer starts orders and trips, and records collections, deliveries and waste on a trip;
 * a farm manager goes to today's tasks and harvests. Each one shows only if the person may do it. Managers have no row:
 * their work starts from "Needs your attention".
 */
export function RoleActions({
  heldCarts,
  tasksDueToday,
  className,
  style,
}: {
  heldCarts?: number;
  tasksDueToday?: number;
  className?: string;
  style?: React.CSSProperties;
}) {
  const { me, can } = useAuth();
  const role = me?.role;
  const actions =
    role === 'STORE_ATTENDANT'
      ? [
          can('create', 'Sale') && (
            <QuickAction
              key="sale"
              to="/sales"
              tone="brand"
              icon={ShoppingCart}
              title="New sale"
              hint="Scan or search a product"
            />
          ),
          me?.isAdvisor && can('create', 'Consultation') && (
            <QuickAction
              key="consult"
              to="/advisory/consultations/new"
              tone="brand"
              icon={Stethoscope}
              title="New consultation"
              hint="Crop, poultry or livestock problem"
            />
          ),
          can('create', 'Sale') && (heldCarts ?? 0) > 0 && (
            <QuickAction
              key="held"
              to="/sales?held=1"
              tone="warn"
              icon={PauseCircle}
              title="Resume held cart"
              hint={`${heldCarts} waiting`}
            />
          ),
          can('read', 'GoodsReceipt') && (
            <QuickAction
              key="receive"
              to="/purchasing/receiving"
              tone="info"
              icon={Truck}
              title="Receive goods"
            />
          ),
          can('create', 'StockAdjustment') && (
            <QuickAction
              key="spoil"
              to="/inventory/adjustments/new"
              tone="warn"
              icon={Trash2}
              title="Record spoilage"
            />
          ),
        ]
      : role === 'SUPPLY_OFFICER'
        ? [
            <QuickAction
              key="order"
              to="/supply/orders/new"
              tone="brand"
              icon={PackagePlus}
              title="New supply order"
            />,
            <QuickAction
              key="trip"
              to="/supply/trips/new"
              tone="brand"
              icon={Route}
              title="New trip"
            />,
            <QuickAction
              key="record"
              to="/supply/trips"
              tone="info"
              icon={Truck}
              title="Record on a trip"
              hint="Collection, delivery or waste"
            />,
          ]
        : role === 'FARM_MANAGER'
          ? [
              <QuickAction
                key="tasks"
                to="/farms/tasks"
                tone={(tasksDueToday ?? 0) > 0 ? 'warn' : 'brand'}
                icon={ClipboardCheck}
                title="Today's tasks"
                hint={(tasksDueToday ?? 0) > 0 ? `${tasksDueToday} due today` : 'Nothing due today'}
              />,
              <QuickAction
                key="cycles"
                to="/farms/cycles"
                tone="brand"
                icon={Sprout}
                title="Crop cycles"
                hint="Add a treatment or a harvest"
              />,
            ]
          : [];
  const shown = actions.filter(Boolean);
  if (shown.length === 0) return null;
  return (
    <section
      className={cn('leaf-card p-[18px]', className)}
      style={style}
      aria-labelledby="role-actions"
    >
      <h2 id="role-actions" className="card-title mb-3.5">
        Quick actions
      </h2>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fill,minmax(170px,1fr))]">
        {shown}
      </div>
    </section>
  );
}

/** "Harvest in 12 days", "Harvest due today", "Harvest 3 days late" or the stage alone when no date is set. */
function harvestWords(c: CycleRow, today: string): string {
  if (c.status === 'HARVESTING') return 'Harvesting';
  if (!c.expectedHarvestDate) return 'No harvest date set';
  const n = daysBetween(today, c.expectedHarvestDate);
  if (n > 0) return `Harvest in ${n} ${n === 1 ? 'day' : 'days'} · ${date(c.expectedHarvestDate)}`;
  if (n === 0) return 'Harvest due today';
  return `Harvest ${-n} ${n === -1 ? 'day' : 'days'} past its date`;
}

/**
 * Crop cycles at a glance (docs/modules/dashboards-reports §2, farm manager): each cycle going, plot and crop, its stage
 * and how far it is from harvest, soonest harvest first. Quantities only.
 */
export function CyclesGlance({ limit = 5 }: { limit?: number }) {
  const q = useGet<Page<CycleRow>>('/crop-cycles', { active: 'true', pageSize: 50 });
  const today = businessDate();
  const rows = [...(q.data?.items ?? [])].sort((a, b) => {
    if (a.status === 'HARVESTING' && b.status !== 'HARVESTING') return -1;
    if (b.status === 'HARVESTING' && a.status !== 'HARVESTING') return 1;
    return (a.expectedHarvestDate ?? '9999').localeCompare(b.expectedHarvestDate ?? '9999');
  });
  if (rows.length === 0) return null;
  return (
    <div>
      <h3 className="mb-1 text-xs font-medium text-ink-3">Crop cycles going</h3>
      <ul className="grid" aria-label="Crop cycles going, soonest harvest first">
        {rows.slice(0, limit).map((c) => (
          <li key={c.id} className="list-row">
            <span className="list-ico brand">
              <Sprout className="size-4" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <Link
                to={`/farms/cycles/${c.id}`}
                className="flex min-h-11 items-center text-[13px] font-medium text-brand-text pointer-coarse:min-h-12 underline-offset-4 hover:underline"
              >
                Plot {c.plotCode} · {c.cropName}
              </Link>
              <span className="block text-[12px] text-ink-3">{harvestWords(c, today)}</span>
            </span>
            <span className="chip">{label(c.status)}</span>
          </li>
        ))}
      </ul>
      {rows.length > limit && (
        <Link
          to="/farms/cycles"
          className="inline-flex min-h-11 items-center text-[13px] font-medium text-brand-text underline-offset-4 hover:underline"
        >
          See all {rows.length} cycles
        </Link>
      )}
    </div>
  );
}

/** The farm card's subtitle: the farm's name for someone with one farm, otherwise "All farms". */
export function useFarmScope(): string {
  const { me } = useAuth();
  const farms = useGet<{ items: { id: string; name: string }[] }>('/farms', undefined, {
    enabled: me?.role === 'FARM_MANAGER',
  });
  const items = farms.data?.items ?? [];
  return items.length === 1 ? items[0]!.name : 'All farms';
}
