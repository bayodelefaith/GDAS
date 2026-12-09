import type { ReactNode } from 'react';
import { Link } from 'react-router';
import {
  ArrowLeftRight,
  ArrowUpRight,
  HandCoins,
  LayoutDashboard,
  type LucideIcon,
  Moon,
  ShoppingCart,
  Stethoscope,
  Truck,
} from 'lucide-react';
import { addBusinessDays, deliveriesDue } from '@gdas/shared';
import { ErrorNote, Loading } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { LockNote } from '@/components/ui/nb';
import { useAuth } from '@/lib/auth';
import { date, naira } from '@/lib/format';
import { useGet } from '@/lib/query';
import { cn } from '@/lib/utils';
import { type CounterData, useCounterStore } from './shared';
import { type OpenOrder, StoreToday } from './StoreToday';

type Tone = 'brand' | 'plain' | 'danger';

const TONE: Record<Tone, string> = {
  brand: 'bg-brand text-white hover:bg-brand-hover',
  plain: 'bg-surface-2 text-ink hover:bg-surface-3',
  danger: 'bg-danger text-white hover:brightness-110',
};
const ICON_TONE: Record<Tone, string> = {
  brand: 'bg-white/15 text-white',
  plain: 'list-ico brand',
  danger: 'bg-white/15 text-white',
};

/** One quick action (template "Quick actions"): an icon, the action and a line saying what it is for. Never under 120px. */
function Tile({
  to,
  tone,
  icon: Icon,
  title,
  hint,
  big,
  className,
}: {
  to: string;
  tone: Tone;
  icon: LucideIcon;
  title: string;
  hint: ReactNode;
  /** The main action: bigger, and green. */
  big?: boolean;
  className?: string;
}) {
  return (
    <Link
      to={to}
      className={cn(
        'flex min-h-[120px] flex-col justify-between gap-3 rounded-[14px] p-4 no-underline transition-colors',
        TONE[tone],
        className,
      )}
    >
      <span className="flex items-start justify-between gap-2">
        <span className={cn('grid size-10 place-items-center rounded-[11px]', ICON_TONE[tone])}>
          <Icon className={big ? 'size-6' : 'size-[18px]'} aria-hidden />
        </span>
        <ArrowUpRight className="size-4 opacity-60" aria-hidden />
      </span>
      <span className="flex flex-col gap-1">
        <span
          className={
            big ? 'text-[26px] font-semibold tracking-[-0.02em]' : 'text-[15px] font-medium'
          }
        >
          {title}
        </span>
        <span
          className={cn(
            'text-[12.5px]',
            tone === 'plain' ? 'text-ink-3' : 'text-white/85',
            big && 'text-[13.5px]',
          )}
        >
          {hint}
        </span>
      </span>
    </Link>
  );
}

/** "Yesterday (24 Nov)" for the day before today, otherwise the date. */
function dayWords(day: string, today: string): string {
  const short = date(day).replace(/ \d{4}$/, '');
  return day === addBusinessDays(today, -1) ? `Yesterday (${short})` : date(day);
}

/** Good morning / afternoon / evening by business time (Africa/Lagos). */
function greeting(): string {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Lagos',
      hour: '2-digit',
      hour12: false,
    }).format(new Date()),
  );
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

