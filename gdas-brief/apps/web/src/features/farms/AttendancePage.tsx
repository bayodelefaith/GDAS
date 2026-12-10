import { useState } from 'react';
import { addBusinessDays, businessDate, startOfBusinessWeek } from '@gdas/shared';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Field, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { date } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';
import { FarmSelect, useFarms } from './shared';
import { isQueued } from '@/offline/queue';

interface Entry {
  daysWorked: string | null;
  hoursWorked: string | null;
  overtimeHours: string | null;
  absenceDays: string | null;
  note: string | null;
  confirmed: boolean;
}
interface Worker {
  employeeId: string;
  fullName: string;
  staffCode: string;
  entry: Entry | null;
}
interface Week {
  periodStart: string;
  periodEnd: string;
  workers: Worker[];
}
type Row = { days: string; hours: string; overtime: string; absence: string };

const QTY = /^\d{1,15}(\.\d{1,3})?$/;
const FIELDS: { key: keyof Row; label: string }[] = [
  { key: 'days', label: 'Days' },
  { key: 'hours', label: 'Hours' },
  { key: 'overtime', label: 'Overtime hours' },
  { key: 'absence', label: 'Days absent' },
];

/**
 * The farm's week (docs/13 #15, docs/14 B3): one row per weekly-paid worker of the farm, with the days, hours, overtime
 * and absence as numbers. Never pay. Confirmed weeks are read-only here; the Operations Manager confirms them in payroll.
 */
export function FarmAttendancePage() {
  const { farms } = useFarms();
  const [farmId, setFarmId] = useState('');
  const farm = farmId || (farms.length === 1 ? farms[0]!.id : '');
  const [monday, setMonday] = useState(startOfBusinessWeek(businessDate()));
  const q = useGet<Week>(`/farms/${farm}/attendance`, { periodStart: monday }, { enabled: !!farm });
  const [edits, setEdits] = useState<Record<string, Row>>({});
  const [saved, setSaved] = useState<string | null>(null);
  const valueOf = (w: Worker): Row =>
    edits[w.employeeId] ?? {
      days: w.entry?.daysWorked ?? '',
      hours: w.entry?.hoursWorked ?? '',
      overtime: w.entry?.overtimeHours ?? '',
      absence: w.entry?.absenceDays ?? '',
    };
  const save = useAction<unknown, Worker>(
    (w) => {
      const r = valueOf(w);
      return {
        path: `/farms/${farm}/attendance`,
        method: 'PUT',
        body: {
          employeeId: w.employeeId,
          periodStart: monday,
          ...(r.days ? { daysWorked: r.days } : {}),
          ...(r.hours ? { hoursWorked: r.hours } : {}),
          ...(r.overtime ? { overtimeHours: r.overtime } : {}),
          ...(r.absence ? { absenceDays: r.absence } : {}),
        },
      };
    },
    {
      invalidate: [`/farms/${farm}/attendance`],
      offline: { label: (w) => `Attendance: ${w.fullName}, week of ${date(monday)}` },
    },
  );
  const saveAll = async () => {
    const changed = (q.data?.workers ?? []).filter(
      (w) => edits[w.employeeId] && !w.entry?.confirmed,
    );
    let kept = 0;
    for (const w of changed) if (isQueued(await save.mutateAsync(w))) kept += 1;
    setEdits({});
    const n = (k: number) => `${k} ${k === 1 ? 'worker' : 'workers'}`;
    setSaved(
      kept === 0
        ? `Saved ${n(changed.length)}.`
        : `Kept ${n(kept)} on this phone, to be sent when there is signal.`,
    );
  };
  const invalid = Object.values(edits).some((r) =>
    Object.values(r).some((v) => v !== '' && !QTY.test(v)),
  );
  const shift = (days: number) => {
    setEdits({});
    setSaved(null);
    setMonday(addBusinessDays(monday, days));
  };

  return (
    <section>
      <PageHeader
        title="Attendance"
        description="Days, hours and overtime of the farm's weekly-paid workers, a week at a time. The office confirms it before the payroll run; pay is never shown here."
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        {farms.length > 1 && (
          <Field label="Farm" htmlFor="att-farm">
            <FarmSelect value={farm} onChange={setFarmId} />
          </Field>
        )}
        {/* On a phone the week sits on its own line above the two buttons, so the row never pushes the page sideways. */}
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" className="flex-1 sm:flex-none" onClick={() => shift(-7)}>
            Previous week
          </Button>
          <p
            className="order-first basis-full text-center text-sm font-medium sm:order-none sm:min-w-48 sm:basis-auto"
            aria-live="polite"
          >
            Week of {date(monday)}
          </p>
          <Button
            variant="outline"
            className="flex-1 sm:flex-none"
            onClick={() => shift(7)}
            disabled={monday >= startOfBusinessWeek(businessDate())}
          >
            Next week
          </Button>
        </div>
      </div>
      {!farm && <Empty title="Choose a farm" />}
      {q.isPending && farm && <Loading />}
      <ErrorNote error={q.error ?? save.error} />
      {q.data && q.data.workers.length === 0 && (
        <Empty
          title="No weekly-paid workers at this farm"
          hint="Workers paid monthly are not entered here."
        />
      )}
      {q.data && q.data.workers.length > 0 && (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Worker</Th>
                {FIELDS.map((f) => (
                  <Th key={f.key}>{f.label}</Th>
                ))}
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {q.data.workers.map((w) => {
                const r = valueOf(w);
                const locked = w.entry?.confirmed ?? false;
                return (
                  <tr key={w.employeeId}>
                    <Td>
                      {w.fullName}
                      <div className="text-xs text-muted-foreground">{w.staffCode}</div>
                    </Td>
                    {FIELDS.map((f) => (
                      <Td key={f.key}>
                        <Input
                          aria-label={`${f.label} for ${w.fullName}`}
                          className="w-24"
                          inputMode="decimal"
                          disabled={locked}
                          value={r[f.key]}
                          onChange={(e) =>
                            setEdits((x) => ({
                              ...x,
                              [w.employeeId]: { ...r, [f.key]: e.target.value },
                            }))
                          }
                        />
                      </Td>
                    ))}
                    <Td>
                      {locked ? (
                        <Badge tone="good">
                          <span aria-hidden="true">✓ </span>Confirmed
                        </Badge>
                      ) : w.entry ? (
                        <Badge tone="warn">
                          <span aria-hidden="true">● </span>Not confirmed
                        </Badge>
                      ) : (
                        <Badge tone="neutral">
                          <span aria-hidden="true">○ </span>Not entered
                        </Badge>
                      )}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button
              onClick={() => void saveAll()}
              disabled={save.isPending || invalid || Object.keys(edits).length === 0}
            >
              {save.isPending ? 'Saving…' : 'Save the week'}
            </Button>
            {invalid && <p className="text-sm text-bad-fg">Use numbers with up to 3 decimals.</p>}
            {saved && (
              <p role="status" className="text-sm">
                {saved}
              </p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
