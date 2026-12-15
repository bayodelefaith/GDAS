import { useState } from 'react';
import { Link } from 'react-router';
import { Droplets, Plus } from 'lucide-react';
import {
  ConfirmDialog,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
} from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Field, Select, Table, Td, Textarea, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Kpi } from '@/components/ui/leaf';
import { useAuth } from '@/lib/auth';
import { date } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { FarmSelect, Panel, useFarms } from './shared';
import { useUrlState } from '@/lib/url-state';
import { businessDate } from '@gdas/shared';

type RateUnit = 'L_PER_MIN' | 'L_PER_HOUR' | 'M3_PER_HOUR';
const UNITS: { value: RateUnit; label: string }[] = [
  { value: 'L_PER_HOUR', label: 'litres per hour' },
  { value: 'L_PER_MIN', label: 'litres per minute' },
  { value: 'M3_PER_HOUR', label: 'm³ per hour' },
];
const unitShort: Record<RateUnit, string> = {
  L_PER_HOUR: 'L/h',
  L_PER_MIN: 'L/min',
  M3_PER_HOUR: 'm³/h',
};

interface WaterRow {
  id: string;
  farmId: string;
  farmName: string;
  date: string;
  minutes: number;
  rate: string;
  rateUnit: RateUnit;
  volumeLitres: string;
  equipmentId: string | null;
  equipmentName: string | null;
  source: string | null;
  notes: string | null;
  createdById: string;
  voidedAt: string | null;
  voidReason: string | null;
}
interface Totals {
  from: string;
  litres: string;
  minutes: number;
  entries: number;
}
type WaterPage = Page<WaterRow> & {
  thisMonth: Totals;
  lastMonth: Totals;
  period: (Omit<Totals, 'from'> & { from: string | null; to: string | null }) | null;
};

/** Whole litres with thousands separators, for reading only (the server holds the exact figure). */
const litres = (v: string) =>
  `${Number(v).toLocaleString('en-NG', { maximumFractionDigits: 0 })} L`;
const cubic = (v: string) =>
  `${(Number(v) / 1000).toLocaleString('en-NG', { maximumFractionDigits: 1 })} m³`;
const duration = (m: number) => {
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h && r ? `${h} h ${r} min` : h ? `${h} h` : `${r} min`;
};
const monthName = (bd: string) =>
  new Date(`${bd}T00:00:00Z`).toLocaleString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

/**
 * Water pumped onto the farm (D40). Each entry is a spell of pumping: how long the pump ran and at what rate. The volume is
 * worked out by the server. Works without signal, like the other farm records (D37).
 */
