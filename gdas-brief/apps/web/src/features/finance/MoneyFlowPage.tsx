import { useState } from 'react';
import { Link } from 'react-router';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Table, Td, Th } from '@/components/ui/form';
import { date, naira } from '@/lib/format';
import { useGet } from '@/lib/query';
import { Panel } from '../farms/shared';
import { MonthField, currentMonth } from './shared';

interface Doc {
  type: string;
  id: string;
  number: string;
  date: string;
  amount: string;
}
interface Flow {
  kind: 'INPUTS_TO_FARM' | 'RETURNS_TO_STORE' | 'PRODUCE_FROM_FARM' | 'SUPPLY_TO_STORE';
  fromUnitName: string;
  toUnitName: string;
  amount: string;
  documents: Doc[];
}
interface Booked {
  unitId: string;
  unitName: string;
  amount: string;
  documents: Doc[];
}
interface MoneyFlow {
  period: { from: string; to: string };
  units: {
    unitId: string;
    name: string;
    revenue: string;
    costOfSales: string;
    expensesTotal: string;
    payrollCost: string;
    inputsUsed: string;
    operatingResult: string;
  }[];
  flows: Flow[];
  stockLosses: Booked[];
  badDebt: Booked[];
}

const KIND: Record<Flow['kind'], string> = {
  INPUTS_TO_FARM: 'Inputs sent to farms',
  RETURNS_TO_STORE: 'Unused inputs sent back',
  PRODUCE_FROM_FARM: 'Produce from farms',
  SUPPLY_TO_STORE: 'Supply sent to stores',
};

/** Where a document opens. True-ups open their crop cycle; expenses their record. */
function docLink(d: Doc): string | null {
  switch (d.type) {
    case 'Transfer':
      return `/inventory/transfers/${d.id}`;
    case 'CropCycleTrueUp':
      return `/farms/cycles/${d.id}`;
    case 'SupplyOrder':
      return `/supply/orders/${d.id}`;
    case 'Expense':
      return `/finance/expenses/${d.id}`;
    default:
      return null;
  }
}

function Docs({ docs }: { docs: Doc[] }) {
  return (
    <details className="mt-1">
      <summary className="inline-flex min-h-11 cursor-pointer items-center text-xs text-brand-text underline underline-offset-4">
        {docs.length} {docs.length === 1 ? 'document' : 'documents'}
      </summary>
      <ul className="mt-1 grid gap-1 text-xs">
        {docs.map((d) => {
          const to = docLink(d);
          return (
            <li key={`${d.type}-${d.id}-${d.number}`} className="flex justify-between gap-3">
              <span>
                {to ? (
                  <Link className="underline" to={to}>
                    {d.number}
                  </Link>
                ) : (
                  d.number
                )}{' '}
                · {date(d.date)}
              </span>
              <span className="tabular-nums">{naira(d.amount)}</span>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/**
 * Money flow (docs/13 C6, docs/14 D15), the Admin only (D30): each unit's outside revenue and costs, the stock moved
 * between units at cost, and the losses and bad debt booked in each, with the documents behind every figure.
 */
export function MoneyFlowPage() {
  const [month, setMonth] = useState(currentMonth());
  const q = useGet<MoneyFlow>('/finance/money-flow', { month });
  const v = q.data;
  return (
    <section>
      <PageHeader
        title="Money flow"
        description="Where money is made and spent, and what each unit passes to the others at cost. Internal moves are not revenue; they cancel out across the company."
        actions={<MonthField value={month} onChange={setMonth} />}
      />
      {q.isPending && <Loading />}
      <ErrorNote error={q.error} />
      {v && (
        <div className="grid gap-4">
          <Panel title="Each unit with the outside world">
            <Table>
              <thead>
                <tr>
                  <Th>Unit</Th>
                  <Th className="text-right">Revenue</Th>
                  <Th className="text-right">Cost of sales</Th>
                  <Th className="text-right">Expenses</Th>
                  <Th className="text-right">Payroll</Th>
                  <Th className="text-right">Inputs used</Th>
                  <Th className="text-right">Result</Th>
                </tr>
              </thead>
              <tbody>
                {v.units.map((u) => (
                  <tr key={u.unitId}>
                    <Td>{u.name}</Td>
                    <Td className="text-right tabular-nums">{naira(u.revenue)}</Td>
                    <Td className="text-right tabular-nums">{naira(u.costOfSales)}</Td>
                    <Td className="text-right tabular-nums">{naira(u.expensesTotal)}</Td>
                    <Td className="text-right tabular-nums">{naira(u.payrollCost)}</Td>
                    <Td className="text-right tabular-nums">{naira(u.inputsUsed)}</Td>
                    <Td className="text-right font-medium tabular-nums">
                      {naira(u.operatingResult)}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Panel>
          <Panel title="Between units, at cost">
            {v.flows.length === 0 ? (
              <Empty title="Nothing moved between units this month" />
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>What</Th>
                    <Th>From</Th>
                    <Th>To</Th>
                    <Th className="text-right">At cost</Th>
                  </tr>
                </thead>
                <tbody>
                  {v.flows.map((f) => (
                    <tr key={`${f.kind}-${f.fromUnitName}-${f.toUnitName}`}>
                      <Td>
                        {KIND[f.kind]}
                        <Docs docs={f.documents} />
                      </Td>
                      <Td>{f.fromUnitName}</Td>
                      <Td>{f.toUnitName}</Td>
                      <Td className="text-right tabular-nums">{naira(f.amount)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Panel>
          <div className="grid gap-4 lg:grid-cols-2">
            <BookedPanel title="Stock losses" rows={v.stockLosses} empty="No stock losses booked" />
            <BookedPanel title="Bad debt" rows={v.badDebt} empty="No invoices written off" />
          </div>
        </div>
      )}
    </section>
  );
}

function BookedPanel({ title, rows, empty }: { title: string; rows: Booked[]; empty: string }) {
  return (
    <Panel title={title}>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}.</p>
      ) : (
        <ul className="grid gap-2">
          {rows.map((r) => (
            <li key={r.unitId}>
              <div className="flex justify-between gap-3 text-sm">
                <span>{r.unitName}</span>
                <span className="font-medium tabular-nums">{naira(r.amount)}</span>
              </div>
              <Docs docs={r.documents} />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
