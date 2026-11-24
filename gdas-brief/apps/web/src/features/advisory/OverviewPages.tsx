import { useState } from 'react';
import { Link } from 'react-router';
import { Plus } from 'lucide-react';
import { ConfirmDialog, Empty, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge, Field, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth';
import { date, dateTime } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import type { Consultation } from './ConsultationForm';
import { linkClass, type Protocol, Status, useIsEditor } from './shared';

// ------------------------------------------------------------------------------------------------ overview

export function AdvisoryHomePage() {
  const { can } = useAuth();
  const editor = useIsEditor();
  const advisor = can('read', 'Consultation');
  const late = useGet<Page<unknown>>(
    '/advisory/follow-ups',
    { due: 'overdue', pageSize: 1 },
    { enabled: advisor },
  );
  const week = useGet<Page<unknown>>(
    '/advisory/follow-ups',
    { due: 'week', pageSize: 1 },
    { enabled: advisor },
  );
  const open = useGet<Page<Consultation>>(
    '/advisory/consultations',
    { status: 'DRAFT', mine: 'true', pageSize: 5 },
    { enabled: advisor },
  );
  const queue = useGet<{ counts: { overdueProtocols: number; openFlags: number } }>(
    '/advisory/review-queue',
    undefined,
    { enabled: editor },
  );
  return (
    <section>
      <PageHeader
        title="Advisory"
        description="Help farmers with a problem on their crop or animals: find what it is, recommend a product, and follow up."
        actions={
          advisor && (
            <Button asChild>
              <Link to="/advisory/consultations/new">
                <Plus aria-hidden /> New consultation
              </Link>
            </Button>
          )
        }
      />
      <div className="grid gap-4 sm:grid-cols-3">
        {advisor && (
          <Card>
            <CardContent className="p-5">
              <p className="text-3xl font-semibold tabular-nums">{week.data?.total ?? '…'}</p>
              <p className="text-sm text-muted-foreground">follow-ups due this week or late</p>
              <p className="mt-1 text-sm">
                {late.data?.total ? <Badge tone="bad">{late.data.total} late</Badge> : null}{' '}
                <Link to="/advisory/follow-ups" className={linkClass}>
                  Open the list
                </Link>
              </p>
            </CardContent>
          </Card>
        )}
        {editor && (
          <Card>
            <CardContent className="p-5">
              <p className="text-3xl font-semibold tabular-nums">
                {queue.data?.counts.overdueProtocols ?? '…'}
              </p>
              <p className="text-sm text-muted-foreground">protocols past their review date</p>
              <p className="mt-1 text-sm">
                {queue.data
                  ? `${queue.data.counts.openFlags} flag${queue.data.counts.openFlags === 1 ? '' : 's'} waiting. `
                  : ''}
                <Link to="/advisory/review" className={linkClass}>
                  Open the review queue
                </Link>
              </p>
            </CardContent>
          </Card>
        )}
      </div>
      {advisor && (
        <div className="mt-6">
          <h2 className="mb-2 text-lg font-semibold">Your open consultations</h2>
          {open.isPending && <Loading />}
          {open.data?.items.length === 0 && (
            <p className="text-sm text-muted-foreground">None open.</p>
          )}
          <ul className="grid gap-2">
            {open.data?.items.map((c) => (
              <li
                key={c.id}
                className="flex items-center justify-between rounded-md border px-3 py-2 text-sm"
              >
                <Link to={`/advisory/consultations/${c.id}`} className={linkClass}>
                  {c.number} · {c.customerName ?? 'no customer'} · {c.cropName ?? c.speciesName}
                </Link>
                <span className="text-muted-foreground">{dateTime(c.createdAt)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ review queue

interface FlagRow {
  id: string;
  message: string;
  status: string;
  protocolId: string | null;
  problemName: string | null;
  productName: string | null;
  raisedByName: string | null;
  createdAt: string;
}
interface Queue {
  overdueProtocols: Protocol[];
  openFlags: FlagRow[];
  counts: { overdueProtocols: number; openFlags: number };
}

/** What an editor should look at: protocols past their review date, and flags nobody has answered. */
export function ReviewQueuePage() {
  const q = useGet<Queue>('/advisory/review-queue');
  const [acting, setActing] = useState<{ flag: FlagRow; status: 'RESOLVED' | 'DISMISSED' } | null>(
    null,
  );
  const [note, setNote] = useState('');
  const close = () => {
    setActing(null);
    setNote('');
  };
  const reviewed = useAction<unknown, string>(
    (id) => ({ path: `/advisory/protocols/${id}/review`, body: {} }),
    { invalidate: ['/advisory'] },
  );
  const resolve = useAction<unknown, void>(
    () => ({
      path: `/advisory/flags/${acting?.flag.id}/resolve`,
      body: { status: acting?.status, note: note.trim() },
    }),
    {
      invalidate: ['/advisory'],
      onSuccess: close,
    },
  );
  if (q.isPending) return <Loading />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const { overdueProtocols, openFlags } = q.data;
  return (
    <section>
      <PageHeader
        title="Review queue"
        description="Protocols that are due to be checked against their source again, and things advisors have flagged."
      />
      <ErrorNote error={reviewed.error} />
      <h2 className="mb-2 text-lg font-semibold">
        Past their review date ({overdueProtocols.length})
      </h2>
      {overdueProtocols.length === 0 ? (
        <Empty title="Nothing is overdue" />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Protocol</Th>
              <Th>Was due</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {overdueProtocols.map((p) => (
              <tr key={p.id}>
                <Td>
                  <Link to={`/advisory/protocols/${p.id}`} className={linkClass}>
                    {p.problemName}: {p.productName}
                  </Link>
                  <div className="text-xs text-muted-foreground">{p.hostName}</div>
                </Td>
                <Td>{p.nextReviewDue ? date(p.nextReviewDue) : '—'}</Td>
                <Td className="text-right">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => reviewed.mutate(p.id)}
                    disabled={reviewed.isPending}
                  >
                    Mark as reviewed
                  </Button>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      <h2 className="mb-2 mt-8 text-lg font-semibold">
        Flags waiting for an answer ({openFlags.length})
      </h2>
      {openFlags.length === 0 ? (
        <Empty title="No flags are waiting" />
      ) : (
        <ul className="grid gap-3">
          {openFlags.map((f) => (
            <li key={f.id} className="rounded-lg border p-4">
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <Status value={f.status} />
                <strong>
                  {f.problemName ?? 'A problem'}
                  {f.productName ? `: ${f.productName}` : ''}
                </strong>
                <span className="text-muted-foreground">
                  raised by {f.raisedByName ?? 'someone'} on {date(f.createdAt)}
                </span>
              </p>
              <p className="mt-1 text-sm">{f.message}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {f.protocolId && (
                  <Button asChild size="sm" variant="outline">
                    <Link to={`/advisory/protocols/${f.protocolId}`}>Open the protocol</Link>
                  </Button>
                )}
                <Button size="sm" onClick={() => setActing({ flag: f, status: 'RESOLVED' })}>
                  Fixed
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setActing({ flag: f, status: 'DISMISSED' })}
                >
                  Nothing to change
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={acting !== null}
        title={acting?.status === 'RESOLVED' ? 'Mark as fixed' : 'Nothing to change'}
        body="Say what you did, or why nothing needed to change. The person who raised it can see this."
        confirmLabel="Save"
        busy={resolve.isPending}
        onConfirm={() => note.trim() && resolve.mutate()}
        onCancel={close}
      >
        <Field label="Note" htmlFor="flag-note">
          <Input id="flag-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <ErrorNote error={resolve.error} />
      </ConfirmDialog>
    </section>
  );
}