export function WaterPage() {
  const { me } = useAuth();
  const overseer = me?.role === 'ADMIN' || me?.role === 'OPS_MANAGER';
  const { farms } = useFarms();
  const [farmFilter, setFarmFilter] = useUrlState('farmFilter', '');
  const [from, setFrom] = useUrlState('from', '');
  const [to, setTo] = useUrlState('to', '');
  const [page, setPage] = useUrlState('page', 1);
  const list = useGet<WaterPage>('/water-pumping', {
    page,
    pageSize: 25,
    ...(farmFilter ? { farmId: farmFilter } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  });
  const equipment = useGet<
    Page<{ id: string; name: string; farmId: string | null; status: string }>
  >('/equipment', { page: 1, pageSize: 25 });

  const [adding, setAdding] = useState(false);
  const [farmId, setFarmId] = useState('');
  const farm = farmId || (farms.length === 1 ? farms[0]!.id : '');
  const [day, setDay] = useState(businessDate());
  const [hours, setHours] = useState('');
  const [mins, setMins] = useState('');
  const [rate, setRate] = useState('');
  const [unit, setUnit] = useState<RateUnit>('L_PER_HOUR');
  const [pump, setPump] = useState('');
  const [source, setSource] = useState('');
  const [notes, setNotes] = useState('');
  const minutes = (Number(hours) || 0) * 60 + (Number(mins) || 0);
  const rateOk = /^\d{1,12}(\.\d{1,3})?$/.test(rate) && Number(rate) > 0;
  const pumps = (equipment.data?.items ?? []).filter(
    (e) => e.farmId === farm && e.status !== 'RETIRED',
  );

  /** Starts the form from the last entry on this farm: the same pump usually runs at the same rate. */
  const open = () => {
    const last = list.data?.items.find((i) => !i.voidedAt && (!farm || i.farmId === farm));
    if (last) {
      setRate(last.rate.replace(/\.?0+$/, ''));
      setUnit(last.rateUnit);
      setPump(last.equipmentId ?? '');
      setSource(last.source ?? '');
    }
    setAdding(true);
  };
  const clear = () => {
    setAdding(false);
    setHours('');
    setMins('');
    setNotes('');
  };
  const estimate =
    rateOk && minutes > 0
      ? (Number(rate) * { L_PER_HOUR: 1, L_PER_MIN: 60, M3_PER_HOUR: 1000 }[unit] * minutes) / 60
      : null;

  const create = useAction(
    () => ({
      path: '/water-pumping',
      body: {
        farmId: farm,
        date: day,
        minutes,
        rate,
        rateUnit: unit,
        ...(pump ? { equipmentId: pump } : {}),
        ...(source.trim() ? { source: source.trim() } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      },
    }),
    {
      invalidate: ['/water-pumping'],
      onSuccess: clear,
      offline: {
        label: () =>
          `Water pumped, ${date(day)}: ${duration(minutes)} at ${rate} ${unitShort[unit]}`,
        onQueued: clear,
      },
    },
  );

  const [voiding, setVoiding] = useState<WaterRow | null>(null);
  const [reason, setReason] = useState('');
  const voidEntry = useAction(
    () => ({ path: `/water-pumping/${voiding?.id}/void`, body: { reason: reason.trim() } }),
    {
      invalidate: ['/water-pumping'],
      onSuccess: () => {
        setVoiding(null);
        setReason('');
      },
    },
  );

  const tm = list.data?.thisMonth;
  const lm = list.data?.lastMonth;
  return (
    <section>
      <PageHeader
        title="Water"
        description="Water pumped onto the farm. Record how long the pump ran and its rate; the volume is worked out for you."
        actions={
          !adding && (
            <Button onClick={open}>
              <Plus aria-hidden /> Record pumping
            </Button>
          )
        }
      />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        {farms.length > 1 && (
          <Field label="Farm" htmlFor="water-farm-filter" className="w-56">
            <FarmSelect
              id="water-farm-filter"
              includeAll="All farms"
              value={farmFilter}
              onChange={(v) => {
                setFarmFilter(v);
                setPage(1);
              }}
            />
          </Field>
        )}
        <Field label="From" htmlFor="water-from" className="w-44">
          <Input
            id="water-from"
            type="date"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              setPage(1);
            }}
          />
        </Field>
        <Field label="To" htmlFor="water-to" className="w-44">
          <Input
            id="water-to"
            type="date"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setPage(1);
            }}
          />
        </Field>
        {(from || to || farmFilter) && (
          <Button
            variant="ghost"
            onClick={() => {
              setFrom('');
              setTo('');
              setFarmFilter('');
              setPage(1);
            }}
          >
            Clear filters
          </Button>
        )}
        {overseer && (
          <Button variant="outline" asChild>
            <Link to="/reports?key=farm.water">Water report</Link>
          </Button>
        )}
      </div>
      {list.data?.period && (
        <p className="mb-3 text-sm" aria-live="polite">
          Chosen period: <strong>{litres(list.data.period.litres)}</strong> (
          {cubic(list.data.period.litres)}) in {list.data.period.entries}{' '}
          {list.data.period.entries === 1 ? 'entry' : 'entries'}, pumping{' '}
          {duration(list.data.period.minutes)}.
        </p>
      )}
      {tm && lm && (
        <div className="mb-5 grid gap-3 sm:grid-cols-2">
          <Kpi
            label={`This month · ${monthName(tm.from)}`}
            icon={Droplets}
            value={litres(tm.litres)}
            caption={`${cubic(tm.litres)} · ${tm.entries} ${tm.entries === 1 ? 'entry' : 'entries'} · pumping ${duration(tm.minutes)}`}
            tone="brand"
          />
          <Kpi
            label={`Last month · ${monthName(lm.from)}`}
            value={litres(lm.litres)}
            caption={`${cubic(lm.litres)} · ${lm.entries} ${lm.entries === 1 ? 'entry' : 'entries'}`}
          />
        </div>
      )}
      {adding && (
        <Panel title="Water pumped">
          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            {farms.length > 1 && (
              <Field label="Farm" htmlFor="farm">
                <FarmSelect
                  value={farm}
                  onChange={(v) => {
                    setFarmId(v);
                    setPump('');
                  }}
                />
              </Field>
            )}
            <Field label="Day" htmlFor="w-day">
              <Input id="w-day" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
            </Field>
            <fieldset className="grid grid-cols-2 gap-3">
              <legend className="mb-1 text-[13px] font-medium">How long the pump ran</legend>
              <Field label="Hours" htmlFor="w-hours">
                <Input
                  id="w-hours"
                  inputMode="numeric"
                  value={hours}
                  onChange={(e) => setHours(e.target.value.replace(/\D/g, ''))}
                />
              </Field>
              <Field label="Minutes" htmlFor="w-mins">
                <Input
                  id="w-mins"
                  inputMode="numeric"
                  value={mins}
                  onChange={(e) => setMins(e.target.value.replace(/\D/g, ''))}
                />
              </Field>
            </fieldset>
            <div className="grid grid-cols-2 gap-3 self-end">
              <Field label="Pump rate" htmlFor="w-rate">
                <Input
                  id="w-rate"
                  inputMode="decimal"
                  value={rate}
                  onChange={(e) => setRate(e.target.value)}
                />
              </Field>
              <Field label="Rate in" htmlFor="w-unit">
                <Select
                  id="w-unit"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value as RateUnit)}
                >
                  {UNITS.map((u) => (
                    <option key={u.value} value={u.value}>
                      {u.label}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            {pumps.length > 0 && (
              <Field label="Pump (optional)" htmlFor="w-pump">
                <Select id="w-pump" value={pump} onChange={(e) => setPump(e.target.value)}>
                  <option value="">Not in the equipment list</option>
                  {pumps.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label="Water source (optional)" htmlFor="w-source">
              <Input
                id="w-source"
                placeholder="Borehole, river, dam…"
                value={source}
                onChange={(e) => setSource(e.target.value)}
              />
            </Field>
            <Field label="Notes (optional)" htmlFor="w-notes" className="sm:col-span-2">
              <Textarea
                id="w-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </Field>
            <p className="text-sm sm:col-span-2" aria-live="polite">
              {estimate !== null ? (
                <>
                  About <strong>{litres(String(estimate))}</strong> ({cubic(String(estimate))})
                </>
              ) : (
                'Enter how long the pump ran and its rate to see the volume.'
              )}
            </p>
            {minutes > 1440 && (
              <p className="text-sm font-semibold text-destructive sm:col-span-2">
                One entry covers at most 24 hours. Record each day on its own.
              </p>
            )}
            <div className="sm:col-span-2">
              <ErrorNote error={create.error} />
            </div>
            <div className="flex gap-2 sm:col-span-2">
              <Button
                type="submit"
                disabled={!farm || minutes < 1 || minutes > 1440 || !rateOk || create.isPending}
              >
                Save
              </Button>
              <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Panel>
      )}
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data?.items.length === 0 && (
        <Empty title="No water recorded yet" hint="Record each spell of pumping as it happens." />
      )}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Day</Th>
              {farms.length > 1 && <Th>Farm</Th>}
              <Th>Pumped for</Th>
              <Th>Rate</Th>
              <Th className="text-right">Volume</Th>
              <Th>Pump and source</Th>
              <Th>
                <span className="sr-only">Actions</span>
              </Th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((r) => (
              <tr key={r.id} className={r.voidedAt ? 'text-ink-3' : undefined}>
                <Td className="whitespace-nowrap">{date(r.date)}</Td>
                {farms.length > 1 && <Td>{r.farmName}</Td>}
                <Td>{duration(r.minutes)}</Td>
                <Td className="whitespace-nowrap">
                  {Number(r.rate).toLocaleString('en-NG')} {unitShort[r.rateUnit]}
                </Td>
                <Td className="text-right tabular-nums">
                  {r.voidedAt ? (
                    <s>{litres(r.volumeLitres)}</s>
                  ) : (
                    <strong>{litres(r.volumeLitres)}</strong>
                  )}
                </Td>
                <Td>
                  {[r.equipmentName, r.source].filter(Boolean).join(' · ') || '—'}
                  {r.notes && <div className="text-xs text-muted-foreground">{r.notes}</div>}
                  {r.voidedAt && (
                    <div className="text-xs font-semibold">
                      <span aria-hidden="true">⊘ </span>Voided: {r.voidReason}
                    </div>
                  )}
                </Td>
                <Td>
                  {!r.voidedAt && (overseer || r.createdById === me?.id) && (
                    <Button variant="ghost" onClick={() => setVoiding(r)}>
                      Void
                    </Button>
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
      <ConfirmDialog
        open={voiding !== null}
        title="Void this entry?"
        body={
          voiding
            ? `${litres(voiding.volumeLitres)} on ${date(voiding.date)} comes off the totals. The entry stays on record, marked voided.`
            : ''
        }
        confirmLabel="Void entry"
        destructive
        busy={voidEntry.isPending || !reason.trim()}
        onConfirm={() => voidEntry.mutate()}
        onCancel={() => {
          setVoiding(null);
          setReason('');
        }}
      >
        <Field label="Why" htmlFor="w-void-reason">
          <Textarea
            id="w-void-reason"
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <ErrorNote error={voidEntry.error} />
      </ConfirmDialog>
    </section>
  );
}
