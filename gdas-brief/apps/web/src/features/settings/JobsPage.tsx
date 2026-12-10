import { useEffect, useState } from 'react';
import {
  ConfirmDialog,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
} from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge, Table, Td, Th } from '@/components/ui/form';
import { Status } from '@/features/purchasing/shared';
import { dateTime, label } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { useUrlState } from '@/lib/url-state';

interface Run {
  id: string;
  trigger: 'SCHEDULE' | 'MANUAL';
  status: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  result: unknown;
  error: string | null;
}
interface Job {
  name: string;
  label: string;
  description: string;
  when: string;
  canRunNow: boolean;
  nextRunAt: string | null;
  failuresLast7Days: number;
  lastRun: Run | null;
}
interface QueueStatus {
  name: string;
  counts: Record<string, number>;
}

/** What a run did, in a few plain words: "Fired 2 · Resolved 0 · Announced low stock 1". */
export function summarise(result: unknown, prefix = ''): string {
  if (result === null || result === undefined) return '';
  if (typeof result !== 'object')
    return typeof result === 'number' || typeof result === 'boolean' ? String(result) : '';
  return Object.entries(result as Record<string, unknown>)
    .flatMap(([k, v]) => {
      const name = prefix ? `${prefix} ${k}` : k;
      if (v !== null && typeof v === 'object') return [summarise(v, name)];
      if (typeof v === 'number') return [`${label(name.replace(/([A-Z])/g, ' $1'))} ${v}`];
      return [];
    })
    .filter(Boolean)
    .join(' · ');
}

const how = (r: Run) => (r.trigger === 'MANUAL' ? 'Run by hand' : 'Scheduled');

function History({ name }: { name: string }) {
  const [page, setPage] = useUrlState('page', 1);
  const q = useGet<Page<Run>>(`/jobs/${name}/runs`, { page, pageSize: 10 });
  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorNote error={q.error} />;
  if (!q.data || q.data.items.length === 0)
    return <p className="text-sm text-muted-foreground">It has not run yet.</p>;
  return (
    <div>
      <Table>
        <thead>
          <tr>
            <Th>Started</Th>
            <Th>How</Th>
            <Th>Result</Th>
          </tr>
        </thead>
        <tbody>
          {q.data.items.map((r) => (
            <tr key={r.id}>
              <Td className="whitespace-nowrap">{dateTime(r.startedAt ?? r.queuedAt)}</Td>
              <Td>{how(r)}</Td>
              <Td>
                <Status value={r.status} />
                <div className="text-xs text-muted-foreground">
                  {r.error ?? summarise(r.result)}
                </div>
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
      <Pagination page={page} pageSize={10} total={q.data.total} onPage={setPage} />
    </div>
  );
}

/** Every scheduled job: what it does, when it runs, how its last run went, and Run now. Admin only. */
export function JobsPage() {
  const jobs = useGet<{ items: Job[] }>('/jobs');
  const queues = useGet<{ queues: QueueStatus[] }>('/jobs/status');
  const [confirming, setConfirming] = useState<Job | null>(null);
  const [history, setHistory] = useState<string | null>(null);
  const run = useAction<unknown, string>((name) => ({ path: `/jobs/${name}/run` }), {
    invalidate: ['/jobs'],
    onSuccess: () => setConfirming(null),
  });

  // While a job is queued or running, look again every couple of seconds so the result appears by itself.
  const busy = jobs.data?.items.some(
    (j) => j.lastRun?.status === 'QUEUED' || j.lastRun?.status === 'RUNNING',
  );
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => void jobs.refetch(), 2500);
    return () => clearInterval(t);
  }, [busy, jobs]);

  return (
    <section className="mx-auto max-w-4xl">
      <PageHeader
        title="Background jobs"
        description="The things GDAS does by itself on a timetable: checking stock, raising alerts, watching what is due."
        back={{ to: '/settings/overview', label: 'Settings' }}
      />
      {jobs.isPending && <Loading />}
      <ErrorNote error={jobs.error} />
      <div className="grid gap-4">
        {jobs.data?.items.map((j) => (
          <Card key={j.name}>
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <CardTitle className="text-base">{j.label}</CardTitle>
                {j.failuresLast7Days > 0 && (
                  <Badge tone="bad">{j.failuresLast7Days} failed this week</Badge>
                )}
              </div>
              <CardDescription>{j.description}</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3">
              <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                <div>
                  <dt className="inline text-muted-foreground">Runs: </dt>
                  <dd className="inline">{j.when}</dd>
                </div>
                <div>
                  <dt className="inline text-muted-foreground">Next: </dt>
                  <dd className="inline">{j.nextRunAt ? dateTime(j.nextRunAt) : '—'}</dd>
                </div>
              </dl>
              {j.lastRun ? (
                <div className="text-sm">
                  <span className="text-muted-foreground">Last run: </span>
                  {dateTime(j.lastRun.finishedAt ?? j.lastRun.startedAt ?? j.lastRun.queuedAt)} (
                  {how(j.lastRun)}) <Status value={j.lastRun.status} />
                  {j.lastRun.status === 'FAILED' && j.lastRun.error && (
                    <p role="alert" className="mt-1 text-destructive">
                      {j.lastRun.error}
                    </p>
                  )}
                  {j.lastRun.status === 'SUCCEEDED' && summarise(j.lastRun.result) && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {summarise(j.lastRun.result)}
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">It has not run yet.</p>
              )}
              <div className="flex flex-wrap gap-2">
                {j.canRunNow && (
                  <Button
                    variant="outline"
                    disabled={j.lastRun?.status === 'QUEUED' || j.lastRun?.status === 'RUNNING'}
                    onClick={() => setConfirming(j)}
                  >
                    Run now
                  </Button>
                )}
                <Button
                  variant="ghost"
                  onClick={() => setHistory(history === j.name ? null : j.name)}
                >
                  {history === j.name ? 'Hide history' : 'History'}
                </Button>
              </div>
              {history === j.name && <History name={j.name} />}
            </CardContent>
          </Card>
        ))}
      </div>

      {queues.data && (
        <>
          <h2 className="mb-2 mt-8 text-lg font-semibold">Queues</h2>
          <Table>
            <thead>
              <tr>
                <Th>Queue</Th>
                <Th className="text-right">Waiting</Th>
                <Th className="text-right">Running</Th>
                <Th className="text-right">Delayed</Th>
                <Th className="text-right">Failed</Th>
              </tr>
            </thead>
            <tbody>
              {queues.data.queues.map((q) => (
                <tr key={q.name}>
                  <Td>{q.name}</Td>
                  <Td className="text-right tabular-nums">{q.counts.waiting ?? 0}</Td>
                  <Td className="text-right tabular-nums">{q.counts.active ?? 0}</Td>
                  <Td className="text-right tabular-nums">{q.counts.delayed ?? 0}</Td>
                  <Td className="text-right tabular-nums">{q.counts.failed ?? 0}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </>
      )}

      <ConfirmDialog
        open={confirming !== null}
        title={`Run “${confirming?.label ?? ''}” now?`}
        body="It runs on the worker straight away. It is safe to run again: nothing is done twice."
        confirmLabel="Run now"
        busy={run.isPending}
        onCancel={() => setConfirming(null)}
        onConfirm={() => confirming && run.mutate(confirming.name)}
      >
        <ErrorNote error={run.error} />
      </ConfirmDialog>
    </section>
  );
}
