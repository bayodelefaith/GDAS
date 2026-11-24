import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select, Table, Td, Textarea, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  ConfirmDialog,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Show,
} from '@/components/common/common';
import { LocationSelect } from '@/features/inventory/shared';
import { useAuth } from '@/lib/auth';
import { dateTime, label, naira } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';

interface ShiftRow {
  id: string;
  locationId: string;
  userId: string;
  status: 'OPEN' | 'PENDING_VARIANCE' | 'CLOSED' | 'APPROVED';
  openedAt: string;
  closedAt: string | null;
  openingFloat: string;
  countedCash: string | null;
  expectedCash: string | null;
  variance: string | null;
  varianceNote: string | null;
}

const tone = (s: string) =>
  s === 'OPEN' ? 'info' : s === 'PENDING_VARIANCE' ? 'warn' : s === 'APPROVED' ? 'good' : 'neutral';

/** Variance in words: short, over, or balanced. Never colour alone. */
function varianceText(v: string | null): string {
  if (v === null) return '—';
  const n = Number(v);
  if (n === 0) return 'Balanced';
  return `${n < 0 ? 'Short' : 'Over'} ${naira(String(Math.abs(n)))}`;
}

/** Managers see every till for a store and day, approve a count that is off, or close a till that was left open. */
export function ShiftsPage() {
  const { can } = useAuth();
  const [locationId, setLocationId] = useState('');
  const [day, setDay] = useState('');
  const [status, setStatus] = useState('');
  const list = useGet<{ items: ShiftRow[] }>('/shifts', {
    locationId: locationId || undefined,
    businessDate: day || undefined,
    status: status || undefined,
  });
  const [acting, setActing] = useState<{ shift: ShiftRow; kind: 'approve' | 'force' } | null>(null);
  const [note, setNote] = useState('');
  const act = useAction<unknown, void>(
    () => ({
      path: `/shifts/${acting?.shift.id}/${acting?.kind === 'approve' ? 'approve-variance' : 'force-close'}`,
      body: { note: note.trim() },
    }),
    {
      invalidate: ['/shifts', '/dashboards', '/approvals'],
      onSuccess: () => {
        setActing(null);
        setNote('');
      },
    },
  );
  const items = list.data?.items ?? [];
  return (
    <div className="grid gap-4">
      <PageHeader
        title="Tills and day close"
        description="A store’s day closes and locks when its last till is closed."
      />
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Store" htmlFor="sh-store">
          <LocationSelect
            id="sh-store"
            label="Store"
            value={locationId}
            onChange={setLocationId}
            includeAll="All stores"
          />
        </Field>
        <Field label="Day" htmlFor="sh-day">
          <Input id="sh-day" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
        <Field label="Status" htmlFor="sh-status">
          <Select id="sh-status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All</option>
            <option value="OPEN">Open</option>
            <option value="PENDING_VARIANCE">Waiting for approval</option>
            <option value="CLOSED">Closed</option>
            <option value="APPROVED">Approved</option>
          </Select>
        </Field>
      </div>
      <ErrorNote error={list.error} />
      {list.isLoading ? (
        <Loading />
      ) : items.length === 0 ? (
        <Empty title="No tills match" hint="Pick another day or store." />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Opened</Th>
              <Th>Status</Th>
              <Th className="text-right">Float</Th>
              <Th className="text-right">Expected</Th>
              <Th className="text-right">Counted</Th>
              <Th>Result</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {items.map((s) => (
              <tr key={s.id}>
                <Td>{dateTime(s.openedAt)}</Td>
                <Td>
                  <Badge tone={tone(s.status)}>
                    {s.status === 'PENDING_VARIANCE' ? 'Waiting for approval' : label(s.status)}
                  </Badge>
                </Td>
                <Td className="text-right">{naira(s.openingFloat)}</Td>
                <Td className="text-right">{naira(s.expectedCash)}</Td>
                <Td className="text-right">{naira(s.countedCash)}</Td>
                <Td>{varianceText(s.variance)}</Td>
                <Td>
                  <Show when={can('approve', 'Shift')}>
                    {s.status === 'PENDING_VARIANCE' && (
                      <Button size="sm" onClick={() => setActing({ shift: s, kind: 'approve' })}>
                        Approve count
                      </Button>
                    )}
                    {s.status === 'OPEN' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setActing({ shift: s, kind: 'force' })}
                      >
                        Close for them
                      </Button>
                    )}
                  </Show>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <ConfirmDialog
        open={acting !== null}
        title={
          acting?.kind === 'approve'
            ? 'Approve this cash count?'
            : 'Close this till for the cashier?'
        }
        body={
          acting?.kind === 'approve'
            ? `The till was ${varianceText(acting.shift.variance).toLowerCase()}. Approving accepts the count and closes the shift.`
            : 'Use this when a cashier has left without closing. The expected cash is recorded as the count.'
        }
        confirmLabel={acting?.kind === 'approve' ? 'Approve count' : 'Close till'}
        busy={act.isPending}
        onConfirm={() => note.trim() && act.mutate()}
        onCancel={() => setActing(null)}
      >
        <Field label="Note (required)" htmlFor="shift-note">
          <Textarea id="shift-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <ErrorNote error={act.error} />
      </ConfirmDialog>
    </div>
  );
}
