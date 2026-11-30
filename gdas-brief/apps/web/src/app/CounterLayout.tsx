import { useMutation } from '@tanstack/react-query';
import { ChevronLeft, Clock, Leaf, LogOut, MapPin } from 'lucide-react';
import { Link, Outlet, useLocation } from 'react-router';
import { businessDate, businessWeekday } from '@gdas/shared';
import { apiFetch } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { clock, date, label } from '@/lib/format';
import { cn } from '@/lib/utils';
import { NotificationBell } from '@/features/notifications/NotificationPages';
import { useCounterStore } from '@/features/counter/shared';
import { useCurrentShift } from '@/features/sales/ShiftPanel';
import { initials } from './AppLayout';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/**
 * The counter tablet layout: no rail, just the Leaf green top bar with the store, the till's status, the date, notifications
 * and who is signed in. Every control in it is at least 44px for a finger.
 */
export function CounterLayout() {
  const { me, reset } = useAuth();
  const { locationId, stores, choose } = useCounterStore();
  const onHome = useLocation().pathname === '/counter';
  const { shift } = useCurrentShift(locationId);
  const place = stores.find((s) => s.id === locationId);
  const logout = useMutation({
    mutationFn: () => apiFetch('/auth/logout', { method: 'POST' }),
    onSuccess: () => void reset(),
  });
  const today = businessDate();
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="shell-topbar h-auto min-h-[60px] flex-wrap gap-2 py-2">
        {!onHome ? (
          <Link to="/counter" className="pill min-h-11" aria-label="Back">
            <ChevronLeft className="size-4" aria-hidden /> Back
          </Link>
        ) : (
          <span className="shell-logo" aria-hidden="true">
            <Leaf className="size-4" />
          </span>
        )}
        <p className="text-base font-semibold tracking-[-0.01em]">
          GDAS · {place?.name ?? 'Counter'}
        </p>
        {onHome && stores.length > 1 && (
          <label className="pill min-h-11">
            <MapPin className="size-[15px]" aria-hidden />
            <select
              aria-label="Store"
              className="min-h-10 cursor-pointer bg-transparent text-[13px] text-white outline-none [&>option]:text-ink"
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
        )}
        <span
          className={cn(
            'chip min-h-7',
            shift ? 'bg-brand-bright text-white' : 'bg-yellow text-yellow-ink',
          )}
        >
          {shift ? `Till open since ${clock(shift.openedAt)}` : 'No till open'}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="pill hidden md:inline-flex">
            <Clock className="size-[15px]" aria-hidden />
            {WEEKDAYS[businessWeekday(today) - 1]} {date(new Date())}
          </span>
          <NotificationBell className="pill relative w-11 justify-center px-0" />
          <span className="hidden items-center gap-2 text-[13px] text-white/90 sm:flex">
            <span className="avatar sm">{initials(me?.name)}</span>
            {me?.name} · {me?.role === 'STORE_ATTENDANT' ? 'Cashier' : label(me?.role)}
          </span>
          <Link to="/" className="pill min-h-11">
            Back office
          </Link>
          <button
            type="button"
            className="pill min-h-11 w-11 justify-center px-0"
            onClick={() => logout.mutate()}
            disabled={logout.isPending}
            aria-label="Sign out"
            title="Sign out"
          >
            <LogOut className="size-4" aria-hidden />
          </button>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-[1400px] flex-1 flex-col gap-4 px-3 pb-10 pt-4 sm:px-4 lg:px-6 lg:pt-[22px]">
        <Outlet />
      </main>
    </div>
  );
}
