import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  Banknote,
  Bean,
  Boxes,
  Check,
  ChevronDown,
  ClipboardList,
  FileText,
  FlaskConical,
  LogOut,
  Package,
  Pill,
  ShoppingBasket,
  SprayCan,
  Sprout,
  Syringe,
  Wrench,
  Minus,
  PauseCircle,
  PlayCircle,
  Plus,
  ScanLine,
  Search,
  Trash2,
  UserRound,
  XCircle,
} from 'lucide-react';
import { dec } from '@gdas/shared';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ConfirmDialog, ErrorNote, Loading, PageHeader, Show } from '@/components/common/common';
import { useAuth } from '@/lib/auth';
import { clock, naira, qty as fmtQty } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';
import { cn } from '@/lib/utils';
import { useLocations } from '@/features/inventory/shared';
import { ApprovalPanel, type ApprovalType } from './ApprovalPanel';
import { CustomerPicker } from './CustomerPicker';
import { PayDialog } from './PayDialog';
import { ReceiptScreen } from './ReceiptScreen';
import { CloseShiftPanel, OpenShiftForm, useCurrentShift } from './ShiftPanel';
import { WeightDialog } from './WeightDialog';
import { ScanSheet } from '@/components/common/ScanSheet';
import { WhereElseButton } from '@/features/inventory/WhereElse';
import type { CustomerLite, Discount, LookupItem, Sale, SaleLine } from './types';

type Mode =
  | { kind: 'cart' }
  | { kind: 'customer' }
  | { kind: 'held' }
  | { kind: 'hold' }
  | { kind: 'pay' }
  | { kind: 'approve'; type: ApprovalType; creditAmount?: string }
  | { kind: 'close' }
  | { kind: 'weigh'; item: LookupItem }
  | { kind: 'scan' }
  | { kind: 'receipt'; sale: Sale };

interface LinePayload {
  productId: string;
  packId?: string;
  qty: string;
  discount?: Discount;
}
const payloadOf = (l: SaleLine): LinePayload => ({
  productId: l.productId,
  ...(l.packId ? { packId: l.packId } : {}),
  qty: l.qty,
  ...(l.discountKind && l.discountValue
    ? { discount: { kind: l.discountKind, value: l.discountValue } }
    : {}),
});

