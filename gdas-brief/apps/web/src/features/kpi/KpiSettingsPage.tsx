import { useMemo, useState } from 'react';
import { businessDate, kpiMonthOf } from '@gdas/shared';
import { ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Field, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { naira } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';
import { Panel } from '../farms/shared';
import { MonthField } from '../finance/shared';
import { monthWords, PART_WORDS, ROLE_WORDS } from './shared';

interface Band {
  limit: number | null;
  score: number;
}
interface Rule {
  enabled: boolean;
  weight: number;
  bands: Band[];
}
interface Definition {
  key: string;
  role: string;
  part: string;
  label: string;
  howMeasured: string;
  measure: string;
}
interface RulesView {
  month: string;
  rules: {
    partWeights: Record<'COMPLIANCE' | 'PERFORMANCE' | 'SUPERVISOR', number>;
    rules: Record<string, Rule>;
    colours: { green: number; yellow: number };
    cashAllowedDifference: string;
    workingHours: { days: number[]; start: string; end: string };
    trial: { from: string; months: number };
    appealDays: number;
    targets: Record<string, string>;
  };
  definitions: Definition[];
  changedFrom: string[];
  targets: {
    id: string;
    kind: string;
    subjectId: string | null;
    fromMonth: string;
    value: string;
  }[];
  subjects: {
    stores: { id: string; name: string }[];
    attendants: { id: string; name: string }[];
    crops: { id: string; name: string }[];
  };
}

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const LOWER = new Set(['RATE_LOW', 'PCT_LOW', 'HOURS_LOW', 'DAY_LOW']);
const UNIT: Record<string, string> = {
  PCT: '%',
  PCT_LOW: '%',
  RATE_LOW: 'per 100',
  HOURS_LOW: 'hours',
  DAY_LOW: 'day',
  VS_TARGET: '% of target',
  SCORE: 'score',
};

/** The Admin's KPI targets and rules (D43), from a chosen month on. Past scorecards keep the rules they were scored under. */
export function KpiSettingsPage() {
  const [month, setMonth] = useState(kpiMonthOf(businessDate()));
  const q = useGet<RulesView>('/kpi/rules', { month });
  const v = q.data;
  return (
    <section>
      <PageHeader
        title="Scorecard targets and rules"
        back={{ to: '/scorecards', label: 'Scorecards' }}
        description="Changes apply from the month you choose; past scorecards keep the rules they were scored under. Every change is recorded in the audit log."
        actions={<MonthField label="From month" value={month} onChange={setMonth} />}
      />
      {q.isPending && <Loading />}
      <ErrorNote error={q.error} onRetry={() => void q.refetch()} />
      {v && (
        <>
          <Targets v={v} month={month} />
          <Rules key={`${month}-${q.dataUpdatedAt}`} v={v} month={month} />
        </>
      )}
    </section>
  );
}

function TargetRow({
  label,
  kind,
  subjectId,
  current,
  month,
  unit,
}: {
  label: string;
  kind: string;
  subjectId?: string;
  current?: string;
  month: string;
  unit: 'naira' | 'pct' | 'kgha';
}) {
  const [value, setValue] = useState('');
  const save = useAction(
    () => ({
      path: '/kpi/targets',
      method: 'PUT',
      body: { kind, ...(subjectId ? { subjectId } : {}), fromMonth: month, value: value.trim() },
    }),
    { invalidate: ['/kpi'], onSuccess: () => setValue('') },
  );
  const id = `t-${kind}-${subjectId ?? 'all'}`;
  const shown = !current
    ? 'Not set'
    : unit === 'naira'
      ? naira(current)
      : unit === 'pct'
        ? `${Number(current)}%`
        : `${Number(current)} kg per hectare`;
  return (
    <tr>
      <Td>{label}</Td>
      <Td>{shown}</Td>
      <Td>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <label htmlFor={id} className="sr-only">
            New target for {label}
          </label>
          <Input
            id={id}
            inputMode="decimal"
            className="w-40"
            placeholder={
              unit === 'naira' ? 'e.g. 1000000' : unit === 'pct' ? 'e.g. 20' : 'e.g. 8000'
            }
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <Button type="submit" variant="outline" disabled={!value.trim() || save.isPending}>
            Save from {monthWords(month)}
          </Button>
        </form>
        <ErrorNote error={save.error} />
      </Td>
    </tr>
  );
}

function Targets({ v, month }: { v: RulesView; month: string }) {
  const t = v.rules.targets;
  return (
    <Panel title="Targets">
      <p className="mb-3 text-sm text-ink-3">
        Sales targets are for a whole month, in naira. A target stays until a new one is set from a
        later month.
      </p>
      <Table>
        <thead>
          <tr>
            <Th>Target</Th>
            <Th>Now</Th>
            <Th>Change</Th>
          </tr>
        </thead>
        <tbody>
          {v.subjects.stores.map((s) => (
            <TargetRow
              key={s.id}
              label={`${s.name} sales`}
              kind="STORE_SALES"
              subjectId={s.id}
              current={t[`STORE_SALES:${s.id}`]}
              month={month}
              unit="naira"
            />
          ))}
          {v.subjects.attendants.map((a) => (
            <TargetRow
              key={a.id}
              label={`${a.name}'s sales`}
              kind="ATTENDANT_SALES"
              subjectId={a.id}
              current={t[`ATTENDANT_SALES:${a.id}`]}
              month={month}
              unit="naira"
            />
          ))}
          <TargetRow
            label="Group sales, all units"
            kind="GROUP_SALES"
            current={t['GROUP_SALES:']}
            month={month}
            unit="naira"
          />
          <TargetRow
            label="Gross margin at the stores"
            kind="GROSS_MARGIN"
            current={t['GROSS_MARGIN:']}
            month={month}
            unit="pct"
          />
          {v.subjects.crops.map((c) => (
            <TargetRow
              key={c.id}
              label={`Expected yield: ${c.name}`}
              kind="EXPECTED_YIELD"
              subjectId={c.id}
              current={t[`EXPECTED_YIELD:${c.id}`]}
              month={month}
              unit="kgha"
            />
          ))}
        </tbody>
      </Table>
    </Panel>
  );
}

function Rules({ v, month }: { v: RulesView; month: string }) {
  const r = v.rules;
  const [weights, setWeights] = useState(r.partWeights);
  const [rules, setRules] = useState(r.rules);
  const [colours, setColours] = useState(r.colours);
  const [cash, setCash] = useState(r.cashAllowedDifference);
  const [hours, setHours] = useState(r.workingHours);
  const [trial, setTrial] = useState(r.trial);
  const [appealDays, setAppealDays] = useState(r.appealDays);
  const sum = weights.COMPLIANCE + weights.PERFORMANCE + weights.SUPERVISOR;
  const byRole = useMemo(() => {
    const m = new Map<string, Definition[]>();
    for (const d of v.definitions) m.set(d.role, [...(m.get(d.role) ?? []), d]);
    return [...m.entries()];
  }, [v.definitions]);
  const save = useAction(
    () => ({
      path: '/kpi/rules',
      method: 'PUT',
      body: {
        fromMonth: month,
        partWeights: weights,
        rules,
        colours,
        cashAllowedDifference: cash,
        workingHours: hours,
        trial,
        appealDays,
      },
    }),
    {
      invalidate: ['/kpi'],
      success: {
        title: `Rules saved from ${monthWords(month)}`,
        body: 'Past scorecards keep the rules they were scored under.',
      },
    },
  );
  const setRule = (key: string, patch: Partial<Rule>) =>
    setRules({ ...rules, [key]: { ...rules[key]!, ...patch } });
  const setBand = (key: string, i: number, patch: Partial<Band>) => {
    const bands = rules[key]!.bands.map((b, j) => (j === i ? { ...b, ...patch } : b));
    setRule(key, { bands });
  };
  const num = (s: string) => (s === '' ? 0 : Number(s));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Panel title="How the parts are weighted">
        <div className="grid gap-3 sm:grid-cols-3">
          {(['COMPLIANCE', 'PERFORMANCE', 'SUPERVISOR'] as const).map((p) => (
            <Field key={p} label={`${PART_WORDS[p]} (%)`} htmlFor={`w-${p}`}>
              <Input
                id={`w-${p}`}
                inputMode="numeric"
                value={String(weights[p])}
                onChange={(e) => setWeights({ ...weights, [p]: num(e.target.value) })}
              />
            </Field>
          ))}
        </div>
        {sum !== 100 && (
          <p className="mt-2 text-sm text-destructive">
            The three parts add up to {sum}; they must add up to 100.
          </p>
        )}
      </Panel>
      {byRole.map(([role, defs]) => (
        <Panel key={role} title={ROLE_WORDS[role] ?? role}>
          <Table>
            <thead>
              <tr>
                <Th>KPI</Th>
                <Th>Counts</Th>
                <Th>Weight in its part</Th>
                <Th>Scores 100 at</Th>
                <Th>Scores 70 at</Th>
                <Th>Otherwise</Th>
              </tr>
            </thead>
            <tbody>
              {defs.map((d) => {
                const rule = rules[d.key]!;
                const banded = rule.bands.length >= 3;
                const sign = LOWER.has(d.measure) ? '≤' : '≥';
                return (
                  <tr key={d.key}>
                    <Td>
                      <span className="font-medium">{d.label}</span>
                      <span className="block text-[12.5px] text-ink-3">{PART_WORDS[d.part]}</span>
                    </Td>
                    <Td>
                      <label className="inline-flex min-h-11 items-center gap-2">
                        <input
                          type="checkbox"
                          className="size-5"
                          checked={rule.enabled}
                          onChange={(e) => setRule(d.key, { enabled: e.target.checked })}
                        />
                        {rule.enabled ? 'Yes' : 'Switched off'}
                      </label>
                    </Td>
                    <Td>
                      <label htmlFor={`wt-${d.key}`} className="sr-only">
                        Weight of {d.label}
                      </label>
                      <Input
                        id={`wt-${d.key}`}
                        className="w-20"
                        inputMode="numeric"
                        value={String(rule.weight)}
                        onChange={(e) => setRule(d.key, { weight: num(e.target.value) })}
                      />
                    </Td>
                    {banded ? (
                      <>
                        {[0, 1].map((i) => (
                          <Td key={i}>
                            <span className="inline-flex items-center gap-1">
                              <span aria-hidden>{sign}</span>
                              <label htmlFor={`b${i}-${d.key}`} className="sr-only">
                                {d.label}: scores {rule.bands[i]!.score} at
                              </label>
                              <Input
                                id={`b${i}-${d.key}`}
                                className="w-20"
                                inputMode="decimal"
                                value={String(rule.bands[i]!.limit ?? '')}
                                onChange={(e) => setBand(d.key, i, { limit: num(e.target.value) })}
                              />
                              <span className="text-[12.5px] text-ink-3">{UNIT[d.measure]}</span>
                            </span>
                          </Td>
                        ))}
                        <Td>
                          <label htmlFor={`b2-${d.key}`} className="sr-only">
                            {d.label}: score otherwise
                          </label>
                          <Input
                            id={`b2-${d.key}`}
                            className="w-20"
                            inputMode="numeric"
                            value={String(rule.bands[2]!.score)}
                            onChange={(e) => setBand(d.key, 2, { score: num(e.target.value) })}
                          />
                        </Td>
                      </>
                    ) : (
                      <Td colSpan={3}>
                        <span className="text-[13px] text-ink-3">
                          {d.measure === 'TREND_LOW'
                            ? 'Fewer than last month 100, the same 70, more 30'
                            : 'Rated 1 to 5 by the supervisor'}
                        </span>
                      </Td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </Panel>
      ))}
      <Panel title="Other rules">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Cash difference allowed on a shift (₦)" htmlFor="k-cash">
            <Input
              id="k-cash"
              inputMode="decimal"
              value={cash}
              onChange={(e) => setCash(e.target.value)}
            />
          </Field>
          <Field label="Green from (score)" htmlFor="k-green">
            <Input
              id="k-green"
              inputMode="numeric"
              value={String(colours.green)}
              onChange={(e) => setColours({ ...colours, green: num(e.target.value) })}
            />
          </Field>
          <Field label="Yellow from (score); red below" htmlFor="k-yellow">
            <Input
              id="k-yellow"
              inputMode="numeric"
              value={String(colours.yellow)}
              onChange={(e) => setColours({ ...colours, yellow: num(e.target.value) })}
            />
          </Field>
          <Field label="Trial starts" htmlFor="k-trial">
            <Input
              id="k-trial"
              type="month"
              value={trial.from}
              onChange={(e) => e.target.value && setTrial({ ...trial, from: e.target.value })}
            />
          </Field>
          <Field label="Trial months (no consequences)" htmlFor="k-trial-n">
            <Input
              id="k-trial-n"
              inputMode="numeric"
              value={String(trial.months)}
              onChange={(e) => setTrial({ ...trial, months: num(e.target.value) })}
            />
          </Field>
          <Field label="Days to appeal" htmlFor="k-appeal">
            <Input
              id="k-appeal"
              inputMode="numeric"
              value={String(appealDays)}
              onChange={(e) => setAppealDays(num(e.target.value))}
            />
          </Field>
          <Field label="Working day starts" htmlFor="k-start" hint="For approval speed">
            <Input
              id="k-start"
              type="time"
              value={hours.start}
              onChange={(e) => setHours({ ...hours, start: e.target.value })}
            />
          </Field>
          <Field label="Working day ends" htmlFor="k-end">
            <Input
              id="k-end"
              type="time"
              value={hours.end}
              onChange={(e) => setHours({ ...hours, end: e.target.value })}
            />
          </Field>
        </div>
        <fieldset className="mt-3">
          <legend className="mb-1 text-sm font-medium">Working days</legend>
          <div className="flex flex-wrap gap-3">
            {DAYS.map((name, i) => {
              const n = i + 1;
              return (
                <label key={name} className="inline-flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-5"
                    checked={hours.days.includes(n)}
                    onChange={(e) =>
                      setHours({
                        ...hours,
                        days: e.target.checked
                          ? [...hours.days, n].sort()
                          : hours.days.filter((x) => x !== n),
                      })
                    }
                  />
                  {name}
                </label>
              );
            })}
          </div>
        </fieldset>
      </Panel>
      <ErrorNote error={save.error} />
      <div className="mb-8 flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={save.isPending || sum !== 100}>
          {save.isPending ? 'Saving…' : `Save the rules from ${monthWords(month)}`}
        </Button>
        {v.changedFrom.length > 0 && (
          <span className="text-[13px] text-ink-3">
            Rules changed from: {v.changedFrom.map(monthWords).join(', ')}
          </span>
        )}
      </div>
    </form>
  );
}
