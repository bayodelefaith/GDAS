import { useState } from 'react';
import { Plus } from 'lucide-react';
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
import { LockedField } from '@/components/ui/nb';
import { useAuth } from '@/lib/auth';
import { date, naira, qty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { sentAny } from '@/lib/utils';
import { FarmSelect, Panel, StatusPill, useFarms } from './shared';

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
}

export function FarmSalesPage() {
  const { me } = useAuth();
  const manager = me?.role === 'ADMIN' || me?.role === 'OPS_MANAGER';
  const { farms } = useFarms();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const list = useGet<Page<FarmSale>>('/farm-sales', { status, page, pageSize: 25 });
  // Prices come from the API only for roles that may see them: follow what arrived, not the role.
  const showMoney = sentAny(list.data?.items ?? [], 'unitPrice', 'total', 'net');
  const [adding, setAdding] = useState(false);
  const [farmId, setFarmId] = useState('');
  const [day, setDay] = useState(new Date().toISOString().slice(0, 10));
  const [kg, setKg] = useState('');
  const [buyer, setBuyer] = useState('');
  const [market, setMarket] = useState('');
  const [agent, setAgent] = useState('');
  const [pricing, setPricing] = useState<FarmSale | null>(null);
  const [price, setPrice] = useState('');
  const [fee, setFee] = useState('');
  const [transport, setTransport] = useState('');
  const [cancelling, setCancelling] = useState<FarmSale | null>(null);
  const [reason, setReason] = useState('');
  const farm = farmId || (farms.length === 1 ? farms[0]!.id : '');

  const create = useAction(
    () => ({
      path: '/farm-sales',
      body: {
        farmId: farm,
        date: day,
        qtySold: kg,
        buyerName: buyer.trim(),
        ...(market.trim() ? { marketDestination: market.trim() } : {}),
        ...(agent.trim() ? { agentName: agent.trim() } : {}),
      },
    }),
    {
      invalidate: ['/farm-sales'],
      onSuccess: () => {
        setAdding(false);
        setKg('');
        setBuyer('');
        setMarket('');
        setAgent('');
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
      },
    }),
    {
      invalidate: ['/farm-sales'],
      onSuccess: () => {
        setPricing(null);
        setPrice('');
        setFee('');
        setTransport('');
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
            <Field label="Kilograms" htmlFor="fs-kg">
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
              <Button type="submit" disabled={!farm || !kg || !buyer.trim() || create.isPending}>
                Save sale
              </Button>
              <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Panel>
      )}
      <div className="mb-4 max-w-xs">
        <Select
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
      </div>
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
                <Td>
                  <StatusPill status={s.status} />
                </Td>
                <Td className="whitespace-nowrap text-right">
                  {manager && s.status !== 'CANCELLED' && (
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
        body={`${pricing ? qty(pricing.qtySold) : ''} kg. The total, and what is left after the agent and transport, are worked out.`}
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
