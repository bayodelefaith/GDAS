import { Link } from 'react-router';
import { ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Card, CardContent } from '@/components/ui/card';
import { qty } from '@/lib/format';
import { useGet } from '@/lib/query';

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
    <Link to={to} className="block rounded-lg border bg-card p-4 hover:bg-accent">
      <div className={warn ? 'text-2xl font-semibold text-destructive' : 'text-2xl font-semibold'}>
        {value}
      </div>
      <div className="text-sm text-muted-foreground">{label}</div>
    </Link>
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
      {f && (
        <Card>
          <CardContent className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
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
          </CardContent>
        </Card>
      )}
    </section>
  );
}
