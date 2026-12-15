import { useState } from 'react';
import { Link } from 'react-router';
import { ErrorNote } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Field, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { date, qty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { WaitingHere } from '@/offline/FieldUi';
import { Panel } from './shared';
import { businessDate } from '@gdas/shared';

export interface HarvestRow {
  id: string;
  number: string;
  date: string;
  cycleNumber: string;
  cropName: string;
  farmName: string;
  plotCode: string;
  marketableQty: string;
  wasteQty: string;
  allocated: string;
  remaining: string;
}

/** Harvests of one crop cycle, and the form that records a new one. Sharing it out happens on the harvest's own page. */
export function HarvestPanel({
  cycleId,
  status,
  cycle,
}: {
  cycleId: string;
  status: string;
  /** "CC-000012 Tomato", to name a harvest kept on the phone. */
  cycle?: string;
}) {
  const list = useGet<Page<HarvestRow>>('/harvests', { cropCycleId: cycleId, pageSize: 50 });
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(businessDate());
  const [good, setGood] = useState('');
  const [waste, setWaste] = useState('');
  const [dead, setDead] = useState('');
  const canHarvest = status === 'GROWING' || status === 'HARVESTING';
  const save = useAction(
    () => ({
      path: `/crop-cycles/${cycleId}/harvests`,
      body: {
        date: day,
        marketableQty: good || '0',
        ...(waste ? { wasteQty: waste } : {}),
        ...(dead ? { plantMortality: Number(dead) } : {}),
      },
    }),
    {
      invalidate: ['/harvests', '/crop-cycles', '/farm-'],
      onSuccess: reset,
      offline: {
        label: () =>
          `Harvest${cycle ? ` of ${cycle}` : ''}: ${qty(good || '0')} on ${date(day)}${waste ? `, ${qty(waste)} waste` : ''}`,
        onQueued: reset,
      },
    },
  );
  function reset() {
    setOpen(false);
    setGood('');
    setWaste('');
    setDead('');
  }
  return (
    <Panel
      title="Harvests"
      actions={
        canHarvest && !open ? (
          <Button size="sm" onClick={() => setOpen(true)}>
            Add a harvest
          </Button>
        ) : undefined
      }
    >
      <WaitingHere path={`/crop-cycles/${cycleId}/harvests`} />
      {list.data?.items.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {canHarvest
            ? 'Nothing harvested yet.'
            : 'A harvest can be recorded once the crop is growing.'}
        </p>
      )}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Harvest</Th>
              <Th>Date</Th>
              <Th>Marketable (kg)</Th>
              <Th>Waste (kg)</Th>
              <Th>Still to share out (kg)</Th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((h) => (
              <tr key={h.id}>
                <Td>
                  <Link
                    className="font-medium text-primary underline-offset-4 hover:underline"
                    to={`/farms/harvests/${h.id}`}
                  >
                    {h.number}
                  </Link>
                </Td>
                <Td>{date(h.date)}</Td>
                <Td>{qty(h.marketableQty)}</Td>
                <Td>{qty(h.wasteQty)}</Td>
                <Td>{qty(h.remaining)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {open && (
        <form
          className="mt-4 grid gap-3 border-t pt-4 sm:grid-cols-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Field label="Day" htmlFor="h-day">
            <Input id="h-day" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
          </Field>
          <Field label="Marketable (kg)" htmlFor="h-good">
            <Input
              id="h-good"
              inputMode="decimal"
              value={good}
              onChange={(e) => setGood(e.target.value)}
            />
          </Field>
          <Field label="Waste (kg)" htmlFor="h-waste">
            <Input
              id="h-waste"
              inputMode="decimal"
              value={waste}
              onChange={(e) => setWaste(e.target.value)}
            />
          </Field>
          <Field label="Plants lost" htmlFor="h-dead">
            <Input
              id="h-dead"
              inputMode="numeric"
              value={dead}
              onChange={(e) => setDead(e.target.value)}
            />
          </Field>
          <div className="sm:col-span-4">
            <ErrorNote error={save.error} />
          </div>
          <div className="flex gap-2 sm:col-span-4">
            <Button type="submit" disabled={save.isPending || (!good && !waste)}>
              {save.isPending ? 'Saving…' : 'Record harvest'}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </Panel>
  );
}
