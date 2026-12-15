import { dec, toMoneyString } from '@gdas/shared';
import { Link } from 'react-router';
import { PageHeader } from '@/components/common/common';
import { useAuth } from '@/lib/auth';
import { naira } from '@/lib/format';
import { type Page, useGet } from '@/lib/query';
import { useIsManager, usePaysVendors } from './shared';

function Tile({
  to,
  title,
  value,
  hint,
  loading,
}: {
  to: string;
  title: string;
  value: string | number | undefined;
  hint?: string;
  loading?: boolean;
}) {
  return (
    <Link
      to={to}
      className="kpi white min-h-[104px] no-underline transition-colors hover:border-line-2"
    >
      <p className="kpi-label">{title}</p>
      <p className="kpi-value my-2.5">{loading ? '…' : (value ?? '—')}</p>
      {hint && <p className="kpi-cap">{hint}</p>}
    </Link>
  );
}

const count = (q: { data?: Page<unknown> }) => q.data?.total;

/** What needs attention in purchasing today. Managers see money; everyone else sees only their own work. */
export function PurchasingOverviewPage() {
  const { can } = useAuth();
  const manager = useIsManager();
  const payer = usePaysVendors();
  const waiting = useGet<Page<unknown>>(
    '/purchase-orders',
    { status: 'PENDING_APPROVAL', pageSize: 1 },
    { enabled: manager },
  );
  const unsent = useGet<Page<unknown>>(
    '/purchase-orders',
    { status: 'APPROVED', pageSize: 1 },
    { enabled: manager },
  );
  const drafts = useGet<Page<unknown>>('/purchase-orders', { status: 'DRAFT', pageSize: 1 });
  const expected = useGet<{ items: unknown[] }>('/goods-receipts/open-orders', undefined, {
    enabled: can('read', 'GoodsReceipt'),
  });
  const aging = useGet<{ totals: { total: string; CURRENT: string } }>(
    '/payables/aging',
    undefined,
    {
      enabled: payer,
    },
  );
  const price = useGet<Page<unknown>>(
    '/vendor-invoices',
    { matchStatus: 'PRICE_VARIANCE', openOnly: 'true', pageSize: 1 },
    { enabled: payer },
  );
  const qtyDiff = useGet<Page<unknown>>(
    '/vendor-invoices',
    { matchStatus: 'QTY_VARIANCE', openOnly: 'true', pageSize: 1 },
    { enabled: payer },
  );

  const late =
    aging.data && dec(aging.data.totals.total).gt(0)
      ? toMoneyString(dec(aging.data.totals.total).minus(aging.data.totals.CURRENT))
      : undefined;
  const mismatched = price.data && qtyDiff.data ? price.data.total + qtyDiff.data.total : undefined;

  return (
    <section>
      <PageHeader
        title="Purchasing"
        description={
          manager
            ? 'Orders to vendors, deliveries, and what is owed.'
            : 'Start an order from the reorder list, and receive deliveries.'
        }
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {manager ? (
          <>
            <Tile
              to="/purchasing/orders?status=PENDING_APPROVAL"
              title="Orders waiting for approval"
              value={count(waiting)}
              loading={waiting.isPending}
            />
            <Tile
              to="/purchasing/orders?status=APPROVED"
              title="Approved but not sent"
              value={count(unsent)}
              hint="Approving does not send. Press Send on each."
              loading={unsent.isPending}
            />
            <Tile
              to="/purchasing/receiving"
              title="Deliveries on their way"
              value={expected.data?.items.length}
              loading={expected.isPending}
            />
            {payer && (
              <>
                <Tile
                  to="/purchasing/payables"
                  title="Owed to vendors"
                  value={aging.data ? naira(aging.data.totals.total) : undefined}
                  hint={late ? `${naira(late)} of it is late` : undefined}
                  loading={aging.isPending}
                />
                <Tile
                  to="/purchasing/invoices?matchStatus=PRICE_VARIANCE"
                  title="Invoices that do not match"
                  value={mismatched}
                  hint="Price or quantity differs from what was received."
                  loading={price.isPending || qtyDiff.isPending}
                />
              </>
            )}
            <Tile
              to="/purchasing/reorder"
              title="Reorder list"
              value="Open"
              hint="What is running low."
            />
          </>
        ) : (
          <>
            <Tile
              to="/purchasing/reorder"
              title="Reorder list"
              value="Open"
              hint="What is running low."
            />
            <Tile
              to="/purchasing/orders?status=DRAFT"
              title="My order drafts"
              value={count(drafts)}
              loading={drafts.isPending}
            />
            {can('read', 'GoodsReceipt') && (
              <Tile
                to="/purchasing/receiving"
                title="Deliveries on their way"
                value={expected.data?.items.length}
                loading={expected.isPending}
              />
            )}
          </>
        )}
      </div>
    </section>
  );
}
