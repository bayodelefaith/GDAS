import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  ConfirmDialog,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
} from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select, Table, Td, Textarea, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Status } from '@/features/purchasing/shared';
import { dateTime, label } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { useUrlState } from '@/lib/url-state';

interface MessageRow {
  id: string;
  channel: 'EMAIL' | 'SMS';
  templateKey: string;
  to: string[];
  cc: string[];
  toName: string | null;
  subject: string | null;
  status: string;
  attempts: number;
  lastError: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
  customer: { id: string; name: string | null } | null;
  vendor: { id: string; name: string | null } | null;
}
interface MessageDetail extends MessageRow {
  body: string;
  templateVersion: number;
  providerMessageId: string | null;
  attachments: { id: string; name: string | null; sizeBytes: number }[];
  resends: { at: string; reason: string | null; by: string | null; messageId: string | null }[];
}
interface SmsBalance {
  balance: number | null;
  currency: string | null;
  threshold: number;
  low: boolean;
  error: string | null;
}

const STATUSES = ['QUEUED', 'SENT', 'DELIVERED', 'FAILED', 'BOUNCED', 'SUPPRESSED'];
const who = (m: Pick<MessageRow, 'to' | 'toName'>) =>
  `${m.toName ? `${m.toName} · ` : ''}${m.to[0] ?? ''}${m.to.length > 1 ? ` +${m.to.length - 1}` : ''}`;

export function SmsBalanceCard() {
  const q = useGet<SmsBalance>('/messages/sms-balance');
  if (q.isPending) return null;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const b = q.data;
  return (
    <div
      className="mb-5 flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm"
      role="status"
    >
      <span className="font-medium">Text message balance</span>
      {b.error ? (
        <Badge tone="warn">Could not be checked</Badge>
      ) : (
        <>
          <span className="tabular-nums">
            {b.balance} {b.currency}
          </span>
          {b.low ? <Badge tone="bad">Low</Badge> : <Badge tone="good">Fine</Badge>}
          <span className="text-muted-foreground">You are warned below {b.threshold}.</span>
        </>
      )}
      {b.error && <span className="text-muted-foreground">{b.error}</span>}
    </div>
  );
}

