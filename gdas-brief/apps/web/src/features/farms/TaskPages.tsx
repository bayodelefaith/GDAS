import { useState } from 'react';
import { Link } from 'react-router';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Download,
  Plus,
  Repeat,
  User,
} from 'lucide-react';
import { FARM_TASK_TYPES, businessDate } from '@gdas/shared';
import {
  ConfirmButton,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
} from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Kpi } from '@/components/ui/leaf';
import { date, label } from '@/lib/format';
import { cn } from '@/lib/utils';
import { type Page, useAction, useGet } from '@/lib/query';
import { saveCsv } from '@/lib/csv';
import { FarmSelect, Panel, StatusPill, useFarms } from './shared';
import { TasksAside, weekOf } from './TasksAside';
import { useWaitingPaths } from '@/offline/outbox';
import { useUrlState } from '@/lib/url-state';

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
  const [farmId, setFarmId] = useUrlState('farmId', '');
  const [status, setStatus] = useUrlState('status', 'OPEN');
  const [page, setPage] = useUrlState('page', 1);
  const [view, setView] = useUrlState<'board' | 'list'>('view', 'board');
  const list = useGet<Page<Task>>(
    '/farm-tasks',
    { farmId, status, page, pageSize: 25 },
    { enabled: view === 'list' },
  );
  // The board shows everything still to do, and the most recent work that was done.
  const open = useGet<Page<Task>>('/farm-tasks', { farmId, status: 'OPEN', pageSize: 200 });
  const doneList = useGet<Page<Task>>('/farm-tasks', { farmId, status: 'DONE', pageSize: 20 });
  const late = (open.data?.items ?? []).filter((t) => t.overdue);
  const toDo = (open.data?.items ?? []).filter((t) => !t.overdue);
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
      offline: {
        label: () => `New task: ${title.trim()}, due ${date(due)}`,
        onQueued: () => {
          setAdding(false);
          setTitle('');
          setWho('');
          setEvery('');
        },
      },
    },
  );
  const waitingPaths = useWaitingPaths();
  const taskTitle = (id: string) =>
    [...(open.data?.items ?? []), ...(list.data?.items ?? [])].find((t) => t.id === id)?.title ??
    'a task';
  const done = useAction<unknown, string>((id) => ({ path: `/farm-tasks/${id}/complete` }), {
    invalidate: ['/farm-'],
    offline: { label: (id) => `Task done: ${taskTitle(id)}` },
  });
  const sending = (t: Task) => waitingPaths.has(`/farm-tasks/${t.id}/complete`);
  const cancel = useAction<unknown, string>(
    (id) => ({ path: `/farm-tasks/${id}/cancel`, body: {} }),
    {
      invalidate: ['/farm-'],
    },
  );

  return (
    <section>
      <PageHeader
        title="Farm tasks"
        description="What is to be done on the farm, with who and by when. Planned treatments appear here too."
      />
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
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
                  <Input
                    id="k-due"
                    type="date"
                    value={due}
                    onChange={(e) => setDue(e.target.value)}
                  />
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
          <section className="leaf-card mb-4 p-[18px]" aria-label="Task overview">
            <div className="card-head">
              <div>
                <h2 className="card-title">Overview</h2>
                <p className="card-sub">
                  {farmId
                    ? (farms.find((f) => f.id === farmId)?.name ?? 'Farm')
                    : farms.length === 1
                      ? farms[0]!.name
                      : 'Every farm'}{' '}
                  · tasks, treatments and nursery work
                </p>
              </div>
              <Button
                size="sm"
                disabled={!open.data}
                onClick={() =>
                  saveCsv(
                    'farm-tasks.csv',
                    ['Due', 'Task', 'Kind', 'Farm', 'Done by', 'Status', 'Late'],
                    [...(open.data?.items ?? []), ...(doneList.data?.items ?? [])].map((t) => [
                      t.dueDate,
                      t.title,
                      label(t.type),
                      t.farmName,
                      t.assignedToName,
                      label(t.status),
                      t.overdue && t.status === 'OPEN' ? 'Yes' : 'No',
                    ]),
                  )
                }
              >
                <Download aria-hidden /> Export
              </Button>
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              <Kpi
                icon={ClipboardList}
                label="Task overview"
                value={open.data?.total ?? '…'}
                caption="Still to do"
              />
              <Kpi
                icon={CheckCircle2}
                label="Completed"
                value={doneList.data?.total ?? '…'}
                caption="Done and confirmed"
              />
              <Kpi
                icon={AlertTriangle}
                label="Overdue"
                value={
                  <span className={late.length > 0 ? 'text-bad-fg' : ''}>
                    {open.data ? late.length : '…'}
                  </span>
                }
                caption="Needs attention today"
              />
            </div>
          </section>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div role="group" aria-label="View" className="seg">
              <button
                type="button"
                aria-pressed={view === 'board'}
                onClick={() => setView('board')}
              >
                Board
              </button>
              <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>
                List
              </button>
            </div>
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              <span className="inline-flex min-h-10 items-center gap-1.5 rounded-[10px] border border-line-2 bg-surface px-3 text-[12.5px] font-medium">
                <CalendarDays className="size-3.5" aria-hidden /> {weekOf(businessDate())}
              </span>
              {farms.length > 1 && (
                <FarmSelect value={farmId} onChange={setFarmId} includeAll="Every farm" />
              )}
              {view === 'list' && (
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
              )}
              {!adding && (
                <Button onClick={() => setAdding(true)}>
                  <Plus aria-hidden /> Add task
                </Button>
              )}
            </div>
          </div>
          {view === 'board' && (
            <>
              {open.isPending && <Loading />}
              <ErrorNote error={open.error ?? doneList.error} />
              <ErrorNote error={done.error ?? cancel.error} />
              <div className="board">
                <BoardColumn title="Late" tasks={late} empty="Nothing is late.">
                  {(t) => (
                    <TaskCard
                      key={t.id}
                      t={t}
                      sending={sending(t)}
                      onDone={() => done.mutate(t.id)}
                    />
                  )}
                </BoardColumn>
                <BoardColumn title="To do" tasks={toDo} empty="Nothing else to do.">
                  {(t) => (
                    <TaskCard
                      key={t.id}
                      t={t}
                      sending={sending(t)}
                      onDone={() => done.mutate(t.id)}
                    />
                  )}
                </BoardColumn>
                <BoardColumn
                  title="Done"
                  tasks={doneList.data?.items ?? []}
                  empty="Nothing done yet."
                >
                  {(t) => <TaskCard key={t.id} t={t} />}
                </BoardColumn>
              </div>
            </>
          )}
          {view === 'list' && list.isPending && <Loading />}
          <ErrorNote error={list.error} />
          <ErrorNote error={done.error ?? cancel.error} />
          {view === 'list' && list.data?.items.length === 0 && <Empty title="No tasks here" />}
          {view === 'list' && list.data && list.data.items.length > 0 && (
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
                      {sending(t) ? (
                        <Badge tone="info">Done · waiting to send</Badge>
                      ) : (
                        t.status === 'OPEN' &&
                        t.sourceType !== 'Treatment' && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={done.isPending}
                              onClick={() => done.mutate(t.id)}
                            >
                              Done
                            </Button>{' '}
                            <ConfirmButton
                              size="sm"
                              variant="ghost"
                              title={`Cancel "${t.title}"?`}
                              body="The task is closed without being done. It stays on record."
                              confirmLabel="Cancel task"
                              destructive
                              onConfirm={() => cancel.mutateAsync(t.id)}
                            >
                              Cancel
                            </ConfirmButton>
                          </>
                        )
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          {view === 'list' && list.data && (
            <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} />
          )}
        </div>
        <TasksAside farmId={farmId} />
      </div>
    </section>
  );
}

/** One column of the task board (template `.col`): a heading with a count, then the cards. */
function BoardColumn({
  title,
  tasks,
  empty,
  children,
}: {
  title: string;
  tasks: Task[];
  empty: string;
  children: (t: Task) => React.ReactNode;
}) {
  return (
    <section className="board-col" aria-label={title}>
      <h2 className="board-col-head">
        <span>
          {title}
          <span className="n">{tasks.length}</span>
        </span>
      </h2>
      {tasks.length === 0 ? (
        <p className="px-1 text-[12.5px] text-ink-3">{empty}</p>
      ) : (
        tasks.map(children)
      )}
    </section>
  );
}

/** A task card (template `.task`): what, where, when, who, and its state as a symbol and a word. */
function TaskCard({ t, onDone, sending }: { t: Task; onDone?: () => void; sending?: boolean }) {
  const fromTreatment = t.sourceType === 'Treatment';
  return (
    <article className={cn('task-card', t.overdue && t.status === 'OPEN' && 'border-bad-fg')}>
      <h3 className="text-[13.5px] font-medium">{t.title}</h3>
      <p className="text-xs text-ink-3">
        {label(t.type)} · {t.farmName}
        {fromTreatment ? ' · from a planned treatment' : ''}
      </p>
      <div className="flex flex-col gap-1 text-[11.5px] text-ink-2">
        <span className="inline-flex items-center gap-1.5">
          <CalendarDays className="size-3.5" aria-hidden />
          {t.overdue && t.status === 'OPEN' ? 'Was due' : 'Due'} {date(t.dueDate)}
        </span>
        {t.recurrence && (
          <span className="inline-flex items-center gap-1.5">
            <Repeat className="size-3.5" aria-hidden />
            Every {t.recurrence.everyDays} days
          </span>
        )}
        {t.assignedToName && (
          <span className="inline-flex items-center gap-1.5">
            <User className="size-3.5" aria-hidden />
            {t.assignedToName}
          </span>
        )}
      </div>
      <div className="flex items-center justify-between gap-2">
        {sending ? (
          <Badge tone="info">Done · waiting to send</Badge>
        ) : t.status === 'DONE' ? (
          <Badge tone="good">Done</Badge>
        ) : t.overdue ? (
          <Badge tone="bad">Late</Badge>
        ) : (
          <Badge>Not started</Badge>
        )}
        {onDone && t.status === 'OPEN' && !fromTreatment && !sending && (
          <Button size="sm" variant="outline" onClick={onDone} aria-label={`Mark ${t.title} done`}>
            Done
          </Button>
        )}
      </div>
    </article>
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
          <li key={day} className="leaf-card p-4">
            <h2 className="card-title mb-2">{date(day)}</h2>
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
