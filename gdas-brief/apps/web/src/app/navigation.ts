import {
  BadgeCheck,
  Banknote,
  Boxes,
  FileBarChart,
  Gauge,
  ClipboardList,
  Home,
  LayoutDashboard,
  Store,
  Leaf,
  ListChecks,
  type LucideIcon,
  Package,
  PiggyBank,
  Settings,
  ShoppingCart,
  Sprout,
  Stethoscope,
  Tractor,
  Truck,
  Users,
  Wallet,
  Wheat,
} from 'lucide-react';
import { Role } from '@gdas/shared';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Roles that see this link (docs/07 section 2). A role never sees a link to something it cannot open. */
  roles: readonly Role[];
}

const { ADMIN, OPS_MANAGER, SALES_MANAGER, STORE_ATTENDANT, SUPPLY_OFFICER, FARM_MANAGER } = Role;
const ALL = [
  ADMIN,
  OPS_MANAGER,
  SALES_MANAGER,
  STORE_ATTENDANT,
  SUPPLY_OFFICER,
  FARM_MANAGER,
] as const;
const STAFF_WITH_STOCK = [
  ADMIN,
  OPS_MANAGER,
  SALES_MANAGER,
  STORE_ATTENDANT,
  SUPPLY_OFFICER,
  FARM_MANAGER,
] as const;

export const NAV_ITEMS: readonly NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, roles: ALL },
  // D43: staff scorecards, a dashboard of their own next to the business one. Everyone has a scorecard or a team to rate.
  { to: '/scorecards', label: 'KPI dashboard', icon: Gauge, roles: ALL },
  // The cashier's home on the counter tablet: big tiles for what they do all day.
  { to: '/counter', label: 'Counter', icon: Store, roles: [STORE_ATTENDANT] },
  {
    to: '/approvals',
    label: 'Approvals',
    icon: BadgeCheck,
    roles: [ADMIN, OPS_MANAGER, SALES_MANAGER],
  },
  {
    to: '/sales',
    label: 'Sales',
    icon: ShoppingCart,
    roles: [ADMIN, OPS_MANAGER, SALES_MANAGER, STORE_ATTENDANT],
  },
  { to: '/inventory', label: 'Inventory', icon: Boxes, roles: STAFF_WITH_STOCK },
  {
    to: '/catalogue',
    label: 'Catalogue',
    icon: Package,
    roles: [ADMIN, OPS_MANAGER, SALES_MANAGER],
  },
  {
    to: '/advisory',
    label: 'Advisory',
    icon: Stethoscope,
    roles: [ADMIN, OPS_MANAGER, SALES_MANAGER, STORE_ATTENDANT],
  },
  {
    to: '/purchasing',
    label: 'Purchasing',
    icon: Truck,
    roles: [ADMIN, OPS_MANAGER, SALES_MANAGER],
  },
  { to: '/supply', label: 'Supply', icon: Leaf, roles: [ADMIN, OPS_MANAGER, SUPPLY_OFFICER] },
  { to: '/farms', label: 'Farms', icon: Tractor, roles: [ADMIN, OPS_MANAGER, FARM_MANAGER] },
  { to: '/finance', label: 'Finance', icon: Banknote, roles: [ADMIN, OPS_MANAGER] },
  // One home for the piggery (docs/14 B4): sales and the month here, with a link to the feed and drugs issued.
  { to: '/finance/piggery', label: 'Piggery', icon: PiggyBank, roles: [ADMIN, OPS_MANAGER] },
  { to: '/payroll', label: 'Payroll', icon: Wallet, roles: [ADMIN, OPS_MANAGER] },
  {
    to: '/customers',
    label: 'Customers',
    icon: Users,
    roles: [ADMIN, OPS_MANAGER, SALES_MANAGER, STORE_ATTENDANT, SUPPLY_OFFICER],
  },
  {
    to: '/reports',
    label: 'Reports',
    icon: FileBarChart,
    roles: ALL,
  },
  { to: '/settings', label: 'Settings', icon: Settings, roles: [ADMIN] },
];

export const navFor = (role: Role | undefined): NavItem[] =>
  role ? NAV_ITEMS.filter((i) => i.roles.includes(role)) : [];

export interface TabItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Active only on this exact address, not on the pages under it. */
  end?: boolean;
}

/**
 * The bottom tabs on phones and tablets, per role (docs/07 section 2); everything else lives under More.
 * The farm manager's "Treatments" and the supply officer's "Sourcing" and "Waste" have no page of their own yet
 * (they are recorded inside a crop cycle and a supply order), so they are left out until they have one.
 */
const TABS: Record<Role, readonly TabItem[]> = {
  [STORE_ATTENDANT]: [
    { to: '/counter', label: 'Counter', icon: Store },
    { to: '/sales', label: 'POS', icon: ShoppingCart },
    { to: '/advisory', label: 'Advisory', icon: Stethoscope },
    { to: '/customers', label: 'Customers', icon: Users },
    { to: '/inventory', label: 'Stock', icon: Boxes },
  ],
  [FARM_MANAGER]: [
    { to: '/', label: 'Home', icon: Home, end: true },
    { to: '/farms/tasks', label: 'Tasks', icon: ListChecks },
    { to: '/farms/cycles', label: 'Crop cycles', icon: Sprout },
    { to: '/farms/harvests', label: 'Harvest', icon: Wheat },
  ],
  [SUPPLY_OFFICER]: [
    { to: '/', label: 'Home', icon: Home, end: true },
    { to: '/supply', label: 'Orders', icon: ClipboardList, end: true },
    { to: '/supply/trips', label: 'Trips', icon: Truck },
    { to: '/supply/sources', label: 'Sources', icon: Leaf },
  ],
  [OPS_MANAGER]: [
    { to: '/', label: 'Home', icon: LayoutDashboard, end: true },
    { to: '/approvals', label: 'Approvals', icon: BadgeCheck },
    { to: '/sales', label: 'Sales', icon: ShoppingCart },
    { to: '/inventory', label: 'Inventory', icon: Boxes },
  ],
  [SALES_MANAGER]: [
    { to: '/', label: 'Home', icon: LayoutDashboard, end: true },
    { to: '/approvals', label: 'Approvals', icon: BadgeCheck },
    { to: '/sales', label: 'Sales', icon: ShoppingCart },
    { to: '/inventory', label: 'Stock', icon: Boxes },
  ],
  [ADMIN]: [
    { to: '/', label: 'Home', icon: LayoutDashboard, end: true },
    { to: '/approvals', label: 'Approvals', icon: BadgeCheck },
    { to: '/sales', label: 'Sales', icon: ShoppingCart },
    { to: '/inventory', label: 'Inventory', icon: Boxes },
  ],
};

export const primaryTabsFor = (role: Role | undefined): TabItem[] =>
  role ? [...(TABS[role] ?? [])] : [];

/** Where a person lands after signing in: every role starts on their own dashboard. */
export const homeFor = (_role?: Role): string => '/';
