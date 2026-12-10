import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  BadgeCheck,
  FileText,
  PauseCircle,
  Pencil,
  Pill,
  Plus,
  ReceiptText,
  Search,
  Users,
  Wallet,
} from 'lucide-react';
import { businessDate, dec, looksLikeEmail, normalizePhone } from '@gdas/shared';
import { Button } from '@/components/ui/button';
import { Kpi, LockNote, LockedField } from '@/components/ui/leaf';
import { Badge, Field, Select, Table, Td, Textarea, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  ConfirmDialog,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
  Show,
} from '@/components/common/common';
import { useAuth } from '@/lib/auth';
import { date, dateTime, label, naira } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { CustomerPicker } from '@/features/sales/CustomerPicker';
import { InvoiceTable, RecordPaymentForm, type InvoiceRow } from './ReceivablesPages';
import { FormErrors } from '@/lib/form-errors';
import { useUrlState } from '@/lib/url-state';

export interface CustomerRow {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  farmLocation: string | null;
  type: string;
  isActive: boolean;
  consentSms: boolean;
  consentEmail: boolean;
  optedOutSmsAt: string | null;
  optedOutEmailAt: string | null;
  /** Absent for the supply officer, who gets buyers' name and contact details only (CustomersService.view). */
  creditStatus?: 'CASH_ONLY' | 'APPROVED' | 'PAUSED';
  creditLimit?: string;
  /** Removed by the server for roles that may not see money (supply officer, farm manager). */
  outstanding?: string;
  availableCredit?: string | null;
  notes: string | null;
  createdAt?: string;
  /** When they last bought something (completed sales only). */
  lastVisitAt?: string | null;
}

const CUSTOMER_TYPES = ['FARMER', 'TRADER', 'INSTITUTION', 'HOTEL_RESTAURANT', 'RETAIL', 'OTHER'];
/**
 * The supply officer sees a directory of buyers: name, contact details and type, nothing about credit, balances, consent
 * or visits. This mirrors CustomersService.view on the server, which is what actually removes those fields.
 */
const isBuyersOnly = (role: string | undefined) => role === 'SUPPLY_OFFICER';
const creditTone = (s: string | undefined) =>
  s === 'APPROVED' ? 'good' : s === 'PAUSED' ? 'warn' : 'neutral';
const MONEY = /^\d{1,16}(\.\d{1,2})?$/;

const CREDIT_TABS = [
  ['', 'All'],
  ['APPROVED', 'Approved'],
  ['PAUSED', 'Paused'],
  ['CASH_ONLY', 'Cash only'],
] as const;

const initialsOf = (name: string) =>
  name
    .replace(/\([^)]*\)/g, ' ')
    .split(/\s+/)
    .filter((w) => /^\p{L}/u.test(w))
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

/** Totals for the tiles: how many customers there are in each credit state (one tiny query each). */
function useCount(creditStatus?: string, createdFrom?: string) {
  return useGet<Page<CustomerRow>>('/customers', {
    ...(creditStatus ? { creditStatus } : {}),
    ...(createdFrom ? { createdFrom } : {}),
    page: 1,
    pageSize: 1,
  }).data?.total;
}

