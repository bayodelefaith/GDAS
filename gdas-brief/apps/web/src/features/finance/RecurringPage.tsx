import { useState } from 'react';
import { Plus } from 'lucide-react';
import { businessDate } from '@gdas/shared';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { date, label, naira } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';
import { Panel } from '../farms/shared';

interface Rule {
  id: string;
  unitId: string;
  categoryId: string;
  description: string;
  amount: string;
  frequency: 'MONTHLY' | 'WEEKLY';
  dayOfPeriod: number;
  startDate: string;
  endDate: string | null;
  lastRunDate: string | null;
  isActive: boolean;
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** Rules for standing costs (rent, a monthly fee). On the day, the system writes an approved expense, once per date. */
export function RecurringPage() {
  const rules = useGet<Rule[]>('/finance/recurring-expenses');
  const units = useGet<{ items: { id: string; name: string }[] }>('/units');
  const cats = useGet<{ items: { id: string; name: string }[] }>('/expenses/categories');
  const [adding, setAdding] = useState(false);
  const [unitId, setUnitId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [frequency, setFrequency] = useState<'MONTHLY' | 'WEEKLY'>('MONTHLY');
  const [day, setDay] = useState('1');
  const [startDate, setStartDate] = useState(businessDate());
  const [endDate, setEndDate] = useState('');
  const create = useAction(
    () => ({
      path: '/finance/recurring-expenses',
      body: {
        unitId,
        categoryId,
        description: description.trim(),
        amount,
        frequency,
        dayOfPeriod: Number(day),
        startDate,
        ...(endDate ? { endDate } : {}),
      },
    }),
    {
      invalidate: ['/finance/recurring-expenses'],
      onSuccess: () => {
        setAdding(false);
        setDescription('');
        setAmount('');
      },
    },
  );
  const toggle = useAction(
    (r: Rule) => ({
      path: `/finance/recurring-expenses/${r.id}`,
      method: 'PATCH',
      body: { isActive: !r.isActive },
    }),
    { invalidate: ['/finance/recurring-expenses'] },
  );
  const unitName = (id: string) => units.data?.items.find((u) => u.id === id)?.name ?? '—';
  const catName = (id: string) => cats.data?.items.find((c) => c.id === id)?.name ?? '—';
  return (
    <section>
      <PageHeader
        title="Recurring expenses"
        description="Rent, standing fees and other costs that come round on a set day. Each due date writes one approved expense for the unit."
        actions={
          !adding && (
            <Button onClick={() => setAdding(true)}>
              <Plus aria-hidden /> Add a rule
            </Button>
          )
        }
      />
      {adding && (
        <Panel title="New rule">
          <form
            className="grid gap-3 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            <Field label="Unit" htmlFor="rr-unit">
              <Select id="rr-unit" value={unitId} onChange={(e) => setUnitId(e.target.value)}>
                <option value="">Choose…</option>
                {units.data?.items.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Category" htmlFor="rr-cat">
              <Select
                id="rr-cat"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
              >
                <option value="">Choose…</option>
                {cats.data?.items.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Amount (₦)" htmlFor="rr-amount">
              <Input
                id="rr-amount"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
            <Field label="What it is for" htmlFor="rr-desc" className="sm:col-span-3">
              <Input
                id="rr-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </Field>
            <Field label="How often" htmlFor="rr-freq">
              <Select
                id="rr-freq"
                value={frequency}
                onChange={(e) => {
                  setFrequency(e.target.value as 'MONTHLY' | 'WEEKLY');
                  setDay('1');
                }}
              >
                <option value="MONTHLY">Every month</option>
                <option value="WEEKLY">Every week</option>
              </Select>
            </Field>
            <Field
              label={frequency === 'MONTHLY' ? 'Day of the month' : 'Day of the week'}
              htmlFor="rr-day"
            >
              {frequency === 'MONTHLY' ? (
                <Select id="rr-day" value={day} onChange={(e) => setDay(e.target.value)}>
                  {Array.from({ length: 28 }, (_, i) => (
                    <option key={i + 1} value={String(i + 1)}>
                      {i + 1}
                    </option>
                  ))}
                </Select>
              ) : (
                <Select id="rr-day" value={day} onChange={(e) => setDay(e.target.value)}>
                  {WEEKDAYS.map((w, i) => (
                    <option key={w} value={String(i + 1)}>
                      {w}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Starts" htmlFor="rr-start">
              <Input
                id="rr-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </Field>
            <Field label="Ends (optional)" htmlFor="rr-end">
              <Input
                id="rr-end"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </Field>
            <div className="sm:col-span-3">
              <ErrorNote error={create.error} />
            </div>
            <div className="flex gap-2 sm:col-span-3">
              <Button
                type="submit"
                disabled={
                  !unitId || !categoryId || !description.trim() || !amount || create.isPending
                }
              >
                Save rule
              </Button>
              <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Panel>
      )}
      {rules.isPending && <Loading />}
      <ErrorNote error={rules.error} />
      <ErrorNote error={toggle.error} />
      {rules.data && rules.data.length === 0 && <Empty title="No recurring expenses yet" />}
      {rules.data && rules.data.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>What</Th>
              <Th>Unit</Th>
              <Th>When</Th>
              <Th className="text-right">Amount</Th>
              <Th>Last written</Th>
              <Th>State</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {rules.data.map((r) => (
              <tr key={r.id}>
                <Td>
                  {r.description}
                  <div className="text-xs text-muted-foreground">{catName(r.categoryId)}</div>
                </Td>
                <Td>{unitName(r.unitId)}</Td>
                <Td>
                  {r.frequency === 'MONTHLY'
                    ? `Day ${r.dayOfPeriod} of each month`
                    : `Every ${WEEKDAYS[r.dayOfPeriod - 1] ?? ''}`}
                  <div className="text-xs text-muted-foreground">
                    From {date(r.startDate)}
                    {r.endDate ? ` to ${date(r.endDate)}` : ''}
                  </div>
                </Td>
                <Td className="text-right tabular-nums">{naira(r.amount)}</Td>
                <Td>{r.lastRunDate ? date(r.lastRunDate) : 'Not yet'}</Td>
                <Td>
                  <Badge tone={r.isActive ? 'good' : 'neutral'}>
                    {label(r.isActive ? 'ACTIVE' : 'OFF')}
                  </Badge>
                </Td>
                <Td className="text-right">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={toggle.isPending}
                    onClick={() => toggle.mutate(r)}
                  >
                    {r.isActive ? 'Switch off' : 'Switch on'}
                  </Button>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </section>
  );
}
