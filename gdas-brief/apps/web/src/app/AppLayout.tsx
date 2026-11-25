import { useMutation } from '@tanstack/react-query';
import { LogOut, Menu, Monitor, Moon, Sprout, Sun, UserCircle } from 'lucide-react';
import { Link, NavLink, Outlet } from 'react-router';
import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { type ThemePreference, useTheme } from '@/lib/theme';
import { NotificationBell } from '@/features/notifications/NotificationPages';
import { usePendingApprovals } from './guards';
import { navFor, primaryTabsFor } from './navigation';

const THEME_CYCLE: ThemePreference[] = ['system', 'light', 'dark'];
const THEME_LABEL: Record<ThemePreference, string> = {
  system: 'Theme: match device',
  light: 'Theme: light',
  dark: 'Theme: dark',
};

function ThemeToggle() {
  const { preference, setPreference } = useTheme();
  const next = THEME_CYCLE[(THEME_CYCLE.indexOf(preference) + 1) % THEME_CYCLE.length] ?? 'system';
  const Icon = preference === 'dark' ? Moon : preference === 'light' ? Sun : Monitor;
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={() => setPreference(next)}
      aria-label={`${THEME_LABEL[preference]}. Switch to ${next}.`}
      title={THEME_LABEL[preference]}
    >
      <Icon />
    </Button>
  );
}

/** The current item is yellow with a 3px border and hard shadow; `aria-current="page"` comes from NavLink. */
const linkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    'nb-press flex min-h-11 items-center gap-3 border-[3px] px-3 text-sm',
    isActive
      ? 'border-ink bg-cta font-extrabold text-cta-foreground shadow-[3px_3px_0_0_var(--nb-ink)]'
      : 'border-transparent font-semibold text-foreground hover:bg-accent hover:text-accent-foreground',
  );

const tabClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    'flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-xs font-bold',
    isActive ? 'bg-cta text-cta-foreground' : 'text-foreground',
  );

function UserMenu() {
  const { me, reset } = useAuth();
  const logout = useMutation({
    mutationFn: () => apiFetch('/auth/logout', { method: 'POST' }),
    onSuccess: () => void reset(),
  });
  if (!me) return null;
  return (
    <div className="flex items-center gap-1">
      <Link
        to="/profile"
        className="flex min-h-11 items-center gap-2 px-2 text-sm font-semibold hover:bg-accent hover:text-accent-foreground"
        aria-label="Your profile"
      >
        <UserCircle className="size-5" aria-hidden />
        <span className="hidden sm:inline">{me.name}</span>
      </Link>
      <Button
        variant="ghost"
        size="icon"
        onClick={() => logout.mutate()}
        disabled={logout.isPending}
        aria-label="Sign out"
        title="Sign out"
      >
        <LogOut />
      </Button>
    </div>
  );
}

/** Left sidebar from 1024 px; header plus bottom tab bar (4 tabs + More) on phones and tablets. Links depend on the role. */
export function AppLayout() {
  const { me, can } = useAuth();
  const items = navFor(me?.role);
  const tabs = primaryTabsFor(me?.role);
  const pending = usePendingApprovals(can('approve', 'Approval'));
  const badge = (to: string) =>
    to === '/approvals' && pending.data?.count ? (
      <span
        className="nb-chip ml-auto bg-primary text-primary-foreground"
        aria-label={`${pending.data.count} waiting`}
      >
        {pending.data.count}
      </span>
    ) : null;

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[220px_1fr]">
      <aside className="hidden border-r-[3px] border-ink bg-card text-card-foreground lg:flex lg:flex-col">
        <div className="flex items-center gap-2.5 px-4 pb-4 pt-5">
          <span
            aria-hidden="true"
            className="nb-heading grid size-10 shrink-0 place-items-center border-[3px] border-ink bg-primary text-[13px] text-primary-foreground shadow-[3px_3px_0_0_var(--nb-ink)]"
          >
            GD
          </span>
          <span className="nb-heading text-sm">GDAS Ops</span>
        </div>
        <nav
          className="flex flex-1 flex-col gap-1.5 overflow-y-auto px-3.5 pb-4"
          aria-label="Main navigation"
        >
          {items.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} end={to === '/'} className={linkClass}>
              <Icon className="size-5" aria-hidden />
              {label}
              {badge(to)}
            </NavLink>
          ))}
        </nav>
      </aside>

      <div className="flex min-h-dvh min-w-0 flex-col">
        <header className="sticky top-0 z-10 flex h-14 items-center justify-between border-b-[3px] border-ink bg-background px-4 lg:h-16 lg:px-8">
          <div className="flex items-center gap-2 font-semibold lg:hidden">
            <Sprout className="size-5 text-primary" aria-hidden />
            <span className="nb-heading text-sm">GDAS</span>
          </div>
          <div className="hidden text-sm text-muted-foreground lg:block">
            Green Development and Agro-Allied Services
          </div>
          <div className="flex items-center gap-1">
            <NotificationBell />
            <UserMenu />
            <ThemeToggle />
          </div>
        </header>

        <main className="flex-1 px-4 py-6 pb-24 lg:px-8 lg:pb-8">
          <Outlet />
        </main>

        <nav
          className="fixed inset-x-0 bottom-0 z-10 flex border-t-[3px] border-ink bg-card pb-[env(safe-area-inset-bottom)] lg:hidden"
          aria-label="Quick navigation"
        >
          {tabs.map(({ to, label, icon: Icon }) => (
            <NavLink key={to} to={to} end={to === '/'} className={tabClass}>
              <Icon className="size-5" aria-hidden />
              {label}
            </NavLink>
          ))}
          <NavLink to="/more" className={tabClass}>
            <Menu className="size-5" aria-hidden />
            More
          </NavLink>
        </nav>
      </div>
    </div>
  );
}
