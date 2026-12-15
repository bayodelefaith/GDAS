import { useState } from 'react';
import { Link } from 'react-router';
import { ConfirmDialog, ErrorNote } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { LockedField } from '@/components/ui/leaf';
import { SendButton } from '@/components/ui/send-button';
import { date, dateTime, label, naira, qty } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';
import { sentAny } from '@/lib/utils';
import { DocumentButton } from '../common/DocumentButton';
import { Facts, Panel } from '../farms/shared';
import { type Order, type OrderLine, SourceSelect, useIsManager } from './shared';
import { PhotoPicker, PhotoStrip, SignaturePad } from '@/components/common/PhotoPicker';
import { useWaitingPaths } from '@/offline/outbox';
import { type PendingFile, pendingFiles } from '@/offline/queue';
import { businessDate } from '@gdas/shared';

const today = () => businessDate();
const refresh = { invalidate: ['/supply-orders', '/delivery-trips', '/invoices', '/harvests'] };

// ------------------------------------------------------------------------------------------------ sourcing

interface Available {
  allocationId: string;
  harvestNumber: string;
  farmName: string;
  cropName: string;
  qtyKg: string;
}

function AddCollection({ order, line }: { order: Order; line: OrderLine }) {
  const manager = useIsManager();
  const [from, setFrom] = useState<'source' | 'farm'>('source');
  const [sourceId, setSourceId] = useState('');
  const [allocationId, setAllocationId] = useState('');
  const [kg, setKg] = useState('');
  const [waste, setWaste] = useState('');
  const [grade, setGrade] = useState('');
  const [price, setPrice] = useState('');
  const [pickupPhotos, setPickupPhotos] = useState<string[]>([]);
  const [pickupKept, setPickupKept] = useState<PendingFile[]>([]);
  const clearCollection = () => {
    setKg('');
    setWaste('');
    setGrade('');
    setPrice('');
    setAllocationId('');
    setPickupPhotos([]);
    setPickupKept([]);
  };
  const avail = useGet<{ items: Available[] }>('/supply-orders/available-from-farms', undefined, {
    enabled: from === 'farm',
  });
  const add = useAction(
    () => ({
      path: `/supply-orders/${order.id}/lines/${line.id}/sourcings`,
      body:
        from === 'farm'
          ? { harvestAllocationId: allocationId, collectedAt: today() }
          : {
              sourceId,
              collectedAt: today(),
              qtyCollectedKg: kg,
              wasteAtPickupKg: waste || '0',
              ...(grade.trim() ? { grade: grade.trim() } : {}),
              ...(manager && price ? { purchasePricePerKg: price } : {}),
              photoFileIds: pickupPhotos,
            },
    }),
    {
      ...refresh,
      onSuccess: clearCollection,
      offline: {
        label: () =>
          from === 'farm'
            ? `${order.number}: ${line.productName} collected from our farm`
            : `${order.number}: ${kg} kg of ${line.productName} collected`,
        files: () => pendingFiles('photoFileIds', 'supply-photo', pickupKept),
        onQueued: clearCollection,
      },
    },
  );
  const valid = from === 'farm' ? !!allocationId : !!sourceId && !!kg && Number(kg) > 0;
  return (
    <form
      className="mt-3 grid items-end gap-3 border-t pt-3 sm:grid-cols-6"
      onSubmit={(e) => {
        e.preventDefault();
        add.mutate();
      }}
    >
      <Field label="Collected from" htmlFor={`f-${line.id}`}>
        <Select
          id={`f-${line.id}`}
          value={from}
          onChange={(e) => setFrom(e.target.value as typeof from)}
        >
          <option value="source">A source</option>
          <option value="farm">Our farms</option>
        </Select>
      </Field>
      {from === 'source' ? (
        <>
          <Field label="Source" htmlFor={`s-${line.id}`}>
            <SourceSelect id={`s-${line.id}`} value={sourceId} onChange={setSourceId} />
          </Field>
          <Field label="Kilograms" htmlFor={`k-${line.id}`}>
            <Input
              id={`k-${line.id}`}
              inputMode="decimal"
              value={kg}
              onChange={(e) => setKg(e.target.value)}
            />
          </Field>
          <Field label="Sorted out (kg)" htmlFor={`w-${line.id}`}>
            <Input
              id={`w-${line.id}`}
              inputMode="decimal"
              value={waste}
              onChange={(e) => setWaste(e.target.value)}
            />
          </Field>
          {manager ? (
            <Field label="Price per kg (₦)" htmlFor={`p-${line.id}`}>
              <Input
                id={`p-${line.id}`}
                inputMode="decimal"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </Field>
          ) : (
            <Field label="Grade" htmlFor={`g-${line.id}`}>
              <Input id={`g-${line.id}`} value={grade} onChange={(e) => setGrade(e.target.value)} />
            </Field>
          )}
        </>
      ) : (
        <Field label="Set aside by a farm" htmlFor={`a-${line.id}`} className="sm:col-span-3">
          <Select
            id={`a-${line.id}`}
            value={allocationId}
            onChange={(e) => setAllocationId(e.target.value)}
          >
            <option value="">
              {avail.data?.items.length === 0 ? 'Nothing is available' : 'Choose…'}
            </option>
            {avail.data?.items.map((a) => (
              <option key={a.allocationId} value={a.allocationId}>
                {a.farmName}, {a.cropName}: {qty(a.qtyKg)} kg ({a.harvestNumber})
              </option>
            ))}
          </Select>
        </Field>
      )}
      {from === 'source' && (
        <div className="sm:col-span-6">
          <PhotoPicker
            purpose="supply-photo"
            label="Photo at pickup (optional)"
            value={pickupPhotos}
            onChange={setPickupPhotos}
            pending={pickupKept}
            onPending={setPickupKept}
          />
        </div>
      )}
      <Button type="submit" disabled={!valid || add.isPending}>
        Add collection
      </Button>
      <div className="sm:col-span-6">
        <ErrorNote error={add.error} />
      </div>
    </form>
  );
}

