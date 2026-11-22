import { useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  ConfirmDialog,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
} from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select, Textarea } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth';
import { dateTime, label, naira } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';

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
  const [page, setPage] = useState(1);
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

  return (
    <section className="mx-auto max-w-4xl">
      <PageHeader
        title="Approvals"
        description={
          canApprove
            ? 'Requests waiting for a decision, and past decisions.'
            : 'Your requests and what happened to them.'
        }
        actions={
          <div className="w-44">
            <Select
              aria-label="Show"
              value={status}
              onChange={(e) => {
                setPage(1);
                setParams({ status: e.target.value });
              }}
            >
              {['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED', 'ALL'].map((s) => (
                <option key={s} value={s}>
                  {s === 'ALL' ? 'All' : label(s)}
                </option>
              ))}
            </Select>
          </div>
        }
      />
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data && list.data.items.length === 0 && (
        <Empty
          title={status === 'PENDING' ? 'Nothing is waiting' : 'No requests match'}
          hint={
            status === 'PENDING'
              ? 'New requests from your team will appear here.'
              : 'Try a different status.'
          }
        />
      )}
      <ul className="grid gap-3">
        {list.data?.items.map((a) => {
          const mine = a.requestedByName !== null && me?.name === a.requestedByName;
          const link = LINKS[a.entityType]?.(a.entityId);
          return (
            <li key={a.id} className="rounded-lg border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-medium">{a.payload.summary ?? `${label(a.type)} request`}</p>
                  <p className="mt-0.5 text-sm text-muted-foreground">
                    {label(a.type)} · asked by {a.requestedByName ?? 'someone'} ·{' '}
                    {dateTime(a.createdAt)}
                    {a.amount !== null && <> · {naira(a.amount)}</>}
                  </p>
                  {a.requiredApprover === 'ADMIN' && a.status === 'PENDING' && (
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Only an Admin can decide this one.
                    </p>
                  )}
                  {a.decidedByName && (
                    <p className="mt-1 text-sm">
                      {label(a.status)} by {a.decidedByName}
                      {a.decisionNote ? `: ${a.decisionNote}` : ''}
                    </p>
                  )}
                </div>
                <Badge tone={STATUS_TONE[a.status] ?? 'neutral'}>{label(a.status)}</Badge>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {link && (
                  <Button asChild variant="outline" size="sm">
                    <a href={link}>Open document</a>
                  </Button>
                )}
                {a.status === 'PENDING' && canApprove && !mine && (
                  <>
                    <Button size="sm" onClick={() => setDeciding({ a, decision: 'approve' })}>
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setDeciding({ a, decision: 'reject' })}
                    >
                      Reject
                    </Button>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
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
