import { useRef, useState } from 'react';
import { splitPayments, type SalePaymentMethod } from '@gdas/shared';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ErrorNote } from '@/components/common/common';
import { ApiError } from '@/lib/api-client';
import { naira, label, newIdempotencyKey } from '@/lib/format';
import { useAction } from '@/lib/query';
import type { Sale } from './types';

const METHODS: SalePaymentMethod[] = ['CASH', 'TRANSFER', 'CARD', 'CREDIT'];
const MONEY = /^\d{1,16}(\.\d{1,2})?$/;

/** Why the Credit button is off, in plain words. `null` means credit can be tried. */
export function creditBlockedReason(sale: Sale): string | null {
  if (!sale.customer) return 'Choose a customer to sell on credit.';
  if (sale.customer.creditStatus === 'PAUSED')
    return `${sale.customer.name}'s credit is paused because of overdue payments.`;
  if (sale.customer.creditStatus !== 'APPROVED')
    return `${sale.customer.name} is not approved for credit. Only the Admin can approve it.`;
  return null;
}

function evaluate(
  total: string,
  rows: { method: SalePaymentMethod; amount: string; reference?: string }[],
): { split?: ReturnType<typeof splitPayments>; error?: string } {
  if (rows.some((r) => !MONEY.test(r.amount))) return { error: 'Use naira amounts only.' };
  try {
    return { split: splitPayments(total, rows) };
  } catch (e) {
    return { error: e instanceof RangeError ? e.message : 'Check the payments.' };
  }
}

interface Props {
  sale: Sale;
  onPaid: (sale: Sale) => void;
  onCancel: () => void;
  /** Opens the approval flow for a credit exception for this amount. */
  onAskCreditException: (creditAmount: string) => void;
}

/** Cash, transfer, card, credit or a mix. The change is worked out here and checked again by the server. */
export function PayDialog({ sale, onPaid, onCancel, onAskCreditException }: Props) {
  const [amounts, setAmounts] = useState<Record<SalePaymentMethod, string>>({
    CASH: sale.total,
    TRANSFER: '',
    CARD: '',
    CREDIT: '',
  });
  const [reference, setReference] = useState('');
  // One key per pay attempt, so a double tap or a retry after a dropped connection cannot sell twice.
  const key = useRef(newIdempotencyKey());
  const blocked = creditBlockedReason(sale);

  const rows = METHODS.filter((m) => amounts[m] !== '' && amounts[m] !== '0').map((m) => ({
    method: m,
    amount: amounts[m],
    ...(m === 'TRANSFER' ? { reference } : {}),
  }));
  const check = evaluate(sale.total, rows);

  const complete = useAction<Sale, void>(
    () => ({
      path: `/sales/${sale.id}/complete`,
      idempotencyKey: key.current,
      body: {
        payments: check.split
          ? check.split.rows.map((r) => ({
              method: r.method,
              amount: r.amount,
              ...(r.reference ? { reference: r.reference } : {}),
            }))
          : [],
      },
    }),
    {
      invalidate: ['/sales', '/shifts', '/customers', '/dashboards', '/products', '/stock'],
      onSuccess: onPaid,
    },
  );

  const err = complete.error instanceof ApiError ? complete.error : null;
  const creditExceeded = err?.code === 'CREDIT_LIMIT_EXCEEDED';
  const set = (m: SalePaymentMethod, v: string) => setAmounts((a) => ({ ...a, [m]: v }));
  const remainingForCredit = () => {
    const others = METHODS.filter((m) => m !== 'CREDIT' && MONEY.test(amounts[m] || '0')).reduce(
      (s, m) => s + Math.round(Number(amounts[m] || 0) * 100),
      0,
    );
    const left = Math.round(Number(sale.total) * 100) - others;
    return left > 0 ? (left / 100).toFixed(2) : '';
  };

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (check.split) complete.mutate();
      }}
    >
      <p className="text-center text-3xl font-semibold" aria-label="Amount to pay">
        {naira(sale.total)}
      </p>
      {METHODS.map((m) => (
        <div key={m} className="grid grid-cols-[6rem_1fr_auto] items-end gap-2">
          <Field label={label(m)} htmlFor={`pay-${m}`} className="col-span-2">
            <Input
              id={`pay-${m}`}
              className="h-[52px] text-lg"
              inputMode="decimal"
              disabled={m === 'CREDIT' && blocked !== null}
              value={amounts[m]}
              onChange={(e) => set(m, e.target.value)}
              aria-describedby={m === 'CREDIT' && blocked ? 'credit-blocked' : undefined}
            />
          </Field>
          {m === 'CREDIT' ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={blocked !== null}
              onClick={() => set('CREDIT', remainingForCredit())}
            >
              Rest on credit
            </Button>
          ) : (
            <span />
          )}
        </div>
      ))}
      {blocked && (
        <p id="credit-blocked" className="text-sm text-muted-foreground">
          {blocked}
        </p>
      )}
      {amounts.TRANSFER && (
        <Field label="Transfer reference" htmlFor="pay-reference">
          <Input
            id="pay-reference"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
        </Field>
      )}
      {check.error && rows.length > 0 && (
        <p role="status" className="text-sm text-muted-foreground">
          {check.error}
        </p>
      )}
      {check.split && check.split.change.gt(0) && (
        <p role="status" className="text-lg font-medium">
          Change to give: {naira(check.split.change.toFixed(2))}
        </p>
      )}
      <ErrorNote error={complete.error} />
      {creditExceeded && (
        <div className="grid gap-2 rounded-md border p-3 text-sm">
          <p>
            {err?.details?.reason === 'OVER_LIMIT'
              ? 'This is over the customer’s credit limit.'
              : 'This customer cannot take credit right now.'}{' '}
            A manager can approve an exception.
          </p>
          <Button
            type="button"
            variant="secondary"
            onClick={() => onAskCreditException(amounts.CREDIT)}
          >
            Ask a manager to approve
          </Button>
        </div>
      )}
      <div className="flex justify-between gap-2">
        <Button
          type="button"
          variant="outline"
          size="xl"
          onClick={onCancel}
          disabled={complete.isPending}
        >
          Back to cart
        </Button>
        {/* The one "do this next" action: yellow, 60px (MASTER.md). */}
        <Button type="submit" variant="cta" size="xl" disabled={!check.split || complete.isPending}>
          {complete.isPending ? 'Completing…' : 'Complete sale'}
        </Button>
      </div>
    </form>
  );
}
