import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { LocationSelect } from '@/features/inventory/shared';
import { naira, qty } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';
import { isAmount, linkClass } from './shared';

interface ReorderItem {
  productId: string;
  sku: string;
  name: string;
  baseUom: string;
  locationId: string;
  locationName: string;
  qtyOnHand: string;
  minLevel: string;
  qtyOnOpenPos: string;
  pack: { id: string; name: string; unitsPerPack: string } | null;
  suggestion: { packs: string; qtyBase: string; avgDailySales: string } | null;
  // Managers see who supplies it and at what price; everyone else only whether a vendor is set up.
  vendor?: { id: string; name: string } | null;
  price?: string | null;
  hasVendor?: boolean;
}
interface DraftResult {
  orders: { id: string; number: string; vendorId: string; locationId: string; lineCount: number }[];
  skipped: { productId: string; locationId: string; reason: string }[];
}

const keyOf = (i: Pick<ReorderItem, 'productId' | 'locationId'>) =>
  `${i.productId}|${i.locationId}`;

/** What is at or below its reorder level, with a suggested quantity; tick what to buy and a draft order is made per vendor. */
export function ReorderPage() {
  const [locationId, setLocationId] = useState('');
  const list = useGet<{ items: ReorderItem[] }>('/inventory/reorder-list', { locationId });
  // The stock page's "Draft purchase order" sends the ticked products here (?products=id,id): only those start ticked.
  const [search] = useSearchParams();
  const fromStock = new Set((search.get('products') ?? '').split(',').filter(Boolean));
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [packs, setPacks] = useState<Record<string, string>>({});
  const [result, setResult] = useState<DraftResult | null>(null);

  const items = list.data?.items ?? [];
  const manager = items.some((i) => i.vendor !== undefined);
  const isOn = (i: ReorderItem) =>
    picked[keyOf(i)] ?? (fromStock.size > 0 ? fromStock.has(i.productId) : Boolean(i.suggestion));
  // Chosen on the stock page but not at their reorder level, so this list does not have them.
  const notListed = [...fromStock].filter((id) => !items.some((i) => i.productId === id)).length;
  const packsOf = (i: ReorderItem) => packs[keyOf(i)] ?? i.suggestion?.packs ?? '';
  const chosen = items.filter((i) => isOn(i) && isAmount(packsOf(i), 3));

  const draft = useAction<DraftResult>(
    () => ({
      path: '/inventory/reorder-list/draft-pos',
      body: {
        items: chosen.map((i) => ({
          productId: i.productId,
          locationId: i.locationId,
          qtyPacks: packsOf(i),
        })),
      },
    }),
    { invalidate: ['/inventory/reorder-list', '/purchase-orders'], onSuccess: setResult },
  );

  return (
    <section>
      <PageHeader
        title="Reorder list"
        description="Items at or below their reorder level, with a suggested amount to buy. Tick what you want and make draft orders: one per vendor and place."
      />
      <div className="mb-4 max-w-xs">
        <LocationSelect
          id="ro-loc"
          label="Place"
          value={locationId}
          includeAll="All my places"
          onChange={setLocationId}
        />
      </div>

      {fromStock.size > 0 && list.data && (
        <p role="status" className="mb-4 text-sm font-semibold">
          {fromStock.size - notListed} of the {fromStock.size} products you chose on the stock page{' '}
          {fromStock.size - notListed === 1 ? 'is' : 'are'} ticked below.
          {notListed > 0 &&
            ` ${notListed} ${notListed === 1 ? 'is' : 'are'} not at the reorder level yet, so ${notListed === 1 ? 'it is' : 'they are'} not on this list.`}
        </p>
      )}
      {result && (
        <div className="mb-5 grid gap-2 rounded-lg border bg-muted/40 p-4 text-sm" role="status">
          {result.orders.length > 0 && (
            <>
              <p className="font-medium">
                {result.orders.length} draft order{result.orders.length === 1 ? '' : 's'} made:
              </p>
              <ul className="list-disc pl-5">
                {result.orders.map((o) => (
                  <li key={o.id}>
                    <Link className={linkClass} to={`/purchasing/orders/${o.id}`}>
                      {o.number}
                    </Link>{' '}
                    ({o.lineCount} item{o.lineCount === 1 ? '' : 's'})
                  </li>
                ))}
              </ul>
              <p className="text-muted-foreground">
                An Admin or Operations Manager now prices, approves and sends them.
              </p>
            </>
          )}
          {result.skipped.length > 0 && (
            <>
              <p className="font-medium">Not ordered:</p>
              <ul className="list-disc pl-5">
                {result.skipped.map((s) => {
                  const it = items.find(
                    (i) => i.productId === s.productId && i.locationId === s.locationId,
                  );
                  return (
                    <li key={`${s.productId}|${s.locationId}`}>
                      {it?.name ?? 'An item'} at {it?.locationName ?? 'a place'}: {s.reason}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}

      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data && items.length === 0 && (
        <Empty
          title="Nothing needs reordering"
          hint="Everything with a reorder level is above it. Items show up here when stock falls to the level."
        />
      )}
      {items.length > 0 && (
        <>
          <Table>
            <thead>
              <tr>
                <Th className="w-10">
                  <span className="sr-only">Order</span>
                </Th>
                <Th>Item</Th>
                <Th>Place</Th>
                <Th className="text-right">On hand</Th>
                <Th className="text-right">Level</Th>
                <Th className="text-right">Already on order</Th>
                <Th className="w-36">Packs to buy</Th>
                {manager && <Th>Vendor</Th>}
                {manager && <Th className="text-right">Price per pack</Th>}
              </tr>
            </thead>
            <tbody>
              {items.map((i) => {
                const noVendor = manager ? !i.vendor : i.hasVendor === false;
                return (
                  <tr key={keyOf(i)}>
                    <Td>
                      <input
                        type="checkbox"
                        aria-label={`Order ${i.name} for ${i.locationName}`}
                        checked={isOn(i)}
                        onChange={(e) => setPicked({ ...picked, [keyOf(i)]: e.target.checked })}
                      />
                    </Td>
                    <Td>
                      {i.name}
                      <div className="text-xs text-muted-foreground">{i.sku}</div>
                    </Td>
                    <Td>{i.locationName}</Td>
                    <Td className="text-right tabular-nums">{qty(i.qtyOnHand, i.baseUom)}</Td>
                    <Td className="text-right tabular-nums">{qty(i.minLevel)}</Td>
                    <Td className="text-right tabular-nums">{qty(i.qtyOnOpenPos)}</Td>
                    <Td>
                      <Input
                        aria-label={`Packs of ${i.name}`}
                        inputMode="decimal"
                        value={packsOf(i)}
                        onChange={(e) => setPacks({ ...packs, [keyOf(i)]: e.target.value })}
                      />
                      <div className="mt-1 text-xs text-muted-foreground">
                        {i.pack
                          ? `${i.pack.name} of ${qty(i.pack.unitsPerPack)}`
                          : 'No pack to buy'}
                        {!i.suggestion && ' · no suggestion'}
                      </div>
                      {!manager && noVendor && (
                        <div className="mt-1">
                          <Badge tone="warn">No vendor yet</Badge>
                        </div>
                      )}
                    </Td>
                    {manager && <Td>{i.vendor?.name ?? <Badge tone="warn">No vendor</Badge>}</Td>}
                    {manager && <Td className="text-right tabular-nums">{naira(i.price)}</Td>}
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <div className="mt-4 grid gap-3">
            <ErrorNote error={draft.error} />
            <div>
              <Button
                disabled={chosen.length === 0 || draft.isPending}
                onClick={() => draft.mutate()}
              >
                Make draft orders ({chosen.length})
              </Button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