/**
 * The cashier's home on the counter tablet (templates/store-home.html): their till today, then big quick actions, only the ones
 * this person may use. Selling prices only: no cost or margin.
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
  const open = useGet<{ items: OpenOrder[] }>('/goods-receipts/open-orders', undefined, {
    enabled: canReceive,
  });
  const c = counter.data;
  const due = c
    ? deliveriesDue(
        (open.data?.items ?? []).map((o) => o.promisedDate ?? o.expectedDate),
        c.today,
      )
    : 0;
  const others = allLocations.filter((l) => l.type === 'STORE' && l.id !== locationId);
  // Requests other places have made of this store, not yet sent (docs/14 D12).
  const incoming = useGet<{ total: number }>(
    '/transfers',
    { incoming: 'true', pageSize: 1 },
    { enabled: can('create', 'Transfer') },
  );
  const waiting = incoming.data?.total ?? 0;
  const place = allLocations.find((l) => l.id === locationId);

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="page-title">
            {greeting()}
            {me ? `, ${me.name.split(' ')[0]}` : ''}
          </h1>
          <p className="mt-1 text-[13px] text-ink-3">
            {place ? `${place.name} · ` : ''}
            {date(new Date())} · WAT
          </p>
        </div>
        <Button asChild variant="outline">
          <Link to="/">
            <LayoutDashboard aria-hidden /> My dashboard
          </Link>
        </Button>
      </header>
      {counter.isPending && locationId && <Loading />}
      <ErrorNote error={counter.error} />

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 lg:gap-4">
        {c && (
          <section
            aria-label="My till today"
            className="nb-card nb-card-hero flex flex-col p-[18px] lg:col-span-4 lg:self-start"
          >
            <div className="card-head">
              <div>
                <h2 className="card-title">My till today</h2>
                <p className="card-sub text-white/80">Selling prices only</p>
              </div>
              <span className="chip bg-white/20 text-white">
                <span aria-hidden="true">●</span>
                {c.shift ? 'Open' : 'Closed'}
              </span>
            </div>
            <p className="text-xs text-white/85">Cash in drawer</p>
            <p
              className={cn(
                'mb-3.5 mt-1.5 break-words font-light tracking-[-0.03em] tabular-nums',
                c.shift ? 'text-[34px]' : 'text-2xl',
              )}
            >
              {c.shift ? naira(c.shift.expectedCashNow) : 'No till open'}
            </p>
            <dl className="mt-auto grid grid-cols-2 gap-3 border-t border-white/20 pt-3">
              <Figure term="My sales today" value={c.mySales.sales} />
              <Figure term="Takings" value={naira(c.mySales.takings)} />
            </dl>
          </section>
        )}

        <section
          className={cn('nb-card p-[18px]', c ? 'lg:col-span-8' : 'lg:col-span-12')}
          aria-labelledby="counter-actions"
        >
          <div className="card-head">
            <h2 id="counter-actions" className="card-title">
              What do you need to do?
            </h2>
          </div>
          <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3">
            {can('create', 'Sale') && (
              <Tile
                to="/sales"
                tone="brand"
                icon={ShoppingCart}
                title="New sale"
                hint="Scan or search · cash, transfer, POS or credit"
                big
                className="col-span-2 min-h-[150px] md:row-span-2 md:min-h-[250px]"
              />
            )}
            {me?.isAdvisor && can('create', 'Consultation') && (
              <Tile
                to="/advisory/consultations/new"
                tone="plain"
                icon={Stethoscope}
                title="Advise a farmer"
                hint="Crop, poultry or livestock problem"
              />
            )}
            {can('read', 'Customer') && (
              <Tile
                to="/customers"
                tone="plain"
                icon={HandCoins}
                title="Take credit payment"
                hint="Find customer by name or phone"
              />
            )}
            {canReceive && (
              <Tile
                to="/purchasing/receiving"
                tone="plain"
                icon={Truck}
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
                to={waiting > 0 ? '/inventory/transfers?incoming=true' : '/inventory/transfers/new'}
                tone="plain"
                icon={ArrowLeftRight}
                title="Transfer stock"
                hint={
                  waiting > 0 ? (
                    <span className="font-medium">
                      <span aria-hidden="true">▲ </span>
                      {waiting} {waiting === 1 ? 'request' : 'requests'} from other places waiting
                    </span>
                  ) : others.length === 1 ? (
                    `Send to or request from ${others[0]!.name}`
                  ) : (
                    'Send to or request from another store'
                  )
                }
              />
            )}
            {c?.shift && can('update', 'Shift') && (
              <Tile
                to="/sales?close=1"
                tone={c.shift.fromEarlierDay ? 'danger' : 'plain'}
                icon={Moon}
                title="Close the day"
                hint={
                  c.shift.fromEarlierDay ? (
                    <span className="font-medium">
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
        </section>
      </div>
      {c && locationId && (
        <StoreToday locationId={locationId} orders={open.data?.items ?? []} due={due} />
      )}
      <p className="flex flex-wrap items-center gap-2 text-[12.5px] text-ink-3">
        <LockNote>Cashier view</LockNote>
        Cost, margin and stock value aren&apos;t sent to the cashier role.
      </p>
    </>
  );
}

function Figure({ term, value }: { term: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-white/85">{term}</dt>
      <dd className="break-words text-xl font-medium tabular-nums">{value}</dd>
    </div>
  );
}
