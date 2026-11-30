import { NavLink, Outlet } from 'react-router';
import { SECTIONS } from './SettingsPages';

/**
 * Settings (templates/settings.html): a menu of settings areas on the left, the open area on the right. On phones the menu
 * becomes a row of links that scrolls sideways above the page.
 */
export function SettingsLayout() {
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[250px_minmax(0,1fr)]">
      <nav
        aria-label="Settings sections"
        className="nb-card -mx-3 flex gap-1 overflow-x-auto rounded-none p-2 [scrollbar-width:none] sm:mx-0 sm:rounded-[18px] lg:sticky lg:top-[76px] lg:flex-col lg:overflow-visible"
      >
        <NavLink to="/settings" end className="menu-item whitespace-nowrap lg:whitespace-normal">
          Overview
        </NavLink>
        {SECTIONS.map((s) => (
          <NavLink
            key={s.to}
            to={s.to}
            className="menu-item whitespace-nowrap lg:whitespace-normal"
          >
            {s.title}
          </NavLink>
        ))}
      </nav>
      <div className="min-w-0">
        <Outlet />
      </div>
    </div>
  );
}
