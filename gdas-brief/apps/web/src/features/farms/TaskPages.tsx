import { useState } from 'react';
import { Link } from 'react-router';
import { Plus } from 'lucide-react';
import { FARM_TASK_TYPES } from '@gdas/shared';
import { Empty, ErrorNote, Loading, PageHeader, Pagination } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { date, label } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { FarmSelect, Panel, StatusPill, useFarms } from './shared';

interface Task {
  id: string;
  title: string;
  type: string;
  dueDate: string;
  status: string;
  overdue: boolean;
  farmName: string;
  assignedToName: string | null;
  sourceType: string | null;
  recurrence: { everyDays: number; until?: string } | null;
}

const today = () => new Date().toISOString().slice(0, 10);

export function TasksPage() {
  const { farms } = useFarms();
  const [farmId, setFarmId] = useState('');
  const [status, setStatus] = useState('OPEN');
  const [page, setPage] = useState(1);
  const list = useGet<Page<Task>>('/farm-tasks', { farmId, status, page, pageSize: 25 });
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [type, setType] = useState('OTHER');
  const [due, setDue] = useState(today());
  const [newFarm, setNewFarm] = useState('');
  const [who, setWho] = useState('');
  const [every, setEvery] = useState('');
  const farm = newFarm || (farms.length === 1 ? farms[0]!.id : '');

  const create = useAction(
    () => ({
      path: '/farm-tasks',
      body: {
        farmId: farm,
        title: title.trim(),
        type,
        dueDate: due,
        ...(who.trim() ? { assignedToName: who.trim() } : {}),
        ...(every ? { recurrence: { everyDays: Number(every) } } : {}),
      },
    }),
    {
      invalidate: ['/farm-'],
      onSuccess: () => {
        setAdding(false);
        setTitle('');
        setWho('');
        setEvery('');
      },
    },
  );
  const done = useAction<unknown, string>((id) => ({ path: `/farm-tasks/${id}/complete` }), {
    invalidate: ['/farm-'],
  });
  const cancel = useAction<unknown, string>(
    (id) => ({ path: `/farm-tasks/${id}/cancel`, body: {} }),
    {
      invalidate: ['/farm-'],
    },
  );

  return (
    <section>
      <PageHeader
        title="Tasks"
        description="What is to be done on the farm, with who and by when. Planned treatments appear here too."
        actions={
          !adding && (
            <Button onClick={() => setAdding(true)}>
              <Plus aria-hidden /> Add a task
            </Button>
          )
        }
      />
      {adding && (
        <Panel title="New task">
          <form
            className="grid gap-3 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            <Field label="What is to be done" htmlFor="k-title" className="sm:col-span-3">
              <Input id="k-title" value={title} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            {farms.length > 1 && (
              <Field label="Farm" htmlFor="farm">
                <FarmSelect value={farm} onChange={setNewFarm} />
              </Field>
            )}
            <Field label="Kind" htmlFor="k-type">
              <Select id="k-type" value={type} onChange={(e) => setType(e.target.value)}>
                {FARM_TASK_TYPES.map((k) => (
                  <option key={k} value={k}>
                    {label(k)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Due" htmlFor="k-due">
              <Input id="k-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
            </Field>
            <Field label="Done by" htmlFor="k-who" hint="A name.">
              <Input id="k-who" value={who} onChange={(e) => setWho(e.target.value)} />
            </Field>
            <Field
              label="Repeat every (days)"
              htmlFor="k-every"
              hint="Leave empty for a one-off task."
            >
              <Input
                id="k-every"
                inputMode="numeric"
                value={every}
                onChange={(e) => setEvery(e.target.value)}
              />
            </Field>
            <div className="sm:col-span-3">
              <ErrorNote error={create.error} />
            </div>
            <div className="flex gap-2 sm:col-span-3">
              <Button type="submit" disabled={!title.trim() || !farm || create.isPending}>
                Save task
              </Button>
              <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Panel>
      )}
      <div className="mb-4 grid max-w-md gap-3 sm:grid-cols-2">
        <FarmSelect value={farmId} onChange={setFarmId} includeAll="Every farm" />
        <Select
          aria-label="Status"
          value={status}
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value);
          }}
        >
          <option value="OPEN">Still to do</option>
          <option value="DONE">Done</option>
          <option value="CANCELLED">Cancelled</option>
          <option value="">All</option>
        </Select>
      </div>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      <ErrorNote error={done.error ?? cancel.error} />
      {list.data?.items.length === 0 && <Empty title="No tasks here" />}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Due</Th>
              <Th>Task</Th>
              <Th>Farm</Th>
              <Th>Done by</Th>
              <Th>Status</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((t) => (
              <tr key={t.id}>
                <Td className="whitespace-nowrap">
                  {date(t.dueDate)} {t.overdue && <Badge tone="bad">Late</Badge>}
                </Td>
                <Td>
                  {t.title}
                  <div className="text-xs text-muted-foreground">
                    {label(t.type)}
                    {t.recurrence ? `, every ${t.recurrence.everyDays} days` : ''}
                    {t.sourceType === 'Treatment' ? ', from a planned treatment' : ''}
                  </div>
                </Td>
                <Td>{t.farmName}</Td>
                <Td>{t.assignedToName ?? '—'}</Td>
                <Td>
                  <StatusPill status={t.status} />
                </Td>
                <Td className="whitespace-nowrap text-right">
                  {t.status === 'OPEN' && t.sourceType !== 'Treatment' && (
                    <>
                      <Button size="sm" variant="outline" onClick={() => done.mutate(t.id)}>
                        Done
                      </Button>{' '}
                      <Button size="sm" variant="ghost" onClick={() => cancel.mutate(t.id)}>
                        Cancel
                      </Button>
                    </>
                  )}
                </Td>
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

interface CalendarItem {
  date: string;
  kind: string;
  title: string;
  farmName: string;
  refType: string;
  refId: string;
  status: string;
  overdue: boolean;
  cropCycleId: string | null;
}

const addDays = (bd: string, n: number) => {
  const d = new Date(`${bd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export function CalendarPage() {
  const [farmId, setFarmId] = useState('');
  const [from, setFrom] = useState(today());
  const [days, setDays] = useState('14');
  const to = addDays(from, Number(days));
  const q = useGet<{ items: CalendarItem[] }>('/farm-calendar', { farmId, from, to });
  const byDay = new Map<string, CalendarItem[]>();
  for (const i of q.data?.items ?? []) byDay.set(i.date, [...(byDay.get(i.date) ?? []), i]);
  return (
    <section>
      <PageHeader
        title="Farm calendar"
        description="Tasks, planned treatments, transplants, expected harvests and equipment service, day by day."
      />
      <div className="mb-4 grid max-w-2xl gap-3 sm:grid-cols-3">
        <FarmSelect value={farmId} onChange={setFarmId} includeAll="Every farm" />
        <Field label="From" htmlFor="cal-from">
          <Input id="cal-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Show" htmlFor="cal-days">
          <Select id="cal-days" value={days} onChange={(e) => setDays(e.target.value)}>
            <option value="7">A week</option>
            <option value="14">Two weeks</option>
            <option value="30">A month</option>
            <option value="90">Three months</option>
          </Select>
        </Field>
      </div>
      {q.isPending && <Loading />}
      <ErrorNote error={q.error} />
      {q.data && byDay.size === 0 && <Empty title="Nothing is due in this time" />}
      <ol className="grid gap-3">
        {[...byDay.entries()].map(([day, items]) => (
          <li key={day} className="rounded-lg border bg-card p-3">
            <h2 className="mb-2 text-sm font-semibold">{date(day)}</h2>
            <ul className="grid gap-1 text-sm">
              {items.map((i) => (
                <li key={`${i.refType}-${i.refId}`} className="flex flex-wrap items-center gap-2">
                  <Badge tone={i.overdue ? 'bad' : 'neutral'}>{label(i.kind)}</Badge>
                  {i.cropCycleId ? (
                    <Link className="underline" to={`/farms/cycles/${i.cropCycleId}`}>
                      {i.title}
                    </Link>
                  ) : (
                    <span>{i.title}</span>
                  )}
                  <span className="text-muted-foreground">{i.farmName}</span>
                  {i.status === 'DONE' && <StatusPill status="DONE" />}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  );
}
