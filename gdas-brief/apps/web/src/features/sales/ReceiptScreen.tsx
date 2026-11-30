import { useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ErrorNote } from '@/components/common/common';
import { DocumentButton } from '@/features/common/DocumentButton';
import { ApiError } from '@/lib/api-client';
import { naira } from '@/lib/format';
import { useAction } from '@/lib/query';
import type { Sale } from './types';

/** Print, reprint and email for a completed sale. The first print is free; any later copy needs a reason and is logged. */
export function ReceiptActions({
  sale,
  customerEmail,
}: {
  sale: Sale;
  customerEmail?: string | null;
}) {
  const [width, setWidth] = useState<'58' | '80'>('80');
  const [html, setHtml] = useState<string | null>(null);
  const [reprintReason, setReprintReason] = useState('');
  const [needsReason, setNeedsReason] = useState(false);
  const [email, setEmail] = useState(customerEmail ?? '');
  const frame = useRef<HTMLIFrameElement>(null);

  const print = useAction<string, void>(
    () => ({
      path: `/sales/${sale.id}/receipt-print`,
      method: 'GET',
      query: { width },
      parse: 'text',
    }),
    { onSuccess: setHtml },
  );
  const reprint = useAction<string, void>(
    () => ({
      path: `/sales/${sale.id}/reprint`,
      parse: 'text',
      body: { reason: reprintReason.trim(), width },
    }),
    {
      onSuccess: (h) => {
        setHtml(h);
        setNeedsReason(false);
      },
    },
  );
  const sendEmail = useAction<{ queued: boolean; to?: string }, void>(() => ({
    path: `/sales/${sale.id}/receipt/email`,
    body: email.trim() ? { email: email.trim() } : {},
  }));

  const printErr = print.error instanceof ApiError ? print.error : null;
  const mustReprint = needsReason || printErr?.details?.reprintRequired === true;

  return (
    <>
      <div className="grid gap-3 text-left">
        <Field label="Paper width" htmlFor="receipt-width">
          <Select
            id="receipt-width"
            value={width}
            onChange={(e) => setWidth(e.target.value as '58' | '80')}
          >
            <option value="80">80 mm</option>
            <option value="58">58 mm</option>
          </Select>
        </Field>
        {mustReprint ? (
          <div className="grid gap-2">
            <p className="text-sm text-muted-foreground">
              This receipt was already printed. A copy needs a reason and is marked REPRINT.
            </p>
            <Field label="Reason for the copy" htmlFor="reprint-reason">
              <Input
                id="reprint-reason"
                value={reprintReason}
                onChange={(e) => setReprintReason(e.target.value)}
              />
            </Field>
            <Button
              disabled={!reprintReason.trim() || reprint.isPending}
              onClick={() => reprint.mutate()}
            >
              Print a copy
            </Button>
            <ErrorNote error={reprint.error} />
          </div>
        ) : (
          <>
            <Button
              size="lg"
              disabled={print.isPending}
              onClick={() =>
                print.mutate(undefined, {
                  onError: (e) => {
                    if (e instanceof ApiError && e.details?.reprintRequired) setNeedsReason(true);
                  },
                })
              }
            >
              {print.isPending ? 'Preparing…' : 'Print receipt'}
            </Button>
            {!(printErr?.details?.reprintRequired === true) && <ErrorNote error={print.error} />}
          </>
        )}
        <Field label="Email the receipt to" htmlFor="receipt-email">
          <Input
            id="receipt-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Button
          variant="outline"
          disabled={sendEmail.isPending || (!email.trim() && !customerEmail)}
          onClick={() => sendEmail.mutate()}
        >
          Email receipt
        </Button>
        <DocumentButton kind="RECEIPT" entityId={sale.id}>
          Download PDF
        </DocumentButton>
        {sendEmail.data && (
          <p role="status" className="text-sm">
            {sendEmail.data.queued
              ? `Receipt is on its way to ${sendEmail.data.to ?? 'the customer'}.`
              : 'The receipt was not sent.'}
          </p>
        )}
        <ErrorNote error={sendEmail.error} />
      </div>

      {html && (
        <iframe
          ref={frame}
          title={`Receipt ${sale.number ?? ''} (${width} mm)`}
          srcDoc={html}
          className="h-0 w-0 border-0"
          onLoad={() => frame.current?.contentWindow?.print()}
        />
      )}
    </>
  );
}

/**
 * Shown the moment a sale completes. The receipt HTML is only fetched when someone presses Print, because fetching
 * it is what counts as the first print.
 */
export function ReceiptScreen({
  sale,
  customerEmail,
  onNewSale,
}: {
  sale: Sale;
  customerEmail?: string | null;
  onNewSale: () => void;
}) {
  return (
    <div className="mx-auto grid max-w-md gap-4 rounded-lg border bg-card p-6 text-center">
      <div className="mx-auto flex size-12 items-center justify-center rounded-[10px] bg-primary/10 text-primary">
        <Check aria-hidden />
      </div>
      <h2 className="text-xl font-semibold">Sale complete</h2>
      <p className="text-sm text-muted-foreground">
        Receipt {sale.number} · {naira(sale.total)}
      </p>
      {sale.changeGiven !== '0.00' && sale.changeGiven !== '0' && (
        <p className="text-lg font-medium">Change to give: {naira(sale.changeGiven)}</p>
      )}
      {sale.creditAmount !== '0.00' && sale.creditAmount !== '0' && (
        <p className="text-sm">{naira(sale.creditAmount)} was put on the customer’s account.</p>
      )}

      <ReceiptActions sale={sale} customerEmail={customerEmail} />
      <Button variant="secondary" size="lg" onClick={onNewSale}>
        New sale
      </Button>
    </div>
  );
}
