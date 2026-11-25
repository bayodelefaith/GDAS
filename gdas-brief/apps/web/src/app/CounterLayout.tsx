import { useMutation } from '@tanstack/react-query';
import { LogOut } from 'lucide-react';
import { ChevronLeft } from 'lucide-react';
import { Link, Outlet, useLocation } from 'react-router';
import { businessDate, businessWeekday } from '@gdas/shared';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/form';
import { apiFetch } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { clock, date, label } from '@/lib/format';
import { NotificationBell } from '@/features/notifications/NotificationPages';
import { useCounterStore } from '@/features/counter/shared';
import { useCurrentShift } from '@/features/sales/ShiftPanel';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/**
 * The counter tablet layout (ui-handoff.md, "Shared shell"): no sidebar, just a green header with the store, the till's status as
 * a yellow chip, the date, notifications and who is signed in. Everything in it is at least 56px high for a finger.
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
      <header className="flex flex-wrap items-center gap-3.5 border-b-[3px] border-ink bg-primary px-6 py-3 text-primary-foreground">
        {!onHome && (
          <Button variant="outline" size="lg" className="min-h-14" asChild>
            <Link to="/counter">
              <ChevronLeft aria-hidden /> Back
            </Link>
          </Button>
        )}
        <p className="nb-heading text-lg">GDAS · {place?.name ?? 'Counter'}</p>
        {onHome && stores.length > 1 && (
          <Select
            aria-label="Store"
            className="h-14 w-auto min-w-44 text-card-foreground"
            value={locationId}
            onChange={(e) => choose(e.target.value)}
          >
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        )}
        <span className="nb-chip bg-cta px-2.5 py-1 text-sm text-cta-foreground">
          {shift ? `Till open since ${clock(shift.openedAt)}` : 'No till open'}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-3 text-[15px] font-bold">
          <span>
            {WEEKDAYS[businessWeekday(today) - 1]} {date(new Date())}
          </span>
          <NotificationBell className="size-14 border-[3px] border-ink bg-card text-card-foreground shadow-[3px_3px_0_0_var(--nb-ink)] hover:bg-accent" />
          <span>
            {me?.name} · {me?.role === 'STORE_ATTENDANT' ? 'Cashier' : label(me?.role)}
          </span>
          <Button variant="outline" size="lg" className="min-h-14" asChild>
            <Link to="/">Back office</Link>
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="size-14"
            onClick={() => logout.mutate()}
            disabled={logout.isPending}
            aria-label="Sign out"
            title="Sign out"
          >
            <LogOut />
          </Button>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-6 px-7 pb-9 pt-7">
        <Outlet />
      </main>
    </div>
  );
}
