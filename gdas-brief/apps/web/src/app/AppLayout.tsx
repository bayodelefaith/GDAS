import { useMutation } from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  LogOut,
  MapPin,
  Menu,
  Search,
  Monitor,
  Moon,
  Sun,
  UserRound,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, ScrollRestoration, useLocation, useNavigate } from 'react-router';
import { useLocations } from '@/features/inventory/shared';
import { apiFetch } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { clock, label } from '@/lib/format';
import { cn, setPageTitle } from '@/lib/utils';
import { type ThemePreference, useTheme } from '@/lib/theme';
import { NotificationBell } from '@/features/notifications/NotificationPages';
import { usePendingApprovals } from './guards';
import { type NavItem, navFor, primaryTabsFor } from './navigation';
import { ClosedMonthPrompt } from '@/components/common/ClosedMonthPrompt';
import {
  GlobalProgress,
  OfflineBanner,
  SessionExpiredDialog,
  SuccessToaster,
} from '@/components/common/feedback';
import { useFieldMode } from '@/offline/FieldMode';
import { FieldStatusButton } from '@/offline/FieldUi';

const RAIL_KEY = 'gdas-rail';

function readRail(): boolean {
  try {
    return localStorage.getItem(RAIL_KEY) === 'open';
  } catch {
    return false;
  }
}

/** Initials for the avatar: first letters of the first two words of the name. */
export const initials = (name: string | undefined) =>
  (name ?? '?')
    .replace(/\([^)]*\)/g, ' ')
    .split(/\s+/)
    .filter((w) => /^\p{L}/u.test(w))
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');

/** The nav item the current page belongs to: the longest `to` that prefixes the path. */
function currentItem(items: NavItem[], path: string): NavItem | undefined {
  return items
    .filter((i) => (i.to === '/' ? path === '/' : path === i.to || path.startsWith(`${i.to}/`)))
    .sort((a, b) => b.to.length - a.to.length)[0];
}

/**
 * After moving to another page, put keyboard and screen-reader focus on the new page's heading (or the main area), so the
 * page is announced and Tab starts from the top of it. Focus is left alone when the page has already placed it (a field
 * with autofocus) or when the person is moving along a tab strip inside the page.
 */
function useFocusOnPageChange(pathname: string) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const main = document.getElementById('main');
    if (!main) return;
    const active = document.activeElement;
    if (active && active !== document.body && main.contains(active)) return;
    const target = main.querySelector<HTMLElement>('h1') ?? main;
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
  }, [pathname]);
}

/** Business time (Africa/Lagos), refreshed every 30 seconds. */
function WatClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  return (
    <span className="pill hidden sm:inline-flex" title="Business time (Africa/Lagos, WAT)">
      <Clock className="size-[15px]" aria-hidden />
      <span className="tnum">{clock(now)}</span> WAT
    </span>
  );
}

/** The search box in the top bar: products and customers, for people who may look them up (`/search`). */
function TopSearch() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [term, setTerm] = useState('');
  const { pathname } = useLocation();
  // The till and the counter home have their own product search; one search box per screen.
  if (pathname === '/sales' || pathname === '/counter') return null;
  if (!can('read', 'Product') && !can('read', 'Customer')) return null;
  return (
    <form
      role="search"
      className="pill hidden xl:inline-flex"
      onSubmit={(e) => {
        e.preventDefault();
        if (term.trim().length >= 2) void navigate(`/search?q=${encodeURIComponent(term.trim())}`);
      }}
    >
      <Search className="size-[15px]" aria-hidden />
      <input
        type="search"
        aria-label="Search products and customers"
        placeholder="Search products, customers…"
        value={term}
        onChange={(e) => setTerm(e.target.value)}
      />
    </form>
  );
}

/** Where this person works: their store or farm, or all locations for the managers. Shown, not switched. */
function LocationPill() {
  const { me } = useAuth();
  const { locations } = useLocations();
  if (!me) return null;
  const mine = me.locationIds.length ? locations.filter((l) => me.locationIds.includes(l.id)) : [];
  const text = !me.locationIds.length
    ? 'All locations'
    : mine.length === 1
      ? mine[0]!.name
      : `${me.locationIds.length} locations`;
  return (
    <span className="pill hidden md:inline-flex" title="Your locations">
      <MapPin className="size-[15px]" aria-hidden />
      {text}
    </span>
  );
}

const THEMES: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: 'system', label: 'Match device', icon: Monitor },
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
];

