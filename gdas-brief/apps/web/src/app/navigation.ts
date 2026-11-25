import {
  BadgeCheck,
  Banknote,
  Boxes,
  FileBarChart,
  LayoutDashboard,
  LayoutGrid,
  Leaf,
  type LucideIcon,
  Package,
  Settings,
  ShoppingCart,
  Stethoscope,
  Tractor,
  Truck,
  Users,
  Wallet,
} from 'lucide-react';
import { Role } from '@gdas/shared';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Roles that see this link (docs/07 section 2). A role never sees a link to something it cannot open. */
  roles: readonly Role[];
}

const { ADMIN, OPS_MANAGER, STORE_ATTENDANT, SUPPLY_OFFICER, FARM_MANAGER } = Role;
const ALL = [ADMIN, OPS_MANAGER, STORE_ATTENDANT, SUPPLY_OFFICER, FARM_MANAGER] as const;
const STAFF_WITH_STOCK = [
  ADMIN,
  OPS_MANAGER,
  STORE_ATTENDANT,
  SUPPLY_OFFICER,
  FARM_MANAGER,
] as const;

export const NAV_ITEMS: readonly NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, roles: ALL },
  // The cashier's home on the counter tablet: big tiles for what they do all day.
  { to: '/counter', label: 'Counter', icon: LayoutGrid, roles: [STORE_ATTENDANT] },
  { to: '/approvals', label: 'Approvals', icon: BadgeCheck, roles: [ADMIN, OPS_MANAGER] },
  {
    to: '/sales',
    label: 'Sales',
    icon: ShoppingCart,
    roles: [ADMIN, OPS_MANAGER, STORE_ATTENDANT],
  },
  { to: '/inventory', label: 'Inventory', icon: Boxes, roles: STAFF_WITH_STOCK },
  { to: '/catalogue', label: 'Catalogue', icon: Package, roles: [ADMIN, OPS_MANAGER] },
  {
    to: '/advisory',
    label: 'Advisory',
    icon: Stethoscope,
    roles: [ADMIN, OPS_MANAGER, STORE_ATTENDANT],
  },
  { to: '/purchasing', label: 'Purchasing', icon: Truck, roles: [ADMIN, OPS_MANAGER] },
  { to: '/supply', label: 'Supply', icon: Leaf, roles: [ADMIN, OPS_MANAGER, SUPPLY_OFFICER] },
  { to: '/farms', label: 'Farms', icon: Tractor, roles: [ADMIN, OPS_MANAGER, FARM_MANAGER] },
  { to: '/finance', label: 'Finance', icon: Banknote, roles: [ADMIN, OPS_MANAGER] },
  { to: '/payroll', label: 'Payroll', icon: Wallet, roles: [ADMIN, OPS_MANAGER] },
  {
    to: '/customers',
    label: 'Customers',
    icon: Users,
    roles: [ADMIN, OPS_MANAGER, STORE_ATTENDANT, SUPPLY_OFFICER],
  },
  {
    to: '/reports',
    label: 'Reports',
    icon: FileBarChart,
    roles: [ADMIN, OPS_MANAGER, STORE_ATTENDANT, SUPPLY_OFFICER, FARM_MANAGER],
  },
  { to: '/settings', label: 'Settings', icon: Settings, roles: [ADMIN] },
];

export const navFor = (role: Role | undefined): NavItem[] =>
  role ? NAV_ITEMS.filter((i) => i.roles.includes(role)) : [];

/** At most four bottom tabs on phones; everything else lives under More. */
export const primaryTabsFor = (role: Role | undefined): NavItem[] => navFor(role).slice(0, 4);
