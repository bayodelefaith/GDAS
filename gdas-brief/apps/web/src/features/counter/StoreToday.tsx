import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { FileText, Receipt, Stethoscope, Truck, Wallet } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { Table, Td, Th } from '@/components/ui/form';
import { Kpi, NbBadge } from '@/components/ui/nb';
import { date, label, naira, qty } from '@/lib/format';
import { useGet } from '@/lib/query';
import { cn } from '@/lib/utils';

/** The parts of the person's own dashboard the store home uses. Selling prices and quantities only. */
interface StoreDashboard {
  sections?: {
    sales?: { sales: number; netRevenue: string; byMethod: Record<string, string> };
    stockAlerts?: {
      total: number;
      items: {
        productId: string;
        name: string;
        locationName: string;
        qtyOnHand: string;
        baseUom: string;
        level: 'OUT' | 'OUT_SOON' | 'LOW';
      }[];
    };
    advisory?: {
      followUpsDueThisWeek: number;
      followUpsOverdue: number;
      consultations?: number;
      ledToSale?: number;
    };
    overdueCredit?: {
      customerName: string;
      amountDue: string;
      dueDate: string;
      daysOverdue: number;
    }[];
  };
}

export interface OpenOrder {
  id: string;
  number: string;
  vendor: { name: string } | null;
  deliveryLocation?: { id: string; name: string } | null;
  expectedDate: string | null;
  promisedDate: string | null;
}

const METHOD_COLOUR: Record<string, string> = {
  CASH: 'var(--brand-bright)',
  TRANSFER: 'var(--brand-lime)',
  CARD: 'var(--yellow)',
  CREDIT: '#8a5a2b',
};

interface FollowUpRow {
  id: string;
  dueDate: string;
  overdue: boolean;
  prescriptionId: string;
  prescriptionNumber: string | null;
  customerName: string | null;
  problemName: string | null;
  hostName: string | null;
}

/**
 * The store home laid out as templates/store-home.html: the shift (`lead`) beside today at this store with the payment
 * split, then the quick actions, then stock running low beside deliveries to receive and follow-ups due, then credit
 * customers with balances due. Each part shows only when the server sends it.
 */
