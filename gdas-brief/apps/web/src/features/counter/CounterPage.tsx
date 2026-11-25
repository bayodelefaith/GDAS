import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ShoppingCart } from 'lucide-react';
import { addBusinessDays, deliveriesDue } from '@gdas/shared';
import { ErrorNote, Loading } from '@/components/common/common';
import { useAuth } from '@/lib/auth';
import { date, naira } from '@/lib/format';
import { useGet } from '@/lib/query';
import { cn } from '@/lib/utils';
import { type CounterData, useCounterStore } from './shared';

type Tone = 'cta' | 'primary' | 'plain' | 'danger';

const TONE: Record<Tone, string> = {
  cta: 'bg-cta text-cta-foreground',
  primary: 'bg-primary text-primary-foreground',
  plain: 'bg-card text-card-foreground',
  danger: 'bg-danger text-white',
};

/** One big action. At least 130px tall, so a finger cannot miss it; pressed it moves 2px into its shadow. */
function Tile({
  to,
  tone,
  title,
  hint,
  big,
  className,
  children,
}: {
  to: string;
  tone: Tone;
  title: string;
  hint: ReactNode;
  /** The main action: a larger heading in Lexend Mega. */
  big?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <Link
      to={to}
      className={cn(
        'nb-card nb-card-bento nb-press flex min-h-[130px] flex-col gap-2 p-[22px] no-underline hover:brightness-95',
        TONE[tone],
        className,
      )}
    >
      {children}
      <span className="flex flex-col gap-2">
        <span className={big ? 'nb-heading text-[34px]' : 'text-[22px] font-extrabold'}>
          {title}
        </span>
        <span className={big ? 'text-lg font-bold' : 'text-[15px] font-semibold'}>{hint}</span>
      </span>
    </Link>
  );
}

/** "Yesterday (24 Nov)" for the day before today, otherwise the date. */
function dayWords(day: string, today: string): string {
  const short = date(day).replace(/ \d{4}$/, '');
  return day === addBusinessDays(today, -1) ? `Yesterday (${short})` : date(day);
}

/**
 * The cashier's home on the counter tablet (ui-handoff.md screen 2): what do you need to do? Each action is a big tile, and only
 * the ones this person may use are shown. Below them, their own till today. Selling prices only: no cost or margin.
 */
export function CounterPage() {
  const { me, can } = useAuth();
  const { locationId, allLocations } = useCounterStore();
  const counter = useGet<CounterData>(
    '/dashboards/counter',
    { locationId: locationId || undefined },
    { enabled: Boolean(locationId) },
  );
  const canReceive = can('read', 'GoodsReceipt');
  const open = useGet<{
    items: { expectedDate: string | null; promisedDate: string | null }[];
  }>('/goods-receipts/open-orders', undefined, { enabled: canReceive });
  const c = counter.data;
  const due = c
    ? deliveriesDue(
        (open.data?.items ?? []).map((o) => o.promisedDate ?? o.expectedDate),
        c.today,
      )
    : 0;
  const others = allLocations.filter((l) => l.type === 'STORE' && l.id !== locationId);

  return (
    <>
      <h1 className="nb-heading text-[28px] leading-tight">What do you need to do?</h1>
      {counter.isPending && locationId && <Loading />}
      <ErrorNote error={counter.error} />
      <div className="grid grid-cols-1 gap-[22px] md:grid-cols-2 lg:grid-cols-3">
        {can('create', 'Sale') && (
          <Tile
            to="/sales"
            tone="cta"
            title="New sale"
            hint="Scan or search · cash, transfer, POS or credit"
            big
            className="min-h-[220px] justify-between p-7 md:col-span-2 lg:row-span-2 lg:min-h-[300px]"
          >
            <ShoppingCart className="size-14" strokeWidth={2.4} aria-hidden />
          </Tile>
        )}
        {me?.isAdvisor && can('create', 'Consultation') && (
          <Tile
            to="/advisory/consultations/new"
            tone="primary"
            title="Advise a farmer"
            hint="Crop, poultry or livestock problem"
          />
        )}
        {can('read', 'Customer') && (
          <Tile
            to="/customers"
            tone="plain"
            title="Take credit payment"
            hint="Find customer by name or phone"
          />
        )}
        {canReceive && (
          <Tile
            to="/purchasing/receiving"
            tone="plain"
            title="Receive stock"
            hint={
              due > 0
                ? `${due} ${due === 1 ? 'delivery' : 'deliveries'} expected today`
                : 'Nothing expected today'
            }
          />
        )}
        {can('create', 'Transfer') && (
          <Tile
            to="/inventory/transfers/new"
            tone="plain"
            title="Transfer stock"
            hint={
              others.length === 1
                ? `Send to or request from ${others[0]!.name}`
                : 'Send to or request from another store'
            }
          />
        )}
        {c?.shift && can('update', 'Shift') && (
          <Tile
            to="/sales?close=1"
            tone={c.shift.fromEarlierDay ? 'danger' : 'plain'}
            title="Close the day"
            hint={
              c.shift.fromEarlierDay ? (
                <span className="font-bold">
                  <span aria-hidden="true">● </span>
                  {dayWords(c.shift.openedOn, c.today)} is still open
                </span>
              ) : (
                'Count the drawer and close your shift'
              )
            }
          />
        )}
      </div>

      {c && (
        <section
          aria-label="My till today"
          className="nb-card nb-card-bento grid gap-4 p-5 sm:grid-cols-3"
        >
          <Figure term="My sales today" value={c.mySales.sales} />
          <Figure term="Takings" value={naira(c.mySales.takings)} />
          <Figure
            term="Cash in drawer"
            value={c.shift ? naira(c.shift.expectedCashNow) : 'No till open'}
          />
        </section>
      )}
      <p className="text-[13px] font-semibold">
        Cost, margin and stock value aren&apos;t sent to the cashier role.
      </p>
    </>
  );
}

function Figure({ term, value }: { term: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-[13px] font-extrabold uppercase">{term}</p>
      <p className="break-words text-2xl font-extrabold tabular-nums lg:text-3xl">{value}</p>
    </div>
  );
}
