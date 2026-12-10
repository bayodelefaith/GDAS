import { useState } from 'react';
import { Building2, CalendarDays, TrendingUp, Wallet } from 'lucide-react';
import { dec } from '@gdas/shared';
import { Kpi } from '@/components/ui/leaf';
import { ConfirmDialog, Empty, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { date, naira } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';
import { Panel } from '../farms/shared';
import { ReportPdfButton } from '../common/DocumentButton';
import { MonthField, currentMonth, monthRange, useIsAdmin } from './shared';

// ------------------------------------------------------------------------------------------------ revenue

interface RevenueView {
  month: string;
  units: { id: string; code: string; name: string }[];
  grid: {
    weeks: { start: string; end: string; byUnit: Record<string, string>; total: string }[];
    unitTotals: Record<string, string>;
    grandTotal: string;
  };
  cashCollected: { byUnit: Record<string, string>; unattributed: string; total: string };
}

/** Revenue per week as bars (templates/finance.html "Total revenue"); the latest week is highlighted. */
function WeekBars({ weeks }: { weeks: { start: string; end: string; total: string }[] }) {
  // Heights only; the table below shows the exact amounts.
  const totals = weeks.map((w) => Number(w.total));
  const max = Math.max(...totals, 0);
  if (max <= 0) return null;
  return (
    <section className="leaf-card mb-4 p-[18px]" aria-label="Revenue by week, as bars">
      <div className="card-head">
        <div>
          <h2 className="card-title">Revenue by week</h2>
          <p className="card-sub">External sales from all units · internal transfers excluded</p>
        </div>
      </div>
      <div className="bars" aria-hidden="true">
        {weeks.map((w, i) => (
          <div key={w.start} className="bar-col">
            <div className="bar-track">
              <div
                className={i === weeks.length - 1 ? 'bar hi' : 'bar'}
                style={{ height: `${Math.max(2, (totals[i]! / max) * 100)}%` }}
              >
                {totals[i]! > 0 && <span className="bar-tag">{naira(w.total)}</span>}
              </div>
            </div>
            <span className="bar-label">{date(w.start).replace(/ \d{4}$/, '')}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** The old Revenue tracker sheet: weeks down, units across, with cash collected beside it so the two are never confused. */
export function RevenuePage() {
  const [month, setMonth] = useState(currentMonth());
  const q = useGet<RevenueView>('/finance/revenue', { month });
  const v = q.data;
  return (
    <section>
      <PageHeader
        title="Revenue"
        description="What each unit sold, week by week. Sales to our own stores are not revenue. Cash collected is shown separately."
        actions={
          <div className="flex flex-wrap items-end gap-3">
            <MonthField value={month} onChange={setMonth} />
            <ReportPdfButton reportKey="finance.revenue" query={monthRange(month)} disabled={!v} />
          </div>
        }
      />
      {q.isPending && <Loading />}
      <ErrorNote error={q.error} />
      {v && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
            <Kpi
              tone="brand"
              icon={TrendingUp}
              label="Revenue this month"
              value={naira(v.grid.grandTotal)}
              caption="Sales to customers only"
            />
            <Kpi
              tone="white"
              icon={Wallet}
              label="Collected"
              value={naira(v.cashCollected.total)}
              caption="Cash, transfer and card received"
            />
            <Kpi
              tone="white"
              icon={Building2}
              label="Units selling"
              value={v.units.filter((u) => dec(v.grid.unitTotals[u.id] ?? '0').gt(0)).length}
              caption={`of ${v.units.length} units`}
            />
            <Kpi
              tone="white"
              icon={CalendarDays}
              label="Weeks"
              value={v.grid.weeks.length}
              caption="In this month"
            />
          </div>
          <WeekBars weeks={v.grid.weeks} />
          <Table>
            <thead>
              <tr>
                <Th>Week</Th>
                {v.units.map((u) => (
                  <Th key={u.id} className="text-right">
                    {u.name}
                  </Th>
                ))}
                <Th className="text-right">Total</Th>
              </tr>
            </thead>
            <tbody>
              {v.grid.weeks.map((w) => (
                <tr key={w.start}>
                  <Td>
                    {date(w.start)} to {date(w.end)}
                  </Td>
                  {v.units.map((u) => (
                    <Td key={u.id} className="text-right tabular-nums">
                      {naira(w.byUnit[u.id])}
                    </Td>
                  ))}
                  <Td className="text-right font-medium tabular-nums">{naira(w.total)}</Td>
                </tr>
              ))}
              <tr className="font-semibold">
                <Td>Revenue for the month</Td>
                {v.units.map((u) => (
                  <Td key={u.id} className="text-right tabular-nums">
                    {naira(v.grid.unitTotals[u.id])}
                  </Td>
                ))}
                <Td className="text-right tabular-nums">{naira(v.grid.grandTotal)}</Td>
              </tr>
              <tr className="text-muted-foreground">
                <Td>Cash collected</Td>
                {v.units.map((u) => (
                  <Td key={u.id} className="text-right tabular-nums">
                    {naira(v.cashCollected.byUnit[u.id] ?? '0.00')}
                  </Td>
                ))}
                <Td className="text-right tabular-nums">{naira(v.cashCollected.total)}</Td>
              </tr>
            </tbody>
          </Table>
          {Number(v.cashCollected.unattributed) > 0 && (
            <p className="mt-2 text-sm text-muted-foreground">
              Includes {naira(v.cashCollected.unattributed)} paid by customers that was not taken at
              a store.
            </p>
          )}
        </>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ P&L

interface UnitPnlRow {
  unitId: string;
  name: string;
  revenue: string;
  costOfSales: string;
  grossProfit: string;
  grossMarginPct: string | null;
  expensesTotal: string;
  payrollCost: string;
  /** Farms: inputs used on the farm at cost (docs/13 #1); zero elsewhere. */
  inputsUsed?: string;
  inputsNotLinkedToCycle?: string;
  /** D32: re-valuation at cycle close; the farm recovers it, the receiver bears it. */
  trueUpRecovered?: string;
  trueUpCost?: string;
  internalTransfersOutAtCost: string;
  operatingResult: string;
  revenueChangePct?: string | null;
  resultChangePct?: string | null;
  expenses: { category: string; amount: string }[];
}
interface PnlView {
  period: { from: string; to: string };
  comparison: { from: string; to: string } | null;
  units: UnitPnlRow[];
}
interface Consolidated {
  consolidated: {
    revenue: string;
    costOfSales: string;
    grossProfit: string;
    expensesTotal: string;
    payrollCost: string;
    inputsUsed?: string;
    internalTransfersOutAtCost: string;
    operatingResult: string;
    reconciliation: {
      externalRevenue: string;
      externalCosts: string;
      differenceFromResult: string;
      transfersBalanced: boolean;
      ok: boolean;
    };
  };
}

const pct = (v: string | null | undefined) =>
  v === null || v === undefined ? '—' : `${Number(v) > 0 ? '+' : ''}${v}%`;

export function PnlPage() {
  const admin = useIsAdmin();
  const [month, setMonth] = useState(currentMonth());
  const [compare, setCompare] = useState('previous');
  const q = useGet<PnlView>('/finance/pnl/units', { month, compare: compare || undefined });
  const c = useGet<Consolidated>('/finance/pnl/consolidated', { month }, { enabled: admin });
  const total = c.data?.consolidated;
  // Shown only in a month with a cycle-close true-up (D32).
  const trueUps = (q.data?.units ?? []).some(
    (u) => !dec(u.trueUpRecovered ?? '0').isZero() || !dec(u.trueUpCost ?? '0').isZero(),
  );
  return (
    <section>
      <PageHeader
        title="Profit and loss"
        description="Each unit's result for the month: revenue, less cost of sales, expenses, payroll and, for a farm, the inputs it used. Stock a farm or supply moves to another unit is valued at cost and is not revenue."
        actions={
          <>
            <MonthField value={month} onChange={setMonth} />
            <Field label="Compare with" htmlFor="compare" className="w-44">
              <Select id="compare" value={compare} onChange={(e) => setCompare(e.target.value)}>
                <option value="">Nothing</option>
                <option value="previous">The month before</option>
                <option value="lastYear">Same month last year</option>
              </Select>
            </Field>
            <ReportPdfButton
              reportKey="finance.unit-pnl"
              query={monthRange(month)}
              disabled={!q.data}
            >
              Download PDF
            </ReportPdfButton>
            {admin && (
              <ReportPdfButton
                reportKey="finance.consolidated-pnl"
                query={monthRange(month)}
                disabled={!total}
              >
                All units PDF
              </ReportPdfButton>
            )}
          </>
        }
      />
      {q.isPending && <Loading />}
      <ErrorNote error={q.error} />
      {q.data && (
        <Table>
          <thead>
            <tr>
              <Th>Unit</Th>
              <Th className="text-right">Revenue</Th>
              <Th className="text-right">Cost of sales</Th>
              <Th className="text-right">Gross profit</Th>
              <Th className="text-right">Expenses</Th>
              <Th className="text-right">Payroll</Th>
              <Th className="text-right">Inputs used</Th>
              <Th className="text-right">Moved out at cost</Th>
              {trueUps && <Th className="text-right">Cycle-close true-up</Th>}
              <Th className="text-right">Result</Th>
              {q.data.comparison && <Th className="text-right">Result change</Th>}
            </tr>
          </thead>
          <tbody>
            {q.data.units.map((u) => (
              <tr key={u.unitId}>
                <Td>{u.name}</Td>
                <Td className="text-right tabular-nums">{naira(u.revenue)}</Td>
                <Td className="text-right tabular-nums">{naira(u.costOfSales)}</Td>
                <Td className="text-right tabular-nums">
                  {naira(u.grossProfit)}
                  {u.grossMarginPct && (
                    <span className="ml-1 text-xs text-muted-foreground">{u.grossMarginPct}%</span>
                  )}
                </Td>
                <Td className="text-right tabular-nums">{naira(u.expensesTotal)}</Td>
                <Td className="text-right tabular-nums">{naira(u.payrollCost)}</Td>
                <Td className="text-right tabular-nums">
                  {naira(u.inputsUsed ?? '0')}
                  {u.inputsNotLinkedToCycle && dec(u.inputsNotLinkedToCycle).gt(0) && (
                    <span className="block text-xs text-muted-foreground">
                      {naira(u.inputsNotLinkedToCycle)} not linked to a crop cycle
                    </span>
                  )}
                </Td>
                <Td className="text-right tabular-nums">{naira(u.internalTransfersOutAtCost)}</Td>
                {trueUps && (
                  <Td className="text-right tabular-nums">
                    {!dec(u.trueUpRecovered ?? '0').isZero()
                      ? `${naira(u.trueUpRecovered!)} recovered`
                      : dec(u.trueUpCost ?? '0').isZero()
                        ? '—'
                        : `${naira(u.trueUpCost!)} cost`}
                  </Td>
                )}
                <Td className="text-right font-medium tabular-nums">{naira(u.operatingResult)}</Td>
                {q.data.comparison && (
                  <Td className="text-right tabular-nums">{pct(u.resultChangePct)}</Td>
                )}
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {admin && total && (
        <Panel title="All units together">
          <dl className="grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
            <Row k="Revenue" v={total.revenue} />
            <Row k="Cost of sales" v={total.costOfSales} />
            <Row k="Gross profit" v={total.grossProfit} />
            <Row k="Expenses" v={total.expensesTotal} />
            <Row k="Payroll" v={total.payrollCost} />
            <Row k="Farm inputs used" v={total.inputsUsed ?? '0'} />
            <Row k="Result" v={total.operatingResult} strong />
          </dl>
          <p className="mt-3 text-sm">
            <Badge tone={total.reconciliation.ok ? 'good' : 'bad'}>
              {total.reconciliation.ok ? 'Checks out' : 'Does not add up'}
            </Badge>{' '}
            External revenue {naira(total.reconciliation.externalRevenue)} less external costs{' '}
            {naira(total.reconciliation.externalCosts)}
            {total.reconciliation.ok
              ? ' equals the result above, and what moved between units balances.'
              : `. Difference from the result: ${naira(total.reconciliation.differenceFromResult)}.${
                  total.reconciliation.transfersBalanced
                    ? ''
                    : ' What was moved out of one unit does not match what another received.'
                }`}
          </p>
        </Panel>
      )}
      {q.data && q.data.units.every((u) => u.expenses.length === 0)
        ? null
        : q.data && (
            <Panel title="Expenses by category">
              <div className="grid gap-4 sm:grid-cols-2">
                {q.data.units
                  .filter((u) => u.expenses.length > 0)
                  .map((u) => (
                    <div key={u.unitId}>
                      <h3 className="mb-1 text-sm font-medium">{u.name}</h3>
                      <ul className="text-sm">
                        {u.expenses.map((e) => (
                          <li key={e.category} className="flex justify-between gap-3">
                            <span>{e.category}</span>
                            <span className="tabular-nums">{naira(e.amount)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
              </div>
            </Panel>
          )}
    </section>
  );
}

function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 ${strong ? 'font-semibold' : ''}`}>
      <dt>{k}</dt>
      <dd className="tabular-nums">{naira(v)}</dd>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ cash

interface CashView {
  cashIn: { collected: string };
  cashOut: {
    vendorPayments: string;
    sourcePayments: string;
    payrollPayments: string;
    total: string;
  };
  net: string;
  note: string;
}

export function CashPage() {
  const [month, setMonth] = useState(currentMonth());
  const q = useGet<CashView>('/finance/cash-position', { month });
  const v = q.data;
  return (
    <section>
      <PageHeader
        title="Cash position"
        description="Money recorded coming in against money recorded going out."
        actions={<MonthField value={month} onChange={setMonth} />}
      />
      {q.isPending && <Loading />}
      <ErrorNote error={q.error} />
      {v && (
        <>
          <Panel title="Cash in">
            <dl className="text-sm">
              <Row k="Collected from sales and customers" v={v.cashIn.collected} />
            </dl>
          </Panel>
          <Panel title="Cash out">
            <dl className="text-sm">
              <Row k="Vendor payments" v={v.cashOut.vendorPayments} />
              <Row k="Payments to produce sources" v={v.cashOut.sourcePayments} />
              <Row k="Payroll payments" v={v.cashOut.payrollPayments} />
              <Row k="Total" v={v.cashOut.total} strong />
            </dl>
          </Panel>
          <p className="text-lg font-semibold">Net: {naira(v.net)}</p>
          <p className="mt-1 text-sm text-muted-foreground">{v.note}</p>
        </>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ month close

interface ClosedMonth {
  id: string;
  month: string;
  isClosed: boolean;
  closedAt: string;
  reopenedAt: string | null;
  reason: string | null;
}

export function MonthClosePage() {
  const [month, setMonth] = useState(currentMonth());
  const [reason, setReason] = useState('');
  const list = useGet<ClosedMonth[]>('/finance/closed-months');
  const [ask, setAsk] = useState<{ kind: 'close' | 'reopen'; month: string } | null>(null);
  const done = { onSettled: () => setAsk(null) };
  const close = useAction(() => ({ path: '/finance/closed-months', body: { month } }), {
    invalidate: ['/finance/closed-months'],
  });
  const reopen = useAction(
    (m: string) => ({ path: '/finance/closed-months/reopen', body: { month: m, reason } }),
    { invalidate: ['/finance/closed-months'], onSuccess: () => setReason('') },
  );
  return (
    <section>
      <PageHeader
        title="Close a month"
        description="Once a month is closed, nothing dated in it can be added or changed unless you reopen it, with a reason. Store day-close is separate."
      />
      <Panel title="Close a month">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setAsk({ kind: 'close', month });
          }}
        >
          <MonthField value={month} onChange={setMonth} id="close-month" />
          <Button type="submit" disabled={close.isPending}>
            Close {month}
          </Button>
        </form>
        <ErrorNote error={close.error} />
      </Panel>
      <ConfirmDialog
        open={ask?.kind === 'close'}
        title={`Close ${ask?.month ?? month}?`}
        body="Nothing dated in this month can be added or changed until it is reopened, with a reason. Make sure the month-end figures are final first."
        confirmLabel={`Close ${ask?.month ?? month}`}
        busy={close.isPending}
        onCancel={() => setAsk(null)}
        onConfirm={() => close.mutate(undefined, done)}
      />
      <ConfirmDialog
        open={ask?.kind === 'reopen'}
        title={`Reopen ${ask?.month ?? ''}?`}
        body={
          <>
            Figures dated in this month can change again, including ones already sent in the
            month-end pack. Reason: <b>{reason.trim()}</b>
          </>
        }
        confirmLabel="Reopen"
        destructive
        busy={reopen.isPending}
        onCancel={() => setAsk(null)}
        onConfirm={() => ask && reopen.mutate(ask.month, done)}
      />
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data && list.data.length === 0 && <Empty title="No month has been closed yet" />}
      {list.data && list.data.length > 0 && (
        <>
          <Field label="Reason for reopening" htmlFor="reopen-reason" className="mb-3 max-w-md">
            <Input
              id="reopen-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="For example: a utility bill was missed"
            />
          </Field>
          <ErrorNote error={reopen.error} />
          <Table>
            <thead>
              <tr>
                <Th>Month</Th>
                <Th>State</Th>
                <Th>Closed</Th>
                <Th>Note</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {list.data.map((m) => (
                <tr key={m.id}>
                  <Td>{m.month}</Td>
                  <Td>
                    <Badge tone={m.isClosed ? 'good' : 'neutral'}>
                      {m.isClosed ? 'Closed' : 'Reopened'}
                    </Badge>
                  </Td>
                  <Td>{date(m.closedAt)}</Td>
                  <Td>{m.reason ?? '—'}</Td>
                  <Td className="text-right">
                    {m.isClosed && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={reason.trim().length < 5 || reopen.isPending}
                        onClick={() => setAsk({ kind: 'reopen', month: m.month })}
                      >
                        Reopen
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </>
      )}
    </section>
  );
}
