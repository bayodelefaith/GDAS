import { useState } from 'react';
import { NavLink, Outlet } from 'react-router';
import { Search } from 'lucide-react';
import { Role } from '@gdas/shared';
import { Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { NoResults, PageHeader } from '@/components/common/common';
import { ScanButton } from '@/components/common/ScanSheet';
import { useAuth } from '@/lib/auth';
import { type Page, useGet } from '@/lib/query';

export interface LocationRow {
  id: string;
  code: string;
  name: string;
  type: string;
}
export interface ProductRow {
  id: string;
  sku: string;
  name: string;
  baseUom: string;
  tracksBatch: boolean;
  allowDecimalQty: boolean;
  isActive: boolean;
  type: string;
  category: { id: string; name: string; kind: string };
}
export interface BatchOption {
  batchId: string;
  batchNo: string;
  expiryDate: string | null;
  qty: string;
  isBlocked: boolean;
  isExpired: boolean;
}

/** Locations the caller may work with (scoped roles get only their own; the hidden piggery location is never listed). */
export function useLocations() {
  const q = useGet<{ items: LocationRow[] }>('/locations');
  return { ...q, locations: q.data?.items ?? [] };
}

export function LocationSelect({
  id,
  value,
  onChange,
  label,
  includeAll,
  disabled,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  label: string;
  includeAll?: string;
  disabled?: boolean;
}) {
  const { locations } = useLocations();
  return (
    <Select
      id={id}
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
    >
      {includeAll !== undefined ? (
        <option value="">{includeAll}</option>
      ) : (
        <option value="">Choose…</option>
      )}
      {locations.map((l) => (
        <option key={l.id} value={l.id}>
          {l.name}
        </option>
      ))}
    </Select>
  );
}

/** Type to search products by name, SKU or barcode; pick one from the short list. */
export function ProductPicker({
  onPick,
  placeholder = 'Search by name, SKU or barcode',
}: {
  onPick: (p: ProductRow) => void;
  placeholder?: string;
}) {
  const [text, setText] = useState('');
  const q = useGet<Page<ProductRow>>(
    '/products',
    { q: text.trim() || undefined, pageSize: 8 },
    { enabled: text.trim().length >= 2 },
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
            aria-label="Find a product"
            className="pl-9"
            placeholder={placeholder}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <ScanButton onCode={setText} />
      </div>
      {text.trim().length >= 2 && (
        <ul
          className="absolute z-20 mt-1 max-h-64 w-full overflow-auto leaf-card"
          aria-label="Matching products"
        >
          {q.isPending && <li className="px-3 py-2 text-sm text-muted-foreground">Searching…</li>}
          {q.data?.items.length === 0 && (
            <li>
              <NoResults
                compact
                term={text.trim()}
                what="products"
                suggestFrom="products"
                onSuggest={setText}
              />
            </li>
          )}
          {q.data?.items.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="flex w-full flex-col items-start px-3 py-2 text-left text-sm hover:bg-accent"
                onClick={() => {
                  onPick(p);
                  setText('');
                }}
              >
                <span className="font-medium">{p.name}</span>
                <span className="text-xs text-muted-foreground">
                  {p.sku} · {p.category.name}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Batches of a product at one location, for batch-tracked items. */
export function BatchSelect({
  productId,
  locationId,
  value,
  onChange,
  label = 'Batch',
  includeEmpty = false,
}: {
  productId: string;
  locationId: string;
  value: string;
  onChange: (v: string) => void;
  label?: string;
  includeEmpty?: boolean;
}) {
  const q = useGet<{ locations: { locationId: string; batches: BatchOption[] }[] }>(
    `/stock/${productId}/locations`,
    undefined,
    { enabled: !!productId && !!locationId },
  );
  const batches = q.data?.locations.find((l) => l.locationId === locationId)?.batches ?? [];
  return (
    <Select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">
        {q.isPending
          ? 'Loading batches…'
          : batches.length
            ? 'Choose a batch…'
            : includeEmpty
              ? 'No batches on hand'
              : 'No batches here'}
      </option>
      {batches.map((b) => (
        <option key={b.batchId} value={b.batchId}>
          {b.batchNo}
          {b.expiryDate ? ` · expires ${b.expiryDate.slice(0, 10)}` : ''} · {b.qty} on hand
          {b.isBlocked ? ' · BLOCKED' : ''}
          {b.isExpired ? ' · EXPIRED' : ''}
        </option>
      ))}
    </Select>
  );
}

const TABS: {
  to: string;
  label: string;
  end?: boolean;
  money?: boolean;
  ability?: [string, string];
}[] = [
  { to: '/inventory', label: 'Stock', end: true },
  { to: '/inventory/transfers', label: 'Transfers', ability: ['read', 'Transfer'] },
  { to: '/inventory/counts', label: 'Counts', ability: ['read', 'StockCount'] },
  { to: '/inventory/adjustments', label: 'Adjustments', ability: ['read', 'StockAdjustment'] },
  { to: '/inventory/batches', label: 'Batches', ability: ['read', 'Batch'] },
  { to: '/inventory/valuation', label: 'Stock value', money: true },
  { to: '/inventory/requisitions', label: 'Requisitions', ability: ['read', 'Requisition'] },
  { to: '/inventory/piggery', label: 'Issue to piggery', ability: ['read', 'PiggeryIssue'] },
  { to: '/finance/expenses', label: 'Expense reports', ability: ['read', 'Expense'] },
  // Ordering and receiving live under Purchasing; store and farm staff reach them from here.
  { to: '/purchasing/reorder', label: 'Reorder list', ability: ['create', 'PurchaseOrder'] },
  { to: '/purchasing/receiving', label: 'Receive goods', ability: ['read', 'GoodsReceipt'] },
];

/** Section layout: a tab strip above whichever inventory page is open. */
export function InventoryLayout() {
  const { me, can } = useAuth();
  const sees =
    me?.role === Role.ADMIN || me?.role === Role.OPS_MANAGER || me?.role === Role.SALES_MANAGER;
  return (
    <div>
      <nav aria-label="Inventory sections" className="tabs mb-[18px]">
        {TABS.filter((t) => (!t.money || sees) && (!t.ability || can(...t.ability))).map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end}>
            {t.label}
          </NavLink>
        ))}
      </nav>
      <Outlet />
    </div>
  );
}

export { PageHeader };
