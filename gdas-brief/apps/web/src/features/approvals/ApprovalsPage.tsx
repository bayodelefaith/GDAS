import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  ArrowUpRight,
  Ban,
  Banknote,
  CalendarClock,
  Check,
  ClipboardCheck,
  ClipboardList,
  DollarSign,
  FileText,
  History,
  Info,
  Landmark,
  type LucideIcon,
  PackageMinus,
  Percent,
  PiggyBank,
  Receipt,
  Send,
  ShieldAlert,
  Sprout,
  Truck,
  Undo2,
  Wallet,
  X,
} from 'lucide-react';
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
import { ago, dateTime, initials, label, naira } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { cn } from '@/lib/utils';
import { useUrlState } from '@/lib/url-state';

/** Status filters once the approver looks back at what was decided. */
const DECIDED = ['APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED', 'ALL'];

interface Approval {
  id: string;
  type: string;
  status: string;
  entityType: string;
  entityId: string;
  /** Missing when the person may not see this kind of money; null when the request has no amount. */
  amount?: string | null;
  payload: { summary?: string };
  requestedByName: string | null;
  decidedByName: string | null;
  decisionNote: string | null;
  requiredApprover: 'ADMIN' | 'ADMIN_OR_OPS';
  createdAt: string;
  decidedAt: string | null;
}

type Inbox = Page<Approval> & {
  byType?: Record<string, number>;
  thresholds?: { po: string; expense: string };
};

const STATUS_TONE: Record<string, 'neutral' | 'good' | 'warn' | 'bad'> = {
  PENDING: 'warn',
  APPROVED: 'good',
  REJECTED: 'bad',
  CANCELLED: 'neutral',
  EXPIRED: 'neutral',
};

/** What each kind of request looks like in the list (templates/approvals.html). */
const KIND: Record<string, { icon: LucideIcon; tint: string; tab?: string }> = {
  PO: { icon: FileText, tint: 'tint-yellow', tab: 'Purchase orders' },
  EXPENSE: { icon: Receipt, tint: 'tint-yellow', tab: 'Expenses' },
  PAYROLL_RUN: { icon: Banknote, tint: 'tint-yellow', tab: 'Payroll' },
  DISCOUNT: { icon: Percent, tint: 'tint-green', tab: 'Discounts' },
  REFUND: { icon: Undo2, tint: 'tint-blue', tab: 'Refunds' },
  CREDIT_EXCEPTION: { icon: DollarSign, tint: 'tint-yellow', tab: 'Credit' },
  RESTRICTED_PRODUCT: { icon: ShieldAlert, tint: 'tint-red', tab: 'Restricted' },
  REQUISITION: { icon: ClipboardList, tint: 'tint-blue', tab: 'Requisitions' },
  TRANSFER: { icon: Truck, tint: 'tint-blue', tab: 'Transfers' },
  ISSUE_TO_PIGGERY: { icon: PiggyBank, tint: 'tint-brown', tab: 'Piggery' },
  STOCK_ADJUSTMENT: { icon: PackageMinus, tint: 'tint-grey', tab: 'Adjustments' },
  WRITE_OFF: { icon: Ban, tint: 'tint-red', tab: 'Write-offs' },
  COUNT_VARIANCE: { icon: ClipboardCheck, tint: 'tint-green', tab: 'Stock counts' },
  CLOSED_DAY_EDIT: { icon: CalendarClock, tint: 'tint-grey', tab: 'Closed days' },
  CASH_VARIANCE: { icon: Wallet, tint: 'tint-red', tab: 'Cash' },
  REMINDER_BATCH: { icon: Send, tint: 'tint-blue', tab: 'Reminders' },
  BANK_DETAIL_REVIEW: { icon: Landmark, tint: 'tint-yellow', tab: 'Staff' },
  FARM_STOCK_REQUEST: { icon: Sprout, tint: 'tint-green', tab: 'Farm requests' },
  FARM_PRODUCE_REQUEST: { icon: Sprout, tint: 'tint-green', tab: 'Farm requests' },
  CYCLE_ABANDONMENT: { icon: Sprout, tint: 'tint-red', tab: 'Crop cycles' },
};
const kindOf = (type: string) => KIND[type] ?? { icon: ClipboardCheck, tint: 'tint-grey' };
const tabOf = (type: string) => kindOf(type).tab ?? label(type);

/** Where each kind of request points to, so an approver can open the document before deciding. */
const LINKS: Record<string, (id: string) => string> = {
  Transfer: (id) => `/inventory/transfers/${id}`,
  StockCount: (id) => `/inventory/counts/${id}`,
  StockAdjustment: (id) => `/inventory/adjustments/${id}`,
  Requisition: (id) => `/inventory/requisitions/${id}`,
  PiggeryIssue: (id) => `/inventory/piggery/${id}`,
  PurchaseOrder: (id) => `/purchasing/orders/${id}`,
  CropCycle: (id) => `/farms/cycles/${id}`,
  Prescription: (id) => `/advisory/prescriptions/${id}`,
  Sale: (id) => `/sales/${id}`,
  SaleReturn: (id) => `/sales/${id}`,
};

