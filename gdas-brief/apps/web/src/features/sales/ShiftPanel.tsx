import { dec } from '@gdas/shared';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, Textarea } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ErrorNote } from '@/components/common/common';
import { naira, dateTime } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';
import type { Shift } from './types';

/** The signed-in user's open shift at one store, if any. */
export function useCurrentShift(locationId: string) {
  const q = useGet<{ items: Shift[] }>(
    '/shifts/current',
    { locationId },
    { enabled: Boolean(locationId) },
  );
  return { ...q, shift: q.data?.items[0] };
}

const MONEY = /^\d{1,16}(\.\d{1,2})?$/;

/** No selling without an open shift: the till float is counted in first (docs/07 §3.1). */
export function OpenShiftForm({
  locationId,
  onOpened,
}: {
  locationId: string;
  onOpened?: () => void;
}) {
  const [float, setFloat] = useState('');
  const open = useAction<Shift, void>(
    () => ({ path: '/shifts/open', body: { locationId, openingFloat: float } }),
    { invalidate: ['/shifts'], onSuccess: () => onOpened?.() },
  );
  const valid = MONEY.test(float);
  return (
    <form
      className="mx-auto grid max-w-sm gap-4 rounded-lg border bg-card p-6"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) open.mutate();
      }}
    >
      <h2 className="text-lg font-semibold">Open your till</h2>
      <p className="text-sm text-muted-foreground">
        Count the cash in the drawer and enter it. You can start selling once the shift is open.
      </p>
      <Field
        label="Opening cash float (₦)"
        htmlFor="opening-float"
        error={float && !valid ? 'Use a naira amount such as 5000 or 5000.50' : undefined}
      >
        <Input
          id="opening-float"
          inputMode="decimal"
          value={float}
          onChange={(e) => setFloat(e.target.value)}
        />
      </Field>
      <ErrorNote error={open.error} />
      <Button type="submit" size="lg" disabled={!valid || open.isPending}>
        {open.isPending ? 'Opening…' : 'Open shift'}
      </Button>
    </form>
  );
}

/** Count the drawer and close. Shows what was expected so the cashier is not guessing. */
export function CloseShiftPanel({ shift, onClosed }: { shift: Shift; onClosed?: () => void }) {
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const close = useAction<{ status: string; approvalRequestId: string | null }, void>(
    () => ({
      path: `/shifts/${shift.id}/close`,
      body: { countedCash: counted, ...(note.trim() ? { note: note.trim() } : {}) },
    }),
    { invalidate: ['/shifts', '/sales', '/dashboards'], onSuccess: () => onClosed?.() },
  );
  const valid = MONEY.test(counted);
  // Short or over, worked out exactly, so the cashier knows before closing what will be recorded (docs/13 #12).
  const diff = valid ? dec(counted).minus(shift.expectedCashNow) : null;
  return (
    <form
      className="grid max-w-md gap-4 rounded-lg border bg-card p-6"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) close.mutate();
      }}
    >
      <h2 className="text-lg font-semibold">Close shift</h2>
      <p className="text-sm text-muted-foreground">
        Opened {dateTime(shift.openedAt)} with {naira(shift.openingFloat)}. The drawer should hold{' '}
        <strong>{naira(shift.expectedCashNow)}</strong>.
      </p>
      <Field label="Cash counted (₦)" htmlFor="counted-cash">
        <Input
          id="counted-cash"
          inputMode="decimal"
          value={counted}
          onChange={(e) => setCounted(e.target.value)}
        />
      </Field>
      {diff && !diff.isZero() && (
        <p role="status" className="rounded-[10px] bg-warn-bg px-3 py-2 text-sm text-warn-fg">
          <span aria-hidden="true">▲ </span>
          {diff.lt(0)
            ? `${naira(diff.abs().toFixed(2))} short. A shortage is recorded as an expense for this store once the shift is closed.`
            : `${naira(diff.toFixed(2))} over what was expected.`}
        </p>
      )}
      <Field label="Note (needed if the count is off)" htmlFor="close-note">
        <Textarea id="close-note" value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <ErrorNote error={close.error} />
      {close.data?.approvalRequestId && (
        <p role="status" className="text-sm">
          The count differs from what was expected. A manager must approve it before the shift
          closes.
        </p>
      )}
      <Button type="submit" disabled={!valid || close.isPending}>
        {close.isPending ? 'Closing…' : 'Close shift'}
      </Button>
    </form>
  );
}
