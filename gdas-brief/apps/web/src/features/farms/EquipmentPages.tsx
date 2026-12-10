import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Plus } from 'lucide-react';
import { EQUIPMENT_LOG_KINDS } from '@gdas/shared';
import {
  ConfirmButton,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
} from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select, Table, Td, Textarea, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { date, label } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { Facts, FarmFilter, FarmSelect, Panel, StatusPill, useFarms } from './shared';
import { PhotoPicker, PhotoStrip } from '@/components/common/PhotoPicker';
import { type PendingFile, pendingFiles } from '@/offline/queue';
import { useUrlState } from '@/lib/url-state';

interface Equipment {
  id: string;
  name: string;
  type: string;
  serialNo: string | null;
  status: string;
  farmName: string | null;
  serviceIntervalDays: number | null;
  lastServicedAt: string | null;
  nextServiceDue: string | null;
  serviceOverdue: boolean;
}
interface EquipmentDetail extends Equipment {
  notes: string | null;
  logs: {
    id: string;
    date: string;
    kind: string;
    byName: string | null;
    notes: string | null;
    photoFileIds?: string[];
  }[];
}

export function EquipmentPage() {
  const { farms } = useFarms();
  const [due, setDue] = useUrlState('due', '');
  const [page, setPage] = useUrlState('page', 1);
  const [farmFilter, setFarmFilter] = useUrlState('farmFilter', '');
  const list = useGet<Page<Equipment>>('/equipment', {
    dueForService: due || undefined,
    farmId: farmFilter || undefined,
    page,
    pageSize: 25,
  });
  const [adding, setAdding] = useState(false);
  const [farmId, setFarmId] = useState('');
  const [name, setName] = useState('');
  const [type, setType] = useState('');
  const [interval, setIntervalDays] = useState('');
  const [last, setLast] = useState('');
  const farm = farmId || (farms.length === 1 ? farms[0]!.id : '');
  const create = useAction(
    () => ({
      path: '/equipment',
      body: {
        farmId: farm,
        name: name.trim(),
        type: type.trim(),
        ...(interval ? { serviceIntervalDays: Number(interval) } : {}),
        ...(last ? { lastServicedAt: last } : {}),
      },
    }),
    {
      invalidate: ['/equipment'],
      onSuccess: () => {
        setAdding(false);
        setName('');
        setType('');
        setIntervalDays('');
        setLast('');
      },
    },
  );
  return (
    <section>
      <PageHeader
        title="Equipment"
        description="Sprayers, pumps, mowers and the like, with their service history."
        actions={
          !adding && (
            <Button onClick={() => setAdding(true)}>
              <Plus aria-hidden /> Add equipment
            </Button>
          )
        }
      />
      <FarmFilter
        value={farmFilter}
        onChange={(v) => {
          setFarmFilter(v);
          setPage(1);
        }}
      />
      {adding && (
        <Panel title="New equipment">
          <form
            className="grid gap-3 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            {farms.length > 1 && (
              <Field label="Farm" htmlFor="farm">
                <FarmSelect value={farm} onChange={setFarmId} />
              </Field>
            )}
            <Field label="Name" htmlFor="e-name">
              <Input id="e-name" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Kind" htmlFor="e-type" hint="For example sprayer, pump.">
              <Input id="e-type" value={type} onChange={(e) => setType(e.target.value)} />
            </Field>
            <Field label="Service every (days)" htmlFor="e-int">
              <Input
                id="e-int"
                inputMode="numeric"
                value={interval}
                onChange={(e) => setIntervalDays(e.target.value)}
              />
            </Field>
            <Field label="Last serviced" htmlFor="e-last">
              <Input
                id="e-last"
                type="date"
                value={last}
                onChange={(e) => setLast(e.target.value)}
              />
            </Field>
            <div className="sm:col-span-3">
              <ErrorNote error={create.error} />
            </div>
            <div className="flex gap-2 sm:col-span-3">
              <Button
                type="submit"
                disabled={!farm || !name.trim() || !type.trim() || create.isPending}
              >
                Save equipment
              </Button>
              <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Panel>
      )}
      <div className="mb-4 max-w-xs">
        <Select aria-label="Show" value={due} onChange={(e) => setDue(e.target.value)}>
          <option value="">All equipment</option>
          <option value="true">Due for service</option>
        </Select>
      </div>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data?.items.length === 0 && <Empty title="No equipment" />}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Equipment</Th>
              <Th>Farm</Th>
              <Th>Status</Th>
              <Th>Last serviced</Th>
              <Th>Next service</Th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((e) => (
              <tr key={e.id}>
                <Td>
                  <Link
                    className="font-medium text-primary underline-offset-4 hover:underline"
                    to={`/farms/equipment/${e.id}`}
                  >
                    {e.name}
                  </Link>
                  <div className="text-xs text-muted-foreground">{e.type}</div>
                </Td>
                <Td>{e.farmName}</Td>
                <Td>
                  <StatusPill status={e.status} />
                </Td>
                <Td>{e.lastServicedAt ? date(e.lastServicedAt) : '—'}</Td>
                <Td>
                  {e.nextServiceDue ? date(e.nextServiceDue) : '—'}{' '}
                  {e.serviceOverdue && <Badge tone="bad">Late</Badge>}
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

export function EquipmentDetailPage() {
  const { id = '' } = useParams();
  const q = useGet<EquipmentDetail>(`/equipment/${id}`);
  const [kind, setKind] = useState('SERVICE');
  const [day, setDay] = useState(new Date().toISOString().slice(0, 10));
  const [by, setBy] = useState('');
  const [notes, setNotes] = useState('');
  const [logPhotos, setLogPhotos] = useState<string[]>([]);
  const [logKept, setLogKept] = useState<PendingFile[]>([]);
  const clearLog = () => {
    setNotes('');
    setBy('');
    setLogPhotos([]);
    setLogKept([]);
  };
  const log = useAction(
    () => ({
      path: `/equipment/${id}/logs`,
      body: {
        date: day,
        kind,
        ...(by.trim() ? { byName: by.trim() } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        photoFileIds: logPhotos,
      },
    }),
    {
      invalidate: ['/equipment'],
      onSuccess: clearLog,
      offline: {
        label: () => `${q.data?.name ?? 'Equipment'}: ${label(kind).toLowerCase()} on ${date(day)}`,
        files: () => pendingFiles('photoFileIds', 'farm-photo', logKept),
        onQueued: clearLog,
      },
    },
  );
  const retire = useAction(
    () => ({ path: `/equipment/${id}`, method: 'PATCH', body: { status: 'RETIRED' } }),
    {
      invalidate: ['/equipment'],
    },
  );
  const e = q.data;
  if (q.isPending) return <Loading />;
  if (!e) return <ErrorNote error={q.error} />;
  return (
    <section>
      <PageHeader
        title={e.name}
        description={`${e.type}${e.serialNo ? `, serial ${e.serialNo}` : ''}`}
        back={{ to: '/farms/equipment', label: 'Equipment' }}
        actions={
          <>
            <StatusPill status={e.status} />
            {e.status !== 'RETIRED' && (
              <ConfirmButton
                destructive
                title={`Retire ${e.name}?`}
                body="It is marked as retired. Its history stays on record."
                confirmLabel="Retire"
                onConfirm={() => retire.mutateAsync()}
              >
                Retire
              </ConfirmButton>
            )}
          </>
        }
      />
      <Panel title="Service">
        <Facts
          items={[
            ['Farm', e.farmName],
            ['Service every', e.serviceIntervalDays ? `${e.serviceIntervalDays} days` : null],
            ['Last serviced', e.lastServicedAt ? date(e.lastServicedAt) : null],
            [
              'Next service',
              e.nextServiceDue
                ? `${date(e.nextServiceDue)}${e.serviceOverdue ? ' (late)' : ''}`
                : null,
            ],
          ]}
        />
      </Panel>
      {e.status !== 'RETIRED' && (
        <Panel title="Add to its history">
          <form
            className="grid gap-3 sm:grid-cols-4"
            onSubmit={(ev) => {
              ev.preventDefault();
              log.mutate();
            }}
          >
            <Field label="What" htmlFor="l-kind">
              <Select id="l-kind" value={kind} onChange={(ev) => setKind(ev.target.value)}>
                {EQUIPMENT_LOG_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {label(k)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Day" htmlFor="l-day">
              <Input
                id="l-day"
                type="date"
                value={day}
                onChange={(ev) => setDay(ev.target.value)}
              />
            </Field>
            <Field label="By" htmlFor="l-by">
              <Input id="l-by" value={by} onChange={(ev) => setBy(ev.target.value)} />
            </Field>
            <Field label="Notes" htmlFor="l-notes">
              <Textarea id="l-notes" value={notes} onChange={(ev) => setNotes(ev.target.value)} />
            </Field>
            <div className="sm:col-span-4">
              <p className="mb-2 text-xs text-muted-foreground">
                What a repair cost is reported as an expense report, not here.
              </p>
              <PhotoPicker
                purpose="farm-photo"
                label="Photos (optional)"
                value={logPhotos}
                onChange={setLogPhotos}
                pending={logKept}
                onPending={setLogKept}
              />
              <ErrorNote error={log.error ?? retire.error} />
              <Button type="submit" disabled={log.isPending}>
                Add to history
              </Button>
            </div>
          </form>
        </Panel>
      )}
      <Panel title="History">
        {e.logs.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Day</Th>
                <Th>What</Th>
                <Th>By</Th>
                <Th>Notes</Th>
              </tr>
            </thead>
            <tbody>
              {e.logs.map((l) => (
                <tr key={l.id}>
                  <Td>{date(l.date)}</Td>
                  <Td>{label(l.kind)}</Td>
                  <Td>{l.byName ?? '—'}</Td>
                  <Td>
                    {l.notes ?? '—'}
                    <PhotoStrip ids={l.photoFileIds} label="Photos" />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
    </section>
  );
}