/** One plain sentence on who decides and why (the amount rule, docs/03 §3). */
function whoDecides(a: Approval, t: Inbox['thresholds']): string {
  const limit = a.type === 'PO' ? t?.po : a.type === 'EXPENSE' ? t?.expense : undefined;
  if (limit && a.amount) {
    const verb = a.type === 'PO' ? 'approves and sends' : 'approves';
    return a.requiredApprover === 'ADMIN'
      ? `Above the ${naira(limit)} threshold, so Admin ${verb}.`
      : `Within the ${naira(limit)} threshold, so the Operations Manager or Admin ${verb}.`;
  }
  return a.requiredApprover === 'ADMIN'
    ? 'Only an Admin decides this kind of request.'
    : 'The Operations Manager or Admin can decide.';
}

export function ApprovalsPage() {
  const { me, can } = useAuth();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'PENDING';
  const [page, setPage] = useUrlState('page', 1);
  const [kind, setKind] = useUrlState('kind', '');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const canApprove = can('approve', 'Approval');
  const list = useGet<Inbox>('/approvals', {
    status: status === 'ALL' ? undefined : status,
    type: kind || undefined,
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
  const pick = (id: string | null) => {
    setSelectedId(id);
    setNote('');
  };
  const showStatus = (s: string) => {
    pick(null);
    setParams(s === 'PENDING' ? {} : { status: s });
  };

  const items = list.data?.items ?? [];
  const byType = list.data?.byType ?? {};
  // Kinds that share a tab (the two farm requests) are counted together; the tab filters by the first.
  const tabs = new Map<string, { type: string; count: number }>();
  for (const [type, n] of Object.entries(byType).sort((a, b) => b[1] - a[1])) {
    const t = tabs.get(tabOf(type));
    tabs.set(tabOf(type), { type: t?.type ?? type, count: (t?.count ?? 0) + n });
  }
  const allCount = Object.values(byType).reduce((s, n) => s + n, 0);
  const selected = items.find((a) => a.id === selectedId) ?? items[0];
  const mineOf = (a: Approval) => a.requestedByName !== null && me?.name === a.requestedByName;
  const canDecide = (a: Approval) => a.status === 'PENDING' && canApprove && !mineOf(a);
  const waiting = status === 'PENDING';

  return (
    <section>
      <PageHeader
        title="Approvals"
        description={
          !canApprove
            ? 'Your requests and what happened to them.'
            : waiting
              ? 'Everything waiting for a decision, oldest first.'
              : 'Decisions already made, newest first.'
        }
        actions={
          waiting ? (
            <Button variant="outline" onClick={() => showStatus('APPROVED')}>
              <History aria-hidden /> Decided recently
            </Button>
          ) : (
            <Button variant="outline" onClick={() => showStatus('PENDING')}>
              <ClipboardCheck aria-hidden /> Waiting for a decision
            </Button>
          )
        }
      />
      <nav aria-label="Kind of request" className="tabs mb-4">
        <button
          type="button"
          aria-pressed={kind === ''}
          className={kind === '' ? 'on' : undefined}
          onClick={() => {
            setPage(1);
            pick(null);
            setKind('');
          }}
        >
          All {list.data && <span className="count">{allCount}</span>}
        </button>
        {[...tabs].map(([name, t]) => (
          <button
            key={name}
            type="button"
            aria-pressed={kind === t.type}
            className={kind === t.type ? 'on' : undefined}
            onClick={() => {
              setPage(1);
              pick(null);
              setKind(t.type);
            }}
          >
            {name} <span className="count">{t.count}</span>
          </button>
        ))}
      </nav>
      {!waiting && (
        <div role="group" aria-label="Show" className="seg mb-4">
          {DECIDED.map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={status === s}
              className={status === s ? 'on' : undefined}
              onClick={() => showStatus(s)}
            >
              {s === 'ALL' ? 'All' : label(s)}
            </button>
          ))}
        </div>
      )}
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data && items.length === 0 && (
        <Empty
          title={waiting ? 'Nothing is waiting' : 'No requests match'}
          hint={
            waiting ? 'New requests from your team will appear here.' : 'Try a different status.'
          }
        />
      )}
      {items.length > 0 && (
        <div className="grid items-start gap-4 lg:grid-cols-12">
          <section
            className="leaf-card overflow-hidden p-0 lg:col-span-7"
            aria-label="Approval items"
          >
            <ul>
              {items.map((a) => {
                const on = selected?.id === a.id;
                const K = kindOf(a.type);
                const who = a.requestedByName ?? 'Someone';
                return (
                  <li
                    key={a.id}
                    className={cn('border-b border-line last:border-b-0', on && 'bg-brand-soft')}
                  >
                    <button
                      type="button"
                      aria-current={on ? 'true' : undefined}
                      onClick={() => pick(a.id)}
                      className="flex min-h-[78px] w-full items-center gap-3.5 px-[18px] py-3.5 text-left hover:bg-surface-2"
                    >
                      <span className={cn('list-ico', K.tint)}>
                        <K.icon className="size-4" aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[14px] font-medium">
                          {a.payload.summary ?? `${label(a.type)} request`}
                        </span>
                        <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
                          <span className="avatar sm" aria-hidden>
                            {initials(who)}
                          </span>
                          {who} · <time dateTime={a.createdAt}>{ago(a.createdAt)}</time> ·{' '}
                          {tabOf(a.type)}
                        </span>
                      </span>
                      <span className="flex flex-none flex-col items-end gap-0.5 text-right">
                        <span className="text-[13px] font-semibold tabular-nums">
                          {a.amount ? naira(a.amount) : '—'}
                        </span>
                        {a.status === 'PENDING' ? (
                          <span className="text-xs text-ink-3">
                            <span className="sr-only">Decided by </span>
                            {a.requiredApprover === 'ADMIN' ? 'Admin' : 'Ops or Admin'}
                          </span>
                        ) : (
                          <Badge tone={STATUS_TONE[a.status] ?? 'neutral'}>{label(a.status)}</Badge>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          {selected && (
            <Detail
              a={selected}
              thresholds={list.data?.thresholds}
              mine={mineOf(selected)}
              canDecide={canDecide(selected)}
              note={note}
              onNote={setNote}
              onDecide={(decision) => setDeciding({ a: selected, decision })}
            />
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
        onCancel={() => setDeciding(null)}
        onConfirm={() =>
          deciding && decide.mutate({ id: deciding.a.id, decision: deciding.decision })
        }
      >
        {note.trim() && (
          <p className="rounded-xl bg-surface-2 px-3 py-2 text-[13px]">
            <span className="text-ink-3">Note: </span>
            {note.trim()}
          </p>
        )}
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

function Detail({
  a,
  thresholds,
  mine,
  canDecide,
  note,
  onNote,
  onDecide,
}: {
  a: Approval;
  thresholds: Inbox['thresholds'];
  mine: boolean;
  canDecide: boolean;
  note: string;
  onNote: (v: string) => void;
  onDecide: (d: 'approve' | 'reject') => void;
}) {
  const K = kindOf(a.type);
  const link = LINKS[a.entityType]?.(a.entityId);
  return (
    <aside
      className="leaf-card p-[18px] lg:sticky lg:top-[76px] lg:col-span-5"
      aria-label="Selected request"
    >
      <div className="flex items-start gap-3">
        <span className={cn('list-ico', K.tint)}>
          <K.icon className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[11.5px] text-ink-3">{tabOf(a.type)}</p>
          <h2 className="text-[16px] font-semibold leading-snug">
            {a.payload.summary ?? `${label(a.type)} request`}
          </h2>
        </div>
        {a.status !== 'PENDING' && (
          <Badge tone={STATUS_TONE[a.status] ?? 'neutral'}>{label(a.status)}</Badge>
        )}
      </div>

      {a.amount && (
        <div className="amount-box mt-4">
          <p className="text-[12.5px] text-ink-3">Amount</p>
          <p className="v">{naira(a.amount)}</p>
        </div>
      )}
      {a.status === 'PENDING' && (
        <p className="banner mt-3">
          <Info className="mt-0.5 size-4 flex-none" aria-hidden />
          {whoDecides(a, thresholds)}
        </p>
      )}

      <dl className="kv mt-4">
        <dt>Requested by</dt>
        <dd>{a.requestedByName ?? 'Someone'}</dd>
        <dt>{a.status === 'PENDING' ? 'Waiting' : 'Asked'}</dt>
        <dd>
          {a.status === 'PENDING' ? ago(a.createdAt).replace(/ ago$/, '') : dateTime(a.createdAt)}
        </dd>
        <dt>Who can decide</dt>
        <dd>{a.requiredApprover === 'ADMIN' ? 'Admin only' : 'Admin or Operations'}</dd>
        {a.decidedByName && (
          <>
            <dt>Decided by</dt>
            <dd>
              {a.decidedByName}
              {a.decidedAt ? `, ${dateTime(a.decidedAt)}` : ''}
            </dd>
          </>
        )}
      </dl>
      {a.decisionNote && (
        <p className="mt-3 rounded-xl bg-surface-2 px-3 py-2 text-[13px]">{a.decisionNote}</p>
      )}
      {link && (
        <Link
          to={link}
          className="mt-4 inline-flex min-h-11 items-center gap-1.5 text-[13.5px] font-medium hover:underline"
        >
          Open document <ArrowUpRight className="size-3.5" aria-hidden />
        </Link>
      )}
      {mine && a.status === 'PENDING' && (
        <p className="banner warn mt-3">You asked for this, so someone else must decide it.</p>
      )}
      {canDecide && (
        <>
          <Field label="Note (required to reject)" htmlFor="decision-note" className="mt-3">
            <Textarea
              id="decision-note"
              rows={3}
              placeholder="Reason, for the requester and the audit log"
              value={note}
              onChange={(e) => onNote(e.target.value)}
            />
          </Field>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button variant="destructive" onClick={() => onDecide('reject')}>
              <X aria-hidden /> Reject
            </Button>
            <Button variant="cta" onClick={() => onDecide('approve')}>
              <Check aria-hidden /> Approve
            </Button>
          </div>
        </>
      )}
    </aside>
  );
}