export function StoreToday({
  locationId,
  orders,
  due,
  lead,
  actions,
}: {
  locationId: string;
  orders: OpenOrder[];
  due: number;
  lead?: ReactNode;
  actions?: ReactNode;
}) {
  const { can } = useAuth();
  const [period, setPeriod] = useState<'today' | 'week'>('today');
  const q = useGet<StoreDashboard>(
    '/dashboards/me',
    { period, locationId },
    { enabled: Boolean(locationId) },
  );
  const followUps = useGet<{ items: FollowUpRow[] }>(
    '/advisory/follow-ups',
    { due: 'week', pageSize: 4 },
    { enabled: can('read', 'Consultation') },
  );
  const s = q.data?.sections;
  if (!s)
    return (
      <>
        {lead}
        {actions}
      </>
    );
  const methods = Object.entries(s.sales?.byMethod ?? {}).filter(([, v]) => Number(v) > 0);
  const total = methods.reduce((sum, [, v]) => sum + Number(v), 0);
  const here = orders.filter((o) => !o.deliveryLocation || o.deliveryLocation.id === locationId);
  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 lg:gap-4">
      {lead && <div className="lg:col-span-4">{lead}</div>}
      {s.sales && (
        <section
          className={cn('nb-card p-[18px]', lead ? 'lg:col-span-8' : 'lg:col-span-12')}
          aria-labelledby="store-today"
        >
          <div className="card-head">
            <div>
              <h2 id="store-today" className="card-title">
                {period === 'today' ? 'Today at this store' : 'This week at this store'}
              </h2>
              <p className="card-sub">Selling prices only</p>
            </div>
            <div role="group" aria-label="Period" className="seg">
              <button
                type="button"
                aria-pressed={period === 'today'}
                onClick={() => setPeriod('today')}
              >
                Today
              </button>
              <button
                type="button"
                aria-pressed={period === 'week'}
                onClick={() => setPeriod('week')}
              >
                This week
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            <Kpi icon={Receipt} label="Sales" value={s.sales.sales} />
            <Kpi icon={Wallet} label="Sales value" value={naira(s.sales.netRevenue)} />
            {s.advisory?.consultations !== undefined ? (
              <Kpi
                icon={Stethoscope}
                label="Consultations"
                value={s.advisory.consultations}
                caption={
                  s.advisory.ledToSale !== undefined
                    ? `${s.advisory.ledToSale} became a sale`
                    : undefined
                }
              />
            ) : (
              <Kpi
                icon={Stethoscope}
                label="Follow-ups this week"
                value={s.advisory?.followUpsDueThisWeek ?? 0}
                caption={
                  s.advisory?.followUpsOverdue
                    ? `${s.advisory.followUpsOverdue} already late`
                    : undefined
                }
              />
            )}
            <Kpi icon={Truck} label="To receive" value={due} caption="Expected today" />
          </div>
          {methods.length > 0 && (
            <div className="mt-4">
              <p className="mb-2 text-xs text-ink-3">By payment method</p>
              <div className="flex h-4 overflow-hidden rounded-md bg-surface-3" aria-hidden="true">
                {methods.map(([m, v]) => (
                  <span
                    key={m}
                    style={{
                      width: `${(Number(v) / total) * 100}%`,
                      background: METHOD_COLOUR[m] ?? 'var(--ink-3)',
                    }}
                  />
                ))}
              </div>
              <ul className="legend mt-2" aria-label="Takings by payment method">
                {methods.map(([m, v]) => (
                  <li key={m} className="inline-flex items-center gap-1.5">
                    <i className="sw" style={{ background: METHOD_COLOUR[m] ?? 'var(--ink-3)' }} />
                    {label(m)} {naira(v)}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {actions && <div className="lg:col-span-12">{actions}</div>}

      {s.stockAlerts && (
        <section
          className="nb-card flex flex-col gap-3 p-[18px] lg:col-span-6"
          aria-labelledby="store-low"
        >
          <div className="card-head mb-0">
            <div>
              <h2 id="store-low" className="card-title">
                Low stock and expiring
              </h2>
              <p className="card-sub">Quantities at this store</p>
            </div>
            <Link
              to="/inventory?status=ATTENTION"
              className="inline-flex min-h-10 items-center rounded-[9px] border border-line-2 bg-surface px-3 text-[12.5px] font-medium hover:bg-surface-2"
            >
              Stock
            </Link>
          </div>
          {s.stockAlerts.items.length === 0 ? (
            <p className="text-[13px] text-ink-3">Nothing is running low.</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Product</Th>
                  <Th className="text-right">On hand</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {s.stockAlerts.items.map((i) => (
                  <tr key={`${i.productId}-${i.locationName}`}>
                    <Td className="font-medium">{i.name}</Td>
                    <Td className="text-right tabular-nums">{qty(i.qtyOnHand, i.baseUom)}</Td>
                    <Td>
                      <NbBadge tone={i.level === 'LOW' ? 'low' : 'out'}>
                        {i.level === 'OUT' ? 'Out' : i.level === 'OUT_SOON' ? 'Out soon' : 'Low'}
                      </NbBadge>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </section>
      )}

      <section
        className={cn(
          'nb-card flex flex-col gap-1 p-[18px]',
          s.stockAlerts ? 'lg:col-span-6' : 'lg:col-span-12',
        )}
        aria-labelledby="store-deliveries"
      >
        <div className="card-head mb-1">
          <div>
            <h2 id="store-deliveries" className="card-title">
              Deliveries to receive
            </h2>
            <p className="card-sub">Prices are not shown on receiving</p>
          </div>
        </div>
        {here.length === 0 ? (
          <p className="text-[13px] text-ink-3">No orders are waiting to be received.</p>
        ) : (
          <ul className="grid">
            {here.slice(0, 6).map((o) => (
              <li key={o.id} className="list-row">
                <span className="list-ico info">
                  <FileText className="size-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium">
                    {o.number}
                    {o.vendor ? ` · ${o.vendor.name}` : ''}
                  </span>
                  <span className="block text-[11.5px] text-ink-3">
                    {o.promisedDate || o.expectedDate
                      ? `Expected ${date(o.promisedDate ?? o.expectedDate)}`
                      : 'No date given'}
                  </span>
                </span>
                <Link
                  to="/purchasing/receiving"
                  className="inline-flex min-h-10 items-center rounded-[9px] bg-dark px-3 text-[12.5px] font-medium text-on-dark"
                >
                  Receive
                </Link>
              </li>
            ))}
          </ul>
        )}
        {(followUps.data?.items.length ?? 0) > 0 && (
          <div className="mt-3 border-t border-line pt-3">
            <h3 className="mb-1 text-[14px] font-medium">Follow-ups due this week</h3>
            <ul className="grid">
              {followUps.data!.items.map((f) => (
                <li key={f.id} className="list-row">
                  <span className="avatar" aria-hidden="true">
                    {initials(f.customerName ?? '?')}
                  </span>
                  <Link
                    to={`/advisory/prescriptions/${f.prescriptionId}`}
                    className="min-w-0 flex-1 truncate text-[13px] text-ink no-underline hover:underline"
                  >
                    {[
                      f.customerName,
                      [f.hostName, f.problemName].filter(Boolean).join(', '),
                      f.prescriptionNumber,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Link>
                  <NbBadge tone={f.overdue ? 'out' : 'info'}>
                    {f.overdue ? 'Late · ' : ''}
                    {date(f.dueDate).replace(/ \d{4}$/, '')}
                  </NbBadge>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {s.overdueCredit && s.overdueCredit.length > 0 && (
        <section
          className="nb-card flex flex-col gap-3 p-[18px] lg:col-span-12"
          aria-labelledby="store-credit"
        >
          <div className="card-head mb-0">
            <div>
              <h2 id="store-credit" className="card-title">
                Credit customers with balances due
              </h2>
              <p className="card-sub">Names and amounts due only</p>
            </div>
          </div>
          <Table>
            <thead>
              <tr>
                <Th>Customer</Th>
                <Th className="text-right">Due</Th>
                <Th>Oldest invoice</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {s.overdueCredit.map((c) => (
                <tr key={`${c.customerName}-${c.dueDate}`}>
                  <Td className="font-medium">{c.customerName}</Td>
                  <Td className="text-right tabular-nums">{naira(c.amountDue)}</Td>
                  <Td>
                    {c.daysOverdue} days <span className="text-ink-3">· due {date(c.dueDate)}</span>
                  </Td>
                  <Td>
                    <NbBadge tone="out">Overdue</NbBadge>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </section>
      )}
    </div>
  );
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
}