export function PosPage() {
  const { me, can } = useAuth();
  const { locations } = useLocations();
  const [chosen, setChosen] = useState('');
  const locationId = chosen || me?.locationIds[0] || locations[0]?.id || '';
  const { shift, isLoading: shiftLoading } = useCurrentShift(locationId);

  const [sale, setSale] = useState<Sale | null>(null);
  // The counter screen opens the till straight on closing the shift (`/sales?close=1`) or on the held carts (`?held=1`).
  const [params] = useSearchParams();
  const [mode, setMode] = useState<Mode>(
    params.get('close') === '1'
      ? { kind: 'close' }
      : params.get('held') === '1'
        ? { kind: 'held' }
        : { kind: 'cart' },
  );
  const [search, setSearch] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  // --- server calls -------------------------------------------------------------------------------------------
  const create = useAction<Sale, void>(() => ({ path: '/sales', body: { locationId } }));
  const setLines = useAction<
    Sale,
    { id: string; lines: LinePayload[]; billDiscount: Discount | null | undefined }
  >(
    (v) => ({
      path: `/sales/${v.id}/lines`,
      method: 'PUT',
      body: { lines: v.lines, ...(v.billDiscount ? { billDiscount: v.billDiscount } : {}) },
    }),
    { onSuccess: setSale },
  );
  const setCustomer = useAction<Sale, { saleId: string; customerId: string | null }>(
    (v) => ({ path: `/sales/${v.saleId}/customer`, body: { customerId: v.customerId } }),
    {
      onSuccess: (s) => {
        setSale(s);
        setMode({ kind: 'cart' });
      },
    },
  );
  const reprice = useAction<Sale, void>(() => ({ path: `/sales/${sale?.id}/reprice` }), {
    onSuccess: setSale,
  });
  const hold = useAction<Sale, string>(
    (heldLabel) => ({ path: `/sales/${sale?.id}`, method: 'PATCH', body: { heldLabel } }),
    {
      invalidate: ['/sales/held'],
      onSuccess: () => {
        setSale(null);
        setMode({ kind: 'cart' });
      },
    },
  );
  const resume = useAction<Sale, string>((id) => ({ path: `/sales/${id}`, method: 'GET' }), {
    onSuccess: (s) => {
      setSale(s);
      setMode({ kind: 'cart' });
    },
  });
  // Closing a cart for good: nothing is sold and no stock moves; the sale is voided with a reason, for the record.
  const [closing, setClosing] = useState<ClosingCart | null>(null);
  const [closeReason, setCloseReason] = useState<string>(CLOSE_REASONS[0]);
  const discard = useAction<Sale, { id: string; reason: string }>(
    (v) => ({ path: `/sales/${v.id}/void`, body: { reason: v.reason } }),
    {
      invalidate: ['/sales/held'],
      onSuccess: (s) => {
        if (sale?.id === s.id) setSale(null);
        setClosing(null);
      },
      success: (_s, v) => ({
        title: 'Cart closed',
        body: `Nothing was sold and no stock moved. Reason: ${v.reason.toLowerCase()}.`,
      }),
    },
  );
  const askToClose = (c: ClosingCart) => {
    discard.reset();
    setCloseReason(CLOSE_REASONS[0]);
    setClosing(c);
  };

  const busy = create.isPending || setLines.isPending;
  const error = create.error ?? setLines.error ?? setCustomer.error ?? reprice.error;

  async function ensureSale(): Promise<Sale> {
    return sale ?? (await create.mutateAsync());
  }
  async function changeLines(
    next: (current: SaleLine[]) => LinePayload[],
    billDiscount: Discount | null | undefined = undefined,
  ) {
    const s = await ensureSale();
    await setLines.mutateAsync({
      id: s.id,
      lines: next(s.lines),
      billDiscount: billDiscount === undefined ? s.billDiscount : billDiscount,
    });
  }
  function addItem(item: LookupItem, packId?: string, qty?: string) {
    // Produce sold by weight is weighed first: the keypad asks for the weight, then adds it.
    if (item.allowDecimalQty && !packId && qty === undefined && item.sellingPrice !== null) {
      setMode({ kind: 'weigh', item });
      return;
    }
    setSearch('');
    setMode({ kind: 'cart' });
    searchRef.current?.focus();
    void changeLines((lines) => {
      const add = qty ?? '1';
      const same = lines.find((l) => l.productId === item.id && (l.packId ?? undefined) === packId);
      if (same) {
        return lines.map((l) =>
          l.id === same.id
            ? { ...payloadOf(l), qty: dec(l.qty).plus(add).toString() }
            : payloadOf(l),
        );
      }
      return [
        ...lines.map(payloadOf),
        { productId: item.id, ...(packId ? { packId } : {}), qty: add },
      ];
    });
  }

  const onScanned = useCallback((code: string) => {
    setMode({ kind: 'cart' });
    setSearch(code);
  }, []);

  // --- keyboard: F2 search, F9 pay ------------------------------------------------------------------------------
  const canPay = Boolean(
    sale &&
    sale.lines.length > 0 &&
    !busy &&
    (!sale.requirements.needsDiscountApproval || sale.requirements.discountApproved) &&
    (!sale.requirements.needsRestrictedApproval || sale.requirements.restrictedApproved),
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        searchRef.current?.focus();
      }
      if (e.key === 'F9' && canPay && mode.kind === 'cart') {
        e.preventDefault();
        setMode({ kind: 'pay' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canPay, mode.kind]);

  // --- gates -----------------------------------------------------------------------------------------------------
  const storeChooser =
    (me?.locationIds.length ?? 0) > 1 || (me?.locationIds.length === 0 && locations.length > 1) ? (
      <Field label="Store" htmlFor="pos-store" className="max-w-56">
        <Select
          id="pos-store"
          value={locationId}
          onChange={(e) => {
            setChosen(e.target.value);
            setSale(null);
          }}
        >
          {locations
            .filter((l) => !me?.locationIds.length || me.locationIds.includes(l.id))
            .map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
        </Select>
      </Field>
    ) : null;

  if (!locationId) return <Loading />;
  if (shiftLoading) return <Loading />;
  if (!shift) {
    return (
      <div>
        <PageHeader title="Point of sale" />
        {storeChooser}
        <div className="mt-4">
          <OpenShiftForm locationId={locationId} />
        </div>
      </div>
    );
  }
  if (shift.status !== 'OPEN') {
    return (
      <div>
        <PageHeader title="Point of sale" />
        <p role="status" className="banner warn">
          Your cash count is waiting for a manager’s approval. You can sell again once the shift is
          closed and a new one is opened.
        </p>
      </div>
    );
  }
  if (mode.kind === 'receipt') {
    return (
      <div>
        <PageHeader title="Point of sale" />
        <ReceiptScreen
          sale={mode.sale}
          onNewSale={() => {
            setSale(null);
            setMode({ kind: 'cart' });
          }}
        />
      </div>
    );
  }
  if (mode.kind === 'close') {
    return (
      <div>
        <PageHeader title="Close shift" back={{ to: '/sales', label: 'Back to the till' }} />
        <CloseShiftPanel
          shift={shift}
          onClosed={() => {
            setSale(null);
            setMode({ kind: 'cart' });
          }}
        />
        <Button variant="outline" className="mt-4" onClick={() => setMode({ kind: 'cart' })}>
          Keep selling
        </Button>
      </div>
    );
  }

  const needsDiscount =
    sale?.requirements.needsDiscountApproval && !sale.requirements.discountApproved;
  const needsRestricted =
    sale?.requirements.needsRestrictedApproval && !sale.requirements.restrictedApproved;

  const storeName = locations.find((l) => l.id === locationId)?.name ?? 'Point of sale';
  const lineCount = sale?.lines.length ?? 0;

  return (
    <div>
      {/* templates/pos.html: the store as the title, the shift and the keys under it. */}
      <PageHeader
        title={storeName}
        badge={
          <span className="chip ok">
            <Check className="size-3" aria-hidden />
            Shift open since {clock(shift.openedAt)}
          </span>
        }
        description={
          <>
            Cashier: {me?.name ?? ''} · Float {naira(shift.openingFloat)}
            <span className="hidden md:inline">
              {' '}
              · <kbd>F2</kbd> search · <kbd>Enter</kbd> add · <kbd>F9</kbd> pay
            </span>
          </>
        }
        actions={
          <>
            {storeChooser}
            <Button variant="outline" size="sm" asChild>
              <Link to="/advisory/prescriptions">
                <ClipboardList aria-hidden />
                Load prescription
              </Link>
            </Button>
            <Button
              variant="outline"
              size="sm"
              aria-label="Held carts"
              onClick={() => setMode({ kind: 'held' })}
            >
              <PauseCircle aria-hidden />
              Held carts
              <HeldCount locationId={locationId} />
            </Button>
            <Button variant="outline" size="sm" onClick={() => setMode({ kind: 'close' })}>
              <LogOut aria-hidden />
              Close shift
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link to="/sales/history">Sales history</Link>
            </Button>
            <Show when={can('approve', 'Shift')}>
              <Button variant="outline" size="sm" asChild>
                <Link to="/sales/shifts">All tills</Link>
              </Button>
            </Show>
          </>
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_410px]">
        <section aria-label="Find products" className="grid min-w-0 content-start gap-3">
          <div className="flex gap-2">
            <label className="flex min-h-12 flex-1 items-center gap-2.5 rounded-[10px] border border-line bg-surface px-3.5 text-ink transition-[border-color,box-shadow] focus-within:border-brand-bright focus-within:shadow-[0_0_0_3px_rgba(76,174,27,.28)]">
              <Search className="size-[17px] shrink-0 text-ink-3" aria-hidden />
              <span className="sr-only">Search product, SKU or scan barcode (F2)</span>
              <input
                id="pos-search"
                ref={searchRef}
                type="search"
                autoFocus
                autoComplete="off"
                placeholder="Search or scan a barcode (F2)"
                className="leaf-bare min-h-11 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-ink-3 md:text-[13.5px] [&::-webkit-search-cancel-button]:appearance-none"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <Button
              variant="outline"
              className="min-h-12 shrink-0 rounded-[10px] px-3.5"
              onClick={() => setMode({ kind: 'scan' })}
            >
              <ScanLine aria-hidden />
              <span className="sr-only sm:not-sr-only">Scan</span>
            </Button>
          </div>
          {search.trim().length < 2 && <FavouritesGrid locationId={locationId} onAdd={addItem} />}
          {search.trim().length < 2 && <BrowseGrid locationId={locationId} onAdd={addItem} />}
          <ProductResults term={search.trim()} locationId={locationId} onAdd={addItem} />
          {sale?.prescription && (sale.itemsFromSlip ?? 0) > 0 && (
            <aside aria-label="Advisory slip" className="banner flex-wrap items-center">
              <FileText className="size-4 shrink-0" aria-hidden />
              <span>
                Advisory slip <strong className="tabular-nums">{sale.prescription.number}</strong>{' '}
                added {sale.itemsFromSlip} {sale.itemsFromSlip === 1 ? 'item' : 'items'}
                {sale.customer ? ` for ${sale.customer.name}` : ''}.
              </span>
              <Link
                to={`/advisory/prescriptions/${sale.prescription.id}`}
                className="ml-auto inline-flex min-h-10 items-center font-medium underline underline-offset-4"
              >
                Open slip
              </Link>
            </aside>
          )}
        </section>

        <section
          aria-label="Cart"
          className="leaf-card grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3 p-[18px] lg:sticky lg:top-[76px]"
        >
          {/* templates/pos.html: "Current sale", its count, then hold and close as icon buttons. */}
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="card-title">Current sale</h2>
              <p className="card-sub">
                {lineCount} {lineCount === 1 ? 'item' : 'items'}
              </p>
            </div>
            <div className="flex gap-1.5">
              <Button
                variant="outline"
                size="icon"
                className="rounded-full"
                aria-label="Hold"
                title="Hold this cart"
                disabled={!sale || lineCount === 0}
                onClick={() => setMode({ kind: 'hold' })}
              >
                <PauseCircle aria-hidden />
              </Button>
              <Button
                variant="outline"
                size="icon"
                className="rounded-full"
                aria-label="Close cart"
                title="Close this cart"
                disabled={!sale}
                onClick={() =>
                  sale &&
                  askToClose({
                    id: sale.id,
                    label: sale.heldLabel,
                    total: sale.total,
                    lines: sale.lines.length,
                  })
                }
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
          </div>
          {!sale?.customer && (
            <button
              type="button"
              className="flex min-h-12 w-full items-center gap-2.5 rounded-[13px] border border-line bg-surface-2 px-3 py-2.5 text-left text-[13px] font-medium"
              onClick={() => setMode({ kind: 'customer' })}
            >
              <UserRound className="size-4 text-ink-3" aria-hidden />
              <span className="flex-1">Add customer</span>
              <ChevronDown className="size-4 text-ink-3" aria-hidden />
            </button>
          )}
          {sale?.customer && (
            <div className="flex items-center gap-2.5 rounded-[13px] border border-line bg-surface-2 px-3 py-2.5 text-xs text-ink-3">
              <span className="avatar" aria-hidden="true">
                {sale.customer.name.trim().charAt(0).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium text-ink">
                  {sale.customer.name}
                </span>
                <span className="block">
                  {sale.customer.phone ?? 'No phone'} ·{' '}
                  <span
                    className={cn(
                      'font-medium',
                      sale.customer.creditStatus === 'APPROVED'
                        ? 'text-brand-text'
                        : sale.customer.creditStatus === 'PAUSED'
                          ? 'text-warn-fg'
                          : '',
                    )}
                  >
                    {sale.customer.creditStatus === 'APPROVED'
                      ? '✓ Credit approved'
                      : sale.customer.creditStatus === 'PAUSED'
                        ? '▲ Credit paused'
                        : 'Cash only'}
                  </span>
                </span>
              </span>
              <span className="grid justify-items-end gap-0.5">
                <Button
                  variant="link"
                  size="sm"
                  className="h-auto p-0"
                  onClick={() => setMode({ kind: 'customer' })}
                >
                  Change
                </Button>
                <Button
                  variant="link"
                  size="sm"
                  className="h-auto p-0"
                  disabled={setCustomer.isPending}
                  onClick={() => setCustomer.mutate({ saleId: sale.id, customerId: null })}
                >
                  Remove customer
                </Button>
              </span>
            </div>
          )}

          {sale && sale.priceChanges.length > 0 && (
            <div role="status" className="banner warn grid gap-2">
              <p>Prices changed since these items were added:</p>
              <ul className="list-disc pl-5">
                {sale.priceChanges.map((p) => (
                  <li key={p.lineNo}>
                    {p.productName}: {naira(p.was)} to {naira(p.now)}
                  </li>
                ))}
              </ul>
              <Button size="sm" onClick={() => reprice.mutate()} disabled={reprice.isPending}>
                Use the new prices
              </Button>
            </div>
          )}

          {!sale || sale.lines.length === 0 ? (
            <p className="rounded-[13px] bg-surface-2 px-4 py-8 text-center text-[13px] text-ink-3">
              The cart is empty. Search for a product to add it.
            </p>
          ) : (
            <ul className="grid" aria-label="Cart items">
              {sale.lines.map((l) => (
                <CartLine
                  key={l.id}
                  line={l}
                  busy={busy}
                  onQty={(q) =>
                    void changeLines((ls) =>
                      ls.map((x) => (x.id === l.id ? { ...payloadOf(x), qty: q } : payloadOf(x))),
                    )
                  }
                  onDiscount={(d) =>
                    void changeLines((ls) =>
                      ls.map((x) => {
                        if (x.id !== l.id) return payloadOf(x);
                        const { discount: _drop, ...rest } = payloadOf(x);
                        return d ? { ...rest, discount: d } : rest;
                      }),
                    )
                  }
                  onRemove={() =>
                    void changeLines((ls) => ls.filter((x) => x.id !== l.id).map(payloadOf))
                  }
                />
              ))}
            </ul>
          )}

          {sale && sale.lines.length > 0 && (
            <>
              <BillDiscount
                value={sale.billDiscount}
                onChange={(d) => void changeLines((ls) => ls.map(payloadOf), d)}
              />
              <dl className="grid gap-1.5 border-t border-line pt-3 text-[13px]">
                <Row term="Subtotal" value={naira(sale.subtotal)} />
                {Number(sale.discountTotal) > 0 && (
                  <Row term="Discounts" value={`−${naira(sale.discountTotal)}`} />
                )}
                <Row term="Total" value={naira(sale.total)} strong />
              </dl>
            </>
          )}

          {(needsDiscount || needsRestricted) && (
            <div role="alert" className="banner warn grid gap-2">
              <p>
                {needsRestricted
                  ? 'A restricted product is in the cart. A manager must approve before you can take payment.'
                  : 'This needs a manager’s approval before you can take payment.'}
              </p>
              <Button
                size="sm"
                onClick={() =>
                  setMode({
                    kind: 'approve',
                    type: needsRestricted ? 'RESTRICTED_PRODUCT' : 'DISCOUNT',
                  })
                }
              >
                Get manager approval
              </Button>
            </div>
          )}
          {sale &&
            sale.requirements.discountApproved &&
            sale.requirements.needsDiscountApproval && <Badge tone="good">Manager approved</Badge>}

          <ErrorNote error={error} />
          {/* The one "do this next" action: green, 60px, full width (templates/pos.html "Pay"). */}
          <Button
            variant="cta"
            size="xl"
            className="w-full"
            disabled={!canPay}
            onClick={() => setMode({ kind: 'pay' })}
          >
            <Banknote aria-hidden />
            Pay {sale ? naira(sale.total) : ''}
            <span className="tag ml-1 border-0 bg-white/15 text-white">F9</span>
          </Button>
          {me?.role === 'STORE_ATTENDANT' && (
            <p className="text-[11.5px] text-ink-3">
              Cost and margin aren&apos;t sent to the cashier role.
            </p>
          )}
        </section>
      </div>

      <Modal
        open={mode.kind === 'weigh'}
        title="Weigh the item"
        onClose={() => setMode({ kind: 'cart' })}
      >
        {mode.kind === 'weigh' && mode.item.sellingPrice !== null && (
          <WeightDialog
            name={mode.item.name}
            unit={mode.item.baseUom}
            unitPrice={mode.item.sellingPrice}
            onAdd={(qty) => addItem(mode.item, undefined, qty)}
            onCancel={() => setMode({ kind: 'cart' })}
          />
        )}
      </Modal>
      <ScanSheet
        open={mode.kind === 'scan'}
        onCode={onScanned}
        onClose={() => setMode({ kind: 'cart' })}
      />
      <Modal
        open={mode.kind === 'customer'}
        title="Customer"
        onClose={() => setMode({ kind: 'cart' })}
      >
        <CustomerPicker
          onPick={async (c: CustomerLite) => {
            const s = await ensureSale();
            setCustomer.mutate({ saleId: s.id, customerId: c.id });
          }}
          onCancel={() => setMode({ kind: 'cart' })}
        />
      </Modal>
      <Modal
        open={mode.kind === 'held'}
        title="Held carts"
        onClose={() => setMode({ kind: 'cart' })}
      >
        <HeldList
          locationId={locationId}
          onResume={(id) => resume.mutate(id)}
          onClose={askToClose}
          error={resume.error}
        />
      </Modal>
      <ConfirmDialog
        open={closing !== null}
        title="Close this cart for good?"
        body={
          closing && (
            <>
              <p>
                <strong>{closing.label || 'This cart'}</strong>
                {closing.lines > 0 && (
                  <>
                    {' '}
                    ({closing.lines} item{closing.lines === 1 ? '' : 's'}, {naira(closing.total)})
                  </>
                )}{' '}
                will be closed and emptied. Nothing is sold and no stock moves.
              </p>
              <p className="mt-2">
                A closed cart cannot be opened again. To keep it for later, use Hold instead.
              </p>
            </>
          )
        }
        confirmLabel="Close cart"
        destructive
        busy={discard.isPending}
        onConfirm={() => closing && discard.mutate({ id: closing.id, reason: closeReason })}
        onCancel={() => setClosing(null)}
      >
        <Field label="Why is it being closed?" htmlFor="close-reason">
          <Select
            id="close-reason"
            value={closeReason}
            onChange={(e) => setCloseReason(e.target.value)}
          >
            {CLOSE_REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </Select>
        </Field>
        <ErrorNote error={discard.error} />
      </ConfirmDialog>
      <Modal
        open={mode.kind === 'hold'}
        title="Hold this cart"
        onClose={() => setMode({ kind: 'cart' })}
      >
        <HoldForm onHold={(l) => hold.mutate(l)} busy={hold.isPending} error={hold.error} />
      </Modal>
      <Modal
        open={mode.kind === 'pay'}
        title="Take payment"
        onClose={() => setMode({ kind: 'cart' })}
      >
        {sale && mode.kind === 'pay' && (
          <PayDialog
            sale={sale}
            onCancel={() => setMode({ kind: 'cart' })}
            onPaid={(done) => setMode({ kind: 'receipt', sale: done })}
            onAskCreditException={(creditAmount) =>
              setMode({ kind: 'approve', type: 'CREDIT_EXCEPTION', creditAmount })
            }
          />
        )}
      </Modal>
      <Modal
        open={mode.kind === 'approve'}
        title="Approval"
        onClose={() => setMode({ kind: 'cart' })}
      >
        {sale && mode.kind === 'approve' && (
          <ApprovalPanel
            sale={sale}
            type={mode.type}
            {...(mode.creditAmount ? { creditAmount: mode.creditAmount } : {})}
            onDone={(s) => {
              setSale(s);
              setMode(mode.type === 'CREDIT_EXCEPTION' ? { kind: 'pay' } : { kind: 'cart' });
            }}
            onCancel={() =>
              setMode(mode.type === 'CREDIT_EXCEPTION' ? { kind: 'pay' } : { kind: 'cart' })
            }
          />
        )}
      </Modal>
    </div>
  );
}

// -------------------------------------------------------------------------------------------------------------------

function Row({ term, value, strong }: { term: string; value: string; strong?: boolean }) {
  return (
    <div
      className={`flex items-baseline justify-between ${strong ? 'pt-1.5 text-[22px] font-semibold tracking-[-0.02em]' : ''}`}
    >
      <dt className={strong ? '' : 'text-ink-3'}>{term}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

/** A native dialog, like ConfirmDialog, but with free content. */
function Modal({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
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
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={onClose}
      className="m-auto mb-0 max-h-[92dvh] w-full max-w-none rounded-t-[22px] border-0 bg-surface p-0 text-ink shadow-[var(--shadow-lg)] backdrop:bg-[rgba(13,16,12,.38)] backdrop:backdrop-blur-[2px] sm:mb-auto sm:w-[min(34rem,calc(100vw-2rem))] sm:rounded-[20px]"
    >
      {open && (
        <div className="grid gap-4 p-[22px] pb-[calc(22px+env(safe-area-inset-bottom))]">
          <h2 className="text-lg font-semibold tracking-[-0.01em]">{title}</h2>
          {children}
        </div>
      )}
    </dialog>
  );
}

function ProductResults({
  term,
  locationId,
  onAdd,
}: {
  term: string;
  locationId: string;
  onAdd: (item: LookupItem, packId?: string) => void;
}) {
  const scan = /^\d{8,}$/.test(term);
  const q = useGet<{ items: LookupItem[] }>(
    '/products/lookup',
    { ...(scan ? { barcode: term } : { q: term }), locationId },
    { enabled: term.length >= 2 },
  );
  // A barcode scanner types the code and presses Enter: add the single exact match straight away.
  const scanned = useRef('');
  useEffect(() => {
    if (scan && q.data?.items.length === 1 && scanned.current !== term) {
      scanned.current = term;
      const item = q.data.items[0]!;
      onAdd(item, item.matchedPackId ?? undefined);
    }
  }, [scan, term, q.data, onAdd]);

  if (term.length < 2) return null;
  if (q.isLoading) return <Loading />;
  if (!q.data?.items.length)
    return <p className="text-[13px] text-ink-3">Nothing found for “{term}”.</p>;
  return (
    <ul className="products" aria-label="Search results">
      {q.data.items.map((p) => (
        <ProductTile key={p.id} p={p} onAdd={onAdd} />
      ))}
    </ul>
  );
}

/**
 * What the till's "Request transfer" hands the new-transfer form: the product, this store as the destination, and the
 * store with the most stock as the source. The quantity is typed there.
 */
function transferPrefill(p: LookupItem) {
  return {
    products: [
      {
        id: p.id,
        sku: p.sku,
        name: p.name,
        baseUom: p.baseUom,
        allowDecimalQty: p.allowDecimalQty,
        tracksBatch: false,
        isActive: true,
        type: '',
        category: { id: '', name: '', kind: '' },
      },
    ],
    toLocationId: p.locationId ?? '',
    fromLocationId: p.otherStores?.[0]?.locationId ?? '',
  };
}

/** The tile's picture for each kind of product (templates/pos.html): an icon on a soft tint. */
const KIND_LOOK: Record<string, { icon: typeof Package; tint: string }> = {
  FERTILIZER: { icon: Package, tint: 'tint-green' },
  SEED: { icon: Bean, tint: 'tint-yellow' },
  AGROCHEMICAL: { icon: FlaskConical, tint: 'tint-blue' },
  GROWTH_BOOSTER: { icon: FlaskConical, tint: 'tint-green' },
  VET_DRUG: { icon: Pill, tint: 'tint-purple' },
  VACCINE: { icon: Syringe, tint: 'tint-purple' },
  FEED: { icon: ShoppingBasket, tint: 'tint-brown' },
  EQUIPMENT: { icon: SprayCan, tint: 'tint-grey' },
  KIT: { icon: Boxes, tint: 'tint-grey' },
  PRODUCE: { icon: Sprout, tint: 'tint-red' },
  SERVICE: { icon: Wrench, tint: 'tint-grey' },
};

/**
 * One product on the till (templates/pos.html): a tinted picture for its kind, the name and how it is sold, then the price
 * and what is left. Pressing the tile adds it. A product sold in more than one pack lists a button per pack instead. Low
 * stock and restricted products say so with a symbol and a word; nothing left makes a dashed tile that says where else
 * there is some and offers a transfer.
 */
function ProductTile({
  p,
  onAdd,
}: {
  p: LookupItem;
  onAdd: (item: LookupItem, packId?: string) => void;
}) {
  const here = p.qtyOnHand;
  const out = here !== null && dec(here).lte(0);
  const low = !out && (p.stockLevel === 'LOW' || p.stockLevel === 'OUT_SOON');
  const byWeight = p.allowDecimalQty;
  const options = [
    ...(p.sellingPrice !== null
      ? [
          {
            key: 'unit',
            name: byWeight ? `per ${p.baseUom.toLowerCase()}` : p.baseUom.toLowerCase(),
            label: `${p.baseUom.toLowerCase()} · ${naira(p.sellingPrice)}`,
            price: p.sellingPrice,
            packId: undefined,
          },
        ]
      : []),
    ...p.packs
      .filter((k) => k.sellingPrice !== null && k.isActive !== false)
      .map((k) => ({
        key: k.id,
        name: k.name,
        label: `${k.name} · ${naira(k.sellingPrice)}`,
        price: k.sellingPrice!,
        packId: k.id,
      })),
  ];
  const others = (p.otherStores ?? []).slice(0, 2);
  const look = KIND_LOOK[p.category?.kind ?? ''] ?? { icon: Package, tint: 'tint-grey' };
  const Icon = look.icon;
  const first = options[0];
  const single = !out && options.length === 1 && first;

  const stock =
    here === null ? null : p.isRestricted ? (
      <span className="chip bad" title="Needs Admin confirmation">
        <span aria-hidden="true">⚠</span>Restricted
      </span>
    ) : low ? (
      <span className="chip warn" title={`Low: ${fmtQty(here, p.baseUom)} left`}>
        <span aria-hidden="true">▼</span>Low · {fmtQty(here, byWeight ? p.baseUom : undefined)}
        <span className="sr-only"> left</span>
      </span>
    ) : (
      <span className="chip">
        {fmtQty(here, byWeight ? p.baseUom : undefined)}
        <span className="sr-only"> in stock</span>
      </span>
    );

  const body = (
    <>
      <span aria-hidden="true" className={cn('thumb', out ? 'tint-grey opacity-60' : look.tint)}>
        <Icon className="size-[30px]" strokeWidth={1.6} />
      </span>
      <span>
        <span className="block text-[13px] font-medium leading-snug">{p.name}</span>
        <span className="block text-[11.5px] text-ink-3">
          {out
            ? `Out here · ${
                others.length > 0
                  ? others.map((o) => `${fmtQty(o.qtyOnHand)} at ${o.locationName}`).join(', ')
                  : 'none in the other stores'
              }`
            : (first?.name ?? p.baseUom.toLowerCase())}
        </span>
      </span>
    </>
  );

  if (single) {
    return (
      <li className="contents">
        <button
          type="button"
          className="product-tile"
          aria-label={`Add ${p.name}, ${first.label}`}
          onClick={() => onAdd(p, first.packId)}
        >
          {body}
          <span className="p-foot">
            <span className="text-[13.5px] font-semibold tabular-nums">
              {naira(first.price)}
              {byWeight && !first.packId && (
                <span className="text-[11.5px] font-normal text-ink-3">
                  /{p.baseUom.toLowerCase()}
                </span>
              )}
            </span>
            {stock}
          </span>
        </button>
      </li>
    );
  }

  return (
    <li
      className={cn(
        'product-tile cursor-default',
        out && 'border-dashed border-line-2 bg-surface-2 text-ink-3',
      )}
    >
      {body}
      {out ? (
        <div className="mt-auto flex flex-wrap gap-1.5 pt-1">
          <Link
            to="/inventory/transfers/new"
            state={transferPrefill(p)}
            className="inline-flex min-h-11 items-center text-[13px] font-medium text-brand-text underline underline-offset-4"
          >
            Request transfer
          </Link>
          {/* Every store and farm, a request or a referral (docs/14 D11). */}
          <WhereElseButton
            productId={p.id}
            productName={p.name}
            here={p.locationId ?? undefined}
            label="Where else?"
          />
        </div>
      ) : options.length > 0 ? (
        <>
          <div className="mt-auto grid gap-1.5">
            {options.map((o) => (
              <Button
                key={o.key}
                variant="outline"
                size="sm"
                className="min-h-11 w-full justify-between font-semibold tabular-nums"
                onClick={() => onAdd(p, o.packId)}
              >
                {o.label}
              </Button>
            ))}
          </div>
          <span className="p-foot">{stock}</span>
        </>
      ) : (
        <span className="p-foot">
          <Badge tone="warn">No price set</Badge>
          {stock}
        </span>
      )}
    </li>
  );
}

function CartLine({
  line,
  busy,
  onQty,
  onDiscount,
  onRemove,
}: {
  line: SaleLine;
  busy: boolean;
  onQty: (q: string) => void;
  onDiscount: (d: Discount | null) => void;
  onRemove: () => void;
}) {
  // What the cashier is typing; null shows the saved quantity.
  const [draft, setDraft] = useState<string | null>(null);
  const qty = draft ?? fmtQty(line.qty);
  const [editing, setEditing] = useState(false);
  const commit = () => {
    if (/^\d{1,15}(\.\d{1,3})?$/.test(qty) && Number(qty) > 0 && qty !== fmtQty(line.qty))
      onQty(qty);
    setDraft(null);
  };
  const step = (by: number) => {
    const next = Number(line.qty) + by;
    if (next > 0) onQty(String(next));
  };
  return (
    <li className="grid gap-2 border-b border-line py-3 last:border-b-0">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[13px] font-medium">{line.productName}</p>
          <p className="text-[11.5px] text-ink-3">
            {line.packName ? `${line.packName} · ` : ''}
            {naira(line.unitPrice)} each
          </p>
        </div>
        <p className="text-[13px] font-semibold tabular-nums">{naira(line.lineTotal)}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="stepper-qty">
          <Button
            variant="secondary"
            size="icon"
            className="size-12 rounded-none"
            aria-label={`Less ${line.productName}`}
            disabled={busy}
            onClick={() => step(-1)}
          >
            <Minus aria-hidden />
          </Button>
          <Input
            aria-label={`Quantity of ${line.productName}`}
            inputMode="decimal"
            className="h-12 w-16 rounded-none border-0 bg-surface px-1 text-center font-semibold tabular-nums focus:shadow-none"
            value={qty}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => e.key === 'Enter' && commit()}
          />
          <Button
            variant="secondary"
            size="icon"
            className="size-12 rounded-none"
            aria-label={`More ${line.productName}`}
            disabled={busy}
            onClick={() => step(1)}
          >
            <Plus aria-hidden />
          </Button>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setEditing((v) => !v)}>
          Discount
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="ml-auto"
          aria-label={`Remove ${line.productName}`}
          onClick={onRemove}
        >
          <Trash2 aria-hidden />
        </Button>
      </div>
      {Number(line.discountAmount) > 0 && (
        <p className="text-[11.5px] text-ink-3">Discount −{naira(line.discountAmount)}</p>
      )}
      {line.needsManagerApproval && <Badge tone="warn">Needs manager approval</Badge>}
      {editing && (
        <DiscountForm
          idPrefix={`line-${line.id}`}
          value={
            line.discountKind && line.discountValue
              ? { kind: line.discountKind, value: line.discountValue }
              : null
          }
          onApply={(d) => {
            onDiscount(d);
            setEditing(false);
          }}
        />
      )}
    </li>
  );
}

function DiscountForm({
  idPrefix,
  value,
  onApply,
}: {
  idPrefix: string;
  value: Discount | null;
  onApply: (d: Discount | null) => void;
}) {
  const [kind, setKind] = useState<Discount['kind']>(value?.kind ?? 'PCT');
  const [amount, setAmount] = useState(value?.value ?? '');
  const ok = /^\d{1,16}(\.\d{1,2})?$/.test(amount) && Number(amount) > 0;
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Field label="Type" htmlFor={`${idPrefix}-kind`}>
        <Select
          id={`${idPrefix}-kind`}
          value={kind}
          onChange={(e) => setKind(e.target.value as Discount['kind'])}
        >
          <option value="PCT">Percent</option>
          <option value="AMOUNT">Naira</option>
        </Select>
      </Field>
      <Field label={kind === 'PCT' ? 'Percent off' : 'Naira off'} htmlFor={`${idPrefix}-value`}>
        <Input
          id={`${idPrefix}-value`}
          inputMode="decimal"
          className="w-28"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </Field>
      <Button size="sm" disabled={!ok} onClick={() => onApply({ kind, value: amount })}>
        Apply
      </Button>
      {value && (
        <Button size="sm" variant="ghost" onClick={() => onApply(null)}>
          Clear
        </Button>
      )}
    </div>
  );
}

function BillDiscount({
  value,
  onChange,
}: {
  value: Discount | null;
  onChange: (d: Discount | null) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="grid gap-2">
      <Button
        variant="ghost"
        size="sm"
        className="-ml-3 w-fit justify-start px-3"
        onClick={() => setOpen((v) => !v)}
      >
        {value
          ? `Bill discount: ${value.kind === 'PCT' ? `${value.value}%` : naira(value.value)}`
          : 'Discount on the whole bill'}
      </Button>
      {open && (
        <DiscountForm
          idPrefix="bill"
          value={value}
          onApply={(d) => {
            onChange(d);
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}

interface ClosingCart {
  id: string;
  label: string | null;
  total: string;
  lines: number;
}
const CLOSE_REASONS: readonly [string, ...string[]] = [
  'Customer changed their mind',
  'Customer left without paying',
  'Started by mistake',
  'Duplicate cart',
];

function HeldList({
  locationId,
  onResume,
  onClose,
  error,
}: {
  locationId: string;
  onResume: (id: string) => void;
  onClose: (c: ClosingCart) => void;
  error: unknown;
}) {
  const q = useGet<{
    items: {
      id: string;
      heldLabel: string | null;
      total: string;
      customer: { name: string } | null;
      _count?: { lines: number };
    }[];
  }>('/sales/held', { locationId });
  if (q.isLoading) return <Loading />;
  const items = q.data?.items ?? [];
  return (
    <div className="grid gap-2">
      {items.length === 0 && <p className="text-[13px] text-ink-3">No carts are on hold.</p>}
      {items.length > 0 && (
        <ul className="grid gap-2" aria-label="Carts on hold">
          {items.map((s) => {
            const name = s.heldLabel || 'Unnamed cart';
            const count = s._count?.lines;
            const details = [
              s.customer?.name,
              count !== undefined ? `${count} item${count === 1 ? '' : 's'}` : null,
            ].filter(Boolean);
            return (
              <li
                key={s.id}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2.5 rounded-[13px] border border-line bg-surface p-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]"
              >
                <div className="min-w-0">
                  <p className="truncate text-[13.5px] font-medium">{name}</p>
                  {details.length > 0 && (
                    <p className="truncate text-[11.5px] text-ink-3">{details.join(' · ')}</p>
                  )}
                </div>
                <span className="text-right text-[13.5px] font-semibold tabular-nums">
                  {naira(s.total)}
                </span>
                <div className="col-span-2 grid grid-cols-2 gap-2 sm:col-span-1">
                  <Button
                    className="min-h-11 w-full"
                    aria-label={`Resume ${s.heldLabel || 'unnamed cart'}, ${naira(s.total)}`}
                    onClick={() => onResume(s.id)}
                  >
                    <PlayCircle aria-hidden /> Resume
                  </Button>
                  <Button
                    variant="outline"
                    className="min-h-11 w-full"
                    aria-label={`Close ${s.heldLabel || 'unnamed cart'}`}
                    onClick={() =>
                      onClose({
                        id: s.id,
                        label: s.heldLabel,
                        total: s.total,
                        lines: s._count?.lines ?? 0,
                      })
                    }
                  >
                    <XCircle aria-hidden /> Close
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <ErrorNote error={error} />
    </div>
  );
}

function HoldForm({
  onHold,
  busy,
  error,
}: {
  onHold: (label: string) => void;
  busy: boolean;
  error: unknown;
}) {
  const [text, setText] = useState('');
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onHold(text.trim());
      }}
    >
      <Field label="Name for this cart" htmlFor="hold-label" hint="For example the customer’s name">
        <Input id="hold-label" autoFocus value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <ErrorNote error={error} />
      <Button type="submit" disabled={busy}>
        Hold cart
      </Button>
    </form>
  );
}

/**
 * The till's products while nothing is being searched (templates/pos.html): category chips, then the products as tiles.
 * A failed load just leaves the grid out; searching still works.
 */
function BrowseGrid({
  locationId,
  onAdd,
}: {
  locationId: string;
  onAdd: (item: LookupItem, packId?: string) => void;
}) {
  const [categoryId, setCategoryId] = useState('');
  const cats = useGet<{ items: { id: string; name: string; isActive?: boolean }[] }>('/categories');
  const q = useGet<{ items: LookupItem[] }>('/products/lookup', {
    locationId,
    ...(categoryId ? { categoryId } : { browse: 'true' }),
  });
  const [showOut, setShowOut] = useState(false);
  if (q.error && cats.error) return null;
  const items = q.data?.items ?? [];
  const isOut = (p: LookupItem) => dec(p.qtyOnHand ?? '0').lte(0);
  const inStock = items.filter((p) => !isOut(p));
  const outHere = items.filter(isOut);
  return (
    <section aria-label="Products" className="grid gap-3">
      {cats.data && cats.data.items.length > 0 && (
        <div className="cats" role="group" aria-label="Categories">
          <button type="button" aria-pressed={categoryId === ''} onClick={() => setCategoryId('')}>
            All
          </button>
          {cats.data.items
            .filter((c) => c.isActive !== false)
            .map((c) => (
              <button
                key={c.id}
                type="button"
                aria-pressed={categoryId === c.id}
                onClick={() => setCategoryId(c.id)}
              >
                {c.name}
              </button>
            ))}
        </div>
      )}
      {q.isLoading && <Loading />}
      {q.data && q.data.items.length === 0 && (
        <p className="text-[13px] text-ink-3">
          No products in this category are sold at the stores.
        </p>
      )}
      {q.data && q.data.items.length > 0 && (
        <ul className="products">
          {inStock.map((p) => (
            <ProductTile key={p.id} p={p} onAdd={onAdd} />
          ))}
          {showOut && outHere.map((p) => <ProductTile key={p.id} p={p} onAdd={onAdd} />)}
        </ul>
      )}
      {/* Out-of-stock products are folded away so the shelf shows what can be sold (templates/pos.html). */}
      {outHere.length > 0 && (
        <Button variant="outline" className="w-fit" onClick={() => setShowOut((v) => !v)}>
          {showOut ? 'Hide the ones not in stock here' : `Show ${outHere.length} not in stock here`}
        </Button>
      )}
    </section>
  );
}

/** The Admin's quick-pick items for this store, shown while nothing is being searched. */
function FavouritesGrid({
  locationId,
  onAdd,
}: {
  locationId: string;
  onAdd: (item: LookupItem, packId?: string) => void;
}) {
  const q = useGet<{ items: LookupItem[] }>('/pos/favourites', { locationId });
  if (!q.data?.items.length) return null;
  return (
    <section aria-label="Quick picks" className="grid gap-2">
      <h2 className="text-xs font-medium text-ink-3">Quick picks</h2>
      <ul className="products">
        {q.data.items.map((p) => (
          <ProductTile key={p.id} p={p} onAdd={onAdd} />
        ))}
      </ul>
    </section>
  );
}

/** How many carts are on hold at this store, as a dark dot on the "Held carts" button (templates/pos.html). */
function HeldCount({ locationId }: { locationId: string }) {
  const q = useGet<{ items: unknown[] }>('/sales/held', { locationId });
  const n = q.data?.items.length ?? 0;
  if (n === 0) return null;
  return (
    <span className="count-dot bg-dark text-on-dark" aria-hidden="true">
      {n}
    </span>
  );
}
