import {
  ArrowLeftRight,
  Bell,
  DatabaseBackup,
  Briefcase,
  ClipboardList,
  FileSpreadsheet,
  Hash,
  History,
  LayoutGrid,
  type LucideIcon,
  MapPin,
  MessageSquare,
  RefreshCw,
  Shapes,
  ShieldCheck,
  Smartphone,
  Star,
  UserRound,
  Users,
} from 'lucide-react';
import { NavLink, Outlet } from 'react-router';
import { SECTIONS } from './SettingsPages';

/** An icon for each settings area (templates/settings.html side menu). */
const ICON: Record<string, LucideIcon> = {
  '/settings/users': Users,
  '/settings/delegations': ArrowLeftRight,
  '/settings/system': Briefcase,
  '/settings/locations': MapPin,
  '/settings/sequences': Hash,
  '/settings/categories': Shapes,
  '/settings/favourites': Star,
  '/settings/templates': MessageSquare,
  '/settings/audit': History,
  '/settings/imports': FileSpreadsheet,
  '/settings/sms': Smartphone,
  '/settings/messages': Bell,
  '/settings/jobs': RefreshCw,
  '/settings/backups': DatabaseBackup,
};

/**
 * Settings (templates/settings.html): a menu of settings areas on the left, the open area on the right. Your own account
 * comes first. On phones the menu becomes a row of links that scrolls sideways above the page.
 */
export function SettingsLayout() {
  const item = 'menu-item whitespace-nowrap lg:whitespace-normal';
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[250px_minmax(0,1fr)]">
      <nav
        aria-label="Settings sections"
        className="leaf-card -mx-3 flex gap-1 overflow-x-auto rounded-none p-2 [scrollbar-width:none] sm:mx-0 sm:rounded-[18px] lg:sticky lg:top-[76px] lg:flex-col lg:overflow-visible"
      >
        <NavLink to="/settings/account" className={item}>
          <UserRound className="size-4 shrink-0" aria-hidden />
          Account and security
        </NavLink>
        <NavLink to="/settings/overview" className={item}>
          <LayoutGrid className="size-4 shrink-0" aria-hidden />
          Overview
        </NavLink>
        {SECTIONS.map((s) => {
          const Icon = ICON[s.to] ?? (s.to.includes('sequence') ? ClipboardList : ShieldCheck);
          return (
            <NavLink key={s.to} to={s.to} className={item}>
              <Icon className="size-4 shrink-0" aria-hidden />
              {s.title}
            </NavLink>
          );
        })}
      </nav>
      <div className="min-w-0">
        <Outlet />
      </div>
    </div>
  );
}
