import { useState } from 'react';
import { SMS_COMPANY_NAME, type SmsCompany } from '@gdas/shared';
import { ConfirmDialog, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge, Field, Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { dateTime } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';
import { SmsBalanceCard } from './MessageLogPages';

interface Company {
  provider: SmsCompany;
  name: string;
  senderId: string | null;
  keyEnding: string | null;
  baseUrl: string | null;
  updatedAt: string | null;
  updatedByName: string | null;
}
interface SmsSettings {
  active: SmsCompany | null;
  companies: Company[];
  callbackUrl: string;
}

/** Where to find the key on each company's own website. */
const KEY_HELP: Record<SmsCompany, string> = {
  BULKSMS_NIGERIA: 'On bulksmsnigeria.com, sign in and copy the API token from your account.',
  TERMII: 'On your Termii dashboard, copy the API key.',
};

/** Which company sends GDAS's texts, with its API key and the sender ID (D45). Admin only. */
export function SmsSettingsPage() {
  const q = useGet<SmsSettings>('/sms-settings');
  return (
    <section>
      <PageHeader
        title="Text messages"
        back={{ to: '/settings/overview', label: 'Settings' }}
        description="The company that sends GDAS’s texts (SMS), your API key with them, and the name people see as the sender."
      />
      {q.isPending && <Loading />}
      <ErrorNote error={q.error} />
      {q.data && (
        <div className="grid gap-4">
          <Status data={q.data} />
          {/* A fresh form after each save, so the key that was typed does not stay on the screen. */}
          <Details key={q.data.companies.map((c) => c.updatedAt).join()} data={q.data} />
          {q.data.active && <SendTest />}
        </div>
      )}
    </section>
  );
}

function Status({ data }: { data: SmsSettings }) {
  const [open, setOpen] = useState(false);
  const active = data.companies.find((c) => c.provider === data.active);
  const off = useAction(() => ({ path: '/sms-settings/active', method: 'DELETE' }), {
    invalidate: ['/sms-settings', '/messages'],
    onSuccess: () => setOpen(false),
  });
  return (
    <Card>
      <CardContent className="grid gap-3 pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
              {active
                ? `Texts go out through ${active.name} as “${active.senderId}”.`
                : 'No texts are going out.'}
              {active ? <Badge tone="good">On</Badge> : <Badge tone="warn">Off</Badge>}
            </p>
            <p className="mt-1 text-xs text-ink-2">
              {active
                ? `Last changed ${dateTime(active.updatedAt)}${active.updatedByName ? ` by ${active.updatedByName}` : ''}.`
                : 'Messages that would be sent by text are kept in the message log as not sent. Emails are not affected.'}
            </p>
          </div>
          {active && (
            <Button variant="outline" onClick={() => setOpen(true)}>
              Turn texts off
            </Button>
          )}
        </div>
        {active && <SmsBalanceCard />}
      </CardContent>
      <ConfirmDialog
        open={open}
        title="Turn texts off?"
        body="No text goes out until you save a company here again. Your details are kept."
        confirmLabel="Turn off"
        busy={off.isPending}
        onConfirm={() => off.mutate()}
        onCancel={() => setOpen(false)}
      >
        <ErrorNote error={off.error} />
      </ConfirmDialog>
    </Card>
  );
}

function Details({ data }: { data: SmsSettings }) {
  const [provider, setProvider] = useState<SmsCompany>(data.active ?? 'BULKSMS_NIGERIA');
  const saved = data.companies.find((c) => c.provider === provider)!;
  const [edits, setEdits] = useState<{ senderId?: string; apiKey?: string; baseUrl?: string }>({});
  const senderId = edits.senderId ?? saved.senderId ?? 'GDAS';
  const apiKey = (edits.apiKey ?? '').trim();
  const baseUrl = (edits.baseUrl ?? saved.baseUrl ?? '').trim();
  const save = useAction(
    () => ({
      path: '/sms-settings',
      method: 'PUT',
      body: {
        provider,
        senderId: senderId.trim(),
        ...(apiKey ? { apiKey } : {}),
        ...(provider === 'TERMII' && baseUrl ? { baseUrl } : {}),
      },
    }),
    {
      invalidate: ['/sms-settings', '/messages'],
      success: {
        title: `Texts now go out through ${SMS_COMPANY_NAME[provider]}`,
        body: 'Send yourself a test text below to be sure it works.',
      },
    },
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">SMS company</CardTitle>
        <CardDescription>
          Saving sends every text through this company from then on. You can change back at any
          time.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="grid max-w-xl gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Field label="Company" htmlFor="sms-company">
            <Select
              id="sms-company"
              value={provider}
              onChange={(e) => {
                setProvider(e.target.value as SmsCompany);
                setEdits({});
              }}
            >
              {data.companies.map((c) => (
                <option key={c.provider} value={c.provider}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            label="API key"
            htmlFor="sms-key"
            hint={
              saved.keyEnding
                ? `Saved, ending in ${saved.keyEnding}. Leave blank to keep it.`
                : `${KEY_HELP[provider]} It is stored encrypted and never shown again.`
            }
          >
            <Input
              id="sms-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={edits.apiKey ?? ''}
              onChange={(e) => setEdits({ ...edits, apiKey: e.target.value })}
            />
          </Field>
          <Field
            label="Sender ID"
            htmlFor="sms-sender"
            hint="The name people see, 3 to 11 letters and numbers. It must be approved by the company first, or texts are refused."
          >
            <Input
              id="sms-sender"
              maxLength={11}
              value={senderId}
              onChange={(e) => setEdits({ ...edits, senderId: e.target.value })}
            />
          </Field>
          {provider === 'TERMII' && (
            <>
              <Field
                label="Termii web address"
                htmlFor="sms-url"
                hint="From your Termii dashboard, for example https://v3.api.termii.com"
              >
                <Input
                  id="sms-url"
                  inputMode="url"
                  value={edits.baseUrl ?? saved.baseUrl ?? ''}
                  onChange={(e) => setEdits({ ...edits, baseUrl: e.target.value })}
                />
              </Field>
              <Field
                label="Address for delivery reports"
                htmlFor="sms-callback"
                hint="Paste this on your Termii dashboard as the webhook, so the message log can say when a text arrived. Keep it private."
              >
                <Input
                  id="sms-callback"
                  readOnly
                  value={data.callbackUrl}
                  onFocus={(e) => e.target.select()}
                />
              </Field>
            </>
          )}
          <ErrorNote error={save.error} />
          <div>
            <Button
              type="submit"
              disabled={
                save.isPending || senderId.trim().length < 3 || (!saved.keyEnding && !apiKey)
              }
            >
              {save.isPending ? 'Saving…' : 'Save and use'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function SendTest() {
  const [phone, setPhone] = useState('');
  const test = useAction<{ ok: boolean; error: string | null }>(
    () => ({ path: '/sms-settings/test', body: { phone } }),
    { invalidate: ['/messages'] },
  );
  const result = test.data && 'ok' in test.data ? test.data : null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Send a test text</CardTitle>
        <CardDescription>One real text, charged to your account as usual.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            test.mutate();
          }}
        >
          <Field label="Phone number" htmlFor="sms-test" hint="For example 0803 123 4567">
            <Input
              id="sms-test"
              type="tel"
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </Field>
          <Button type="submit" disabled={test.isPending || phone.trim().length < 10}>
            {test.isPending ? 'Sending…' : 'Send test'}
          </Button>
        </form>
        <ErrorNote error={test.error} />
        {result && (
          <p role="status" className="flex flex-wrap items-center gap-2 text-sm">
            {result.ok ? (
              <>
                <Badge tone="good">Accepted</Badge> The company took the text. It should arrive
                within a minute or two; the message log shows when it does.
              </>
            ) : (
              <>
                <Badge tone="bad">Not sent</Badge> {result.error}
              </>
            )}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