/** Every email and text GDAS has sent or tried to send. Admin only. */
export function MessageLogPage() {
  const [channel, setChannel] = useUrlState('channel', '');
  const [status, setStatus] = useUrlState('status', '');
  const [text, setText] = useState('');
  const [from, setFrom] = useUrlState('from', '');
  const [to, setTo] = useUrlState('to', '');
  const [page, setPage] = useUrlState('page', 1);
  const list = useGet<Page<MessageRow>>('/messages', {
    channel,
    status,
    q: text.trim(),
    from,
    to,
    page,
    pageSize: 25,
  });
  const reset = (set: (v: string) => void) => (v: string) => {
    setPage(1);
    set(v);
  };
  return (
    <section>
      <PageHeader
        title="Message log"
        description="Every email and text message, whether it arrived, and a way to send it again."
        back={{ to: '/settings/overview', label: 'Settings' }}
      />
      <SmsBalanceCard />
      <div className="mb-4 grid gap-3 sm:grid-cols-5">
        <Select
          aria-label="How"
          value={channel}
          onChange={(e) => reset(setChannel)(e.target.value)}
        >
          <option value="">Email and text</option>
          <option value="EMAIL">Email</option>
          <option value="SMS">Text message</option>
        </Select>
        <Select
          aria-label="Status"
          value={status}
          onChange={(e) => reset(setStatus)(e.target.value)}
        >
          <option value="">Any status</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {label(s)}
            </option>
          ))}
        </Select>
        <Input
          aria-label="Search messages"
          placeholder="Address, name or subject"
          value={text}
          onChange={(e) => reset(setText)(e.target.value)}
        />
        <Input
          aria-label="From"
          type="date"
          value={from}
          onChange={(e) => reset(setFrom)(e.target.value)}
        />
        <Input
          aria-label="To"
          type="date"
          value={to}
          onChange={(e) => reset(setTo)(e.target.value)}
        />
      </div>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data && list.data.items.length === 0 && (
        <Empty title="No messages found" hint="Messages appear here as soon as GDAS queues them." />
      )}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>When</Th>
              <Th>To</Th>
              <Th>What</Th>
              <Th>Status</Th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((m) => (
              <tr key={m.id}>
                <Td className="whitespace-nowrap">{dateTime(m.createdAt)}</Td>
                <Td>
                  {who(m)}
                  <div className="text-xs text-muted-foreground">
                    {m.channel === 'SMS' ? 'Text' : 'Email'}
                  </div>
                </Td>
                <Td>
                  <Link
                    className="font-medium text-primary underline-offset-4 hover:underline"
                    to={`/settings/messages/${m.id}`}
                  >
                    {m.subject ?? label(m.templateKey.replace(/[._]/g, ' '))}
                  </Link>
                  {(m.vendor?.name || m.customer?.name) && (
                    <div className="text-xs text-muted-foreground">
                      {m.vendor?.name ?? m.customer?.name}
                    </div>
                  )}
                </Td>
                <Td>
                  <Status value={m.status} />
                  {m.lastError && (
                    <div className="text-xs text-muted-foreground">{m.lastError}</div>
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
    </section>
  );
}

export function MessageDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const q = useGet<MessageDetail>(`/messages/${id}`);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const resend = useAction<{ id: string }>(
    () => ({ path: `/messages/${id}/resend`, body: { reason: reason.trim() } }),
    {
      invalidate: ['/messages'],
      onSuccess: (r) => {
        setOpen(false);
        setReason('');
        void navigate(`/settings/messages/${r.id}`);
      },
    },
  );
  if (q.isPending) return <Loading />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const m = q.data;
  return (
    <section className="mx-auto max-w-3xl">
      <PageHeader
        title={m.subject ?? label(m.templateKey.replace(/[._]/g, ' '))}
        description={`${m.channel === 'SMS' ? 'Text message' : 'Email'} to ${who(m)}`}
        back={{ to: '/settings/messages', label: 'Message log' }}
        actions={
          <>
            <Status value={m.status} />
            {m.status !== 'QUEUED' && <Button onClick={() => setOpen(true)}>Send again</Button>}
          </>
        }
      />
      <dl className="mb-4 grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">
        <Row k="Queued" v={dateTime(m.createdAt)} />
        {m.sentAt && <Row k="Sent" v={dateTime(m.sentAt)} />}
        {m.deliveredAt && <Row k="Delivered" v={dateTime(m.deliveredAt)} />}
        <Row k="Tries" v={String(m.attempts)} />
        {m.to.length > 1 && <Row k="All recipients" v={m.to.join(', ')} />}
        {m.cc.length > 0 && <Row k="Copied" v={m.cc.join(', ')} />}
        {m.vendor?.name && <Row k="Vendor" v={m.vendor.name} />}
        {m.customer?.name && <Row k="Customer" v={m.customer.name} />}
        <Row k="Template" v={`${m.templateKey} (version ${m.templateVersion})`} />
      </dl>
      {m.lastError && (
        <p
          role="alert"
          className="mb-4 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {m.lastError}
        </p>
      )}
      <pre className="mb-4 whitespace-pre-wrap rounded-lg border bg-muted/40 p-4 text-sm">
        {m.body}
      </pre>
      {m.attachments.length > 0 && (
        <p className="mb-4 text-sm">
          Attached: {m.attachments.map((a) => a.name ?? 'a file').join(', ')}
        </p>
      )}
      {m.resends.length > 0 && (
        <>
          <h2 className="mb-2 text-lg font-semibold">Sent again</h2>
          <ul className="grid gap-1 text-sm">
            {m.resends.map((r, n) => (
              <li key={n}>
                {dateTime(r.at)}: {r.reason}
                {r.messageId && (
                  <>
                    {' '}
                    <Link
                      className="text-primary underline-offset-4 hover:underline"
                      to={`/settings/messages/${r.messageId}`}
                    >
                      See the new message
                    </Link>
                  </>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      <ConfirmDialog
        open={open}
        title="Send this message again?"
        body={`${m.channel === 'SMS' ? 'The text' : 'The email'} goes to ${who(m)} with the same wording${m.attachments.length > 0 ? ' and attachments' : ''}. The first message stays in the log.`}
        confirmLabel="Send again"
        busy={resend.isPending}
        onCancel={() => setOpen(false)}
        onConfirm={() => reason.trim().length >= 3 && resend.mutate()}
      >
        <Field label="Why? (required)" htmlFor="ml-reason">
          <Textarea id="ml-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ErrorNote error={resend.error} />
      </ConfirmDialog>
    </section>
  );
}

const Row = ({ k, v }: { k: string; v: string }) => (
  <div>
    <dt className="inline text-muted-foreground">{k}: </dt>
    <dd className="inline">{v}</dd>
  </div>
);
