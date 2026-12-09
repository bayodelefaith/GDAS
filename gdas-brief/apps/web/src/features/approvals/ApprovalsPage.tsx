import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Check, ClipboardCheck, X } from 'lucide-react';
import {
  ConfirmDialog,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
} from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Field, Textarea } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth';
import { dateTime, label, naira } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { cn } from '@/lib/utils';
import { useUrlState } from '@/lib/url-state';

const STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED', 'ALL'];

interface Approval {
  id: string;
  type: string;
  status: string;
  entityType: string;
  entityId: string;
  amount: string | null;
  payload: { summary?: string };
  requestedByName: string | null;
  decidedByName: string | null;
  decisionNote: string | null;
  requiredApprover: 'ADMIN' | 'ADMIN_OR_OPS';
  createdAt: string;
  decidedAt: string | null;
}

const STATUS_TONE: Record<string, 'neutral' | 'good' | 'warn' | 'bad'> = {
  PENDING: 'warn',
  APPROVED: 'good',
  REJECTED: 'bad',
  CANCELLED: 'neutral',
  EXPIRED: 'neutral',
};

/** Where each kind of request points to, so an approver can open the document before deciding. */
const LINKS: Record<string, (id: string) => string> = {
  Transfer: (id) => `/inventory/transfers/${id}`,
  StockCount: (id) => `/inventory/counts/${id}`,
  StockAdjustment: (id) => `/inventory/adjustments/${id}`,
};

