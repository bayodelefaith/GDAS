import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Plus } from 'lucide-react';
import { FARM_SALE_PAY_METHODS, businessDate, dec, farmSaleTotals } from '@gdas/shared';
import {
  ConfirmDialog,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
} from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Field, Select, Table, Td, Textarea, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { LockedField } from '@/components/ui/leaf';
import { useAuth } from '@/lib/auth';
import { date, label, naira, qty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { sentAny } from '@/lib/utils';
import type { HarvestRow } from './HarvestPanel';
import { FarmFilter, FarmSelect, Panel, StatusPill, useFarms } from './shared';
import { useUrlState } from '@/lib/url-state';

interface FarmSale {
  id: string;
  number: string;
  date: string;
  farmName: string;
  qtySold: string;
  buyerName: string | null;
  customerName: string | null;
  marketDestination: string | null;
  agentName: string | null;
  status: string;
  fromHarvest: boolean;
  /** Admin and Operations Manager only. */
  unitPrice?: string | null;
  total?: string | null;
  agentFee?: string | null;
  logisticsCost?: string | null;
  net?: string | null;
  amountPaid?: string | null;
  paymentMethod?: string | null;
  invoiceNumber?: string | null;
  invoiceStatus?: string | null;
  invoiceBalance?: string | null;
  customerId?: string | null;
}

const MONEY = /^\d{1,16}(\.\d{1,2})?$/;

/** What the price comes to, what is still owed, and that an invoice will be raised for it (docs/14 D6). */
function PriceSummary({
  sale,
  price,
  fee,
  transport,
  paid,
}: {
  sale: FarmSale | null;
  price: string;
  fee: string;
  transport: string;
  paid: string;
}) {
  if (!sale || !MONEY.test(price)) return null;
  const t = farmSaleTotals(
    sale.qtySold,
    price,
    MONEY.test(fee) ? fee : '0',
    MONEY.test(transport) ? transport : '0',
  );
  const owed = dec(t.total).minus(MONEY.test(paid) ? paid : t.total);
  return (
    <div role="status" className="rounded-[10px] bg-surface-2 px-3 py-2 text-sm">
      Total <b>{naira(t.total)}</b>.{' '}
      {owed.gt(0) ? (
        sale.customerId ? (
          <>
            <b>{naira(owed.toFixed(2))}</b> is still owed: an invoice will be raised for it, if the
            customer is approved for credit and within their limit.
          </>
        ) : (
          <>
            <b>{naira(owed.toFixed(2))}</b> is still owed, but selling on credit needs a registered
            customer. Record the full payment instead.
          </>
        )
      ) : owed.lt(0) ? (
        <>The amount paid is more than the total.</>
      ) : (
        <>Paid in full.</>
      )}
    </div>
  );
}

export function FarmSalesPage() {
  const { me } = useAuth();
  const manager = me?.role === 'ADMIN' || me?.role === 'OPS_MANAGER';
  const { farms } = useFarms();
  // The dashboard links here with ?status=RECORDED (sales waiting for a price, docs/14 D5).
  const [params] = useSearchParams();
  const [status, setStatus] = useUrlState('status', params.get('status') ?? '');
  const [page, setPage] = useUrlState('page', 1);
  const [farmFilter, setFarmFilter] = useUrlState('farmFilter', '');
  const [from, setFrom] = useUrlState('from', '');
  const [to, setTo] = useUrlState('to', '');
  const list = useGet<Page<FarmSale>>('/farm-sales', {
    status,
    farmId: farmFilter || undefined,
    from: from || undefined,
    to: to || undefined,
    page,
    pageSize: 25,
  });
  // Prices come from the API only for roles that may see them: follow what arrived, not the role.
  const showMoney = sentAny(list.data?.items ?? [], 'unitPrice', 'total', 'net');
  const [adding, setAdding] = useState(false);
  const [farmId, setFarmId] = useState('');
  const [day, setDay] = useState(businessDate());
  const [harvestId, setHarvestId] = useState('');
  const [why, setWhy] = useState('');
  const [kg, setKg] = useState('');
  const [buyer, setBuyer] = useState('');
  const [market, setMarket] = useState('');
  const [agent, setAgent] = useState('');
  const [pricing, setPricing] = useState<FarmSale | null>(null);
  const [price, setPrice] = useState('');
  const [fee, setFee] = useState('');
  const [transport, setTransport] = useState('');
  const [paid, setPaid] = useState('');
  const [method, setMethod] = useState<string>('CASH');
  const [cancelling, setCancelling] = useState<FarmSale | null>(null);
  const [reason, setReason] = useState('');
  const farm = farmId || (farms.length === 1 ? farms[0]!.id : '');
  // A sale starts from the harvest it came from, so it is checked against what is left (docs/13 #7, docs/14 D7).
  const harvests = useGet<Page<HarvestRow>>(
    '/harvests',
    { farmId: farm, pageSize: 50 },
    { enabled: adding && Boolean(farm) },
  );
  const open = (harvests.data?.items ?? []).filter((h) => dec(h.remaining).gt(0));
  const harvest = open.find((h) => h.id === harvestId);
  const loose = harvestId === 'NONE';

  const clearSale = () => {
    setAdding(false);
    setKg('');
    setHarvestId('');
    setWhy('');
    setBuyer('');
    setMarket('');
    setAgent('');
  };
  const create = useAction(
    () => ({
      path: '/farm-sales',
      body: {
        farmId: farm,
        date: day,
        ...(loose ? { reason: why.trim() } : { harvestId }),
        qtySold: kg,
        buyerName: buyer.trim(),
        ...(market.trim() ? { marketDestination: market.trim() } : {}),
        ...(agent.trim() ? { agentName: agent.trim() } : {}),
      },
    }),
    {
      invalidate: ['/farm-sales'],
      onSuccess: () => clearSale(),
      offline: {
        label: () => `Farm sale: ${qty(kg)} to ${buyer.trim()} on ${date(day)}`,
        onQueued: () => clearSale(),
      },
    },
  );
  const doPrice = useAction(
    () => ({
      path: `/farm-sales/${pricing!.id}/price`,
      body: {
        unitPrice: price,
        ...(fee ? { agentFee: fee } : {}),
        ...(transport ? { logisticsCost: transport } : {}),
        ...(paid !== '' ? { amountPaid: paid } : {}),
        paymentMethod: method,
      },
    }),
    {
      invalidate: ['/farm-sales'],
      onSuccess: () => {
        setPricing(null);
        setPrice('');
        setFee('');
        setTransport('');
        setPaid('');
      },
    },
  );
  const doCancel = useAction(
    () => ({ path: `/farm-sales/${cancelling!.id}/cancel`, body: { reason } }),
    {
      invalidate: ['/farm-sales'],
      onSuccess: () => {
        setCancelling(null);
        setReason('');
      },
    },
  );

  return (
    <section>
      <PageHeader
        title="Farm sales"
        description={
          manager
            ? 'Produce sold at the farm or in a market. Price each one once it is recorded.'
            : 'Produce sold at the farm or in a market. Record who bought it and how much; the office prices it.'
        }
        actions={
          !adding && (
            <Button onClick={() => setAdding(true)}>
              <Plus aria-hidden /> Record a sale
            </Button>
          )
        }
      />
      {adding && (
        <Panel title="New sale">
          <form
            className="grid gap-3 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            {farms.length > 1 && (
              <Field label="Farm" htmlFor="farm">
                <FarmSelect value={farm} onChange={setFarmId} />
              </Field>
            )}
            <Field label="Day" htmlFor="fs-day">
              <Input id="fs-day" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
            </Field>
            <Field label="From which harvest" htmlFor="fs-harvest">
              <Select
                id="fs-harvest"
                value={harvestId}
                onChange={(e) => setHarvestId(e.target.value)}
              >
                <option value="">Choose…</option>
                {open.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.number} · {h.cropName} · {qty(h.remaining)} kg left
                  </option>
                ))}
                {manager && <option value="NONE">No recorded harvest</option>}
              </Select>
            </Field>
            {loose && (
              <Field label="Why there is no harvest" htmlFor="fs-why" className="sm:col-span-2">
                <Input id="fs-why" value={why} onChange={(e) => setWhy(e.target.value)} />
              </Field>
            )}
            <Field
              label="Kilograms"
              htmlFor="fs-kg"
              hint={harvest ? `${qty(harvest.remaining)} kg left to share out.` : undefined}
            >
              <Input
                id="fs-kg"
                inputMode="decimal"
                value={kg}
                onChange={(e) => setKg(e.target.value)}
              />
            </Field>
            <Field label="Who bought it" htmlFor="fs-buyer">
              <Input id="fs-buyer" value={buyer} onChange={(e) => setBuyer(e.target.value)} />
            </Field>
            <Field label="Market or place" htmlFor="fs-market">
              <Input id="fs-market" value={market} onChange={(e) => setMarket(e.target.value)} />
            </Field>
            <Field label="Agent" htmlFor="fs-agent">
              <Input id="fs-agent" value={agent} onChange={(e) => setAgent(e.target.value)} />
            </Field>
            <div className="sm:col-span-3">
              <ErrorNote error={create.error} />
            </div>
            <div className="flex gap-2 sm:col-span-3">
              <Button
                type="submit"
                disabled={
                  !farm ||
                  !kg ||
                  !buyer.trim() ||
                  !(harvest || (loose && why.trim().length >= 5)) ||
                  create.isPending
                }
              >
                Save sale
              </Button>
              <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Panel>
      )}
      <FarmFilter
        value={farmFilter}
        onChange={(v) => {
          setPage(1);
          setFarmFilter(v);
        }}
      >
        <Field label="Status" htmlFor="fs-status" className="w-56">
          <Select
            id="fs-status"
            aria-label="Status"
            value={status}
            onChange={(e) => {
              setPage(1);
              setStatus(e.target.value);
            }}
          >
            <option value="">All sales</option>
            <option value="RECORDED">Waiting for a price</option>
            <option value="PRICED">Priced</option>
            <option value="CANCELLED">Cancelled</option>
          </Select>
        </Field>
        <Field label="From" htmlFor="fs-from" className="w-44">
          <Input
            id="fs-from"
            type="date"
            value={from}
            onChange={(e) => {
              setPage(1);
              setFrom(e.target.value);
            }}
          />
        </Field>
        <Field label="To" htmlFor="fs-to" className="w-44">
          <Input
            id="fs-to"
            type="date"
            value={to}
            onChange={(e) => {
              setPage(1);
              setTo(e.target.value);
            }}
          />
        </Field>
      </FarmFilter>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data?.items.length === 0 && <Empty title="No farm sales" />}
      {list.data && list.data.items.length > 0 && !showMoney && (
        <LockedField className="mb-4">
          Prices, totals and what is left after costs aren&apos;t sent to your role.
        </LockedField>
      )}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Sale</Th>
              <Th>Day</Th>
              <Th>Buyer</Th>
              <Th>Kilograms</Th>
              {showMoney && <Th>Price per kg</Th>}
              {showMoney && <Th>Total</Th>}
              {showMoney && <Th>Left after agent and transport</Th>}
              {showMoney && <Th>Paid</Th>}
              <Th>Status</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((s) => (
              <tr key={s.id}>
                <Td>
                  {s.number}
                  <div className="text-xs text-muted-foreground">{s.farmName}</div>
                </Td>
                <Td>{date(s.date)}</Td>
                <Td>
                  {s.customerName ?? s.buyerName}
                  <div className="text-xs text-muted-foreground">
                    {[s.marketDestination, s.agentName].filter(Boolean).join(', ')}
                  </div>
                </Td>
                <Td>{qty(s.qtySold)}</Td>
                {showMoney && <Td>{s.unitPrice ? naira(s.unitPrice) : '—'}</Td>}
                {showMoney && <Td>{s.total ? naira(s.total) : '—'}</Td>}
                {showMoney && <Td>{s.net ? naira(s.net) : '—'}</Td>}
                {showMoney && (
                  <Td>
                    {s.amountPaid ? naira(s.amountPaid) : '—'}
                    {s.invoiceNumber && (
                      <div className="text-xs text-muted-foreground">
                        {s.invoiceNumber} · {label(s.invoiceStatus ?? '')} ·{' '}
                        {naira(s.invoiceBalance ?? '0')} owed
                      </div>
                    )}
                  </Td>
                )}
                <Td>
                  <StatusPill status={s.status} />
                </Td>
                <Td className="whitespace-nowrap text-right">
                  {manager && s.status !== 'CANCELLED' && !s.invoiceNumber && (
                    <Button size="sm" variant="outline" onClick={() => setPricing(s)}>
                      {s.status === 'PRICED' ? 'Change price' : 'Price it'}
                    </Button>
                  )}{' '}
                  {s.status !== 'CANCELLED' &&
                    !s.fromHarvest &&
                    (manager || s.status === 'RECORDED') && (
                      <Button size="sm" variant="ghost" onClick={() => setCancelling(s)}>
                        Cancel
                      </Button>
                    )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {list.data && (
        <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} />
      )}

      <ConfirmDialog
        open={pricing !== null}
        title={`Price sale ${pricing?.number ?? ''}`}
        body={`${pricing ? qty(pricing.qtySold) : ''} kg. The total, and what is left after the agent and transport, are worked out. Anything the buyer has not paid becomes an invoice.`}
        confirmLabel="Save price"
        busy={doPrice.isPending}
        onConfirm={() => doPrice.mutate()}
        onCancel={() => setPricing(null)}
      >
        <div className="grid gap-3">
          <Field label="Price per kg (₦)" htmlFor="pr-price">
            <Input
              id="pr-price"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </Field>
          <Field label="Agent's fee (₦)" htmlFor="pr-fee">
            <Input
              id="pr-fee"
              inputMode="decimal"
              value={fee}
              onChange={(e) => setFee(e.target.value)}
            />
          </Field>
          <Field label="Transport (₦)" htmlFor="pr-transport">
            <Input
              id="pr-transport"
              inputMode="decimal"
              value={transport}
              onChange={(e) => setTransport(e.target.value)}
            />
          </Field>
          <Field
            label="Paid at the sale (₦)"
            htmlFor="pr-paid"
            hint="Leave empty if it was paid in full."
          >
            <Input
              id="pr-paid"
              inputMode="decimal"
              value={paid}
              onChange={(e) => setPaid(e.target.value)}
            />
          </Field>
          <Field label="How it was paid" htmlFor="pr-method">
            <Select id="pr-method" value={method} onChange={(e) => setMethod(e.target.value)}>
              {FARM_SALE_PAY_METHODS.map((m) => (
                <option key={m} value={m}>
                  {label(m)}
                </option>
              ))}
            </Select>
          </Field>
          <PriceSummary sale={pricing} price={price} fee={fee} transport={transport} paid={paid} />
          <ErrorNote error={doPrice.error} />
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={cancelling !== null}
        title={`Cancel sale ${cancelling?.number ?? ''}`}
        body="It stops counting. Say why."
        confirmLabel="Cancel the sale"
        destructive
        busy={doCancel.isPending}
        onConfirm={() => doCancel.mutate()}
        onCancel={() => setCancelling(null)}
      >
        <Field label="Why" htmlFor="cs-why">
          <Textarea id="cs-why" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ErrorNote error={doCancel.error} />
      </ConfirmDialog>
    </section>
  );
}
