import { useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { X } from 'lucide-react';
import { ConfirmDialog, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { DocumentButton } from '@/features/common/DocumentButton';
import { Button } from '@/components/ui/button';
import { SendButton } from '@/components/ui/send-button';
import { Field, Textarea } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { newIdempotencyKey } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';
import type { Named } from './shared';

interface Preview {
  poNumber: string;
  status: string;
  mode: 'send' | 'cancel';
  vendor: Named & { emails: string[]; phones: string[] };
  email: { to: string[]; cc: string[]; subject: string; body: string } | null;
  sms: { to: string[]; body: string } | null;
}

const SMS_MAX = 320;
const looksLikeEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

/** A list of addresses or numbers the sender can untick, remove, or add to. */
function Recipients({
  title,
  items,
  onChange,
  placeholder,
  valid,
}: {
  title: string;
  items: string[];
  onChange: (v: string[]) => void;
  placeholder: string;
  valid: (v: string) => boolean;
}) {
  const [text, setText] = useState('');
  const add = () => {
    const v = text.trim();
    if (v && valid(v) && !items.includes(v)) {
      onChange([...items, v]);
      setText('');
    }
  };
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-sm font-medium">{title}</legend>
      {items.length === 0 && <p className="text-sm text-muted-foreground">None chosen.</p>}
      <ul className="flex flex-wrap gap-2">
        {items.map((v) => (
          <li key={v} className="flex items-center gap-1 rounded-[10px] border px-3 py-1 text-sm">
            {v}
            <button
              type="button"
              aria-label={`Remove ${v}`}
              className="relative grid size-7 place-items-center rounded-full after:absolute after:-inset-2 after:content-[''] hover:bg-accent"
              onClick={() => onChange(items.filter((x) => x !== v))}
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <div className="flex max-w-md gap-2">
        <Input
          aria-label={`Add to ${title.toLowerCase()}`}
          placeholder={placeholder}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <Button
          type="button"
          variant="outline"
          onClick={add}
          disabled={!text.trim() || !valid(text.trim())}
        >
          Add
        </Button>
      </div>
    </fieldset>
  );
}

/**
 * The Send screen (docs/07 §3.3): see exactly what the vendor will get, change it if needed, then press Send. Sending is a
 * separate step from approving, and nothing leaves until this page is confirmed.
 */
export function SendOrderPage() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const mode = params.get('mode') === 'cancel' ? 'cancel' : 'send';
  const navigate = useNavigate();
  const preview = useGet<Preview>(`/purchase-orders/${id}/send-preview`, { mode });
  const [emails, setEmails] = useState<string[] | null>(null);
  const [phones, setPhones] = useState<string[] | null>(null);
  const [subject, setSubject] = useState<string | null>(null);
  const [body, setBody] = useState<string | null>(null);
  const [sms, setSms] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const key = useRef(newIdempotencyKey());

  const p = preview.data;
  const emailTo = emails ?? p?.email?.to ?? [];
  const smsTo = phones ?? p?.sms?.to ?? [];
  const subjectText = subject ?? p?.email?.subject ?? '';
  const bodyText = body ?? p?.email?.body ?? '';
  const smsText = sms ?? p?.sms?.body ?? '';

  const send = useAction<{ messageIds: string[] }>(
    () => ({
      path:
        mode === 'cancel'
          ? `/purchase-orders/${id}/notify-cancellation`
          : `/purchase-orders/${id}/send`,
      idempotencyKey: key.current,
      body: {
        emailTo,
        smsTo,
        // Only wording the sender changed is sent; otherwise the template's own wording is used.
        ...(subject !== null && subject !== p?.email?.subject ? { subject } : {}),
        ...(body !== null && body !== p?.email?.body ? { body } : {}),
        ...(sms !== null && sms !== p?.sms?.body ? { smsBody: sms } : {}),
      },
    }),
    {
      invalidate: ['/purchase-orders'],
      onSuccess: () => void navigate(`/purchasing/orders/${id}`),
    },
  );

  if (preview.isPending) return <Loading />;
  if (preview.error || !p) return <ErrorNote error={preview.error} />;

  const title = mode === 'cancel' ? `Tell ${p.vendor.name} it is cancelled` : `Send ${p.poNumber}`;
  const valid =
    emailTo.length > 0 &&
    subjectText.trim() !== '' &&
    bodyText.trim() !== '' &&
    smsText.length <= SMS_MAX;

  return (
    <section className="mx-auto max-w-3xl">
      <PageHeader
        title={title}
        description={
          mode === 'cancel'
            ? `${p.poNumber} was cancelled after it was sent. This tells the vendor not to deliver.`
            : `Check what ${p.vendor.name} will receive. Nothing is sent until you confirm.`
        }
        back={{ to: `/purchasing/orders/${id}`, label: p.poNumber }}
        actions={
          mode === 'send' ? (
            <DocumentButton kind="PURCHASE_ORDER" entityId={id}>
              View the PDF
            </DocumentButton>
          ) : undefined
        }
      />
      <div className="grid gap-6">
        {p.email && (
          <div className="grid gap-4 rounded-lg border p-4">
            <h2 className="font-semibold">Email</h2>
            <Recipients
              title="Send to"
              items={emailTo}
              onChange={setEmails}
              placeholder="Another email address"
              valid={looksLikeEmail}
            />
            {p.email.cc.length > 0 && (
              <p className="text-sm text-muted-foreground">Copied to: {p.email.cc.join(', ')}</p>
            )}
            <Field label="Subject" htmlFor="send-subject">
              <Input
                id="send-subject"
                value={subjectText}
                onChange={(e) => setSubject(e.target.value)}
              />
            </Field>
            <Field label="Message" htmlFor="send-body">
              <Textarea
                id="send-body"
                rows={9}
                value={bodyText}
                onChange={(e) => setBody(e.target.value)}
              />
            </Field>
            {mode === 'send' && (
              <p className="text-sm text-muted-foreground">The order PDF is attached.</p>
            )}
          </div>
        )}

        {p.sms && (
          <div className="grid gap-4 rounded-lg border p-4">
            <h2 className="font-semibold">Text message</h2>
            <Recipients
              title="Text to"
              items={smsTo}
              onChange={setPhones}
              placeholder="Another phone number"
              valid={(v) => /^\+?\d[\d\s-]{6,}$/.test(v)}
            />
            <Field label="Text" htmlFor="send-sms">
              <Textarea
                id="send-sms"
                rows={3}
                value={smsText}
                onChange={(e) => setSms(e.target.value)}
              />
            </Field>
            <p
              className={
                smsText.length > SMS_MAX
                  ? 'text-sm text-destructive'
                  : 'text-xs text-muted-foreground'
              }
            >
              {smsText.length} of {SMS_MAX} characters
            </p>
          </div>
        )}

        <ErrorNote error={send.error} />
        <div>
          <SendButton
            label={mode === 'cancel' ? 'Send the notice' : 'Send'}
            ready={valid}
            notReady="add a recipient and a message"
            pending={send.isPending}
            onClick={() => setConfirming(true)}
          />
        </div>
      </div>

      <ConfirmDialog
        open={confirming}
        title={`${mode === 'cancel' ? 'Send the cancellation of' : 'Send'} ${p.poNumber} to ${p.vendor.name}?`}
        body={`This emails ${emailTo.join(', ')}${
          smsTo.length > 0 ? ` and texts ${smsTo.join(', ')}` : ''
        }. It cannot be taken back.`}
        confirmLabel="Send now"
        busy={send.isPending}
        onCancel={() => setConfirming(false)}
        onConfirm={() => send.mutate()}
      >
        <ErrorNote error={send.error} />
      </ConfirmDialog>
    </section>
  );
}
