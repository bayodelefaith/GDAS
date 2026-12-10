import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Plus } from 'lucide-react';
import { EXPENSE_PAY_METHODS, EXPENSE_STATUSES, businessDate } from '@gdas/shared';
import {
  ConfirmDialog,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
} from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select, Table, Td, Textarea, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth';
import { date, label, naira } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { uploadFile, useUploader } from '@/lib/upload';
import { ApiError } from '@/lib/api-client';
import { Facts, Panel } from '../farms/shared';
import { isFieldRole } from '@/offline/profile';
import { type PendingFile, pendingFiles } from '@/offline/queue';
import { useUrlState } from '@/lib/url-state';

const TONE: Record<string, 'neutral' | 'good' | 'warn' | 'bad' | 'info'> = {
  SUBMITTED: 'info',
  QUERIED: 'warn',
  CONFIRMED: 'info',
  PENDING_APPROVAL: 'warn',
  APPROVED: 'good',
  REJECTED: 'bad',
};
const Status = ({ status }: { status: string }) => (
  <Badge tone={TONE[status] ?? 'neutral'}>
    {status === 'SUBMITTED' ? 'Waiting for an amount' : label(status)}
  </Badge>
);

interface Category {
  id: string;
  name: string;
  unitTypes: string[];
}
interface ExpenseRow {
  id: string;
  number: string;
  date: string;
  status: string;
  description: string;
  categoryName: string;
  unitName: string;
  version: number;
  queryNote: string | null;
  receiptFileIds: string[];
  submittedById: string;
  /** Admin and Operations Manager only. */
  amount?: string | null;
  source: string;
  sourceRefType?: string | null;
  sourceRefId?: string | null;
  paidAt?: string | null;
  paidMethod?: string | null;
  paidReference?: string | null;
}

/** Expenses that stand for money really paid out, so they can be marked paid (docs/13 #11). */
const PAYABLE = ['MANUAL', 'RECURRING'];

/**
 * An expense the system booked by itself (docs/13 #3, #4, #8, #12; docs/14 D3): what it was, and the document behind it
 * where that has a page of its own.
 */
export function automaticOf(
  e: Pick<ExpenseRow, 'source' | 'categoryName' | 'sourceRefType' | 'sourceRefId'>,
): {
  label: string;
  to: string | null;
} | null {
  if (PAYABLE.includes(e.source)) return null;
  const what =
    e.source === 'AUTO_BAD_DEBT'
      ? 'bad debt'
      : e.source === 'AUTO_CASH'
        ? 'cash shortage'
        : e.source === 'AUTO_PIGGERY_ISSUE'
          ? 'issued to the piggery'
          : e.source === 'AUTO_PAYROLL'
            ? 'payroll'
            : e.categoryName.startsWith('Purchase price variance')
              ? 'price difference on a receipt'
              : 'stock loss';
  const id = e.sourceRefId ?? '';
  const to: Record<string, string> = {
    StockAdjustment: `/inventory/adjustments/${id}`,
    StockCount: `/inventory/counts/${id}`,
    Transfer: `/inventory/transfers/${id}`,
    GoodsReceipt: `/purchasing/receiving/${id}`,
    PiggeryIssue: `/inventory/piggery/${id}`,
    Shift: '/sales/shifts',
  };
  return { label: `Automatic: ${what}`, to: id ? (to[e.sourceRefType ?? ''] ?? null) : null };
}

const Automatic = ({ e }: { e: ExpenseRow }) => {
  const a = automaticOf(e);
  if (!a) return null;
  return (
    <span className="mt-0.5 block text-xs text-ink-3">
      <span aria-hidden="true">⚙ </span>
      {a.to ? (
        <Link className="underline underline-offset-2" to={a.to}>
          {a.label}
        </Link>
      ) : (
        a.label
      )}
    </span>
  );
};

/** The kind of place a person reports for, so the category list offers only what fits. */
const UNIT_TYPE: Record<string, string | undefined> = {
  FARM_MANAGER: 'FARM',
  SUPPLY_OFFICER: 'SUPPLY',
  STORE_ATTENDANT: 'STORE',
};