export function SourcingPanel({ order }: { order: Order }) {
  const manager = useIsManager();
  const sourcings = order.lines.flatMap((l) => l.sourcings);
  // Prices come from the API only for roles that may see them: follow what arrived, not the role.
  const showMoney = sentAny(sourcings, 'purchasePricePerKg', 'totalPurchaseCost');
  const early = order.status === 'ORDERED' || order.status === 'SOURCED';
  const [pricing, setPricing] = useState<Record<string, string>>({});
  const remove = useAction<unknown, string>(
    (sid) => ({ path: `/supply-sourcings/${sid}/remove`, body: { reason: 'Recorded by mistake' } }),
    refresh,
  );
  const setPrice = useAction<unknown, string>(
    (sid) => ({
      path: `/supply-sourcings/${sid}/price`,
      method: 'PATCH',
      body: { purchasePricePerKg: pricing[sid] },
    }),
    refresh,
  );
  return (
    <Panel title="What was asked for, and what has been collected">
      {sourcings.length > 0 && !showMoney && (
        <LockedField className="mb-4">
          What was paid for the produce isn&apos;t sent to your role.
        </LockedField>
      )}
      {order.lines.map((l) => (
        <div key={l.id} className="mb-5">
          <p className="mb-2 text-sm font-medium">
            {l.productName}: {qty(l.qtyRequestedKg)} kg asked for, {qty(l.qtySourcedKg)} kg good so
            far
          </p>
          {l.sourcings.length > 0 && (
            <Table>
              <thead>
                <tr>
                  <Th>Source</Th>
                  <Th>Day</Th>
                  <Th>Collected (kg)</Th>
                  <Th>Sorted out (kg)</Th>
                  <Th>Good (kg)</Th>
                  {showMoney && <Th>Price per kg</Th>}
                  {showMoney && <Th>Cost</Th>}
                  <Th />
                </tr>
              </thead>
              <tbody>
                {l.sourcings.map((s) => (
                  <tr key={s.id}>
                    <Td>
                      {s.sourceName}
                      {s.sourceType === 'OWN_FARM' && (
                        <span className="text-xs text-muted-foreground"> (our farm)</span>
                      )}
                    </Td>
                    <Td>{date(s.collectedAt)}</Td>
                    <Td>{qty(s.qtyCollectedKg)}</Td>
                    <Td>{qty(s.wasteAtPickupKg)}</Td>
                    <Td>{qty(s.goodKg)}</Td>
                    {showMoney && (
                      <Td>
                        {s.purchasePricePerKg ? (
                          naira(s.purchasePricePerKg)
                        ) : !manager ? (
                          '—'
                        ) : (
                          <span className="inline-flex items-center gap-1">
                            <Input
                              aria-label={`Price per kg for ${s.sourceName}`}
                              className="h-8 w-24"
                              inputMode="decimal"
                              value={pricing[s.id] ?? ''}
                              onChange={(e) =>
                                setPricing((p) => ({ ...p, [s.id]: e.target.value }))
                              }
                            />
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={!pricing[s.id]}
                              onClick={() => setPrice.mutate(s.id)}
                            >
                              Set
                            </Button>
                          </span>
                        )}
                      </Td>
                    )}
                    {showMoney && <Td>{s.totalPurchaseCost ? naira(s.totalPurchaseCost) : '—'}</Td>}
                    <Td className="text-right">
                      {early && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={remove.isPending}
                          onClick={() => remove.mutate(s.id)}
                        >
                          Remove
                        </Button>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          {early && <AddCollection order={order} line={l} />}
        </div>
      ))}
      <ErrorNote error={remove.error ?? setPrice.error} />
    </Panel>
  );
}

// ------------------------------------------------------------------------------------------------ holding, trips and waste

export function TransportPanel({ order }: { order: Order }) {
  const [lineId, setLineId] = useState('');
  const [kg, setKg] = useState('');
  const [stage, setStage] = useState('TRANSIT');
  const [wasteKg, setWasteKg] = useState('');
  const [reason, setReason] = useState('');
  const hold = useAction(
    () => ({ path: `/supply-orders/${order.id}/hold`, body: { lines: [{ lineId, kg }] } }),
    {
      ...refresh,
      onSuccess: () => setKg(''),
      offline: {
        label: () =>
          `${order.number}: ${kg} kg of ${order.lines.find((l) => l.id === lineId)?.productName ?? 'produce'} kept in holding`,
        onQueued: () => setKg(''),
      },
    },
  );
  const [wastePhotos, setWastePhotos] = useState<string[]>([]);
  const [wasteKept, setWasteKept] = useState<PendingFile[]>([]);
  const clearWaste = () => {
    setWasteKg('');
    setReason('');
    setWastePhotos([]);
    setWasteKept([]);
  };
  const waste = useAction(
    () => ({
      path: `/supply-orders/${order.id}/waste`,
      body: { lineId, stage, qtyKg: wasteKg, reason: reason.trim(), photoFileIds: wastePhotos },
    }),
    {
      ...refresh,
      onSuccess: clearWaste,
      offline: {
        label: () =>
          `${order.number}: ${wasteKg} kg of ${order.lines.find((l) => l.id === lineId)?.productName ?? 'produce'} wasted (${reason.trim().slice(0, 40)})`,
        files: () => pendingFiles('photoFileIds', 'supply-photo', wasteKept),
        onQueued: clearWaste,
      },
    },
  );
  const open = ['ORDERED', 'SOURCED', 'DISPATCHED'].includes(order.status);
  if (order.status === 'CANCELLED') return null;
  return (
    <Panel
      title="Holding, trips and waste"
      actions={
        (order.status === 'SOURCED' || order.status === 'DISPATCHED') && (
          <Button asChild size="sm">
            <Link to={`/supply/trips/new?order=${order.id}`}>Start a trip</Link>
          </Button>
        )
      }
    >
      {order.trips.length === 0 ? (
        <p className="mb-3 text-sm text-muted-foreground">Nothing has gone out yet.</p>
      ) : (
        <ul className="mb-3 text-sm">
          {order.trips.map((t) => (
            <li key={t.id}>
              <Link className="underline" to={`/supply/trips/${t.id}`}>
                {t.tripNumber}
              </Link>{' '}
              on {date(t.tripDate)}: {qty(t.dispatchedKg)} kg
            </li>
          ))}
        </ul>
      )}
      {order.waste.length > 0 && (
        <p className="mb-3 text-sm text-muted-foreground">
          Waste recorded:{' '}
          {order.waste.map((w) => `${label(w.stage).toLowerCase()} ${qty(w.qtyKg)} kg`).join(', ')}
        </p>
      )}
      {open && (
        <div className="grid gap-4 border-t pt-3 lg:grid-cols-2">
          <form
            className="grid items-end gap-3 sm:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              hold.mutate();
            }}
          >
            <Field label="Keep overnight" htmlFor="h-line">
              <Select id="h-line" value={lineId} onChange={(e) => setLineId(e.target.value)}>
                <option value="">Which produce…</option>
                {order.lines.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.productName}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Kilograms" htmlFor="h-kg">
              <Input
                id="h-kg"
                inputMode="decimal"
                value={kg}
                onChange={(e) => setKg(e.target.value)}
              />
            </Field>
            <Button type="submit" variant="outline" disabled={!lineId || !kg || hold.isPending}>
              Put in holding
            </Button>
            <div className="sm:col-span-3">
              <ErrorNote error={hold.error} />
            </div>
          </form>
          <form
            className="grid items-end gap-3 sm:grid-cols-4"
            onSubmit={(e) => {
              e.preventDefault();
              waste.mutate();
            }}
          >
            <Field label="Waste" htmlFor="w-stage">
              <Select id="w-stage" value={stage} onChange={(e) => setStage(e.target.value)}>
                <option value="TRANSIT">On the road</option>
                <option value="HOLDING">In holding</option>
              </Select>
            </Field>
            <Field label="Kilograms" htmlFor="w-kg">
              <Input
                id="w-kg"
                inputMode="decimal"
                value={wasteKg}
                onChange={(e) => setWasteKg(e.target.value)}
              />
            </Field>
            <Field label="Why" htmlFor="w-why">
              <Input id="w-why" value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <Button
              type="submit"
              variant="outline"
              disabled={!lineId || !wasteKg || !reason.trim() || waste.isPending}
            >
              Record waste
            </Button>
            <div className="sm:col-span-4">
              <p className="text-xs text-muted-foreground">Uses the produce chosen on the left.</p>
              <PhotoPicker
                purpose="supply-photo"
                label="Photos of the waste (optional)"
                value={wastePhotos}
                onChange={setWastePhotos}
                pending={wasteKept}
                onPending={setWasteKept}
              />
              <ErrorNote error={waste.error} />
            </div>
          </form>
        </div>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------------------------------------ delivery

export function DeliveryPanel({ order }: { order: Order }) {
  const [rows, setRows] = useState<Record<string, { delivered: string; rejected: string }>>({});
  const [who, setWho] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [deliveryPhotos, setDeliveryPhotos] = useState<string[]>([]);
  const [signature, setSignature] = useState<string | null>(null);
  const [deliveryKept, setDeliveryKept] = useState<PendingFile[]>([]);
  const [signatureKept, setSignatureKept] = useState<File | null>(null);
  const waitingPaths = useWaitingPaths();
  const deliveryWaiting = waitingPaths.has(`/supply-orders/${order.id}/delivery`);
  const deliver = useAction(
    () => ({
      path: `/supply-orders/${order.id}/delivery`,
      body: {
        receivedByName: who.trim(),
        ...(phone.trim() ? { receivedByPhone: phone.trim() } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
        ...(signature ? { signatureFileId: signature } : {}),
        photoFileIds: deliveryPhotos,
        lines: order.lines
          .filter((l) => Number(l.qtyDispatchedKg) > 0)
          .map((l) => ({
            lineId: l.id,
            qtyDeliveredKg: rows[l.id]?.delivered || '0',
            qtyRejectedKg: rows[l.id]?.rejected || '0',
          })),
      },
    }),
    {
      ...refresh,
      offline: {
        label: () => `${order.number}: delivered, received by ${who.trim()}`,
        files: () => [
          ...pendingFiles('photoFileIds', 'supply-photo', deliveryKept),
          ...pendingFiles('signatureFileId', 'signature', signatureKept),
        ],
      },
    },
  );
  if (deliveryWaiting && !order.acceptance)
    return (
      <Panel title="Delivery">
        <p className="text-[13px] text-ink-3">
          The delivery is recorded on this phone and is sent by itself when there is signal.
        </p>
      </Panel>
    );
  if (order.acceptance)
    return (
      <Panel title="Delivered">
        <Facts
          items={[
            [
              'Received by',
              `${order.acceptance.receivedByName}${order.acceptance.receivedByPhone ? `, ${order.acceptance.receivedByPhone}` : ''}`,
            ],
            ['When', dateTime(order.acceptance.deliveredAt)],
            ...order.lines.map(
              (l) =>
                [
                  l.productName,
                  `${qty(l.qtyDeliveredKg ?? '0')} kg delivered, ${qty(l.qtyRejectedKg ?? '0')} turned away, ${qty(l.qtyAcceptedKg ?? '0')} accepted`,
                ] as [string, string],
            ),
          ]}
        />
        {order.acceptance.notes && (
          <p className="mt-2 text-sm text-muted-foreground">{order.acceptance.notes}</p>
        )}
        <div className="mt-3 grid gap-3">
          <PhotoStrip ids={order.acceptance.photoFileIds} label="Photos at delivery" />
          <PhotoStrip
            ids={order.acceptance.signatureFileId ? [order.acceptance.signatureFileId] : []}
            label="Receiver’s signature"
          />
        </div>
      </Panel>
    );
  if (order.status !== 'DISPATCHED') return null;
  const sent = order.lines.filter((l) => Number(l.qtyDispatchedKg) > 0);
  return (
    <Panel title="Record the delivery">
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          deliver.mutate();
        }}
      >
        <Table>
          <thead>
            <tr>
              <Th>Produce</Th>
              <Th>Sent (kg)</Th>
              <Th>Delivered (kg)</Th>
              <Th>Turned away (kg)</Th>
            </tr>
          </thead>
          <tbody>
            {sent.map((l) => (
              <tr key={l.id}>
                <Td>{l.productName}</Td>
                <Td>{qty(l.qtyDispatchedKg)}</Td>
                <Td>
                  <Input
                    aria-label={`Delivered of ${l.productName}`}
                    className="w-28"
                    inputMode="decimal"
                    value={rows[l.id]?.delivered ?? ''}
                    onChange={(e) =>
                      setRows((r) => ({
                        ...r,
                        [l.id]: { delivered: e.target.value, rejected: r[l.id]?.rejected ?? '' },
                      }))
                    }
                  />
                </Td>
                <Td>
                  <Input
                    aria-label={`Turned away of ${l.productName}`}
                    className="w-28"
                    inputMode="decimal"
                    value={rows[l.id]?.rejected ?? ''}
                    onChange={(e) =>
                      setRows((r) => ({
                        ...r,
                        [l.id]: { delivered: r[l.id]?.delivered ?? '', rejected: e.target.value },
                      }))
                    }
                  />
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Received by" htmlFor="d-who">
            <Input id="d-who" value={who} onChange={(e) => setWho(e.target.value)} />
          </Field>
          <Field label="Their phone" htmlFor="d-phone">
            <Input id="d-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </Field>
          <Field label="Notes" htmlFor="d-notes">
            <Input id="d-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </div>
        <PhotoPicker
          purpose="supply-photo"
          label="Photos at delivery (optional)"
          value={deliveryPhotos}
          onChange={setDeliveryPhotos}
          pending={deliveryKept}
          onPending={setDeliveryKept}
        />
        <SignaturePad onChange={setSignature} onPending={setSignatureKept} />
        <ErrorNote error={deliver.error} />
        <div>
          <Button
            type="submit"
            disabled={!who.trim() || sent.some((l) => !rows[l.id]?.delivered) || deliver.isPending}
          >
            Record delivery
          </Button>
        </div>
      </form>
    </Panel>
  );
}

// ------------------------------------------------------------------------------------------------ money (Admin and Operations Manager)

export function MoneyPanel({ order }: { order: Order }) {
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [email, setEmail] = useState('');
  const [confirmSend, setConfirmSend] = useState(false);
  const [storeCosts, setStoreCosts] = useState<Record<string, string>>({});
  const setAll = useAction(
    () => ({
      path: `/supply-orders/${order.id}/prices`,
      body: {
        lines: Object.entries(prices)
          .filter(([, v]) => v)
          .map(([lineId, pricePerKg]) => ({ lineId, pricePerKg })),
      },
    }),
    { ...refresh, onSuccess: () => setPrices({}) },
  );
  const send = useAction(
    () => ({
      path: `/supply-orders/${order.id}/send-invoice`,
      body: email.trim() ? { email: email.trim() } : {},
    }),
    refresh,
  );
  const store = useAction(
    () => ({
      path: `/supply-orders/${order.id}/store-cost`,
      body: {
        reason: 'Cost set by the office',
        lines: Object.entries(storeCosts)
          .filter(([, v]) => v)
          .map(([lineId, unitCost]) => ({ lineId, unitCost })),
      },
    }),
    refresh,
  );
  const r = order.result;
  const external = order.destinationType === 'EXTERNAL_BUYER';
  const invoiced = order.status === 'INVOICED' || order.status === 'PAID';
  return (
    <Panel title="Money">
      {external && !invoiced && order.status !== 'CANCELLED' && (
        <form
          className="mb-4 grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setAll.mutate();
          }}
        >
          <p className="text-sm font-medium">What the buyer pays per kilogram</p>
          <div className="grid gap-3 sm:grid-cols-3">
            {order.lines.map((l) => (
              <Field key={l.id} label={`${l.productName} (₦ per kg)`} htmlFor={`pp-${l.id}`}>
                <Input
                  id={`pp-${l.id}`}
                  inputMode="decimal"
                  placeholder={l.pricePerKg ? naira(l.pricePerKg) : ''}
                  value={prices[l.id] ?? ''}
                  onChange={(e) => setPrices((p) => ({ ...p, [l.id]: e.target.value }))}
                />
              </Field>
            ))}
          </div>
          <ErrorNote error={setAll.error} />
          <div>
            <Button
              type="submit"
              variant="outline"
              disabled={!Object.values(prices).some(Boolean) || setAll.isPending}
            >
              Save prices
            </Button>
          </div>
        </form>
      )}
      {r && (
        <Facts
          items={[
            ['Bought', naira(r.purchaseCost)],
            ['Delivery', naira(r.deliveryCost)],
            ['Total cost', naira(r.totalCost)],
            ['Accepted', `${qty(r.acceptedKg)} kg`],
            ['Cost per kg accepted', r.costPerKgAccepted ? naira(r.costPerKgAccepted) : null],
            ['Waste', `${qty(r.wasteKg)} kg${r.wastePct ? ` (${r.wastePct}%)` : ''}`],
            ...(external
              ? ([
                  ['Revenue', r.revenue ? naira(r.revenue) : null],
                  ['Profit', r.profit ? naira(r.profit) : null],
                ] as [string, string | null][])
              : []),
          ]}
        />
      )}
      {order.trips.length > 0 && (
        <p className="mt-3 text-sm text-muted-foreground">
          Trip cost is entered on the trip.{' '}
          {order.trips.map((t) => (
            <Link key={t.id} className="underline" to={`/supply/trips/${t.id}`}>
              {t.tripNumber}{' '}
            </Link>
          ))}
        </p>
      )}
      {invoiced && order.invoiceId && (
        <div className="mt-4 grid gap-3 border-t pt-3">
          <div className="flex flex-wrap items-end gap-3">
            <DocumentButton kind="INVOICE" entityId={order.invoiceId}>
              Invoice PDF
            </DocumentButton>
            <Field
              label="Send to (email)"
              htmlFor="inv-email"
              hint="Leave empty to use the buyer's email."
            >
              <Input
                id="inv-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            <SendButton
              label="Send the invoice"
              ready
              pending={send.isPending}
              sentAt={send.isSuccess ? new Date(send.submittedAt) : null}
              onClick={() => setConfirmSend(true)}
            />
          </div>
          <ConfirmDialog
            open={confirmSend}
            title="Send the invoice?"
            body={
              <>
                The invoice for {order.number}
                {r?.revenue ? (
                  <>
                    {' '}
                    for <b>{naira(r.revenue)}</b>
                  </>
                ) : null}{' '}
                goes to <b>{order.customerName ?? 'the buyer'}</b> at{' '}
                <b>{email.trim() || "the buyer's email on file"}</b>. It is sent by email with the
                PDF attached, and cannot be called back.
              </>
            }
            confirmLabel="Send the invoice"
            busy={send.isPending}
            onCancel={() => setConfirmSend(false)}
            onConfirm={() => send.mutate(undefined, { onSettled: () => setConfirmSend(false) })}
          />
          {send.isSuccess && (
            <p role="status" className="text-sm text-ok-fg">
              The invoice has been queued to send.
            </p>
          )}
          <ErrorNote error={send.error} />
        </div>
      )}
      {!external && order.transferId && order.status === 'DELIVERED' && (
        <form
          className="mt-4 grid gap-3 border-t pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            store.mutate();
          }}
        >
          <p className="text-sm font-medium">
            Cost per kilogram the store receives it at (until the store has received it)
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            {order.lines.map((l) => (
              <Field key={l.id} label={`${l.productName} (₦ per kg)`} htmlFor={`sc-${l.id}`}>
                <Input
                  id={`sc-${l.id}`}
                  inputMode="decimal"
                  value={storeCosts[l.id] ?? ''}
                  onChange={(e) => setStoreCosts((s) => ({ ...s, [l.id]: e.target.value }))}
                />
              </Field>
            ))}
          </div>
          <ErrorNote error={store.error} />
          <div>
            <Button
              type="submit"
              variant="outline"
              disabled={!Object.values(storeCosts).some(Boolean) || store.isPending}
            >
              Save cost
            </Button>
          </div>
        </form>
      )}
    </Panel>
  );
}