/** Avatar button with the account menu: who is signed in, profile, theme and sign out (template user menu). */
function UserMenu() {
  const { me, reset } = useAuth();
  const { preference, setPreference } = useTheme();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const field = useFieldMode();
  const logout = useMutation({
    mutationFn: () => apiFetch('/auth/logout', { method: 'POST' }),
    // Signing out takes this person's saved pages and field PIN off the phone; unsent entries stay (D37).
    onSuccess: async () => {
      await field.forget();
      await reset();
    },
  });
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  if (!me) return null;
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        className="grid size-11 place-items-center rounded-full"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account menu"
        onClick={() => setOpen((o) => !o)}
      >
        <span className="avatar shadow-[0_0_0_2px_rgba(255,255,255,.85)]">{initials(me.name)}</span>
      </button>
      {open && (
        <div className="menu-panel absolute right-0 top-[calc(100%+6px)] z-50" role="menu">
          <div className="flex items-center gap-2.5 p-2.5">
            <span className="avatar lg">{initials(me.name)}</span>
            <div className="min-w-0">
              <div className="truncate font-medium">{me.name}</div>
              <div className="text-xs text-ink-3">{label(me.role)}</div>
            </div>
          </div>
          <div className="menu-sep" />
          <Link
            to="/profile"
            role="menuitem"
            className="menu-item"
            aria-label="Your profile"
            onClick={() => setOpen(false)}
          >
            <UserRound className="size-4" aria-hidden />
            {me.twoFactorOn ? 'Profile, password and 2-step verification' : 'Profile and password'}
          </Link>
          <div className="menu-sep" />
          <div className="menu-label">Theme</div>
          {THEMES.map(({ value, label: text, icon: Icon }) => (
            <button
              key={value}
              type="button"
              role="menuitemradio"
              aria-checked={preference === value}
              className={cn('menu-item', preference === value && 'on')}
              onClick={() => setPreference(value)}
            >
              <Icon className="size-4" aria-hidden />
              {text}
            </button>
          ))}
          <div className="menu-sep" />
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={() => logout.mutate()}
            disabled={logout.isPending}
          >
            <LogOut className="size-4" aria-hidden />
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * The Leaf app shell (templates/assets/js/gdas.js `buildShell`): a deep-green top bar with the module name, business clock,
 * notifications and the account menu; an icon rail on the left from 1024 px that opens to show labels; and on phones and
 * tablets a bottom tab bar with four tabs plus More. Links depend on the role.
 */
export function AppLayout() {
  const { me, can, reset } = useAuth();
  const { pathname } = useLocation();
  const items = navFor(me?.role);
  const tabs = primaryTabsFor(me?.role);
  const pending = usePendingApprovals(can('approve', 'Approval'));
  const [railOpen, setRailOpen] = useState(readRail);
  const field = useFieldMode();
  const logout = useMutation({
    mutationFn: () => apiFetch('/auth/logout', { method: 'POST' }),
    // Signing out takes this person's saved pages and field PIN off the phone; unsent entries stay (D37).
    onSuccess: async () => {
      await field.forget();
      await reset();
    },
  });
  const toggleRail = () =>
    setRailOpen((o) => {
      try {
        localStorage.setItem(RAIL_KEY, o ? 'closed' : 'open');
      } catch {
        // Blocked storage: the choice lasts for this visit.
      }
      return !o;
    });
  // On a phone a section's tab row is wider than the screen: bring the current tab into view so you can see where you are.
  useEffect(() => {
    const reveal = () =>
      document.querySelectorAll<HTMLElement>('nav.tabs').forEach((nav) => {
        const on = nav.querySelector<HTMLElement>('[aria-current="page"]');
        if (!on || nav.scrollWidth <= nav.clientWidth) return;
        const n = nav.getBoundingClientRect();
        const t = on.getBoundingClientRect();
        nav.scrollLeft += t.left - n.left - (n.width - t.width) / 2;
      });
    // Once on the next frame, and again once a lazily loaded page has had time to draw its tabs.
    const frame = requestAnimationFrame(reveal);
    const later = setTimeout(reveal, 400);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(later);
    };
  }, [pathname]);
  const here = currentItem(items, pathname);
  // The section's name until the page sets its own (PageHeader runs after this and names the page itself).
  useLayoutEffect(() => {
    setPageTitle(here?.label === 'Dashboard' ? 'Operations overview' : here?.label);
  }, [pathname, here?.label]);
  useFocusOnPageChange(pathname);
  const count = pending.data?.count ?? 0;
  const badge = (to: string) =>
    to === '/approvals' && count > 0 ? (
      <span className="rail-badge" aria-label={`${count} waiting`}>
        {count}
      </span>
    ) : null;
  const main = items.filter((i) => i.to !== '/settings');
  const settings = items.find((i) => i.to === '/settings');

  // Tooltips for the icon rail: drawn above the page (the rail scrolls, so a CSS tooltip inside it would be clipped).
  // Shown on mouse hover and on keyboard focus while the rail shows icons only.
  const [tip, setTip] = useState<{ text: string; top: number } | null>(null);
  const tipFor = (text: string) => ({
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => showTip(text, e.currentTarget),
    onFocus: (e: React.FocusEvent<HTMLElement>) => showTip(text, e.currentTarget),
    onMouseLeave: () => setTip(null),
    onBlur: () => setTip(null),
  });
  const showTip = (text: string, el: HTMLElement) => {
    if (railOpen) return;
    const r = el.getBoundingClientRect();
    setTip({ text, top: r.top + r.height / 2 });
  };

  return (
    <div className="min-h-dvh">
      <a
        href="#main"
        className="skip-link"
        onClick={(e) => {
          e.preventDefault();
          const main = document.getElementById('main');
          main?.focus();
          main?.scrollIntoView();
        }}
      >
        Skip to main content
      </a>
      <header className="shell-topbar">
        <Link to="/" className="flex items-center gap-2.5 font-semibold" aria-label="GDAS home">
          <span className="shell-logo">
            <img src="/gdas-logo.png" alt="" width={26} height={26} />
          </span>
          <span className="hidden text-base lg:inline">GDAS</span>
        </Link>
        <span aria-hidden="true" className="hidden h-[18px] w-px bg-white/25 lg:inline-block" />
        <span className="min-w-0 truncate text-base font-semibold tracking-[-0.01em]">
          {here?.label === 'Dashboard' ? 'Operations overview' : (here?.label ?? 'GDAS')}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <TopSearch />
          <LocationPill />
          <WatClock />
          <FieldStatusButton />
          <NotificationBell className="pill relative w-11 justify-center px-0" />
          <UserMenu />
        </div>
      </header>

      <div
        className={cn(
          'lg:grid',
          railOpen
            ? 'lg:grid-cols-[var(--rail-open)_minmax(0,1fr)]'
            : 'lg:grid-cols-[var(--rail)_minmax(0,1fr)]',
        )}
      >
        <nav
          className={cn('shell-rail hidden lg:flex', railOpen && 'open')}
          aria-label="Main navigation"
        >
          <div className="rail-group rail-scroll">
            {main.map(({ to, label: text, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                end={to === '/'}
                aria-label={to === '/approvals' && count > 0 ? `${text}, ${count} waiting` : text}
                {...tipFor(to === '/approvals' && count > 0 ? `${text} · ${count} waiting` : text)}
              >
                <Icon className="size-[19px] shrink-0" aria-hidden />
                <span className="rail-label">{text}</span>
                {badge(to)}
              </NavLink>
            ))}
          </div>
          <div className="rail-group rail-bottom">
            {settings && (
              <NavLink to={settings.to} aria-label={settings.label} {...tipFor(settings.label)}>
                <settings.icon className="size-[19px] shrink-0" aria-hidden />
                <span className="rail-label">{settings.label}</span>
              </NavLink>
            )}
            <button
              type="button"
              onClick={() => logout.mutate()}
              disabled={logout.isPending}
              aria-label="Sign out"
              {...tipFor('Sign out')}
            >
              <LogOut className="size-[19px] shrink-0" aria-hidden />
              <span className="rail-label">Sign out</span>
            </button>
            <button
              type="button"
              onClick={toggleRail}
              aria-label={railOpen ? 'Collapse menu' : 'Expand menu'}
              aria-expanded={railOpen}
              {...tipFor('Show labels')}
            >
              {railOpen ? (
                <ChevronLeft className="size-[18px] shrink-0" aria-hidden />
              ) : (
                <ChevronRight className="size-[18px] shrink-0" aria-hidden />
              )}
              <span className="rail-label">Collapse</span>
            </button>
          </div>
        </nav>
        {tip && !railOpen && (
          <div role="tooltip" className="rail-tip hidden lg:block" style={{ top: tip.top }}>
            {tip.text}
          </div>
        )}

        <main
          id="main"
          tabIndex={-1}
          className="min-w-0 px-3 pb-28 pt-4 sm:px-4 lg:px-6 lg:pb-12 lg:pt-[22px]"
        >
          <Outlet />
        </main>
      </div>

      <ScrollRestoration />
      <ClosedMonthPrompt />
      <GlobalProgress />
      <OfflineBanner />
      <SuccessToaster />
      <SessionExpiredDialog />
      <nav className="shell-tabbar lg:hidden" aria-label="Quick navigation">
        {tabs.map(({ to, label: text, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end ?? to === '/'}>
            <Icon className="size-[19px]" aria-hidden />
            <span className="max-w-full truncate">{text}</span>
            {to === '/approvals' && count > 0 && (
              <span className="rail-badge" aria-hidden="true">
                {count}
              </span>
            )}
          </NavLink>
        ))}
        <NavLink to="/more">
          <Menu className="size-[19px]" aria-hidden />
          More
        </NavLink>
      </nav>
    </div>
  );
}