export function CustomersPage() {
  const { can, me } = useAuth();
  const buyersOnly = isBuyersOnly(me?.role);
  const [q, setQ] = useUrlState('q', '');
  const [credit, setCredit] = useUrlState('credit', '');
  const [page, setPage] = useUrlState('page', 1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const list = useGet<Page<CustomerRow>>('/customers', {
    q: q.trim() || undefined,
    creditStatus: credit || undefined,
    page,
    pageSize: 25,
  });
  const all = useCount();
  const approved = useCount('APPROVED');
  const paused = useCount('PAUSED');
  const newThisMonth = useCount(undefined, `${businessDate().slice(0, 8)}01`);
  const seesOwed = can('read', 'Invoice');
  const aging = useGet<{ totals: { CURRENT: string; total: string } }>(
    '/receivables/aging',
    undefined,
    { enabled: seesOwed },
  );
  const items = list.data?.items ?? [];
  const selected = items.find((c) => c.id === selectedId) ?? items[0];
  const overdue = aging.data
    ? dec(aging.data.totals.total).minus(dec(aging.data.totals.CURRENT)).toFixed(2)
    : null;

  return (
    <div>
      <PageHeader
        title="Customers"
        description="Farmers, buyers and walk-in customers who agreed to be recorded."
        actions={
          <>
            <Show when={seesOwed}>
              <Button variant="outline" asChild>
                <Link to="/customers/receivables">Who owes us</Link>
              </Button>
            </Show>
            <Show when={can('create', 'Customer')}>
              <Button asChild>
                <Link to="/customers/new">
                  <Plus aria-hidden /> New customer
                </Link>
              </Button>
            </Show>
          </>
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <Kpi
          tone="white"
          icon={Users}
          label={buyersOnly ? 'Buyers' : 'Customers'}
          value={all ?? '…'}
          caption={newThisMonth !== undefined ? `▲ ${newThisMonth} this month` : undefined}
        />
        {!buyersOnly && (
          <>
            <Kpi
              tone="white"
              icon={BadgeCheck}
              label="Approved for credit"
              value={approved ?? '…'}
              caption="Approved by the Admin"
            />
            <Kpi
              tone="white"
              icon={PauseCircle}
              label="Credit paused"
              value={<span className={paused ? 'text-bad-fg' : ''}>{paused ?? '…'}</span>}
              caption="Overdue payments"
            />
            {seesOwed ? (
              <Kpi
                tone="brand"
                icon={Wallet}
                label="Owed to GDAS"
                value={aging.data ? naira(aging.data.totals.total) : '…'}
                caption={overdue ? `${naira(overdue)} overdue` : undefined}
              />
            ) : (
              <Kpi
                tone="white"
                icon={Wallet}
                label="Cash only"
                value={
                  all !== undefined && approved !== undefined && paused !== undefined
                    ? all - approved - paused
                    : '…'
                }
              />
            )}
          </>
        )}
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-12">
        <section className="leaf-card overflow-hidden p-0 lg:col-span-7" aria-label="Customer list">
          <div className="flex flex-wrap items-center justify-between gap-3 px-[18px] pb-3 pt-4">
            <div className="relative w-full sm:w-72">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3"
                aria-hidden
              />
              <Input
                id="cust-q"
                aria-label="Search"
                placeholder="Search name or phone"
                className="h-10 pl-9"
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setPage(1);
                }}
              />
            </div>
            {!buyersOnly && (
              <div role="group" aria-label="Credit" className="seg">
                {CREDIT_TABS.map(([v, text]) => (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={credit === v}
                    onClick={() => {
                      setCredit(v);
                      setPage(1);
                    }}
                  >
                    {text}
                  </button>
                ))}
              </div>
            )}
          </div>
          <ErrorNote error={list.error} />
          {list.isLoading ? (
            <Loading />
          ) : !items.length ? (
            <div className="p-[18px] pt-0">
              <Empty title="No customers found" hint="Try a different name or phone number." />
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Customer</th>
                  {buyersOnly ? (
                    <>
                      <th scope="col">Type</th>
                      <th scope="col">Email</th>
                    </>
                  ) : (
                    <>
                      <th scope="col">Credit</th>
                      <th scope="col" className="text-right">
                        Balance due
                      </th>
                      <th scope="col">Last visit</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {items.map((c) => (
                  <tr
                    key={c.id}
                    className={selected?.id === c.id ? 'sel' : undefined}
                    onClick={() => setSelectedId(c.id)}
                  >
                    <td>
                      <span className="flex items-center gap-2.5">
                        <span className="avatar sm" aria-hidden="true">
                          {initialsOf(c.name)}
                        </span>
                        <span className="min-w-0">
                          <Link
                            className="block font-medium underline-offset-4 hover:underline"
                            to={`/customers/${c.id}`}
                          >
                            {c.name}
                          </Link>
                          <span className="block text-[11.5px] text-ink-3">
                            {c.phone ?? 'No phone'}
                            {c.farmLocation ? ` · ${c.farmLocation}` : ''}
                          </span>
                        </span>
                      </span>
                    </td>
                    {buyersOnly ? (
                      <>
                        <td>{label(c.type)}</td>
                        <td className="break-all">{c.email ?? '—'}</td>
                      </>
                    ) : (
                      <>
                        <td>
                          <Badge tone={creditTone(c.creditStatus)}>{label(c.creditStatus)}</Badge>
                        </td>
                        <td className="text-right tabular-nums">
                          {c.outstanding === undefined ? (
                            <LockNote />
                          ) : dec(c.outstanding).isZero() ? (
                            '—'
                          ) : (
                            naira(c.outstanding)
                          )}
                        </td>
                        <td className="whitespace-nowrap">{lastVisit(c.lastVisitAt)}</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {list.data && (
            <div className="px-[18px] pb-3">
              <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} />
            </div>
          )}
        </section>

        {selected && (
          <div className="grid gap-4 lg:col-span-5">
            <aside className="leaf-card p-[18px]" aria-label="Selected customer">
              <div className="flex items-center gap-3">
                <span className="avatar lg" aria-hidden="true">
                  {initialsOf(selected.name)}
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-[17px] font-semibold">{selected.name}</h2>
                  <p className="text-xs text-ink-3">
                    {selected.createdAt ? `Customer since ${monthYear(selected.createdAt)} · ` : ''}
                    {label(selected.type)}
                  </p>
                </div>
                <Link
                  to={`/customers/${selected.id}`}
                  className="icon-btn"
                  aria-label={`Open and edit ${selected.name}`}
                >
                  <Pencil className="size-4" aria-hidden />
                </Link>
              </div>
              {buyersOnly ? (
                <LockedField className="mt-4">
                  Credit and balances are for the Admin and Operations Manager.
                </LockedField>
              ) : (
                <div className="mt-4 grid grid-cols-2 gap-2.5">
                  <Kpi
                    label="Balance due"
                    value={naira(selected.outstanding)}
                    caption={<OldestOwed customerId={selected.id} enabled={seesOwed} />}
                    className="[&_.kpi-value]:my-2 [&_.kpi-value]:text-2xl"
                  />
                  <Kpi
                    label="Available credit"
                    value={selected.availableCredit ? naira(selected.availableCredit) : '—'}
                    caption={
                      selected.creditLimit
                        ? `Limit ${naira(selected.creditLimit)}`
                        : label(selected.creditStatus)
                    }
                    className="[&_.kpi-value]:my-2 [&_.kpi-value]:text-2xl"
                  />
                </div>
              )}
              <dl className="kv mt-4">
                <dt>Phone</dt>
                <dd>{selected.phone ?? '—'}</dd>
                <dt>Email</dt>
                <dd className="break-all">{selected.email ?? '—'}</dd>
                {buyersOnly ? (
                  <>
                    <dt>Address</dt>
                    <dd>{selected.address ?? '—'}</dd>
                  </>
                ) : (
                  <>
                    <dt>Farm</dt>
                    <dd>{selected.farmLocation ?? '—'}</dd>
                    <dt>SMS consent</dt>
                    <dd>
                      <Badge
                        tone={selected.consentSms && !selected.optedOutSmsAt ? 'good' : 'neutral'}
                      >
                        {selected.consentSms && !selected.optedOutSmsAt ? 'Yes' : 'No'}
                      </Badge>
                    </dd>
                    <dt>Email consent</dt>
                    <dd>
                      <Badge
                        tone={
                          selected.consentEmail && !selected.optedOutEmailAt ? 'good' : 'neutral'
                        }
                      >
                        {selected.consentEmail && !selected.optedOutEmailAt ? 'Yes' : 'No'}
                      </Badge>
                    </dd>
                  </>
                )}
              </dl>
              <div className="mt-4 flex flex-wrap gap-2 [&>*]:flex-auto">
                <Button variant="outline" asChild>
                  <Link to={`/customers/${selected.id}`}>Open customer</Link>
                </Button>
                <Show when={seesOwed}>
                  <Button variant="outline" asChild>
                    <Link to={`/customers/${selected.id}/statement`}>
                      <FileText aria-hidden /> Statement
                    </Link>
                  </Button>
                </Show>
              </div>
            </aside>
            <CustomerActivity customerId={selected.id} />
          </div>
        )}
      </div>
    </div>
  );
}

const monthYear = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', {
    month: 'short',
    year: 'numeric',
    timeZone: 'Africa/Lagos',
  });

/** "Today", "Yesterday" or the date of the last completed sale; a dash if they never bought. */
function lastVisit(iso: string | null | undefined): string {
  if (!iso) return '—';
  const day = businessDate(new Date(iso));
  const today = businessDate();
  if (day === today) return 'Today';
  const y = new Date(`${today}T00:00:00Z`);
  y.setUTCDate(y.getUTCDate() - 1);
  if (day === y.toISOString().slice(0, 10)) return 'Yesterday';
  return date(iso);
}

/** How long the oldest unpaid invoice has been overdue, under the balance. */
function OldestOwed({ customerId, enabled }: { customerId: string; enabled: boolean }) {
  const q = useGet<Page<InvoiceRow>>(
    '/invoices',
    { customerId, openOnly: 'true', pageSize: 100 },
    { enabled },
  );
  const days = Math.max(0, ...(q.data?.items ?? []).map((i) => i.daysPastDue));
  if (days === 0) return null;
  return (
    <>
      Oldest {days} {days === 1 ? 'day' : 'days'} overdue
    </>
  );
}

interface SaleRow {
  id: string;
  number: string | null;
  total: string;
  completedAt: string | null;
}
interface RxRow {
  id: string;
  number: string | null;
  status: string;
  problemName: string | null;
  issuedAt: string | null;
}

/** The selected customer's recent purchases, prescriptions and payments, each tab only for those who may see it. */
function CustomerActivity({ customerId }: { customerId: string }) {
  const { can, me } = useAuth();
  type Tab = 'sales' | 'rx' | 'payments';
  const tabs = (
    [
      ['sales', 'Purchases', can('read', 'Sale')],
      ['rx', 'Prescriptions', can('read', 'Consultation')],
      ['payments', 'Payments', can('read', 'CustomerPayment')],
    ] as [Tab, string, boolean][]
  ).filter(([, , allowed]) => allowed);
  const [tab, setTab] = useState<Tab>('sales');
  const current = tabs.some(([k]) => k === tab) ? tab : tabs[0]?.[0];
  const sales = useGet<Page<SaleRow>>(
    '/sales',
    { customerId, status: 'COMPLETED', pageSize: 5 },
    { enabled: current === 'sales' },
  );
  const rx = useGet<Page<RxRow>>(
    '/advisory/prescriptions',
    { customerId, pageSize: 5 },
    { enabled: current === 'rx' },
  );
  const payments = useGet<PaymentRow[]>(`/customers/${customerId}/payments`, undefined, {
    enabled: current === 'payments',
  });
  if (!current) return null;
  const rows: {
    key: string;
    icon: typeof ReceiptText;
    title: string;
    sub: string;
    amount?: string;
  }[] =
    current === 'sales'
      ? (sales.data?.items ?? []).map((s) => ({
          key: s.id,
          icon: ReceiptText,
          title: s.number ?? 'Sale',
          sub: lastVisit(s.completedAt),
          amount: s.total,
        }))
      : current === 'rx'
        ? (rx.data?.items ?? []).map((r) => ({
            key: r.id,
            icon: Pill,
            title: r.number ?? 'Draft prescription',
            sub: [r.issuedAt ? date(r.issuedAt) : null, r.problemName, label(r.status)]
              .filter(Boolean)
              .join(' · '),
          }))
        : (payments.data ?? []).slice(0, 5).map((p) => ({
            key: p.id,
            icon: Wallet,
            title: p.number,
            sub: `${date(p.receivedAt)} · ${label(p.method)}`,
            amount: p.amount,
          }));
  const active = current === 'sales' ? sales : current === 'rx' ? rx : payments;
  return (
    <section className="leaf-card p-[18px]" aria-label="Customer activity">
      <div role="tablist" aria-label="Activity" className="tabs mb-1">
        {tabs.map(([k, text]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={current === k}
            onClick={() => setTab(k)}
          >
            {text}
          </button>
        ))}
      </div>
      <ErrorNote error={active.error} />
      {active.isLoading ? (
        <Loading />
      ) : rows.length === 0 ? (
        <p className="py-4 text-[12.5px] text-ink-3">
          {current === 'sales' && me?.role === 'STORE_ATTENDANT'
            ? 'No purchases at your store yet.'
            : 'Nothing recorded yet.'}
        </p>
      ) : (
        <ul role="tabpanel" className="grid">
          {rows.map((r) => (
            <li
              key={r.key}
              className="flex items-center gap-3 border-b border-line-2 py-3 last:border-0"
            >
              <span className="list-ico tint-green" aria-hidden="true">
                <r.icon className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{r.title}</span>
                <span className="block text-[11.5px] text-ink-3">{r.sub}</span>
              </span>
              {r.amount && <span className="font-semibold tabular-nums">{naira(r.amount)}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function NewCustomerPage() {
  const navigate = useNavigate();
  const [f, setF] = useState({
    name: '',
    phone: '',
    email: '',
    address: '',
    type: 'FARMER',
    consentSms: false,
    consentEmail: false,
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const create = useAction<{ id: string }, void>(
    () => ({
      path: '/customers',
      body: {
        name: f.name.trim(),
        phone: f.phone.trim(),
        type: f.type,
        consentSms: f.consentSms,
        consentEmail: f.consentEmail,
        ...(f.email.trim() ? { email: f.email.trim() } : {}),
        ...(f.address.trim() ? { address: f.address.trim() } : {}),
      },
    }),
    {
      invalidate: ['/customers'],
      onSuccess: (c) => void navigate(`/customers/${c.id}`),
      success: () => ({
        title: `${f.name.trim()} is a customer now`,
        body: 'They can be picked at the till straight away.',
        next: [
          { label: 'Start a sale', to: '/counter' },
          { label: 'Add another customer', to: '/customers/new' },
        ],
      }),
    },
  );
  return (
    <div>
      <PageHeader title="New customer" back={{ to: '/customers', label: 'Customers' }} />
      <FormErrors error={create.error}>
        <form
          className="grid max-w-lg gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <Field label="Name" htmlFor="nc-name" name="name" required>
            <Input id="nc-name" value={f.name} onChange={(e) => set('name', e.target.value)} />
          </Field>
          <Field
            label="Phone number"
            htmlFor="nc-phone"
            name="phone"
            required
            hint="For example 08031234567"
            check={(v) =>
              normalizePhone(v)
                ? undefined
                : 'This is not a Nigerian phone number. For example 08031234567.'
            }
          >
            <Input
              id="nc-phone"
              inputMode="tel"
              value={f.phone}
              onChange={(e) => set('phone', e.target.value)}
            />
          </Field>
          <Field
            label="Email (optional)"
            htmlFor="nc-email"
            name="email"
            check={(v) =>
              looksLikeEmail(v)
                ? undefined
                : 'Check the email address, for example ade@example.com.'
            }
          >
            <Input
              id="nc-email"
              type="email"
              value={f.email}
              onChange={(e) => set('email', e.target.value)}
            />
          </Field>
          <Field label="Address (optional)" htmlFor="nc-address" name="address">
            <Input
              id="nc-address"
              value={f.address}
              onChange={(e) => set('address', e.target.value)}
            />
          </Field>
          <Field label="Type" htmlFor="nc-type">
            <Select id="nc-type" value={f.type} onChange={(e) => set('type', e.target.value)}>
              {CUSTOMER_TYPES.map((t) => (
                <option key={t} value={t}>
                  {label(t)}
                </option>
              ))}
            </Select>
          </Field>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={f.consentSms}
              onChange={(e) => set('consentSms', e.target.checked)}
            />
            <span>The customer agrees to receive messages by SMS</span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={f.consentEmail}
              onChange={(e) => set('consentEmail', e.target.checked)}
            />
            <span>The customer agrees to receive messages by email (needs an email address)</span>
          </label>
          <ErrorNote error={create.error} />
          <div>
            <Button type="submit" disabled={!f.name.trim() || !f.phone.trim() || create.isPending}>
              {create.isPending ? 'Saving…' : 'Save customer'}
            </Button>
          </div>
        </form>
      </FormErrors>
    </div>
  );
}

interface PaymentRow {
  id: string;
  number: string;
  amount: string;
  method: string;
  receivedAt: string;
  unallocated?: string;
}

export function CustomerPage() {
  const { id = '' } = useParams();
  const { can, me } = useAuth();
  const buyersOnly = isBuyersOnly(me?.role);
  const c = useGet<CustomerRow>(`/customers/${id}`);
  const invoices = useGet<Page<InvoiceRow>>(
    '/invoices',
    { customerId: id, openOnly: 'true', pageSize: 100 },
    { enabled: can('read', 'Invoice') },
  );
  const payments = useGet<PaymentRow[]>(`/customers/${id}/payments`, undefined, {
    enabled: can('read', 'CustomerPayment'),
  });
  const [paying, setPaying] = useState(false);
  const [editing, setEditing] = useState(false);
  const [merging, setMerging] = useState(false);

  if (c.isLoading) return <Loading />;
  if (c.error || !c.data) return <ErrorNote error={c.error} />;
  const cu = c.data;
  return (
    <div className="grid gap-6">
      <PageHeader
        title={cu.name}
        back={{ to: '/customers', label: 'Customers' }}
        description={[cu.phone, cu.email, label(cu.type)].filter(Boolean).join(' · ')}
        actions={
          <>
            <Show when={can('create', 'CustomerPayment')}>
              <Button onClick={() => setPaying(true)}>Record payment</Button>
            </Show>
            <Show when={can('update', 'Customer')}>
              <Button variant="outline" onClick={() => setEditing((v) => !v)}>
                Edit details
              </Button>
            </Show>
            <Show when={can('read', 'Invoice')}>
              <Button variant="outline" asChild>
                <Link to={`/customers/${id}/statement`}>Statement</Link>
              </Button>
            </Show>
          </>
        }
      />

      {buyersOnly ? (
        <LockedField>Credit and balances are for the Admin and Operations Manager.</LockedField>
      ) : (
        <section aria-label="Credit" className="grid gap-3 rounded-lg border bg-card p-4">
          <div className="flex items-center gap-2">
            <h2 className="font-semibold">Credit</h2>
            <Badge tone={creditTone(cu.creditStatus)}>{label(cu.creditStatus)}</Badge>
          </div>
          <dl className="grid gap-1 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-muted-foreground">Owes now</dt>
              <dd className="text-lg font-semibold">{naira(cu.outstanding)}</dd>
            </div>
            {cu.creditStatus !== 'CASH_ONLY' && (
              <>
                <div>
                  <dt className="text-muted-foreground">Credit limit</dt>
                  <dd className="text-lg font-semibold">{naira(cu.creditLimit)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Still available</dt>
                  <dd className="text-lg font-semibold">{naira(cu.availableCredit)}</dd>
                </div>
              </>
            )}
          </dl>
          <Show when={can('approve', 'Credit')}>
            <CreditControl customer={cu} />
          </Show>
        </section>
      )}

      {editing && <EditCustomer customer={cu} onDone={() => setEditing(false)} />}

      {!buyersOnly && (
        <section aria-label="Messages" className="grid gap-1 text-sm">
          <h2 className="font-semibold">Messages</h2>
          <ConsentBox customer={cu} />
        </section>
      )}

      <Show when={can('read', 'Invoice')}>
        <section aria-label="Open invoices" className="grid gap-2">
          <h2 className="font-semibold">Open invoices</h2>
          {invoices.data?.items.length ? (
            <InvoiceTable items={invoices.data.items} />
          ) : (
            <p className="text-sm text-muted-foreground">Nothing is owed on invoices.</p>
          )}
        </section>
      </Show>

      <Show when={can('read', 'CustomerPayment')}>
        <section aria-label="Payments" className="grid gap-2">
          <h2 className="font-semibold">Payments received</h2>
          {payments.data?.length ? (
            <Table>
              <thead>
                <tr>
                  <Th>Receipt</Th>
                  <Th>Date</Th>
                  <Th>Method</Th>
                  <Th className="text-right">Amount</Th>
                </tr>
              </thead>
              <tbody>
                {payments.data.map((p) => (
                  <tr key={p.id}>
                    <Td>{p.number}</Td>
                    <Td>{dateTime(p.receivedAt)}</Td>
                    <Td>{label(p.method)}</Td>
                    <Td className="text-right">{naira(p.amount)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <p className="text-sm text-muted-foreground">No payments yet.</p>
          )}
        </section>
      </Show>

      <Show when={can('approve', 'Credit')}>
        <div>
          <Button variant="ghost" onClick={() => setMerging(true)}>
            Merge a duplicate into this customer
          </Button>
        </div>
      </Show>

      {paying && (
        <section aria-label="Record payment" className="rounded-lg border bg-card p-4">
          <RecordPaymentForm
            customerId={id}
            invoices={invoices.data?.items ?? []}
            onDone={() => setPaying(false)}
          />
        </section>
      )}
      {merging && <MergeCustomer target={cu} onClose={() => setMerging(false)} />}
    </div>
  );
}

function ConsentBox({ customer }: { customer: CustomerRow }) {
  const { can } = useAuth();
  const save = useAction<CustomerRow, { consentSms: boolean; consentEmail: boolean }>(
    (v) => ({ path: `/customers/${customer.id}/consent`, body: v }),
    { invalidate: ['/customers'] },
  );
  const editable = can('update', 'Customer');
  return (
    <>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          disabled={!editable || save.isPending}
          checked={customer.consentSms && !customer.optedOutSmsAt}
          onChange={(e) =>
            save.mutate({ consentSms: e.target.checked, consentEmail: customer.consentEmail })
          }
        />
        Agrees to SMS
        {customer.optedOutSmsAt && (
          <Badge tone="warn">Opted out {date(customer.optedOutSmsAt)}</Badge>
        )}
      </label>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          disabled={!editable || save.isPending}
          checked={customer.consentEmail && !customer.optedOutEmailAt}
          onChange={(e) =>
            save.mutate({ consentSms: customer.consentSms, consentEmail: e.target.checked })
          }
        />
        Agrees to email
        {customer.optedOutEmailAt && (
          <Badge tone="warn">Opted out {date(customer.optedOutEmailAt)}</Badge>
        )}
      </label>
      <ErrorNote error={save.error} />
    </>
  );
}

function EditCustomer({ customer, onDone }: { customer: CustomerRow; onDone: () => void }) {
  const [f, setF] = useState({
    name: customer.name,
    phone: customer.phone ?? '',
    email: customer.email ?? '',
    address: customer.address ?? '',
    notes: customer.notes ?? '',
  });
  const save = useAction<CustomerRow, void>(
    () => ({
      path: `/customers/${customer.id}`,
      method: 'PATCH',
      body: {
        name: f.name.trim(),
        phone: f.phone.trim(),
        email: f.email.trim() || null,
        address: f.address.trim() || null,
        notes: f.notes.trim() || null,
      },
    }),
    { invalidate: ['/customers'], onSuccess: onDone },
  );
  return (
    <form
      aria-label="Edit customer"
      className="grid max-w-lg gap-3 rounded-lg border bg-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Field label="Name" htmlFor="ec-name">
        <Input id="ec-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
      </Field>
      <Field label="Phone number" htmlFor="ec-phone">
        <Input
          id="ec-phone"
          value={f.phone}
          onChange={(e) => setF({ ...f, phone: e.target.value })}
        />
      </Field>
      <Field label="Email" htmlFor="ec-email">
        <Input
          id="ec-email"
          type="email"
          value={f.email}
          onChange={(e) => setF({ ...f, email: e.target.value })}
        />
      </Field>
      <Field label="Address" htmlFor="ec-address">
        <Input
          id="ec-address"
          value={f.address}
          onChange={(e) => setF({ ...f, address: e.target.value })}
        />
      </Field>
      <Field label="Notes" htmlFor="ec-notes">
        <Textarea
          id="ec-notes"
          value={f.notes}
          onChange={(e) => setF({ ...f, notes: e.target.value })}
        />
      </Field>
      <ErrorNote error={save.error} />
      <div className="flex gap-2">
        <Button type="submit" disabled={save.isPending}>
          Save changes
        </Button>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Admin only: approve credit with a limit, change the limit, pause or reinstate. Each needs a reason where it matters. */
function CreditControl({ customer }: { customer: CustomerRow }) {
  const [limit, setLimit] = useState(
    customer.creditLimit && customer.creditLimit !== '0.00' ? customer.creditLimit : '',
  );
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState<null | 'pause' | 'approve'>(null);
  const base = `/customers/${customer.id}/credit`;
  const opts = { invalidate: ['/customers', '/dashboards'] };
  const approve = useAction<CustomerRow, void>(
    () => ({
      path: `${base}/approve`,
      body: { creditLimit: limit, ...(reason.trim() ? { reason: reason.trim() } : {}) },
    }),
    opts,
  );
  const change = useAction<CustomerRow, void>(
    () => ({ path: `${base}/limit`, body: { creditLimit: limit, reason: reason.trim() } }),
    opts,
  );
  const pause = useAction<CustomerRow, void>(
    () => ({ path: `${base}/pause`, body: { reason: reason.trim() } }),
    { ...opts, onSuccess: () => setConfirm(null) },
  );
  const reinstate = useAction<CustomerRow, void>(
    () => ({ path: `${base}/reinstate`, body: reason.trim() ? { reason: reason.trim() } : {} }),
    opts,
  );
  const validLimit = MONEY.test(limit) && Number(limit) > 0;
  const status = customer.creditStatus;
  return (
    <div className="grid max-w-md gap-3 border-t pt-3">
      <Field label="Credit limit (₦)" htmlFor="credit-limit">
        <Input
          id="credit-limit"
          inputMode="decimal"
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
        />
      </Field>
      <Field label="Reason" htmlFor="credit-reason">
        <Input id="credit-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <ErrorNote error={approve.error ?? change.error ?? pause.error ?? reinstate.error} />
      <div className="flex flex-wrap gap-2">
        {status === 'CASH_ONLY' && (
          <Button disabled={!validLimit || approve.isPending} onClick={() => setConfirm('approve')}>
            Approve credit
          </Button>
        )}
        {status !== 'CASH_ONLY' && (
          <Button
            variant="outline"
            disabled={!validLimit || !reason.trim() || change.isPending}
            onClick={() => change.mutate()}
          >
            Change limit
          </Button>
        )}
        {status === 'APPROVED' && (
          <Button variant="outline" disabled={!reason.trim()} onClick={() => setConfirm('pause')}>
            Pause credit
          </Button>
        )}
        {status === 'PAUSED' && (
          <Button disabled={reinstate.isPending} onClick={() => reinstate.mutate()}>
            Reinstate credit
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={confirm === 'approve'}
        title={`Approve credit for ${customer.name}?`}
        body={
          <>
            They may buy on credit up to <b>{validLimit ? naira(limit) : limit}</b>. Credit pauses
            by itself when an invoice is long overdue.
          </>
        }
        confirmLabel="Approve credit"
        busy={approve.isPending}
        onConfirm={() => approve.mutate(undefined, { onSettled: () => setConfirm(null) })}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === 'pause'}
        title={`Pause credit for ${customer.name}?`}
        body="They will not be able to buy on credit until you reinstate it."
        confirmLabel="Pause credit"
        busy={pause.isPending}
        onConfirm={() => pause.mutate()}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}

function MergeCustomer({ target, onClose }: { target: CustomerRow; onClose: () => void }) {
  const [source, setSource] = useState<{ id: string; name: string } | null>(null);
  const [reason, setReason] = useState('');
  const navigate = useNavigate();
  const merge = useAction<unknown, void>(
    () => ({
      path: `/customers/${target.id}/merge`,
      body: { sourceId: source?.id, reason: reason.trim() },
    }),
    {
      invalidate: ['/customers', '/invoices'],
      onSuccess: () => {
        onClose();
        void navigate(`/customers/${target.id}`);
      },
    },
  );
  return (
    <section
      aria-label="Merge customers"
      className="grid max-w-md gap-3 rounded-lg border bg-card p-4"
    >
      <h2 className="font-semibold">Merge a duplicate into {target.name}</h2>
      {!source ? (
        <CustomerPicker onPick={(c) => setSource({ id: c.id, name: c.name })} onCancel={onClose} />
      ) : (
        <>
          <p className="text-sm">
            Everything belonging to <strong>{source.name}</strong> (sales, invoices, payments) moves
            to <strong>{target.name}</strong>. {source.name} is then closed. This cannot be undone.
          </p>
          <Field label="Reason" htmlFor="merge-reason">
            <Input id="merge-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <ErrorNote error={merge.error} />
          <div className="flex gap-2">
            <Button
              variant="destructive"
              disabled={!reason.trim() || merge.isPending || source.id === target.id}
              onClick={() => merge.mutate()}
            >
              Merge customers
            </Button>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
