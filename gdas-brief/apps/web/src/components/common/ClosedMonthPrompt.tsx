import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/form';
import { setClosedMonthPrompt } from '@/lib/api-client';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
/** "2026-11" reads as "November 2026". */
export const monthName = (month: string): string =>
  `${MONTHS[Number(month.slice(5, 7)) - 1] ?? month} ${month.slice(0, 4)}`;

const MIN = 5;

/**
 * When the Admin saves something dated in a closed month, the API refuses and names the month. This asks the Admin why,
 * and the request is sent again with the reason, which the server records in the audit log (docs/13 #13, docs/14 D10).
 * Everyone else simply sees the "is closed" message on the form. Mounted once in the app shell.
 */
export function ClosedMonthPrompt() {
  const [ask, setAsk] = useState<{
    month: string;
    resolve: (reason: string | null) => void;
  } | null>(null);
  const [reason, setReason] = useState('');
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const fieldId = useId();

  useEffect(() => {
    setClosedMonthPrompt(
      ({ month }) =>
        new Promise((resolve) => {
          setReason('');
          setAsk({ month, resolve });
        }),
    );
    return () => setClosedMonthPrompt(null);
  }, []);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (ask && !d.open) {
      if (typeof d.showModal === 'function') d.showModal();
      else d.setAttribute('open', '');
    }
    if (!ask && d.open) {
      if (typeof d.close === 'function') d.close();
      else d.removeAttribute('open');
    }
  }, [ask]);

  const finish = (value: string | null) => {
    ask?.resolve(value);
    setAsk(null);
  };
  const ready = reason.trim().length >= MIN;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        finish(null);
      }}
      className="m-auto mb-0 w-full max-w-none rounded-t-[22px] border-0 bg-surface p-0 text-ink shadow-[var(--shadow-lg)] backdrop:bg-[rgba(13,16,12,.38)] sm:mb-auto sm:w-[min(32rem,calc(100vw-2rem))] sm:rounded-[20px]"
    >
      {ask && (
        <form
          className="grid gap-4 p-[22px] pb-[calc(22px+env(safe-area-inset-bottom))]"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) finish(reason.trim());
          }}
        >
          <h2 id={titleId} className="text-lg font-semibold tracking-[-0.01em]">
            {monthName(ask.month)} is closed
          </h2>
          <p className="text-[13px] text-ink-2">
            Only the Admin can change it, with a reason. The month-end figures may already have been
            sent, so the reason is kept in the audit log.
          </p>
          <div className="grid gap-1.5">
            <label htmlFor={fieldId} className="text-[13px] font-medium">
              Why is this change needed?
            </label>
            <Textarea
              id={fieldId}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="For example: a receipt for this month arrived late"
              autoFocus
            />
            {!ready && <p className="text-[12px] text-ink-3">At least {MIN} characters.</p>}
          </div>
          <div className="flex flex-wrap justify-end gap-2 [&>*]:flex-auto sm:[&>*]:flex-none">
            <Button type="button" variant="outline" onClick={() => finish(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready}>
              Change it anyway
            </Button>
          </div>
        </form>
      )}
    </dialog>
  );
}
