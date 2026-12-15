import { ChevronLeft, Clock, MapPin } from 'lucide-react';
import { Link, Outlet, useLocation } from 'react-router';
import { businessDate, businessWeekday } from '@gdas/shared';
import { clock, date } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useCounterStore } from '@/features/counter/shared';
import { useCurrentShift } from '@/features/sales/ShiftPanel';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/**
 * The store screens (counter home and till) inside the app shell, so the side navigation is the same everywhere. A slim
 * strip above them says which store and till you are on: the store (or a picker for people with several), the till's
 * status, today's date, and Back to the counter home from the till.
 */
export function CounterLayout() {
  const { locationId, stores, choose } = useCounterStore();
  const onHome = useLocation().pathname === '/counter';
  const { shift } = useCurrentShift(locationId);
  const place = stores.find((s) => s.id === locationId);
  const today = businessDate();
  return (
    <div className="flex flex-col gap-4">
      <section
        aria-label="Store and till"
        className="leaf-card flex flex-wrap items-center gap-2 px-3 py-2"
      >
        {!onHome && (
          <Link
            to="/counter"
            className="inline-flex min-h-10 items-center gap-1 rounded-[9px] px-2 text-[13px] font-medium text-brand-text hover:bg-surface-2"
          >
            <ChevronLeft className="size-4" aria-hidden /> Back
          </Link>
        )}
        {onHome && stores.length > 1 ? (
          <label className="pill min-h-10">
            <MapPin className="size-[15px]" aria-hidden />
            <select
              aria-label="Store"
              className="min-h-9 cursor-pointer bg-transparent text-[13px] outline-none"
              value={locationId}
              onChange={(e) => choose(e.target.value)}
            >
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold">
            <MapPin className="size-4 text-ink-3" aria-hidden />
            {place?.name ?? 'Counter'}
          </span>
        )}
        <span className={cn('chip', shift ? 'ok' : 'yellow')}>
          {shift ? `Till open since ${clock(shift.openedAt)}` : 'No till open'}
        </span>
        <span className="ml-auto inline-flex items-center gap-1.5 text-[12.5px] text-ink-3">
          <Clock className="size-3.5" aria-hidden />
          {WEEKDAYS[businessWeekday(today) - 1]} {date(new Date())}
        </span>
      </section>
      <Outlet />
    </div>
  );
}
