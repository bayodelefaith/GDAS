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

const linkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    'flex min-h-11 items-center gap-3 rounded-md px-3 text-sm font-medium transition-colors',
    isActive
      ? 'bg-accent text-accent-foreground'
      : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
  );

const tabClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    'flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-xs font-medium',
    isActive ? 'text-primary' : 'text-muted-foreground',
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
        className="flex min-h-10 items-center gap-2 rounded-md px-2 text-sm hover:bg-accent"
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
        className="ml-auto rounded-full bg-primary px-2 py-0.5 text-xs text-primary-foreground"
        aria-label={`${pending.data.count} waiting`}
      >
        {pending.data.count}
      </span>
    ) : null;

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[16rem_1fr]">
      <aside className="hidden border-r bg-card lg:flex lg:flex-col">
        <div className="flex h-16 items-center gap-2 px-5 font-semibold">
          <Sprout className="size-6 text-primary" aria-hidden />
          GDAS Operations
        </div>
        <nav
          className="flex flex-1 flex-col gap-1 overflow-y-auto p-3"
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

      <div className="flex min-h-dvh flex-col">
        <header className="sticky top-0 z-10 flex h-14 items-center justify-between border-b bg-background/95 px-4 backdrop-blur lg:h-16 lg:px-8">
          <div className="flex items-center gap-2 font-semibold lg:hidden">
            <Sprout className="size-5 text-primary" aria-hidden />
            GDAS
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
          className="fixed inset-x-0 bottom-0 z-10 flex border-t bg-card pb-[env(safe-area-inset-bottom)] lg:hidden"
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