export function ExpensesPage() {
  const { me } = useAuth();
  const manager = me?.role === 'ADMIN' || me?.role === 'OPS_MANAGER';
  const [params] = useSearchParams();
  const [status, setStatus] = useUrlState('status', params.get('status') ?? '');
  const [page, setPage] = useUrlState('page', 1);
  const [paid, setPaid] = useUrlState('paid', '');
  const list = useGet<Page<ExpenseRow>>('/expenses', {
    status,
    paid: paid || undefined,
    page,
    pageSize: 25,
  });
  return (
    <section>
      <PageHeader
        title="Expense reports"
        description={
          manager
            ? 'Money spent, reported with receipts. Confirm the amount, then it is approved.'
            : 'Report money that was spent, with the receipts. You do not enter the amount; the office does.'
        }
        actions={
          <Button asChild>
            <Link to="/finance/expenses/new">
              <Plus aria-hidden /> Report an expense
            </Link>
          </Button>
        }
      />
      <div className="mb-4 flex max-w-xl flex-wrap gap-3 [&>*]:min-w-48 [&>*]:flex-1">
        <Select
          aria-label="Status"
          value={status}
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value);
          }}
        >
          <option value="">All</option>
          {EXPENSE_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s === 'SUBMITTED' ? 'Waiting for an amount' : label(s)}
            </option>
          ))}
        </Select>
        {manager && (
          <Select
            aria-label="Paid"
            value={paid}
            onChange={(e) => {
              setPage(1);
              setPaid(e.target.value);
            }}
          >
            <option value="">Paid or not</option>
            <option value="false">Approved, not yet paid</option>
            <option value="true">Paid</option>
          </Select>
        )}
      </div>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data?.items.length === 0 && <Empty title="No expense reports" />}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Report</Th>
              <Th>Day</Th>
              <Th>What for</Th>
              <Th>Category</Th>
              <Th>Unit</Th>
              {manager && <Th>Amount</Th>}
              <Th>Status</Th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((e) => (
              <tr key={e.id}>
                <Td>
                  <Link
                    className="font-medium text-primary underline-offset-4 hover:underline"
                    to={`/finance/expenses/${e.id}`}
                  >
                    {e.number}
                  </Link>
                </Td>
                <Td>{date(e.date)}</Td>
                <Td>
                  {e.description}
                  <Automatic e={e} />
                </Td>
                <Td>{e.categoryName}</Td>
                <Td>{e.unitName}</Td>
                {manager && <Td>{e.amount ? naira(e.amount) : '—'}</Td>}
                <Td>
                  <Status status={e.status} />
                  {manager && e.paidAt && (
                    <span className="mt-0.5 block text-xs text-ink-3">Paid {date(e.paidAt)}</span>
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

export function NewExpensePage() {
  const navigate = useNavigate();
  const { me } = useAuth();
  const manager = me?.role === 'ADMIN' || me?.role === 'OPS_MANAGER';
  const field = isFieldRole(me?.role);
  const cats = useGet<{ items: Category[] }>('/expenses/categories', {
    unitType: UNIT_TYPE[me?.role ?? ''],
  });
  const units = useGet<{ items: { id: string; name: string }[] }>('/units', undefined, {
    enabled: manager,
  });
  const [day, setDay] = useState(new Date().toISOString().slice(0, 10));
  const [categoryId, setCategoryId] = useState('');
  const [description, setDescription] = useState('');
  const [unitId, setUnitId] = useState('');
  const [amount, setAmount] = useState('');
  const [receipts, setReceipts] = useState<{ id: string; name: string }[]>([]);
  // Receipts photographed without signal stay on the phone until the report is sent (field mode, D37).
  const [kept, setKept] = useState<PendingFile[]>([]);
  const uploader = useUploader('expense-receipt');
  const [keepError, setKeepError] = useState<string | null>(null);
  const cat = cats.data?.items.find((c) => c.id === categoryId);
  const create = useAction<{ id: string }>(
    () => ({
      path: '/expenses',
      body: {
        date: day,
        categoryId,
        description: description.trim(),
        receiptFileIds: receipts.map((r) => r.id),
        ...(manager && unitId ? { unitId } : {}),
        ...(manager && amount ? { amount } : {}),
      },
    }),
    {
      invalidate: ['/expenses'],
      onSuccess: (r) => navigate(`/finance/expenses/${r.id}`),
      offline: {
        label: () =>
          `Expense report, ${date(day)}: ${cat?.name ?? 'expense'}, ${description.trim().slice(0, 50)}`,
        files: () => pendingFiles('receiptFileIds', 'expense-receipt', kept),
        onQueued: () => navigate('/finance/expenses'),
      },
      success: {
        title: 'Expense reported',
        body: manager
          ? 'It is saved. If it is above the approval limit it waits for the Admin.'
          : 'An Admin or the Operations Manager will add the amount and approve it.',
        next: [{ label: 'Report another', to: '/finance/expenses/new' }],
      },
    },
  );
  return (
    <section className="max-w-xl">
      <PageHeader
        title="Report an expense"
        back={{ to: '/finance/expenses', label: 'Expense reports' }}
      />
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <Field label="Day it was spent" htmlFor="x-day">
          <Input id="x-day" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
        <Field label="Category" htmlFor="x-cat">
          <Select id="x-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">Choose a category…</option>
            {cats.data?.items.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="What was it for" htmlFor="x-desc">
          <Textarea
            id="x-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </Field>
        {manager && (
          <>
            <Field label="Business unit" htmlFor="x-unit">
              <Select id="x-unit" value={unitId} onChange={(e) => setUnitId(e.target.value)}>
                <option value="">Choose a unit…</option>
                {units.data?.items.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Amount (₦)" htmlFor="x-amount" hint="Leave empty to confirm it later.">
              <Input
                id="x-amount"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
          </>
        )}
        <Field label="Receipt photos" htmlFor="x-file" hint="A photo or PDF of each receipt.">
          <Input
            id="x-file"
            type="file"
            accept="image/*,application/pdf"
            disabled={uploader.busy}
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              setKeepError(null);
              if (field && !navigator.onLine) {
                setKept((k) => [...k, { key: `${Date.now()}-${f.name}`, file: f }]);
                return;
              }
              if (field) {
                try {
                  const done = await uploadFile(f, 'expense-receipt');
                  setReceipts((r) => [...r, { id: done.id, name: done.originalName ?? f.name }]);
                } catch (err) {
                  if (err instanceof ApiError && !err.isNetwork) setKeepError(err.message);
                  else setKept((k) => [...k, { key: `${Date.now()}-${f.name}`, file: f }]);
                }
                return;
              }
              const done = await uploader.upload(f);
              if (done)
                setReceipts((r) => [...r, { id: done.id, name: done.originalName ?? f.name }]);
            }}
          />
        </Field>
        {receipts.length + kept.length > 0 && (
          <ul className="text-sm text-muted-foreground">
            {receipts.map((r) => (
              <li key={r.id}>{r.name}</li>
            ))}
            {kept.map((k) => (
              <li key={k.key}>
                {k.file.name} · on this phone, sent with the report when there is signal{' '}
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setKept((all) => all.filter((x) => x.key !== k.key))}
                  aria-label={`Remove ${k.file.name}`}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
        {(uploader.error ?? keepError) && (
          <p role="alert" className="text-sm text-destructive">
            {uploader.error ?? keepError}
          </p>
        )}
        <ErrorNote error={create.error} />
        <div>
          <Button
            type="submit"
            disabled={
              !categoryId || !description.trim() || (manager && !unitId) || create.isPending
            }
          >
            {create.isPending ? 'Saving…' : 'Send report'}
          </Button>
        </div>
      </form>
    </section>
  );
}

export function ExpenseDetailPage() {
  const { id = '' } = useParams();
  const { me } = useAuth();
  const manager = me?.role === 'ADMIN' || me?.role === 'OPS_MANAGER';
  const q = useGet<ExpenseRow>(`/expenses/${id}`);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [dialog, setDialog] = useState<'query' | 'reject' | null>(null);
  const [askApprove, setAskApprove] = useState(false);
  const [paidAt, setPaidAt] = useState(businessDate());
  const [method, setMethod] = useState<string>('TRANSFER');
  const [reference, setReference] = useState('');
  const [askPaid, setAskPaid] = useState(false);
  const [description, setDescription] = useState<string | null>(null);
  const refresh = { invalidate: ['/expenses', '/approvals'] };

  const confirm = useAction(
    () => ({ path: `/expenses/${id}/confirm`, body: { version: q.data!.version, amount } }),
    { ...refresh, onSuccess: () => setAmount('') },
  );
  const approve = useAction(() => ({ path: `/expenses/${id}/approve`, body: {} }), refresh);
  const markPaid = useAction(
    () => ({
      path: `/expenses/${id}/mark-paid`,
      body: { paidAt, method, ...(reference.trim() ? { reference: reference.trim() } : {}) },
    }),
    { invalidate: ['/expenses', '/finance'], onSuccess: () => setAskPaid(false) },
  );
  const query = useAction(
    () => ({ path: `/expenses/${id}/query`, body: { version: q.data!.version, note } }),
    {
      ...refresh,
      onSuccess: () => {
        setDialog(null);
        setNote('');
      },
    },
  );
  const reject = useAction(() => ({ path: `/expenses/${id}/reject`, body: { note } }), {
    ...refresh,
    onSuccess: () => {
      setDialog(null);
      setNote('');
    },
  });
  const answer = useAction(
    () => ({
      path: `/expenses/${id}`,
      method: 'PATCH',
      body: { version: q.data!.version, description: (description ?? q.data!.description).trim() },
    }),
    { ...refresh, onSuccess: () => setDescription(null) },
  );

  const e = q.data;
  if (q.isPending) return <Loading />;
  if (!e) return <ErrorNote error={q.error} />;
  const mine = e.submittedById === me?.id;
  return (
    <section>
      <PageHeader
        title={`Expense ${e.number}`}
        description={e.description}
        back={{ to: '/finance/expenses', label: 'Expense reports' }}
        actions={<Status status={e.status} />}
      />
      <Panel title="Details">
        <Facts
          items={[
            ['Day', date(e.date)],
            ['Category', e.categoryName],
            ['Unit', e.unitName],
            ['Receipts', e.receiptFileIds.length],
            ...(manager
              ? ([['Amount', e.amount ? naira(e.amount) : 'Not entered yet']] as [string, string][])
              : []),
            ...(manager && e.paidAt
              ? ([
                  [
                    'Paid',
                    `${date(e.paidAt)} by ${label(e.paidMethod ?? '').toLowerCase()}${e.paidReference ? `, ${e.paidReference}` : ''}`,
                  ],
                ] as [string, string][])
              : []),
          ]}
        />
        <Automatic e={e} />
      </Panel>
      {manager && e.status === 'APPROVED' && PAYABLE.includes(e.source) && !e.paidAt && (
        <Panel title="Mark it paid">
          <p className="mb-3 text-sm text-muted-foreground">
            Once the money has gone out, record when and how. It then counts in the cash position.
          </p>
          <form
            className="grid gap-3 sm:grid-cols-3"
            onSubmit={(ev) => {
              ev.preventDefault();
              setAskPaid(true);
            }}
          >
            <Field label="Paid on" htmlFor="x-paid-on">
              <Input
                id="x-paid-on"
                type="date"
                max={businessDate()}
                value={paidAt}
                onChange={(ev) => setPaidAt(ev.target.value)}
              />
            </Field>
            <Field label="How" htmlFor="x-paid-how">
              <Select id="x-paid-how" value={method} onChange={(ev) => setMethod(ev.target.value)}>
                {EXPENSE_PAY_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {label(m)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Reference (optional)" htmlFor="x-paid-ref">
              <Input
                id="x-paid-ref"
                value={reference}
                onChange={(ev) => setReference(ev.target.value)}
              />
            </Field>
            <div className="sm:col-span-3">
              <ErrorNote error={markPaid.error} />
              <Button type="submit" disabled={!paidAt || markPaid.isPending}>
                Mark paid
              </Button>
            </div>
          </form>
          <ConfirmDialog
            open={askPaid}
            title={`Mark ${e.number} paid?`}
            body={
              <>
                {e.amount ? <b>{naira(e.amount)}</b> : 'The amount'} paid by{' '}
                {label(method).toLowerCase()} on {date(paidAt)}. It counts as money out in the cash
                position, and cannot be undone here.
              </>
            }
            confirmLabel="Mark paid"
            busy={markPaid.isPending}
            onCancel={() => setAskPaid(false)}
            onConfirm={() => markPaid.mutate()}
          />
        </Panel>
      )}
      {e.status === 'QUERIED' && (
        <Panel title="A question about this report">
          <p className="mb-3 text-sm">{e.queryNote}</p>
          {(mine || manager) && (
            <form
              className="grid gap-3"
              onSubmit={(ev) => {
                ev.preventDefault();
                answer.mutate();
              }}
            >
              <Field label="Your answer, written into what it was for" htmlFor="x-ans">
                <Textarea
                  id="x-ans"
                  value={description ?? e.description}
                  onChange={(ev) => setDescription(ev.target.value)}
                />
              </Field>
              <ErrorNote error={answer.error} />
              <div>
                <Button type="submit" disabled={answer.isPending}>
                  Send the answer
                </Button>
              </div>
            </form>
          )}
        </Panel>
      )}
      {manager && e.status === 'SUBMITTED' && (
        <Panel title="Confirm the amount">
          <form
            className="grid max-w-md items-end gap-3 sm:grid-cols-2"
            onSubmit={(ev) => {
              ev.preventDefault();
              confirm.mutate();
            }}
          >
            <Field label="Amount (₦)" htmlFor="x-confirm">
              <Input
                id="x-confirm"
                inputMode="decimal"
                value={amount}
                onChange={(ev) => setAmount(ev.target.value)}
              />
            </Field>
            <div className="flex gap-2">
              <Button type="submit" disabled={!amount || confirm.isPending}>
                Confirm
              </Button>
              <Button type="button" variant="outline" onClick={() => setDialog('query')}>
                Ask a question
              </Button>
              <Button type="button" variant="ghost" onClick={() => setDialog('reject')}>
                Reject
              </Button>
            </div>
            <div className="sm:col-span-2">
              <ErrorNote error={confirm.error} />
            </div>
          </form>
        </Panel>
      )}
      {manager && e.status === 'PENDING_APPROVAL' && (
        <Panel title="Waiting for approval">
          <p className="mb-3 text-sm text-muted-foreground">
            Up to the expense limit the Operations Manager or Admin approves; above it, only the
            Admin.
          </p>
          <div className="flex gap-2">
            <Button onClick={() => setAskApprove(true)} disabled={approve.isPending}>
              Approve
            </Button>
            <Button variant="outline" onClick={() => setDialog('reject')}>
              Reject
            </Button>
          </div>
          <ErrorNote error={approve.error} />
        </Panel>
      )}
      <ConfirmDialog
        open={askApprove}
        title="Approve this expense?"
        body={
          <>
            {e.description} ({e.categoryName})
            {e.amount ? (
              <>
                , <b>{naira(e.amount)}</b>
              </>
            ) : null}
            . Once approved it counts in the unit's expenses and P&amp;L.
          </>
        }
        confirmLabel="Approve"
        busy={approve.isPending}
        onCancel={() => setAskApprove(false)}
        onConfirm={() => approve.mutate(undefined, { onSettled: () => setAskApprove(false) })}
      />
      <ConfirmDialog
        open={dialog !== null}
        title={dialog === 'query' ? 'Ask the reporter a question' : 'Reject this expense'}
        body={
          dialog === 'query'
            ? 'They answer by editing the report.'
            : 'Say why. The reporter sees it.'
        }
        confirmLabel={dialog === 'query' ? 'Ask' : 'Reject'}
        destructive={dialog === 'reject'}
        busy={query.isPending || reject.isPending}
        onConfirm={() => (dialog === 'query' ? query.mutate() : reject.mutate())}
        onCancel={() => setDialog(null)}
      >
        <Field label={dialog === 'query' ? 'Your question' : 'Why'} htmlFor="x-note">
          <Textarea id="x-note" value={note} onChange={(ev) => setNote(ev.target.value)} />
        </Field>
        <ErrorNote error={query.error ?? reject.error} />
      </ConfirmDialog>
    </section>
  );
}
