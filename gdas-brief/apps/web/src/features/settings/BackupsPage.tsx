import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { ConfirmDialog, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge, Field, Select, Table, Td, Textarea, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { dateTime, naira } from '@/lib/format';
import { apiFetch } from '@/lib/api-client';
import { useAction, useGet } from '@/lib/query';
import { useQueryClient } from '@tanstack/react-query';

interface Point {
  id: string;
  kind: 'MANUAL' | 'NIGHTLY' | 'BEFORE_RESET' | 'BEFORE_RESTORE';
  label: string | null;
  status: 'PENDING' | 'RUNNING' | 'READY' | 'FAILED';
  sizeBytes: number | null;
  rowCount: number | null;
  createdAt: string;
  createdByName: string | null;
  error: string | null;
  restorable: boolean;
}
interface Operation {
  id: string;
  kind: 'RESET_ALL' | 'RESTORE';
  status: 'SCHEDULED' | 'CANCELLED' | 'RUNNING' | 'DONE' | 'FAILED';
  reason: string;
  runAt: string;
  requestedByName: string;
  cancelledByName: string | null;
  finishedAt: string | null;
  error: string | null;
  backupPoint: { id: string; label: string | null; createdAt: string } | null;
}
interface Export {
  id: string;
  status: Point['status'];
  sizeBytes: number | null;
  rowCount: number | null;
  fileCount: number | null;
  missingFiles: number | null;
  error: string | null;
  requestedByName: string;
  createdAt: string;
  expiresAt: string | null;
  /** The Zip is there to fetch: made, and not yet deleted. */
  available: boolean;
}
interface Unit {
  id: string;
  name: string;
  type: string;
}
interface Preview {
  unit: Unit;
  locations: { id: string; name: string; products: number; value: string }[];
  inTransit: { id: string; number: string }[];
  willCancel: { transfers: number; counts: number; adjustments: number };
}
interface PlaceResult {
  unit: { name: string };
  adjustments: { location: string; number: string; lines: number }[];
  cancelled: { transfers: number; counts: number; adjustments: number };
}

const KIND: Record<Point['kind'], string> = {
  MANUAL: 'Made by hand',
  NIGHTLY: 'Nightly',
  BEFORE_RESET: 'Before a reset',
  BEFORE_RESTORE: 'Before a restore',
};
const POINT_STATUS: Record<Point['status'], [string, 'neutral' | 'info' | 'good' | 'bad']> = {
  PENDING: ['Waiting to be made', 'neutral'],
  RUNNING: ['Being made', 'info'],
  READY: ['Ready', 'good'],
  FAILED: ['Failed', 'bad'],
};
const OP_STATUS: Record<
  Operation['status'],
  [string, 'neutral' | 'info' | 'good' | 'bad' | 'warn']
> = {
  SCHEDULED: ['Waiting', 'warn'],
  CANCELLED: ['Cancelled', 'neutral'],
  RUNNING: ['Running', 'info'],
  DONE: ['Done', 'good'],
  FAILED: ['Failed, nothing changed', 'bad'],
};
const opName = (o: Pick<Operation, 'kind'>) =>
  o.kind === 'RESET_ALL' ? 'Reset of all data' : 'Restore';
const size = (b: number | null) =>
  b === null
    ? ''
    : b < 1024 * 1024
      ? `${Math.max(1, Math.round(b / 1024))} KB`
      : `${(b / 1048576).toFixed(1)} MB`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** How long until a time, in plain words: "in 23 hours", "in 40 minutes". */
function until(at: string): string {
  const mins = Math.round((new Date(at).getTime() - Date.now()) / 60000);
  if (mins <= 1) return 'any minute now';
  if (mins < 90) return `in ${mins} minutes`;
  return `in ${Math.round(mins / 60)} hours`;
}

/** The reset or restore that is waiting, with Cancel. Shown at the top so nobody misses it. */
function Waiting({ op }: { op: Operation }) {
  const [open, setOpen] = useState(false);
  const cancel = useAction(() => ({ path: `/system/operations/${op.id}/cancel`, body: {} }), {
    invalidate: ['/system'],
    onSuccess: () => setOpen(false),
  });
  return (
    <div role="alert" className="mb-4 rounded-lg border border-line bg-surface-2 p-4 text-sm">
      <p className="flex items-center gap-2 font-medium">
        <AlertTriangle className="size-4 text-bad-fg" aria-hidden />
        {op.kind === 'RESET_ALL'
          ? 'All data will be reset'
          : `Data will be restored to ${dateTime(op.backupPoint?.createdAt)}`}{' '}
        at {dateTime(op.runAt)} ({until(op.runAt)}).
      </p>
      <p className="mt-1 text-ink-2">
        Asked by {op.requestedByName}. Reason: {op.reason}
      </p>
      <Button className="mt-3" variant="outline" onClick={() => setOpen(true)}>
        Cancel it
      </Button>
      <ConfirmDialog
        open={open}
        title={`Cancel the ${opName(op).toLowerCase()}?`}
        body="Nothing will be changed. The Admins and Operations Managers are told it was cancelled."
        confirmLabel="Cancel it"
        busy={cancel.isPending}
        onConfirm={() => cancel.mutate()}
        onCancel={() => setOpen(false)}
      >
        <ErrorNote error={cancel.error} />
      </ConfirmDialog>
    </div>
  );
}

function RestorePoints({ waiting }: { waiting: boolean }) {
  const q = useGet<{ items: Point[] }>('/system/backups');
  const qc = useQueryClient();
  const [label, setLabel] = useState('');
  const [restoring, setRestoring] = useState<Point | null>(null);
  const [deleting, setDeleting] = useState<Point | null>(null);
  const [reason, setReason] = useState('');
  const make = useAction(
    () => ({ path: '/system/backups', body: label.trim() ? { label: label.trim() } : {} }),
    {
      invalidate: ['/system/backups'],
      onSuccess: () => setLabel(''),
      success: {
        title: 'Restore point on its way',
        body: 'It shows as Ready in this list in about a minute, and is kept until you delete it.',
      },
    },
  );
  const restore = useAction(
    () => ({
      path: '/system/operations',
      body: { kind: 'RESTORE', backupId: restoring?.id, reason: reason.trim() },
    }),
    {
      invalidate: ['/system'],
      onSuccess: () => {
        setRestoring(null);
        setReason('');
      },
    },
  );
  const [delError, setDelError] = useState<unknown>(null);
  const [delBusy, setDelBusy] = useState(false);
  const remove = async () => {
    if (!deleting) return;
    setDelBusy(true);
    setDelError(null);
    try {
      await apiFetch(`/system/backups/${deleting.id}`, { method: 'DELETE' });
      setDeleting(null);
      await qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0]).startsWith('/system') });
    } catch (e) {
      setDelError(e);
    } finally {
      setDelBusy(false);
    }
  };

  // While one is being made, look again every few seconds so it turns Ready by itself.
  const busy = q.data?.items.some((p) => p.status === 'PENDING' || p.status === 'RUNNING');
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => void q.refetch(), 3000);
    return () => clearInterval(t);
  }, [busy, q]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Restore points</CardTitle>
        <CardDescription>
          A copy of all the data at one moment. One is made every night at 01:30, and before any
          reset or restore. Restoring one puts everything back as it was then.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Name (optional)" htmlFor="b-label" hint="For example: Before go-live">
            <Input
              id="b-label"
              value={label}
              maxLength={60}
              onChange={(e) => setLabel(e.target.value)}
            />
          </Field>
          <Button disabled={make.isPending} onClick={() => make.mutate()}>
            {make.isPending ? 'Asking…' : 'Make a restore point now'}
          </Button>
        </div>
        <ErrorNote error={make.error} />
        {q.isPending && <Loading />}
        <ErrorNote error={q.error} />
        {q.data && q.data.items.length === 0 && (
          <p className="text-sm text-ink-2">There are no restore points yet.</p>
        )}
        {q.data && q.data.items.length > 0 && (
          <Table>
            <thead>
              <tr>
                <Th>Date and time</Th>
                <Th>What</Th>
                <Th>Status</Th>
                <Th>Size</Th>
                <Th>
                  <span className="sr-only">Actions</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {q.data.items.map((p) => {
                const [word, tone] = POINT_STATUS[p.status];
                return (
                  <tr key={p.id}>
                    <Td className="whitespace-nowrap font-medium">{dateTime(p.createdAt)}</Td>
                    <Td>
                      {p.label ?? KIND[p.kind]}
                      <div className="text-xs text-ink-2">
                        {p.label ? `${KIND[p.kind]} · ` : ''}
                        {p.createdByName ? `by ${p.createdByName}` : 'by GDAS'}
                      </div>
                    </Td>
                    <Td>
                      <Badge tone={tone}>{word}</Badge>
                      {p.error && <div className="text-xs text-ink-2">{p.error}</div>}
                      {p.status === 'READY' && !p.restorable && (
                        <div className="text-xs text-ink-2">Made before a system update</div>
                      )}
                    </Td>
                    <Td className="whitespace-nowrap">
                      {size(p.sizeBytes)}
                      {p.rowCount !== null && (
                        <div className="text-xs text-ink-2">
                          {p.rowCount.toLocaleString('en-GB')} records
                        </div>
                      )}
                    </Td>
                    <Td className="whitespace-nowrap text-right">
                      {p.restorable && (
                        <Button
                          variant="outline"

                          disabled={waiting}
                          onClick={() => setRestoring(p)}
                        >
                          Restore…
                        </Button>
                      )}{' '}
                      {p.status !== 'RUNNING' && (
                        <Button variant="ghost" onClick={() => setDeleting(p)}>
                          Delete
                        </Button>
                      )}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
        {waiting && (
          <p className="text-xs text-ink-2">
            A reset or restore is already waiting, so another cannot be asked for.
          </p>
        )}
      </CardContent>
      <ConfirmDialog
        open={!!restoring}
        title={`Restore all data to ${dateTime(restoring?.createdAt)}?`}
        destructive
        body={
          <>
            Everything entered after that moment will be lost: sales, stock, payments, everything.
            It runs in 24 hours, so there is time to cancel. A restore point of the data as it is
            then is made first.
          </>
        }
        confirmLabel="Restore in 24 hours"
        busy={restore.isPending}
        onConfirm={() => restore.mutate()}
        onCancel={() => {
          setRestoring(null);
          setReason('');
        }}
      >
        <Field label="Why?" htmlFor="r-reason" hint="Everyone told about it will see this.">
          <Textarea id="r-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ErrorNote error={restore.error} />
      </ConfirmDialog>
      <ConfirmDialog
        open={!!deleting}
        title="Delete this restore point?"
        destructive
        body={`The copy of ${dateTime(deleting?.createdAt)} is removed for good. The data itself is not changed.`}
        confirmLabel="Delete it"
        busy={delBusy}
        onConfirm={() => void remove()}
        onCancel={() => {
          setDeleting(null);
          setDelError(null);
        }}
      >
        <ErrorNote error={delError} />
      </ConfirmDialog>
    </Card>
  );
}

function ResetPlace() {
  const units = useGet<{ items: Unit[] }>('/units');
  const places = (units.data?.items ?? []).filter((u) => u.type !== 'HEAD_OFFICE');
  const [unitId, setUnitId] = useState('');
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<PlaceResult | null>(null);
  const preview = useGet<Preview>(`/system/places/${unitId}/reset`, undefined, {
    enabled: !!unitId,
  });
  const reset = useAction<PlaceResult>(
    () => ({ path: `/system/places/${unitId}/reset`, body: { reason: reason.trim() } }),
    {
      invalidate: ['/system', '/stock', '/inventory'],
      onSuccess: (res) => {
        setDone(res);
        setConfirming(false);
        setReason('');
      },
    },
  );
  const p = preview.data;
  const stock = p?.locations.reduce((n, l) => n + l.products, 0) ?? 0;
  const cancels = p ? p.willCancel.transfers + p.willCancel.counts + p.willCancel.adjustments : 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Reset one store, farm or supply</CardTitle>
        <CardDescription>
          Brings every product there to zero and closes its open transfers, counts and adjustments.
          Its history (sales, movements, reports) is kept, and the stock written off is booked as a
          loss.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {done && (
          <div role="status" className="rounded-lg border border-line bg-surface-2 p-4 text-sm">
            <p className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="size-4 text-ok-fg" aria-hidden />
              {done.unit.name} now has no stock.
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-ink-2">
              {done.adjustments.map((a) => (
                <li key={a.number}>
                  {a.location}: adjustment {a.number}, {plural(a.lines, 'line')}.
                </li>
              ))}
              {done.adjustments.length === 0 && <li>There was no stock to write off.</li>}
              <li>
                Closed {plural(done.cancelled.transfers, 'transfer')},{' '}
                {plural(done.cancelled.counts, 'count')} and{' '}
                {plural(done.cancelled.adjustments, 'adjustment')}.
              </li>
            </ul>
          </div>
        )}
        <Field label="Place" htmlFor="p-unit">
          <Select
            id="p-unit"
            value={unitId}
            className="sm:max-w-xs"
            onChange={(e) => {
              setUnitId(e.target.value);
              setDone(null);
            }}
          >
            <option value="">Choose a place</option>
            {places.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </Field>
        {unitId && preview.isPending && <Loading />}
        <ErrorNote error={preview.error} />
        {p && (
          <div className="grid gap-2 text-sm">
            {p.locations.map((l) => (
              <p key={l.id}>
                <span className="font-medium">{l.name}:</span>{' '}
                {l.products === 0
                  ? 'no stock'
                  : `${plural(l.products, 'product')} in stock, worth ${naira(l.value)} at cost`}
              </p>
            ))}
            <p className="text-ink-2">
              {cancels === 0
                ? 'No open transfers, counts or adjustments.'
                : `Will close ${plural(p.willCancel.transfers, 'transfer')}, ${plural(p.willCancel.counts, 'count')} and ${plural(p.willCancel.adjustments, 'adjustment')} not yet done.`}{' '}
              Purchase orders, supply orders, requisitions, invoices and crop cycles are not
              changed.
            </p>
            {p.inTransit.length > 0 && (
              <p role="alert" className="flex items-start gap-2 font-medium">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-bad-fg" aria-hidden />
                <span>
                  Stock is on its way to or from here (
                  {p.inTransit.map((t, i) => (
                    <span key={t.id}>
                      {i > 0 && ', '}
                      <Link to={`/inventory/transfers/${t.id}`}>{t.number}</Link>
                    </span>
                  ))}
                  ). Receive it first.
                </span>
              </p>
            )}
            <Field
              label="Why?"
              htmlFor="p-reason"
              hint="Kept with the adjustments and in the audit log."
            >
              <Textarea id="p-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <div>
              <Button
                variant="destructive"
                disabled={
                  p.inTransit.length > 0 ||
                  reason.trim().length < 5 ||
                  (stock === 0 && cancels === 0)
                }
                onClick={() => setConfirming(true)}
              >
                Reset {p.unit.name}
              </Button>
            </div>
          </div>
        )}
      </CardContent>
      <ConfirmDialog
        open={confirming}
        title={`Reset ${p?.unit.name ?? ''}?`}
        destructive
        body={`Every product there goes to zero now, and the stock is booked as a loss. This happens at once and cannot be undone except by restoring a restore point.`}
        confirmLabel="Reset now"
        busy={reset.isPending}
        onConfirm={() => reset.mutate()}
        onCancel={() => setConfirming(false)}
      >
        <ErrorNote error={reset.error} />
      </ConfirmDialog>
    </Card>
  );
}

function ResetAll({ waiting }: { waiting: boolean }) {
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);
  const schedule = useAction(
    () => ({ path: '/system/operations', body: { kind: 'RESET_ALL', reason: reason.trim() } }),
    {
      invalidate: ['/system'],
      onSuccess: () => {
        setConfirming(false);
        setReason('');
      },
    },
  );
  return (
    <Card className="border-bad-fg/40">
      <CardHeader>
        <CardTitle className="text-base">Reset all data</CardTitle>
        <CardDescription>
          Start again from nothing. It waits 24 hours before it runs, so any Admin can cancel it,
          and every Admin and Operations Manager is told by email and in GDAS.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 text-sm">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <p className="font-medium">Deleted</p>
            <p className="text-ink-2">
              Every sale, stock movement and balance, transfer, count, purchase order, vendor
              invoice, supply order, farm record, expense, payroll run, approval, message and the
              audit log.
            </p>
          </div>
          <div>
            <p className="font-medium">Kept</p>
            <p className="text-ink-2">
              Users, stores, farms and other places, products and prices, customers, vendors,
              employees and their pay, the advisory knowledge base, settings and templates. Document
              numbers start again from 1.
            </p>
          </div>
        </div>
        <p className="text-ink-2">A restore point is made just before, so it can be undone.</p>
        <Field label="Why?" htmlFor="a-reason" hint="Everyone told about it will see this.">
          <Textarea id="a-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <div>
          <Button
            variant="destructive"
            disabled={waiting || reason.trim().length < 5}
            onClick={() => setConfirming(true)}
          >
            Reset all data in 24 hours
          </Button>
          {waiting && (
            <p className="mt-1 text-xs text-ink-2">A reset or restore is already waiting.</p>
          )}
        </div>
      </CardContent>
      <ConfirmDialog
        open={confirming}
        title="Reset all data?"
        destructive
        body="In 24 hours every transaction and the audit log will be deleted. Users and setup stay. Any Admin can cancel it until then."
        confirmLabel="Yes, reset in 24 hours"
        busy={schedule.isPending}
        onConfirm={() => schedule.mutate()}
        onCancel={() => setConfirming(false)}
      >
        <ErrorNote error={schedule.error} />
      </ConfirmDialog>
    </Card>
  );
}

function OperationsHistory({ items }: { items: Operation[] }) {
  if (items.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Resets and restores</CardTitle>
        <CardDescription>Kept for good, even after a reset or restore.</CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <thead>
            <tr>
              <Th>What</Th>
              <Th>Asked by</Th>
              <Th>Runs or ran</Th>
              <Th>Status</Th>
            </tr>
          </thead>
          <tbody>
            {items.map((o) => {
              const [word, tone] = OP_STATUS[o.status];
              return (
                <tr key={o.id}>
                  <Td>
                    {opName(o)}
                    {o.backupPoint && (
                      <div className="text-xs text-ink-2">
                        to {dateTime(o.backupPoint.createdAt)}
                      </div>
                    )}
                    <div className="text-xs text-ink-2">{o.reason}</div>
                  </Td>
                  <Td>{o.requestedByName}</Td>
                  <Td className="whitespace-nowrap">{dateTime(o.finishedAt ?? o.runAt)}</Td>
                  <Td>
                    <Badge tone={tone}>{word}</Badge>
                    {o.cancelledByName && (
                      <div className="text-xs text-ink-2">by {o.cancelledByName}</div>
                    )}
                    {o.error && <div className="text-xs text-ink-2">{o.error}</div>}
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </CardContent>
    </Card>
  );
}

/** One Zip of every record and file (D46). Made by the worker, told to the other Admins, deleted after a day. */
function DownloadEverything() {
  const q = useGet<{ items: Export[] }>('/system/exports');
  const [asking, setAsking] = useState(false);
  const last = q.data?.items[0];
  const busy = last?.status === 'PENDING' || last?.status === 'RUNNING';
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => void q.refetch(), 3000);
    return () => clearInterval(t);
  }, [busy, q]);
  const make = useAction(() => ({ path: '/system/exports', body: {} }), {
    invalidate: ['/system/exports'],
    onSuccess: () => setAsking(false),
  });
  const fetchIt = useAction<{ url: string }>(
    () => ({ path: `/system/exports/${last?.id}/download`, body: {} }),
    {
      onSuccess: (r) => {
        // The link answers as a download, so the page stays where it is.
        if ('url' in r) window.location.assign(r.url);
      },
    },
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Download everything</CardTitle>
        <CardDescription>
          One Zip folder with every record as Excel workbooks, every photo and document, and an
          encrypted copy that can put the system back on a new server.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {q.isPending && <Loading />}
        <ErrorNote error={q.error} />
        {busy && (
          <p role="status" className="text-sm">
            <Badge tone="info">Being made</Badge> This takes a minute or more, longer with many
            photos. You can leave this page and come back.
          </p>
        )}
        {last?.status === 'FAILED' && (
          <p role="alert" className="text-sm">
            <Badge tone="bad">Failed</Badge> The last Zip could not be made: {last.error}
          </p>
        )}
        {last?.available && (
          <div className="text-sm">
            <p>
              <Badge tone="good">Ready</Badge> Made {dateTime(last.createdAt)} for{' '}
              {last.requestedByName}: {(last.rowCount ?? 0).toLocaleString('en-GB')} records,{' '}
              {plural(last.fileCount ?? 0, 'file')}, {size(last.sizeBytes)}.
            </p>
            <p className="mt-1 text-xs text-ink-2">
              It is deleted from the system {dateTime(last.expiresAt)}.
              {last.missingFiles
                ? ` ${plural(last.missingFiles, 'file')} could not be found; READ ME.txt lists them.`
                : ''}
            </p>
          </div>
        )}
        <ErrorNote error={fetchIt.error} />
        <div className="flex flex-wrap gap-2">
          {last?.available && (
            <Button disabled={fetchIt.isPending} onClick={() => fetchIt.mutate()}>
              {fetchIt.isPending ? 'Opening…' : 'Download the Zip'}
            </Button>
          )}
          {q.data && !busy && (
            <Button
              variant={last?.available ? 'outline' : 'default'}
              onClick={() => setAsking(true)}
            >
              {last?.available ? 'Make a new one' : 'Make the Zip'}
            </Button>
          )}
        </div>
      </CardContent>
      <ConfirmDialog
        open={asking}
        title="Make a Zip of everything?"
        body="Anyone who opens it can read your customers, prices, costs, salaries and staff details, so keep it somewhere safe. The other Admins are told, and the Zip is deleted from the system after 24 hours."
        confirmLabel="Make the Zip"
        busy={make.isPending}
        onConfirm={() => make.mutate()}
        onCancel={() => setAsking(false)}
      >
        <ErrorNote error={make.error} />
      </ConfirmDialog>
    </Card>
  );
}

/** Backups and reset (GDAS, 4 Dec 2026). Admin only. */
export function BackupsPage() {
  const ops = useGet<{ items: Operation[] }>('/system/operations');
  const waiting = ops.data?.items.find((o) => o.status === 'SCHEDULED' || o.status === 'RUNNING');
  return (
    <section className="mx-auto grid max-w-4xl gap-4">
      <PageHeader
        title="Backups and reset"
        description="Download all the data, restore points, and starting a place or everything again."
        back={{ to: '/settings/overview', label: 'Settings' }}
      />
      {waiting?.status === 'SCHEDULED' && <Waiting op={waiting} />}
      {waiting?.status === 'RUNNING' && (
        <p role="status" className="rounded-lg border border-line bg-surface-2 p-4 text-sm">
          The {opName(waiting).toLowerCase()} is running now.
        </p>
      )}
      <ErrorNote error={ops.error} />
      <DownloadEverything />
      <RestorePoints waiting={!!waiting} />
      <ResetPlace />
      <ResetAll waiting={!!waiting} />
      <OperationsHistory items={ops.data?.items ?? []} />
    </section>
  );
}
