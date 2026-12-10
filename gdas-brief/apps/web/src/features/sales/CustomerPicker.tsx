import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge, Field } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ErrorNote, NoResults } from '@/components/common/common';
import { label } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';
import type { CustomerLite } from './types';

const creditTone = (s: string) => (s === 'APPROVED' ? 'good' : s === 'PAUSED' ? 'warn' : 'neutral');

/** Find a customer by name or phone, or add a new one without leaving the sale. */
export function CustomerPicker({
  onPick,
  onCancel,
}: {
  onPick: (c: CustomerLite) => void;
  onCancel: () => void;
}) {
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const term = q.trim();
  const found = useGet<{ items: CustomerLite[] }>(
    '/customers/lookup',
    { q: term },
    { enabled: term.length >= 2 },
  );
  return (
    <div className="grid gap-3">
      {!adding ? (
        <>
          <Field label="Search customers" htmlFor="customer-search">
            <Input
              id="customer-search"
              autoFocus
              placeholder="Name or phone number"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </Field>
          <ul className="grid gap-1" aria-label="Matching customers">
            {found.data?.items.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-left hover:bg-accent"
                  onClick={() => onPick(c)}
                >
                  <span>
                    <span className="font-medium">{c.name}</span>
                    <span className="block text-xs text-muted-foreground">{c.phone ?? '—'}</span>
                  </span>
                  <Badge tone={creditTone(c.creditStatus)}>{label(c.creditStatus)}</Badge>
                </button>
              </li>
            ))}
          </ul>
          {term.length >= 2 && found.data?.items.length === 0 && (
            <NoResults
              compact
              term={term}
              what="customers"
              suggestFrom="customers"
              onSuggest={setQ}
            />
          )}
          <div className="flex justify-between gap-2">
            <Button variant="outline" onClick={onCancel}>
              Cancel
            </Button>
            <Button variant="secondary" onClick={() => setAdding(true)}>
              New customer
            </Button>
          </div>
        </>
      ) : (
        <NewCustomerForm initialName={term} onCreated={onPick} onBack={() => setAdding(false)} />
      )}
    </div>
  );
}

function NewCustomerForm({
  initialName,
  onCreated,
  onBack,
}: {
  initialName: string;
  onCreated: (c: CustomerLite) => void;
  onBack: () => void;
}) {
  const [name, setName] = useState(/^\d/.test(initialName) ? '' : initialName);
  const [phone, setPhone] = useState(/^\d/.test(initialName) ? initialName : '');
  const [consentSms, setConsentSms] = useState(false);
  const create = useAction<CustomerLite, void>(
    () => ({ path: '/customers', body: { name: name.trim(), phone: phone.trim(), consentSms } }),
    { invalidate: ['/customers'], onSuccess: (c) => onCreated(c) },
  );
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        create.mutate();
      }}
    >
      <Field label="Customer name" htmlFor="new-customer-name">
        <Input
          id="new-customer-name"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field label="Phone number" htmlFor="new-customer-phone" hint="For example 08031234567">
        <Input
          id="new-customer-phone"
          inputMode="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
      </Field>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={consentSms}
          onChange={(e) => setConsentSms(e.target.checked)}
        />
        <span>The customer agrees to receive receipts and reminders by SMS</span>
      </label>
      <ErrorNote error={create.error} />
      <div className="flex justify-between gap-2">
        <Button type="button" variant="outline" onClick={onBack}>
          Back
        </Button>
        <Button type="submit" disabled={!name.trim() || !phone.trim() || create.isPending}>
          {create.isPending ? 'Saving…' : 'Save customer'}
        </Button>
      </div>
    </form>
  );
}
