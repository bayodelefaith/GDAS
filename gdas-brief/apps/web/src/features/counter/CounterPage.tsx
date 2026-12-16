import type { ReactNode } from 'react';
import { Link } from 'react-router';
import {
  ArrowLeftRight,
  FileText,
  HandCoins,
  LayoutDashboard,
  LogOut,
  type LucideIcon,
  Moon,
  PauseCircle,
  ShoppingCart,
  Stethoscope,
  Trash2,
  Truck,
} from 'lucide-react';
import { addBusinessDays, deliveriesDue } from '@gdas/shared';
import { ErrorNote, Loading } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { LockNote } from '@/components/ui/leaf';
import { useAuth } from '@/lib/auth';
import { clock, date, naira } from '@/lib/format';
import { useGet } from '@/lib/query';
import { cn } from '@/lib/utils';
import { type CounterData, useCounterStore } from './shared';
import { type OpenOrder, StoreToday } from './StoreToday';

type Tone = 'brand' | 'info' | 'warn' | 'plain' | 'danger';

/**
 * One quick action (templates/store-home.html "Quick actions"): a tinted icon, the action, and a short line when there is
 * something to say. A till left open from an earlier day turns "Close the day" red.
 */
export function QuickAction({
  to,
  tone,
  icon: Icon,
  title,
  hint,
}: {
  to: string;
  tone: Tone;
  icon: LucideIcon;
  title: string;
  hint?: ReactNode;
}) {
  return (
    <Link
      to={to}
      className={cn(
        'flex min-h-[92px] flex-col justify-between gap-3 rounded-[14px] p-3.5 no-underline transition-colors',
        tone === 'danger'
          ? 'bg-danger text-white hover:brightness-110'
          : 'bg-surface-2 text-ink hover:bg-surface-3',
      )}
    >
      <span
        className={cn(
          'grid size-9 place-items-center rounded-[10px]',
          tone === 'danger' ? 'bg-white/15 text-white' : `list-ico ${tone}`,
        )}
      >
        <Icon className="size-[18px]" aria-hidden />
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="text-[14.5px] font-medium">{title}</span>
        {hint && (
          <span className={cn('text-[11.5px]', tone === 'danger' ? 'text-white/85' : 'text-ink-3')}>
            {hint}
          </span>
        )}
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
 * The cashier's home on the counter tablet (templates/store-home.html): their shift, today at this store, quick actions
 * (only the ones this person may use), stock running low, deliveries and follow-ups, and credit customers with balances
 * due. Selling prices only: no cost or margin.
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
  const held = useGet<{ items: unknown[] }>(
    '/sales/held',
    { locationId },
    { enabled: Boolean(locationId) && can('create', 'Sale') },
  );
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
  const heldCount = held.data?.items.length ?? 0;
  const advises = Boolean(me?.isAdvisor && can('create', 'Consultation'));

  const shiftCard = c && (
    <section
      aria-label="My till today"
      className="leaf-card leaf-card-hero flex h-full flex-col p-[18px]"
    >
      <div className="card-head">
        <div>
          <h2 className="card-title">My shift</h2>
          <p className="card-sub text-white/80">
            {c.shift
              ? `Opened ${clock(c.shift.openedAt)}${
                  c.shift.openingFloat ? ` · float ${naira(c.shift.openingFloat)}` : ''
                }`
              : 'Selling prices only'}
          </p>
        </div>
        <span className="chip bg-white/20 text-white">
          <span aria-hidden="true">●</span>
          {c.shift ? 'Open' : 'Closed'}
        </span>
      </div>
      <p className="text-xs text-white/85">Expected cash in drawer</p>
      <p
        className={cn(
          'mb-3 mt-1.5 break-words font-light tracking-[-0.03em] tabular-nums',
          c.shift ? 'text-[34px]' : 'text-2xl',
        )}
      >
        {c.shift ? naira(c.shift.expectedCashNow) : 'No till open'}
      </p>
      {c.shift?.fromEarlierDay && (
        <p className="mb-3 text-[12.5px] font-medium">
          <span aria-hidden="true">● </span>
          {dayWords(c.shift.openedOn, c.today)} is still open
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {heldCount > 0 && (
          <Link
            to="/sales?held=1"
            className="inline-flex min-h-10 items-center gap-1.5 rounded-[9px] bg-white/15 px-3 text-[12.5px] font-medium text-white no-underline hover:bg-white/25"
          >
            <PauseCircle className="size-4" aria-hidden />
            Resume held cart ({heldCount})
          </Link>
        )}
        {c.shift && can('update', 'Shift') ? (
          <Link
            to="/sales?close=1"
            className="inline-flex min-h-10 items-center gap-1.5 rounded-[9px] bg-white px-3 text-[12.5px] font-medium text-brand-text no-underline hover:bg-white/90"
          >
            <LogOut className="size-4" aria-hidden />
            Close shift
          </Link>
        ) : (
          !c.shift &&
          can('create', 'Sale') && (
            <Link
              to="/sales"
              className="inline-flex min-h-10 items-center rounded-[9px] bg-white px-3 text-[12.5px] font-medium text-brand-text no-underline"
            >
              Open the till
            </Link>
          )
        )}
      </div>
      <dl className="mt-auto grid grid-cols-2 gap-3 border-t border-white/20 pt-3">
        <Figure term="My sales today" value={c.mySales.sales} />
        <Figure term="Takings" value={naira(c.mySales.takings)} />
      </dl>
    </section>
  );

  const quickActions = (
    <section className="leaf-card p-[18px]" aria-labelledby="counter-actions">
      <h2 id="counter-actions" className="card-title mb-3.5">
        Quick actions
      </h2>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fill,minmax(150px,1fr))]">
        {can('create', 'Sale') && (
          <QuickAction
            to="/sales"
            tone="brand"
            icon={ShoppingCart}
            title="New sale"
            hint="Scan or search · cash, transfer, POS or credit"
          />
        )}
        {advises && (
          <QuickAction
            to="/advisory/consultations/new"
            tone="brand"
            icon={Stethoscope}
            title="New consultation"
            hint="Crop, poultry or livestock problem"
          />
        )}
        {canReceive && (
          <QuickAction
            to="/purchasing/receiving"
            tone="info"
            icon={Truck}
            title="Receive goods"
            hint={
              due > 0
                ? `${due} ${due === 1 ? 'delivery' : 'deliveries'} expected today`
                : 'Nothing expected today'
            }
          />
        )}
        {can('create', 'Transfer') && (
          <QuickAction
            to={waiting > 0 ? '/inventory/transfers?incoming=true' : '/inventory/transfers/new'}
            tone="info"
            icon={ArrowLeftRight}
            title="Request transfer"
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
        {can('create', 'StockAdjustment') && (
          <QuickAction
            to="/inventory/adjustments/new"
            tone="warn"
            icon={Trash2}
            title="Record spoilage"
          />
        )}
        {can('create', 'Expense') && (
          <QuickAction
            to="/finance/expenses/new"
            tone="plain"
            icon={FileText}
            title="Expense report"
          />
        )}
        {can('read', 'Customer') && (
          <QuickAction
            to="/customers"
            tone="brand"
            icon={HandCoins}
            title="Take credit payment"
            hint="Find customer by name or phone"
          />
        )}
        {c?.shift && can('update', 'Shift') && (
          <QuickAction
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
  );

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
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link to="/">
              <LayoutDashboard aria-hidden /> My dashboard
            </Link>
          </Button>
          {advises && (
            <Button asChild variant="outline">
              <Link to="/advisory/consultations/new">
                <Stethoscope aria-hidden /> New consultation
              </Link>
            </Button>
          )}
          {can('create', 'Sale') && (
            <Button asChild variant="dark">
              <Link to="/sales">
                <ShoppingCart aria-hidden /> New sale
              </Link>
            </Button>
          )}
        </div>
      </header>
      {counter.isPending && locationId && <Loading />}
      <ErrorNote error={counter.error} />

      <StoreToday
        locationId={locationId}
        orders={open.data?.items ?? []}
        due={due}
        lead={shiftCard || null}
        actions={quickActions}
      />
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
      <dd className="break-words text-lg font-medium tabular-nums">{value}</dd>
    </div>
  );
}
