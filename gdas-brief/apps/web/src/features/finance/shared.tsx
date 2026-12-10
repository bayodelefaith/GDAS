import { NavLink, Outlet } from 'react-router';
import { businessDate } from '@gdas/shared';
import { Field } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth';

export const currentMonth = (): string => businessDate().slice(0, 7);

/** The first and last day of a month (YYYY-MM), for the reports behind a month screen. */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

export const useIsAdmin = () => useAuth().me?.role === 'ADMIN';

/** A month picker. The browser's month control gives `2026-11`, which is what the API takes. */
export function MonthField({
  value,
  onChange,
  id = 'month',
  label = 'Month',
}: {
  value: string;
  onChange: (v: string) => void;
  id?: string;
  label?: string;
}) {
  return (
    <Field label={label} htmlFor={id} className="w-44">
      <Input
        id={id}
        type="month"
        value={value}
        onChange={(e) => e.target.value && onChange(e.target.value)}
      />
    </Field>
  );
}

const TABS: { to: string; label: string; end?: boolean; admin?: boolean }[] = [
  { to: '/finance', label: 'Overview', end: true },
  { to: '/finance/revenue', label: 'Revenue' },
  { to: '/finance/pnl', label: 'Profit and loss' },
  { to: '/finance/cash', label: 'Cash position', admin: true },
  // D30: the Admin only.
  { to: '/finance/flow', label: 'Money flow', admin: true },
  { to: '/finance/expenses', label: 'Expenses' },
  { to: '/finance/recurring', label: 'Recurring expenses' },
  { to: '/finance/months', label: 'Close a month', admin: true },
  { to: '/finance/summaries', label: 'Summaries', admin: true },
  { to: '/finance/piggery', label: 'Piggery' },
];

/** Section layout: a tab strip above whichever finance page is open. The Operations Manager does not see the Admin-only tabs. */
export function FinanceLayout() {
  const admin = useIsAdmin();
  return (
    <div>
      <nav aria-label="Finance sections" className="tabs mb-[18px]">
        {TABS.filter((t) => !t.admin || admin).map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end}>
            {t.label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}
