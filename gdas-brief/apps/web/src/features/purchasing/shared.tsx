import { useState } from 'react';
import { NavLink, Outlet } from 'react-router';
import { Search } from 'lucide-react';
import { Role } from '@gdas/shared';
import { PageHeader } from '@/components/common/common';
import { ScanButton } from '@/components/common/ScanSheet';
import { Badge, Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth';
import { label } from '@/lib/format';
import { type Page, useGet } from '@/lib/query';

export { PageHeader };

/**
 * Admin, Operations Manager and (D42) Sales Manager place, price, approve and send orders. Everyone else sees quantities
 * only. The Sales Manager's orders are those for their own stores; the server keeps to that.
 */
export const useIsManager = (): boolean => {
  const { me } = useAuth();
  return (
    me?.role === Role.ADMIN || me?.role === Role.OPS_MANAGER || me?.role === Role.SALES_MANAGER
  );
};

/** Vendor bills, payments, returns, LPOs and who we owe: Admin and Operations Manager only (D41, D42). */
export const usePaysVendors = (): boolean => {
  const { me } = useAuth();
  return me?.role === Role.ADMIN || me?.role === Role.OPS_MANAGER;
};

export interface Named {
  id: string;
  name: string;
}
export interface PackLite {
  id: string;
  name: string;
  uom?: string;
  unitsPerPack?: string;
}

// ------------------------------------------------------------------------------------------------ status badges

type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'info';
const TONES: Record<string, Tone> = {
  // purchase orders
  DRAFT: 'neutral',
  PENDING_APPROVAL: 'warn',
  APPROVED: 'info',
  SENT: 'info',
  CONFIRMED: 'info',
  PARTIALLY_RECEIVED: 'warn',
  RECEIVED: 'good',
  CLOSED: 'neutral',
  CANCELLED: 'neutral',
  // receipts and returns
  POSTED: 'good',
  COMPLETED: 'good',
  // invoices
  UNPAID: 'warn',
  PART_PAID: 'warn',
  PAID: 'good',
  NOT_BILLED: 'neutral',
  OVERDUE: 'bad',
  WRITTEN_OFF: 'neutral',
  // three-way match
  MATCHED: 'good',
  PRICE_VARIANCE: 'bad',
  QTY_VARIANCE: 'bad',
  UNMATCHED: 'neutral',
  // messages and jobs
  QUEUED: 'neutral',
  DELIVERED: 'good',
  FAILED: 'bad',
  BOUNCED: 'bad',
  SUPPRESSED: 'neutral',
  RUNNING: 'info',
  SUCCEEDED: 'good',
};
const WORDS: Record<string, string> = {
  PRICE_VARIANCE: 'Price differs',
  QTY_VARIANCE: 'Quantity differs',
  UNMATCHED: 'Nothing to match',
  MATCHED: 'Matches',
  PENDING_APPROVAL: 'Waiting for approval',
  WRITTEN_OFF: 'Written off',
  NOT_BILLED: 'Not billed yet',
};

/** Status is shown as a word, never colour alone (docs/07 §1). */
export const Status = ({ value }: { value: string }) => (
  <Badge tone={TONES[value] ?? 'neutral'}>{WORDS[value] ?? label(value)}</Badge>
);

// ------------------------------------------------------------------------------------------------ pickers

export function VendorSelect({
  id,
  value,
  onChange,
  includeAll,
  disabled,
  labelText = 'Vendor',
}: {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  /** Text for the "no filter" option; leave out when a vendor must be chosen. */
  includeAll?: string;
  disabled?: boolean;
  labelText?: string;
}) {
  const q = useGet<Page<Named & { isActive: boolean }>>('/vendors', { pageSize: 100 });
  return (
    <Select
      id={id}
      aria-label={labelText}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{includeAll ?? 'Choose a vendor…'}</option>
      {q.data?.items.map((v) => (
        <option key={v.id} value={v.id}>
          {v.name}
        </option>
      ))}
    </Select>
  );
}

export interface PurchasableItem {
  productId: string;
  name: string;
  sku: string;
  baseUom: string;
  tracksBatch: boolean;
  tracksExpiry: boolean;
  packs: PackLite[];
}
interface ProductWithPacks {
  id: string;
  sku: string;
  name: string;
  baseUom: string;
  tracksBatch: boolean;
  tracksExpiry?: boolean;
  packs?: (PackLite & { isPurchasable: boolean; isActive: boolean })[];
}

/** Search products and pick one that can be bought; its purchasable packs come with it. */
export function PurchasableItemPicker({ onPick }: { onPick: (item: PurchasableItem) => void }) {
  const [text, setText] = useState('');
  const q = useGet<Page<ProductWithPacks>>(
    '/products',
    { q: text.trim() || undefined, pageSize: 8 },
    { enabled: text.trim().length >= 2 },
  );
  const rows = (q.data?.items ?? []).filter((p) =>
    p.packs?.some((k) => k.isPurchasable && k.isActive),
  );
  return (
    <div className="relative">
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-3 size-4 text-muted-foreground"
            aria-hidden
          />
          <Input
            aria-label="Find an item to order"
            className="pl-9"
            placeholder="Search by name, SKU or barcode"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <ScanButton onCode={setText} />
      </div>
      {text.trim().length >= 2 && (
        <ul
          className="absolute z-20 mt-1 max-h-64 w-full overflow-auto leaf-card"
          aria-label="Matching items"
        >
          {q.isPending && <li className="px-3 py-2 text-sm text-muted-foreground">Searching…</li>}
          {q.data && rows.length === 0 && (
            <li className="px-3 py-2 text-sm text-muted-foreground">
              Nothing you can buy matches. Only items with a purchase pack are listed.
            </li>
          )}
          {rows.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="flex w-full flex-col items-start px-3 py-2 text-left text-sm hover:bg-accent"
                onClick={() => {
                  onPick({
                    productId: p.id,
                    name: p.name,
                    sku: p.sku,
                    baseUom: p.baseUom,
                    tracksBatch: p.tracksBatch,
                    tracksExpiry: Boolean(p.tracksExpiry),
                    packs: (p.packs ?? []).filter((k) => k.isPurchasable && k.isActive),
                  });
                  setText('');
                }}
              >
                <span className="font-medium">{p.name}</span>
                <span className="text-xs text-muted-foreground">{p.sku}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ layout

const TABS: {
  to: string;
  label: string;
  end?: boolean;
  managers?: boolean;
  payers?: boolean;
  ability?: [string, string];
}[] = [
  { to: '/purchasing', label: 'Overview', end: true, ability: ['read', 'PurchaseOrder'] },
  { to: '/purchasing/orders', label: 'Orders', ability: ['read', 'PurchaseOrder'] },
  { to: '/purchasing/reorder', label: 'Reorder list', ability: ['create', 'PurchaseOrder'] },
  { to: '/purchasing/receiving', label: 'Receiving', ability: ['read', 'GoodsReceipt'] },
  { to: '/purchasing/returns', label: 'Returns', payers: true },
  { to: '/purchasing/vendors', label: 'Vendors', managers: true },
  { to: '/purchasing/invoices', label: 'Invoices', payers: true },
  { to: '/purchasing/payments', label: 'Payments', payers: true },
  { to: '/purchasing/payables', label: 'Who we owe', payers: true },
];

/** Section layout: a tab strip above whichever purchasing page is open. Each role sees only the tabs it can use. */
export function PurchasingLayout() {
  const { can } = useAuth();
  const manager = useIsManager();
  const payer = usePaysVendors();
  return (
    <div>
      <nav aria-label="Purchasing sections" className="tabs mb-[18px]">
        {TABS.filter((t) =>
          t.payers ? payer : t.managers ? manager : t.ability ? can(...t.ability) : true,
        ).map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end}>
            {t.label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}

/** A decimal typed by a person: digits with up to `dp` decimals. */
export const isAmount = (v: string, dp = 2): boolean =>
  new RegExp(`^\\d{1,15}(\\.\\d{1,${dp}})?$`).test(v) && Number(v) > 0;

export const linkClass = 'font-medium text-primary underline-offset-4 hover:underline';