export function ApprovalsPage() {
  const { me, can } = useAuth();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'PENDING';
  const [page, setPage] = useUrlState('page', 1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [kind, setKind] = useUrlState('kind', '');
  const canApprove = can('approve', 'Approval');
  const list = useGet<Page<Approval>>('/approvals', {
    status: status === 'ALL' ? undefined : status,
    page,
    pageSize: 20,
  });
  const [deciding, setDeciding] = useState<{ a: Approval; decision: 'approve' | 'reject' } | null>(
    null,
  );
  const [note, setNote] = useState('');
  const [pinMode, setPinMode] = useState(false);
  const [approverId, setApproverId] = useState('');
  const [pin, setPin] = useState('');

  const decide = useAction<unknown, { id: string; decision: 'approve' | 'reject' }>(
    ({ id, decision }) => ({
      path: `/approvals/${id}/${decision}`,
      body: {
        note: note.trim() || undefined,
        ...(pinMode ? { approver: { identifier: approverId.trim(), pin } } : {}),
      },
    }),
    {
      invalidate: [
        '/approvals',
        '/transfers',
        '/stock-counts',
        '/stock-adjustments',
        '/dashboards',
        '/stock',
      ],
      onSuccess: () => close(),
    },
  );
  const close = () => {
    setDeciding(null);
    setNote('');
    setPin('');
    setApproverId('');
    setPinMode(false);
  };

  const loaded = list.data?.items ?? [];
  const kinds = [...new Set(loaded.map((a) => a.type))];
  const items = kind ? loaded.filter((a) => a.type === kind) : loaded;
  const selected = items.find((a) => a.id === selectedId) ?? items[0];
  const mineOf = (a: Approval) => a.requestedByName !== null && me?.name === a.requestedByName;

  return (
    <section>
      <PageHeader
        title="Approvals"
        description={
          canApprove
            ? 'Requests waiting for a decision, and past decisions.'
            : 'Your requests and what happened to them.'
        }
      />
      <nav aria-label="Show" className="tabs mb-4">
        {STATUSES.map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={status === s}
            className={status === s ? 'on' : undefined}
            onClick={() => {
              setPage(1);
              setSelectedId(null);
              setParams({ status: s });
            }}
          >
            {s === 'ALL' ? 'All' : label(s)}
            {status === s && list.data && <span className="count">{list.data.total}</span>}
          </button>
        ))}
      </nav>
      {kinds.length > 1 && (
        <div role="group" aria-label="Kind of request" className="cats mb-4">
          <button type="button" aria-pressed={kind === ''} onClick={() => setKind('')}>
            Every kind
          </button>
          {kinds.map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
              {label(k)} · {loaded.filter((a) => a.type === k).length}
            </button>
          ))}
        </div>
      )}
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data && items.length === 0 && (
        <Empty
          title={status === 'PENDING' ? 'Nothing is waiting' : 'No requests match'}
          hint={
            status === 'PENDING'
              ? 'New requests from your team will appear here.'
              : 'Try a different status.'
          }
        />
      )}
      {items.length > 0 && (
        <div className="grid items-start gap-4 lg:grid-cols-12">
          <section
            className="nb-card overflow-hidden p-0 lg:col-span-7"
            aria-label="Approval items"
          >
            <ul>
              {items.map((a) => {
                const on = selected?.id === a.id;
                return (
                  <li
                    key={a.id}
                    className={cn('border-b border-line last:border-b-0', on && 'bg-brand-soft')}
                  >
                    <button
                      type="button"
                      aria-current={on ? 'true' : undefined}
                      onClick={() => setSelectedId(a.id)}
                      className="flex w-full items-start gap-3 px-[18px] py-3.5 text-left hover:bg-surface-2"
                    >
                      <span className={cn('list-ico', on ? 'brand' : '')}>
                        <ClipboardCheck className="size-4" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13.5px] font-medium">
                          {a.payload.summary ?? `${label(a.type)} request`}
                        </span>
                        <span className="mt-0.5 block text-xs text-ink-3">
                          {label(a.type)} · asked by {a.requestedByName ?? 'someone'} ·{' '}
                          {dateTime(a.createdAt)}
                          {a.amount !== null && <> · {naira(a.amount)}</>}
                        </span>
                        {a.requiredApprover === 'ADMIN' && a.status === 'PENDING' && (
                          <span className="mt-0.5 block text-xs text-ink-3">
                            Only an Admin can decide this one.
                          </span>
                        )}
                      </span>
                      <Badge tone={STATUS_TONE[a.status] ?? 'neutral'}>{label(a.status)}</Badge>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          {selected && (
            <aside
              className="nb-card p-[18px] lg:sticky lg:top-[76px] lg:col-span-5"
              aria-label="Selected request"
            >
              <div className="card-head">
                <div className="min-w-0">
                  <h2 className="card-title">
                    {selected.payload.summary ?? `${label(selected.type)} request`}
                  </h2>
                  <p className="card-sub">{label(selected.type)}</p>
                </div>
                <Badge tone={STATUS_TONE[selected.status] ?? 'neutral'}>
                  {label(selected.status)}
                </Badge>
              </div>
              <dl className="kv">
                <dt>Asked by</dt>
                <dd>{selected.requestedByName ?? 'Someone'}</dd>
                <dt>When</dt>
                <dd>{dateTime(selected.createdAt)}</dd>
                {selected.amount !== null && (
                  <>
                    <dt>Amount</dt>
                    <dd className="tabular-nums">{naira(selected.amount)}</dd>
                  </>
                )}
                <dt>Who can decide</dt>
                <dd>
                  {selected.requiredApprover === 'ADMIN' ? 'Admin only' : 'Admin or Operations'}
                </dd>
                {selected.decidedByName && (
                  <>
                    <dt>Decided by</dt>
                    <dd>
                      {selected.decidedByName}
                      {selected.decidedAt ? `, ${dateTime(selected.decidedAt)}` : ''}
                    </dd>
                  </>
                )}
              </dl>
              {selected.decisionNote && (
                <p className="mt-3 rounded-xl bg-surface-2 px-3 py-2 text-[13px]">
                  {selected.decisionNote}
                </p>
              )}
              {mineOf(selected) && selected.status === 'PENDING' && (
                <p className="banner mt-3">You asked for this, so someone else must decide it.</p>
              )}
              <div className="mt-4 flex flex-wrap gap-2 [&>*]:flex-auto">
                {LINKS[selected.entityType] && (
                  <Button asChild variant="outline">
                    <a href={LINKS[selected.entityType]!(selected.entityId)}>Open document</a>
                  </Button>
                )}
                {selected.status === 'PENDING' && canApprove && !mineOf(selected) && (
                  <>
                    <Button
                      variant="destructive"
                      onClick={() => setDeciding({ a: selected, decision: 'reject' })}
                    >
                      <X aria-hidden /> Reject
                    </Button>
                    <Button
                      variant="cta"
                      onClick={() => setDeciding({ a: selected, decision: 'approve' })}
                    >
                      <Check aria-hidden /> Approve
                    </Button>
                  </>
                )}
              </div>
            </aside>
          )}
        </div>
      )}
      {list.data && (
        <Pagination page={page} pageSize={20} total={list.data.total} onPage={setPage} />
      )}

      <ConfirmDialog
        open={!!deciding}
        title={deciding?.decision === 'approve' ? 'Approve this request?' : 'Reject this request?'}
        body={deciding?.a.payload.summary ?? ''}
        confirmLabel={deciding?.decision === 'approve' ? 'Approve' : 'Reject'}
        destructive={deciding?.decision === 'reject'}
        busy={decide.isPending}
        onCancel={close}
        onConfirm={() =>
          deciding && decide.mutate({ id: deciding.a.id, decision: deciding.decision })
        }
      >
        <Field
          label={deciding?.decision === 'reject' ? 'Reason (required)' : 'Note (optional)'}
          htmlFor="decision-note"
        >
          <Textarea id="decision-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-1"
            checked={pinMode}
            onChange={(e) => setPinMode(e.target.checked)}
          />
          Someone else is approving with their PIN
        </label>
        <ErrorNote error={decide.error} />
        {pinMode && (
          <div className="grid gap-3">
            <Field label="Approver email or phone" htmlFor="approver-id">
              <Input
                id="approver-id"
                value={approverId}
                onChange={(e) => setApproverId(e.target.value)}
              />
            </Field>
            <Field label="Approver PIN" htmlFor="approver-pin">
              <Input
                id="approver-pin"
                type="password"
                inputMode="numeric"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
              />
            </Field>
          </div>
        )}
      </ConfirmDialog>
    </section>
  );
}
