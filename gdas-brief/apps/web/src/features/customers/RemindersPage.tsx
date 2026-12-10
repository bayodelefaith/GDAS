import { sumMoney, toMoneyString } from '@gdas/shared';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { SendButton } from '@/components/ui/send-button';
import { Badge, Field, Table, Td, Th, Textarea } from '@/components/ui/form';
import {
  ConfirmDialog,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Show,
} from '@/components/common/common';
import { useAuth } from '@/lib/auth';
import { dateTime, date, label, naira } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';

interface Item {
  invoiceId: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  kind: 'DUE' | 'OVERDUE';
  balance: string;
  dueDate: string;
  channels: ('EMAIL' | 'SMS')[];
  skipped?: string;
}
interface Batch {
  id: string;
  status: string;
  createdAt: string;
  counts: { invoices: number; email: number; sms: number; unreachable: number };
  items: Item[];
}

/**
 * Payment reminders are drafted every morning and sent only when the Admin approves the batch. The amounts are checked
 * again at approval, so a customer who paid in the meantime is skipped.
 */
export function RemindersPage() {
  const { can } = useAuth();
  const drafts = useGet<{ items: Batch[] }>('/reminders/drafts');
  const generate = useAction<unknown, void>(() => ({ path: '/reminders/drafts/generate' }), {
    invalidate: ['/reminders'],
  });
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Payment reminders"
        back={{ to: '/customers', label: 'Customers' }}
        description="Nothing is sent to a customer until a batch is approved."
        actions={
          <Show when={can('update', 'Invoice')}>
            <Button
              variant="outline"
              disabled={generate.isPending}
              onClick={() => generate.mutate()}
            >
              Prepare today’s reminders
            </Button>
          </Show>
        }
      />
      <ErrorNote error={drafts.error ?? generate.error} />
      {drafts.isLoading ? (
        <Loading />
      ) : !drafts.data?.items.length ? (
        <Empty
          title="No reminders are waiting"
          hint="Reminders are prepared each morning for invoices that are due or overdue."
        />
      ) : (
        drafts.data.items.map((b) => <BatchCard key={b.id} batch={b} />)
      )}
    </div>
  );
}

function BatchCard({ batch }: { batch: Batch }) {
  const { can } = useAuth();
  const [confirm, setConfirm] = useState<'approve' | 'reject' | null>(null);
  const [note, setNote] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const approve = useAction<{ items: Item[] }, void>(
    () => ({ path: `/reminders/batches/${batch.id}/approve` }),
    {
      invalidate: ['/reminders'],
      onSuccess: (b) => {
        setConfirm(null);
        const skipped = b.items.filter((i) => i.skipped).length;
        setResult(
          `Approved. ${skipped > 0 ? `${skipped} skipped because they were paid or closed.` : 'All reminders are queued.'}`,
        );
      },
    },
  );
  const reject = useAction<unknown, void>(
    () => ({ path: `/reminders/batches/${batch.id}/reject`, body: { note: note.trim() } }),
    { invalidate: ['/reminders'], onSuccess: () => setConfirm(null) },
  );
  const sending = batch.counts.email + batch.counts.sms;
  const total = sumMoney(batch.items.map((i) => i.balance));
  return (
    <section
      aria-label={`Reminder batch ${dateTime(batch.createdAt)}`}
      className="grid gap-3 rounded-lg border bg-card p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">Prepared {dateTime(batch.createdAt)}</h2>
          <p className="text-sm text-muted-foreground">
            {batch.counts.invoices} invoices · {batch.counts.email} by email · {batch.counts.sms} by
            SMS
            {batch.counts.unreachable > 0 &&
              ` · ${batch.counts.unreachable} with nobody to contact`}{' '}
            · {naira(toMoneyString(total))} owed
          </p>
        </div>
        <Show when={can('approve', 'Credit')}>
          <div className="flex gap-2">
            <Button variant="destructive-outline" onClick={() => setConfirm('reject')}>
              Reject
            </Button>
            <SendButton
              label="Approve and send"
              ready={sending > 0}
              notReady="nobody to contact"
              pending={approve.isPending}
              sentAt={approve.isSuccess ? new Date(approve.submittedAt) : null}
              onClick={() => setConfirm('approve')}
            />
          </div>
        </Show>
      </div>
      <Table>
        <thead>
          <tr>
            <Th>Customer</Th>
            <Th>Invoice</Th>
            <Th>Reminder</Th>
            <Th>Goes by</Th>
            <Th className="text-right">Owes</Th>
          </tr>
        </thead>
        <tbody>
          {batch.items.map((i) => (
            <tr key={`${i.invoiceId}`}>
              <Td>{i.customerName}</Td>
              <Td>
                {i.invoiceNumber}
                <span className="block text-xs text-muted-foreground">Due {date(i.dueDate)}</span>
              </Td>
              <Td>
                <Badge tone={i.kind === 'OVERDUE' ? 'bad' : 'info'}>
                  {i.kind === 'OVERDUE' ? 'Overdue' : 'Due soon'}
                </Badge>
              </Td>
              <Td>
                {i.channels.length === 0 ? (
                  <Badge tone="warn">Nobody to contact</Badge>
                ) : (
                  i.channels.map((c) => label(c)).join(' and ')
                )}
              </Td>
              <Td className="text-right">{naira(i.balance)}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
      {result && (
        <p role="status" className="text-sm">
          {result}
        </p>
      )}
      <ConfirmDialog
        open={confirm === 'approve'}
        title="Send these reminders?"
        body={`${sending} messages will go to customers who agreed to receive them. Amounts are checked again first, and anyone who has paid is skipped.`}
        confirmLabel="Approve and send"
        busy={approve.isPending}
        onConfirm={() => approve.mutate()}
        onCancel={() => setConfirm(null)}
      >
        <ErrorNote error={approve.error} />
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'reject'}
        title="Reject this batch?"
        body="No reminders will be sent for it."
        confirmLabel="Reject batch"
        destructive
        busy={reject.isPending}
        onConfirm={() => reject.mutate()}
        onCancel={() => setConfirm(null)}
      >
        <Field label="Why" htmlFor={`rej-${batch.id}`}>
          <Textarea id={`rej-${batch.id}`} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <ErrorNote error={reject.error} />
      </ConfirmDialog>
    </section>
  );
}
