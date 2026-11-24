import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ErrorNote } from '@/components/common/common';
import { label } from '@/lib/format';
import { useAction } from '@/lib/query';
import type { Sale } from './types';

export type ApprovalType = 'DISCOUNT' | 'RESTRICTED_PRODUCT' | 'CREDIT_EXCEPTION';

const WHY: Record<ApprovalType, string> = {
  DISCOUNT: 'This discount or price is beyond what you can give on your own.',
  RESTRICTED_PRODUCT: 'A restricted product is in the cart. A manager must confirm the sale.',
  CREDIT_EXCEPTION: 'This credit sale needs a manager’s approval.',
};

/**
 * A manager approves the cart as it is now: on the spot with their PIN, or later from the approvals inbox.
 * Changing the cart afterwards voids the approval, so the screen asks again.
 */
export function ApprovalPanel({
  sale,
  type,
  creditAmount,
  onDone,
  onCancel,
}: {
  sale: Sale;
  type: ApprovalType;
  creditAmount?: string;
  onDone: (sale: Sale) => void;
  onCancel: () => void;
}) {
  const [identifier, setIdentifier] = useState('');
  const [pin, setPin] = useState('');
  const [remoteSent, setRemoteSent] = useState(false);
  const base = { type, ...(creditAmount ? { creditAmount } : {}) };
  const withPin = useAction<Sale, void>(
    () => ({
      path: `/sales/${sale.id}/approvals`,
      body: { ...base, approver: { identifier: identifier.trim(), pin } },
    }),
    { invalidate: ['/sales'], onSuccess: onDone },
  );
  const remote = useAction<Sale, void>(
    () => ({ path: `/sales/${sale.id}/approvals`, body: { ...base, requestRemote: true } }),
    { invalidate: ['/sales', '/approvals'], onSuccess: () => setRemoteSent(true) },
  );

  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        withPin.mutate();
      }}
    >
      <h3 className="font-semibold">Manager approval: {label(type)}</h3>
      <p className="text-sm text-muted-foreground">{WHY[type]}</p>
      <Field label="Manager’s email or phone" htmlFor="approver-id">
        <Input
          id="approver-id"
          autoComplete="off"
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
        />
      </Field>
      <Field label="Manager’s PIN" htmlFor="approver-pin">
        <Input
          id="approver-pin"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
        />
      </Field>
      <ErrorNote error={withPin.error ?? remote.error} />
      {remoteSent && (
        <p role="status" className="text-sm">
          Request sent. The sale will carry on once a manager approves it from their approvals page.
        </p>
      )}
      <div className="flex flex-wrap justify-between gap-2">
        <Button type="button" variant="outline" onClick={onCancel}>
          Back
        </Button>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={remote.isPending || remoteSent}
            onClick={() => remote.mutate()}
          >
            Ask a manager remotely
          </Button>
          <Button
            type="submit"
            disabled={!identifier.trim() || pin.length < 4 || withPin.isPending}
          >
            {withPin.isPending ? 'Checking…' : 'Approve with PIN'}
          </Button>
        </div>
      </div>
    </form>
  );
}
