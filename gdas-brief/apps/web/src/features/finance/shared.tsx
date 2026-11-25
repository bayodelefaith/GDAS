import { NavLink, Outlet } from 'react-router';
import { businessDate } from '@gdas/shared';
import { Field } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';

export const currentMonth = (): string => businessDate().slice(0, 7);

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
  { to: '/finance', label: 'Revenue', end: true },
  { to: '/finance/pnl', label: 'Profit and loss' },
  { to: '/finance/cash', label: 'Cash position', admin: true },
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
      <nav
        aria-label="Finance sections"
        className="-mx-1 mb-5 flex gap-1 overflow-x-auto border-b px-1"
      >
        {TABS.filter((t) => !t.admin || admin).map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            end={t.end}
            className={({ isActive }) =>
              cn(
                'flex min-h-11 items-center whitespace-nowrap border-b-[3px] px-3 text-sm font-bold',
                isActive
                  ? 'border-primary text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )
            }
          >
            {t.label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}
