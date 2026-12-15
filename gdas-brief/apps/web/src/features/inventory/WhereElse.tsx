import { MapPin } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { ErrorNote, Loading } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth';
import { date, qty } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';

export interface WherePlace {
  locationId: string;
  locationName: string;
  type: string;
  qtyOnHand: string;
  heldForCustomers: string;
  nearestExpiry: string | null;
}
export interface WhereHarvest {
  harvestId: string;
  number: string;
  date: string;
  farmName: string;
  locationId: string;
  cropName: string;
  remaining: string;
}
export interface WhereItem {
  productId: string;
  name: string;
  baseUom: string;
  places: WherePlace[];
  harvests: WhereHarvest[];
}

/**
 * "Where else is it?" (docs/13 C1, docs/14 D11): every store and farm that has the product, with the nearest expiry and
 * anything kept there for referred customers, plus produce harvested at a farm and not yet shared out. Quantities only.
 *
 * From `here` (the store you are at) you can ask a place for it ("Request from…", a transfer form already filled in) or
 * send the customer there ("Refer the customer", with an optional hold).
 */
export function WhereElsePanel({
  productId,
  here,
  customerName,
  consultationId,
}: {
  productId: string;
  /** The store you are working at; the other places are offered for a request or a referral. */
  here?: string | undefined;
  customerName?: string | undefined;
  consultationId?: string | undefined;
}) {
  const navigate = useNavigate();
  const { can } = useAuth();
  const q = useGet<{ items: WhereItem[] }>('/stock/where', { productIds: productId });
  const [referring, setReferring] = useState<WherePlace | WhereHarvest | null>(null);
  const [howMany, setHowMany] = useState('');
  const [who, setWho] = useState(customerName ?? '');
  const [hold, setHold] = useState(true);
  const [done, setDone] = useState<string | null>(null);
  // D31: produce not yet shared out is asked for from the farm; the Admin approves.
  const [asking, setAsking] = useState<WhereHarvest | null>(null);
  const [askKg, setAskKg] = useState('');
  const askProduce = useAction(
    () => ({
      path: `/harvests/${asking!.harvestId}/requests`,
      body: { locationId: here, productId, qty: askKg.trim() },
    }),
    {
      invalidate: ['/stock/where', '/approvals'],
      onSuccess: () => {
        setDone(`Asked ${asking!.farmName} for ${askKg.trim()} kg. The Admin approves it.`);
        setAsking(null);
        setAskKg('');
      },
    },
  );
  const refer = useAction(
    () => ({
      path: '/referrals',
      body: {
        fromLocationId: here,
        toLocationId: referring!.locationId,
        productId,
        ...(howMany.trim() ? { qty: howMany.trim() } : {}),
        ...(who.trim() ? { customerName: who.trim() } : {}),
        ...(consultationId ? { consultationId } : {}),
        hold,
      },
    }),
    {
      invalidate: ['/stock/where', '/referrals'],
      onSuccess: () => {
        setDone(
          `Customer sent to ${'locationName' in referring! ? referring.locationName : referring!.farmName}${hold ? ', with the quantity kept for them' : ''}.`,
        );
        setReferring(null);
        setHowMany('');
      },
    },
  );

  if (q.isPending) return <Loading label="Looking at the other places…" />;
  if (q.error) return <ErrorNote error={q.error} />;
  const item = q.data?.items[0];
  if (!item) return <p className="text-sm text-ink-3">This item is not stocked anywhere.</p>;
  const others = item.places.filter((p) => p.locationId !== here);
  const canRefer = Boolean(here) && can('create', 'Sale');
  const canRequest = Boolean(here) && can('create', 'Transfer');
  const request = (fromLocationId: string) =>
    void navigate('/inventory/transfers/new', {
      state: {
        products: [
          {
            id: item.productId,
            sku: '',
            name: item.name,
            baseUom: item.baseUom,
            allowDecimalQty: true,
            tracksBatch: false,
            isActive: true,
            type: '',
            category: { id: '', name: '', kind: '' },
          },
        ],
        toLocationId: here,
        fromLocationId,
      },
    });
  const unit = item.baseUom.toLowerCase();

  return (
    <div className="grid gap-3">
      {done && (
        <p role="status" className="rounded-[10px] bg-ok-bg px-3 py-2 text-sm text-ok-fg">
          {done}
        </p>
      )}
      {others.length === 0 && item.harvests.length === 0 && (
        <p className="text-sm text-ink-3">No other store or farm has any.</p>
      )}
      {others.length > 0 && (
        <ul className="grid gap-2" aria-label={`Other places with ${item.name}`}>
          {others.map((p) => (
            <Row
              key={p.locationId}
              title={p.locationName}
              detail={
                <>
                  {qty(p.qtyOnHand)} {unit}
                  {p.type === 'FARM' ? ' · farm' : ''}
                  {p.nearestExpiry ? ` · nearest expiry ${date(p.nearestExpiry)}` : ''}
                  {p.heldForCustomers !== '0'
                    ? ` · ${qty(p.heldForCustomers)} kept for customers`
                    : ''}
                </>
              }
            >
              {canRequest && (
                <Button size="sm" variant="outline" onClick={() => request(p.locationId)}>
                  Request from {p.locationName}
                </Button>
              )}
              {canRefer && (
                <Button size="sm" variant="ghost" onClick={() => setReferring(p)}>
                  Refer the customer
                </Button>
              )}
            </Row>
          ))}
        </ul>
      )}
      {item.harvests.length > 0 && (
        <ul className="grid gap-2" aria-label="Harvested, not yet shared out">
          {item.harvests.map((h) => (
            <Row
              key={h.harvestId}
              title={`${h.farmName}: ${h.cropName}`}
              detail={`${qty(h.remaining)} kg harvested ${date(h.date)} and not yet shared out (${h.number})`}
            >
              {canRequest && (
                <Button size="sm" variant="outline" onClick={() => setAsking(h)}>
                  Ask {h.farmName} for it
                </Button>
              )}
              {canRefer && (
                <Button size="sm" variant="ghost" onClick={() => setReferring(h)}>
                  Refer the customer
                </Button>
              )}
            </Row>
          ))}
        </ul>
      )}
      {asking && (
        <form
          className="grid gap-2 rounded-[12px] border border-line p-3"
          onSubmit={(e) => {
            e.preventDefault();
            askProduce.mutate();
          }}
        >
          <p className="text-sm font-medium">
            Ask {asking.farmName} for {asking.cropName} (up to {qty(asking.remaining)} kg)
          </p>
          <label className="grid gap-1 text-[13px]">
            How many kg
            <Input inputMode="decimal" value={askKg} onChange={(e) => setAskKg(e.target.value)} />
          </label>
          <p className="text-[12px] text-ink-3">
            The Admin approves it; the farm then sends it to this store as {item.name}.
          </p>
          <ErrorNote error={askProduce.error} />
          <div className="flex gap-2">
            <Button type="submit" disabled={askProduce.isPending || !askKg.trim()}>
              Send the request
            </Button>
            <Button type="button" variant="ghost" onClick={() => setAsking(null)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {referring && (
        <form
          className="grid gap-2 rounded-[12px] border border-line p-3"
          onSubmit={(e) => {
            e.preventDefault();
            refer.mutate();
          }}
        >
          <p className="text-sm font-medium">
            Send the customer to{' '}
            {'locationName' in referring ? referring.locationName : referring.farmName}
          </p>
          <label className="grid gap-1 text-[13px]">
            Customer (optional)
            <Input value={who} onChange={(e) => setWho(e.target.value)} />
          </label>
          <label className="grid gap-1 text-[13px]">
            How many {unit} (optional)
            <Input
              inputMode="decimal"
              value={howMany}
              onChange={(e) => setHowMany(e.target.value)}
            />
          </label>
          <label className="flex min-h-11 items-center gap-2 text-[13px]">
            <input
              type="checkbox"
              className="size-5 accent-[var(--brand)]"
              checked={hold}
              onChange={(e) => setHold(e.target.checked)}
            />
            Ask them to keep it for the customer for a day
          </label>
          <ErrorNote error={refer.error} />
          <div className="flex gap-2">
            <Button type="submit" disabled={refer.isPending}>
              Record the referral
            </Button>
            <Button type="button" variant="ghost" onClick={() => setReferring(null)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

function Row({
  title,
  detail,
  children,
}: {
  title: string;
  detail: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] bg-surface-2 px-3 py-2">
      <div>
        <p className="text-sm font-medium">{title}</p>
        <p className="text-[12.5px] text-ink-3">{detail}</p>
      </div>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </li>
  );
}

/** A button that opens "Where else is it?" in a sheet, for any product row. */
export function WhereElseButton({
  productId,
  productName,
  here,
  label: text = 'Where else is it?',
  customerName,
  consultationId,
}: {
  productId: string;
  productName: string;
  here?: string | undefined;
  label?: string;
  customerName?: string | undefined;
  consultationId?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      if (typeof d.showModal === 'function') d.showModal();
      else d.setAttribute('open', '');
    }
    if (!open && d.open) {
      if (typeof d.close === 'function') d.close();
      else d.removeAttribute('open');
    }
  }, [open]);
  return (
    <>
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
        <MapPin aria-hidden /> {text}
      </Button>
      <dialog
        ref={ref}
        aria-label={`Where else is ${productName}?`}
        onCancel={() => setOpen(false)}
        className="m-auto mb-0 max-h-[92dvh] w-full max-w-none rounded-t-[22px] border-0 bg-surface p-0 text-ink shadow-[var(--shadow-lg)] backdrop:bg-[rgba(13,16,12,.38)] sm:mb-auto sm:w-[min(36rem,calc(100vw-2rem))] sm:rounded-[20px]"
      >
        {open && (
          <div className="grid gap-4 p-[22px] pb-[calc(22px+env(safe-area-inset-bottom))]">
            <h2 className="text-lg font-semibold tracking-[-0.01em]">
              Where else is {productName}?
            </h2>
            <WhereElsePanel
              productId={productId}
              here={here}
              customerName={customerName}
              consultationId={consultationId}
            />
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Close
            </Button>
          </div>
        )}
      </dialog>
    </>
  );
}
