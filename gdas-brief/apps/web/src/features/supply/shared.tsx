import { NavLink, Outlet } from 'react-router';
import { Select } from '@/components/ui/form';
import { useAuth } from '@/lib/auth';
import { type Page, useGet } from '@/lib/query';
import { cn } from '@/lib/utils';

export interface Sourcing {
  id: string;
  sourceId: string;
  sourceName: string;
  sourceType: 'OWN_FARM' | 'EXTERNAL';
  collectedAt: string;
  qtyCollectedKg: string;
  qtyWeighedKg: string;
  wasteAtPickupKg: string;
  goodKg: string;
  grade: string | null;
  harvestId: string | null;
  /** Admin and Operations Manager only. */
  purchasePricePerKg?: string | null;
  totalPurchaseCost?: string | null;
  paymentStatus?: string;
}
export interface OrderLine {
  id: string;
  productId: string;
  productName: string;
  qtyRequestedKg: string;
  qtySourcedKg: string;
  qtyDispatchedKg: string;
  qtyDeliveredKg: string | null;
  qtyAcceptedKg: string | null;
  qtyRejectedKg: string | null;
  sourcings: Sourcing[];
  /** Admin and Operations Manager only. */
  pricePerKg?: string | null;
  lineTotal?: string | null;
}
export interface OrderResult {
  collectedKg: string;
  purchaseCost: string;
  deliveryCost: string;
  totalCost: string;
  acceptedKg: string;
  costPerKgAccepted: string | null;
  wasteKg: string;
  wastePct: string | null;
  revenue: string | null;
  profit: string | null;
}
export interface Order {
  id: string;
  number: string;
  status: string;
  version: number;
  destinationType: 'EXTERNAL_BUYER' | 'OWN_STORE';
  customerId: string | null;
  customerName: string | null;
  destinationLocationId: string | null;
  orderDate: string;
  requiredDate: string | null;
  deliveryAddress: string | null;
  instructions: string | null;
  cancelledReason: string | null;
  invoiceId: string | null;
  transferId: string | null;
  lines: OrderLine[];
  trips: {
    id: string;
    tripNumber: string;
    tripDate: string;
    dispatchedKg: string;
    allocatedCost?: string | null;
  }[];
  waste: { id: string; stage: string; qtyKg: string; reason: string; at: string }[];
  acceptance: {
    receivedByName: string;
    receivedByPhone: string | null;
    deliveredAt: string;
    notes: string | null;
  } | null;
  purchaseCost?: string;
  result?: OrderResult;
}

export const useIsManager = () => {
  const { me } = useAuth();
  return me?.role === 'ADMIN' || me?.role === 'OPS_MANAGER';
};

export interface SourceRow {
  id: string;
  name: string;
  type: 'OWN_FARM' | 'EXTERNAL';
  phone: string | null;
  location: string | null;
  produceSupplied: string | null;
  isActive: boolean;
  bankName?: string | null;
  accountNumber?: string | null;
}
export function useSources() {
  const q = useGet<Page<SourceRow>>('/supply-sources', { pageSize: 200 });
  return { ...q, sources: q.data?.items ?? [] };
}

export interface Buyer {
  id: string;
  name: string;
}
export function useBuyers() {
  const q = useGet<Page<Buyer>>('/customers', { isSupplyBuyer: 'true', pageSize: 200 });
  return { ...q, buyers: q.data?.items ?? [] };
}

export function SourceSelect({
  value,
  onChange,
  id = 'source',
}: {
  value: string;
  onChange: (v: string) => void;
  id?: string;
}) {
  const { sources } = useSources();
  return (
    <Select id={id} aria-label="Source" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose a source…</option>
      {sources
        .filter((s) => s.type === 'EXTERNAL' && s.isActive)
        .map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
    </Select>
  );
}

const TABS = [
  { to: '/supply', label: 'Orders', end: true },
  { to: '/supply/trips', label: 'Trips' },
  { to: '/supply/sources', label: 'Sources' },
  { to: '/supply/payments', label: 'Paying sources', money: true },
  { to: '/finance/expenses', label: 'Expense reports' },
];

/** Section layout: a tab strip above whichever supply page is open. */
export function SupplyLayout() {
  const manager = useIsManager();
  return (
    <div>
      <nav
        aria-label="Supply sections"
        className="-mx-1 mb-5 flex gap-1 overflow-x-auto border-b px-1"
      >
        {TABS.filter((t) => !t.money || manager).map((t) => (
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
