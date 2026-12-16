import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Flag, Plus } from 'lucide-react';
import {
  ConfirmDialog,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
} from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge, Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { date, dateTime, label } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { emptyProtocol, formFromProtocol, ProtocolForm } from './ProtocolForm';
import { DemoBadge, linkClass, type Protocol, useIsEditor } from './shared';
import { useUrlState } from '@/lib/url-state';

// ------------------------------------------------------------------------------------------------ list

export function ProtocolsPage() {
  const editor = useIsEditor();
  const [params] = useSearchParams();
  const problemId = params.get('problemId') ?? undefined;
  const [q, setQ] = useUrlState('q', '');
  const [subject, setSubject] = useState('');
  const [active, setActive] = useUrlState('active', 'true');
  const [overdue, setOverdue] = useUrlState('overdue', false);
  const [page, setPage] = useUrlState('page', 1);
  const list = useGet<Page<Protocol>>('/advisory/protocols', {
    q,
    subject,
    active,
    problemId,
    reviewOverdue: overdue ? 'true' : undefined,
    page,
    pageSize: 25,
  });
  return (
    <section>
      <PageHeader
        title="Protocols"
        description="Each one says: for this problem, on this crop or animal, use this product, at this dose. Every recommendation the system makes comes from one of these."
        actions={
          editor && (
            <Button asChild>
              <Link to="/advisory/protocols/new">
                <Plus aria-hidden /> New protocol
              </Link>
            </Button>
          )
        }
      />
      {problemId && (
        <p className="mb-3 text-sm">
          Showing the protocols for one problem.{' '}
          <Link to="/advisory/protocols" className={linkClass}>
            Show all
          </Link>
        </p>
      )}
      <div className="mb-4 grid max-w-3xl gap-3 sm:grid-cols-4">
        <Input
          aria-label="Search protocols"
          placeholder="Problem, crop or product"
          value={q}
          onChange={(e) => {
            setPage(1);
            setQ(e.target.value);
          }}
        />
        <Select
          aria-label="For"
          value={subject}
          onChange={(e) => {
            setPage(1);
            setSubject(e.target.value);
          }}
        >
          <option value="">Crops and animals</option>
          <option value="CROP">Crops</option>
          <option value="ANIMAL">Animals</option>
        </Select>
        <Select
          aria-label="Show"
          value={active}
          onChange={(e) => {
            setPage(1);
            setActive(e.target.value);
          }}
        >
          <option value="true">In use</option>
          <option value="false">Switched off</option>
          <option value="all">All</option>
        </Select>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4"
            checked={overdue}
            onChange={(e) => {
              setPage(1);
              setOverdue(e.target.checked);
            }}
          />
          Past their review date
        </label>
      </div>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data?.items.length === 0 && (
        <Empty
          title="No protocols found"
          hint="The knowledge base starts empty. Add protocols one at a time, or import them from a spreadsheet."
          action={
            editor ? (
              <Button asChild>
                <Link to="/advisory/protocols/new">New protocol</Link>
              </Button>
            ) : undefined
          }
        />
      )}
      {list.data && list.data.items.length > 0 && (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Problem</Th>
                <Th>Crop or animal</Th>
                <Th>Product</Th>
                <Th className="text-right">Works (1–5)</Th>
                <Th>Next review</Th>
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((p) => (
                <tr key={p.id}>
                  <Td>
                    <Link to={`/advisory/protocols/${p.id}`} className={linkClass}>
                      {p.problemName}
                    </Link>{' '}
                    <DemoBadge show={p.isDemo} />
                    {!p.isActive && <Badge tone="neutral">Switched off</Badge>}
                  </Td>
                  <Td>{p.hostName}</Td>
                  <Td>
                    {p.productName} {p.isFirstLine && <Badge tone="info">First choice</Badge>}{' '}
                    {p.productIsRestricted && <Badge tone="warn">Restricted</Badge>}
                  </Td>
                  <Td className="text-right">{p.efficacyRating}</Td>
                  <Td>
                    {p.nextReviewDue ? date(p.nextReviewDue) : '—'}{' '}
                    {p.reviewOverdue && <Badge tone="warn">Overdue</Badge>}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination
            page={list.data.page}
            pageSize={list.data.pageSize}
            total={list.data.total}
            onPage={setPage}
          />
        </>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ new

export function NewProtocolPage() {
  const nav = useNavigate();
  const create = useAction<{ id: string }, Record<string, unknown>>(
    (body) => ({ path: '/advisory/protocols', body }),
    {
      invalidate: ['/advisory/protocols', '/advisory/problems'],
      onSuccess: (r) => nav(`/advisory/protocols/${r.id}`),
    },
  );
  return (
    <section>
      <PageHeader title="New protocol" back={{ to: '/advisory/protocols', label: 'Protocols' }} />
      <ProtocolForm
        initial={emptyProtocol()}
        busy={create.isPending}
        error={create.error}
        submitLabel="Save protocol"
        onSubmit={(body) => create.mutate(body)}
      />
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ one protocol

interface Revision {
  id: string;
  version: number;
  changedAt: string;
  changedById: string;
  changeNote: string | null;
}

export function ProtocolPage() {
  const { id = '' } = useParams();
  const editor = useIsEditor();
  const q = useGet<Protocol>(`/advisory/protocols/${id}`);
  const revisions = useGet<{ items: Revision[] }>(
    `/advisory/protocols/${id}/revisions`,
    undefined,
    { enabled: editor },
  );
  const p = q.data;
  const refresh = ['/advisory/protocols'];
  const save = useAction<unknown, { body: Record<string, unknown>; note: string }>(
    (v) => ({
      path: `/advisory/protocols/${id}`,
      method: 'PATCH',
      body: { ...v.body, version: p!.version, ...(v.note ? { changeNote: v.note } : {}) },
    }),
    { invalidate: refresh },
  );
  const toggle = useAction<unknown, boolean>(
    (isActive) => ({
      path: `/advisory/protocols/${id}`,
      method: 'PATCH',
      body: { version: p!.version, isActive },
    }),
    { invalidate: refresh },
  );
  const [reviewing, setReviewing] = useState(false);
  const [note, setNote] = useState('');
  const review = useAction<unknown, void>(
    () => ({
      path: `/advisory/protocols/${id}/review`,
      body: note.trim() ? { note: note.trim() } : {},
    }),
    {
      invalidate: refresh,
      onSuccess: () => {
        setReviewing(false);
        setNote('');
      },
    },
  );
  const [flagging, setFlagging] = useState(false);
  const [message, setMessage] = useState('');
  const flag = useAction<unknown, void>(
    () => ({ path: '/advisory/flags', body: { protocolId: id, message: message.trim() } }),
    {
      invalidate: refresh,
      onSuccess: () => {
        setFlagging(false);
        setMessage('');
      },
    },
  );

  if (q.isPending) return <Loading />;
  if (q.error || !p) return <ErrorNote error={q.error} />;
  const o = p.outcomes;
  return (
    <section>
      <PageHeader
        title={`${p.problemName}: ${p.productName}`}
        back={{ to: '/advisory/protocols', label: 'Protocols' }}
        description={`${p.hostName} · version ${p.version}`}
        actions={
          <>
            <Button variant="outline" onClick={() => setFlagging(true)}>
              <Flag aria-hidden /> Something looks wrong
            </Button>
            {editor && (
              <>
                <Button variant="outline" onClick={() => setReviewing(true)}>
                  Mark as reviewed
                </Button>
                <Button
                  variant="outline"
                  disabled={toggle.isPending}
                  onClick={() => toggle.mutate(!p.isActive)}
                >
                  {p.isActive ? 'Switch off' : 'Switch on'}
                </Button>
              </>
            )}
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <DemoBadge show={p.isDemo} />
        {!p.isActive && <Badge tone="neutral">Switched off</Badge>}
        {p.productIsRestricted && (
          <Badge tone="warn">Restricted product: check the dose and safety advice carefully</Badge>
        )}
        <span className="text-muted-foreground">
          Last reviewed {p.reviewedAt ? date(p.reviewedAt) : 'never'} · next review{' '}
          {p.nextReviewDue ? date(p.nextReviewDue) : 'not set'}
        </span>
        {p.reviewOverdue && <Badge tone="warn">Review overdue</Badge>}
        {(p.openFlags ?? 0) > 0 && (
          <Badge tone="warn">
            {p.openFlags} open flag{p.openFlags === 1 ? '' : 's'}
          </Badge>
        )}
      </div>
      <ErrorNote error={toggle.error ?? review.error ?? flag.error} />

      {o && (
        <Card className="mb-5">
          <CardContent className="p-4">
            <h2 className="mb-2 font-semibold">How it has worked out</h2>
            {o.prescribed === 0 ? (
              <p className="text-sm text-muted-foreground">Not prescribed yet.</p>
            ) : (
              <>
                <p className="text-sm" data-testid="outcome-summary">
                  Prescribed {o.prescribed} time{o.prescribed === 1 ? '' : 's'}.{' '}
                  {o.recorded === 0
                    ? 'No outcomes recorded yet.'
                    : `Of ${o.recorded} outcome${o.recorded === 1 ? '' : 's'} recorded, ${o.percentGood}% got better (${o.resolved} resolved, ${o.improved} improved, ${o.noChange} no change, ${o.worse} worse).`}
                </p>
              </>
            )}
          </CardContent>
        </Card>
      )}

      {editor ? (
        <>
          <ProtocolForm
            key={`${p.id}:${p.version}:${p.isActive}`}
            initial={formFromProtocol(p)}
            isEdit
            isDemo={p.isDemo}
            busy={save.isPending}
            error={save.error}
            submitLabel="Save changes"
            onSubmit={(body, n) => save.mutate({ body, note: n })}
          />
          {save.isSuccess && (
            <p role="status" className="mt-3 text-sm text-primary">
              Saved. The earlier version is kept.
            </p>
          )}
          <h2 className="mb-2 mt-8 text-lg font-semibold">Earlier versions</h2>
          {revisions.data?.items.length === 0 && (
            <p className="text-sm text-muted-foreground">No changes yet since it was added.</p>
          )}
          <ul className="grid gap-2">
            {revisions.data?.items.map((r) => (
              <li key={r.id} className="rounded-md border px-3 py-2 text-sm">
                <strong>Version {r.version}</strong> · replaced {dateTime(r.changedAt)}
                {r.changeNote && <span className="text-muted-foreground"> · {r.changeNote}</span>}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <ReadOnlySummary p={p} />
      )}

      <ConfirmDialog
        open={reviewing}
        title="Mark this protocol as reviewed"
        body="Say that you have checked it against its source again. The next review date moves on; nothing else changes."
        confirmLabel="Mark as reviewed"
        busy={review.isPending}
        onConfirm={() => review.mutate()}
        onCancel={() => setReviewing(false)}
      >
        <Field label="Note (optional)" htmlFor="review-note">
          <Input id="review-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </ConfirmDialog>
      <ConfirmDialog
        open={flagging}
        title="Tell the editors something looks wrong"
        body="For example the dose looks too high, or a product is missing. The Admin and Operations Manager will look at it."
        confirmLabel="Send"
        busy={flag.isPending}
        onConfirm={() => message.trim() && flag.mutate()}
        onCancel={() => setFlagging(false)}
      >
        <Field label="What looks wrong" htmlFor="flag-message">
          <Input id="flag-message" value={message} onChange={(e) => setMessage(e.target.value)} />
        </Field>
      </ConfirmDialog>
    </section>
  );
}

/** For advisors: the protocol in words, not a form. */
function ReadOnlySummary({ p }: { p: Protocol }) {
  const rows: [string, string | null][] = [
    ['How well it works', `${p.efficacyRating} of 5`],
    ['Dose', doseWords(p)],
    ['Days between applications', p.intervalDays === null ? null : String(p.intervalDays)],
    ['Applications recommended', p.roundsRecommended === null ? null : String(p.roundsRecommended)],
    [
      'Most in one season',
      p.maxApplicationsPerSeason === null ? null : String(p.maxApplicationsPerSeason),
    ],
    ['Days before harvest', p.phiDays === null ? null : String(p.phiDays)],
    ['Hours before going back in', p.reiHours === null ? null : String(p.reiHours)],
    [
      'Days before meat can be sold',
      p.withdrawalDaysMeat === null ? null : String(p.withdrawalDaysMeat),
    ],
    [
      'Days before milk can be sold',
      p.withdrawalDaysMilk === null ? null : String(p.withdrawalDaysMilk),
    ],
    [
      'Days before eggs can be sold',
      p.withdrawalDaysEggs === null ? null : String(p.withdrawalDaysEggs),
    ],
    ['How to apply it', p.method],
    ['What to wear', p.ppe],
    ['Warnings', p.warnings],
    ['Source', p.sourceRef],
  ];
  return (
    <dl className="grid max-w-2xl gap-2 text-sm">
      {rows
        .filter(([, v]) => v)
        .map(([k, v]) => (
          <div key={k} className="grid grid-cols-[14rem_1fr] gap-3 border-b py-1.5">
            <dt className="text-muted-foreground">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
    </dl>
  );
}

const n = (v: string) => String(Number(v));
function doseWords(p: Protocol): string {
  const parts: string[] = [];
  if (p.dosePerKnapsack)
    parts.push(
      `${n(p.dosePerKnapsack)} ${p.dosePerKnapsackUom?.toLowerCase()} per knapsack${p.knapsackLitres ? ` of ${n(p.knapsackLitres)} litres` : ''}`,
    );
  if (p.dosePerHa) parts.push(`${n(p.dosePerHa)} ${p.dosePerHaUom?.toLowerCase()} per hectare`);
  if (p.dosePerKgBw)
    parts.push(
      `${n(p.dosePerKgBw)} ${p.dosePerKgBwUom?.toLowerCase()} per kilogram of body weight`,
    );
  if (p.dosePerHead)
    parts.push(`${n(p.dosePerHead)} ${p.dosePerHeadUom?.toLowerCase()} per animal`);
  return parts.join('; ') + (p.route ? ` (${label(p.route).toLowerCase()})` : '');
}
