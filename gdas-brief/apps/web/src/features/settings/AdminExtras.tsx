import { useState } from 'react';
import { useParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select, Table, Td, Textarea, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { LocationSelect } from '@/features/inventory/shared';
import { useAuth } from '@/lib/auth';
import { dateTime, label } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';

// ------------------------------------------------------------------------------------------ sign-in history

interface LoginEvent {
  id: string;
  at: string;
  ip: string | null;
  userAgent: string | null;
  success: boolean;
  reason: string | null;
  identifier: string | null;
}

/** Every sign-in attempt for one person: when, from where, and whether it worked. Own history for everyone; any for Admin. */
export function LoginHistoryPage({ own }: { own?: boolean }) {
  const { id } = useParams();
  const { me } = useAuth();
  const userId = own ? undefined : id;
  const q = useGet<{ items: LoginEvent[] }>('/auth/login-history', { userId });
  return (
    <section className="grid gap-4">
      <PageHeader
        title={own ? 'Your sign-in history' : 'Sign-in history'}
        back={
          own || me?.role !== 'ADMIN'
            ? { to: '/profile', label: 'Your profile' }
            : { to: '/settings/users', label: 'Users' }
        }
        description="Failed attempts are shown too. If you see one you do not recognise, tell the Admin."
      />
      <ErrorNote error={q.error} />
      {q.isLoading ? (
        <Loading />
      ) : !q.data?.items.length ? (
        <Empty title="No sign-ins recorded yet" />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>When</Th>
              <Th>Result</Th>
              <Th>From</Th>
              <Th>Device</Th>
            </tr>
          </thead>
          <tbody>
            {q.data.items.map((e) => (
              <tr key={e.id}>
                <Td className="whitespace-nowrap">{dateTime(e.at)}</Td>
                <Td>
                  <Badge tone={e.success ? 'good' : 'bad'}>
                    {e.success ? 'Signed in' : 'Failed'}
                  </Badge>
                  {!e.success && e.reason && (
                    <span className="block text-xs text-muted-foreground">{label(e.reason)}</span>
                  )}
                </Td>
                <Td>{e.ip ?? '—'}</Td>
                <Td className="max-w-xs">
                  <span className="block truncate" title={e.userAgent ?? undefined}>
                    {e.userAgent ?? '—'}
                  </span>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ categories

interface Category {
  id: string;
  name: string;
  kind: string;
  isActive: boolean;
}
const KINDS = [
  'AGROCHEMICAL',
  'FERTILIZER',
  'SEED',
  'VET_DRUG',
  'VACCINE',
  'FEED',
  'EQUIPMENT',
  'KIT',
  'PRODUCE',
  'SERVICE',
  'OTHER',
];

/** Product groups. A group cannot be deleted, only switched off, so old products keep their history. */
export function CategoriesPage() {
  const q = useGet<{ items: Category[] }>('/categories', { includeInactive: 'true' });
  const [name, setName] = useState('');
  const [kind, setKind] = useState('OTHER');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const add = useAction<Category, void>(
    () => ({ path: '/categories', body: { name: name.trim(), kind } }),
    {
      invalidate: ['/categories'],
      onSuccess: () => setName(''),
    },
  );
  const edit = useAction<Category, { id: string; name?: string; isActive?: boolean }>(
    ({ id, ...body }) => ({ path: `/categories/${id}`, method: 'PATCH', body }),
    { invalidate: ['/categories'], onSuccess: () => setRenaming(null) },
  );
  return (
    <section className="grid gap-4">
      <PageHeader title="Categories" back={{ to: '/settings/overview', label: 'Settings' }} />
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <Field label="New category" htmlFor="cat-name">
          <Input id="cat-name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Kind" htmlFor="cat-kind">
          <Select id="cat-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {label(k)}
              </option>
            ))}
          </Select>
        </Field>
        <Button type="submit" disabled={name.trim().length < 2 || add.isPending}>
          Add category
        </Button>
      </form>
      <ErrorNote error={add.error ?? edit.error ?? q.error} />
      {q.isLoading ? (
        <Loading />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Name</Th>
              <Th>Kind</Th>
              <Th>Status</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {q.data?.items.map((c) => (
              <tr key={c.id}>
                <Td>
                  {renaming?.id === c.id ? (
                    <Input
                      aria-label={`New name for ${c.name}`}
                      value={renaming.name}
                      onChange={(e) => setRenaming({ id: c.id, name: e.target.value })}
                    />
                  ) : (
                    c.name
                  )}
                </Td>
                <Td>{label(c.kind)}</Td>
                <Td>
                  <Badge tone={c.isActive ? 'good' : 'neutral'}>
                    {c.isActive ? 'In use' : 'Switched off'}
                  </Badge>
                </Td>
                <Td>
                  <div className="flex gap-1">
                    {renaming?.id === c.id ? (
                      <>
                        <Button
                          size="sm"
                          disabled={renaming.name.trim().length < 2 || edit.isPending}
                          onClick={() => edit.mutate({ id: c.id, name: renaming.name.trim() })}
                        >
                          Save
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setRenaming(null)}>
                          Cancel
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setRenaming({ id: c.id, name: c.name })}
                        >
                          Rename
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={edit.isPending}
                          onClick={() => edit.mutate({ id: c.id, isActive: !c.isActive })}
                        >
                          {c.isActive ? 'Switch off' : 'Switch on'}
                        </Button>
                      </>
                    )}
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ templates

interface Template {
  key: string;
  channel: 'EMAIL' | 'SMS' | 'IN_APP';
  subject: string | null;
  body: string;
  version: number;
  versions: number;
  updatedAt: string;
}

/**
 * Message wording. Every save becomes a new version; messages already sent keep the wording they went out with.
 * The preview uses made-up data, and the server refuses wording that would show a cost.
 */
export function TemplatesPage() {
  const q = useGet<{ items: Template[] }>('/notification-templates');
  const [open, setOpen] = useState<string | null>(null);
  const items = q.data?.items ?? [];
  const selected = items.find((t) => `${t.key}|${t.channel}` === open);
  return (
    <section className="grid gap-4">
      <PageHeader
        title="Message templates"
        back={{ to: '/settings/overview', label: 'Settings' }}
        description="The wording of receipts, reminders and alerts. Use {{name}} placeholders; the preview shows an example."
      />
      <ErrorNote error={q.error} />
      {q.isLoading ? (
        <Loading />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Message</Th>
              <Th>Channel</Th>
              <Th>Version</Th>
              <Th>Last changed</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {items.map((t) => (
              <tr key={`${t.key}|${t.channel}`}>
                <Td className="font-mono text-xs">{t.key}</Td>
                <Td>{label(t.channel)}</Td>
                <Td>{t.version}</Td>
                <Td>{dateTime(t.updatedAt)}</Td>
                <Td>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setOpen(`${t.key}|${t.channel}`)}
                  >
                    Edit {t.key}
                  </Button>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {selected && (
        <TemplateEditor
          key={`${selected.key}|${selected.channel}|${selected.version}`}
          tpl={selected}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}

function TemplateEditor({ tpl, onClose }: { tpl: Template; onClose: () => void }) {
  const [subject, setSubject] = useState(tpl.subject ?? '');
  const [body, setBody] = useState(tpl.body);
  const [reason, setReason] = useState('');
  const preview = useAction<{ subject: string | null; body: string }, void>(() => ({
    path: `/notification-templates/${tpl.key}/preview`,
    body: { channel: tpl.channel, subject: tpl.channel === 'EMAIL' ? subject : null, body },
  }));
  const save = useAction<unknown, void>(
    () => ({
      path: `/notification-templates/${tpl.key}`,
      method: 'PUT',
      body: {
        channel: tpl.channel,
        ...(tpl.channel === 'EMAIL' ? { subject: subject.trim() } : {}),
        body,
        basedOnVersion: tpl.version,
        reason: reason.trim(),
      },
    }),
    { invalidate: ['/notification-templates'], onSuccess: onClose },
  );
  const changed = body !== tpl.body || (tpl.channel === 'EMAIL' && subject !== (tpl.subject ?? ''));
  return (
    <div
      role="region"
      aria-label={`Edit ${tpl.key}`}
      className="grid gap-3 rounded-lg border bg-card p-4"
    >
      <h2 className="font-semibold">
        {tpl.key} · {label(tpl.channel)} · version {tpl.version}
      </h2>
      {tpl.channel === 'EMAIL' && (
        <Field label="Subject" htmlFor="tpl-subject">
          <Input id="tpl-subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
        </Field>
      )}
      <Field label="Message" htmlFor="tpl-body">
        <Textarea
          id="tpl-body"
          className="min-h-40 font-mono text-sm"
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
      </Field>
      <div>
        <Button
          variant="outline"
          disabled={!body.trim() || preview.isPending}
          onClick={() => preview.mutate()}
        >
          Preview with an example
        </Button>
      </div>
      {preview.data && (
        <div
          aria-label="Preview"
          className="whitespace-pre-wrap rounded-md border bg-muted/40 p-3 text-sm"
        >
          {preview.data.subject && <p className="mb-2 font-medium">{preview.data.subject}</p>}
          {preview.data.body}
        </div>
      )}
      <Field label="Why you are changing it" htmlFor="tpl-reason" hint="Kept in the audit log.">
        <Input id="tpl-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <ErrorNote error={preview.error ?? save.error} />
      <div className="flex gap-2">
        <Button
          disabled={!changed || reason.trim().length < 3 || save.isPending}
          onClick={() => save.mutate()}
        >
          {save.isPending ? 'Saving…' : 'Save as a new version'}
        </Button>
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------- till quick picks

interface FavItem {
  id: string;
  name: string;
  sellingPrice: string | null;
}
const MAX_FAVOURITES = 24;

/** The Admin chooses up to 24 products to show as one-tap buttons on a store's till. */
export function FavouritesSettingsPage() {
  const [locationId, setLocationId] = useState('');
  return (
    <section className="grid gap-4">
      <PageHeader
        title="Till quick picks"
        back={{ to: '/settings/overview', label: 'Settings' }}
        description="The items shown as one-tap buttons on a store’s till before anyone searches. Put the best sellers first."
      />
      <Field label="Store" htmlFor="fav-store" className="max-w-xs">
        <LocationSelect id="fav-store" label="Store" value={locationId} onChange={setLocationId} />
      </Field>
      {locationId && <FavouritesEditor key={locationId} locationId={locationId} />}
    </section>
  );
}

function FavouritesEditor({ locationId }: { locationId: string }) {
  const saved = useGet<{ items: FavItem[] }>('/pos/favourites', { locationId });
  if (saved.isLoading) return <Loading />;
  return <FavouritesForm locationId={locationId} initial={saved.data?.items ?? []} />;
}

function FavouritesForm({ locationId, initial }: { locationId: string; initial: FavItem[] }) {
  const [items, setItems] = useState<FavItem[]>(initial);
  const [term, setTerm] = useState('');
  const found = useGet<{ items: FavItem[] }>(
    '/products/lookup',
    { q: term.trim(), locationId },
    { enabled: term.trim().length >= 2 },
  );
  const save = useAction<unknown, void>(
    () => ({
      path: '/pos/favourites',
      method: 'PUT',
      body: { locationId, productIds: items.map((i) => i.id) },
    }),
    { invalidate: ['/pos/favourites'] },
  );
  const move = (i: number, by: -1 | 1) =>
    setItems((xs) => {
      const j = i + by;
      if (j < 0 || j >= xs.length) return xs;
      const next = xs.slice();
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
  const full = items.length >= MAX_FAVOURITES;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="grid content-start gap-2">
        <h2 className="font-semibold">
          On the till ({items.length} of {MAX_FAVOURITES})
        </h2>
        {items.length === 0 && <p className="text-sm text-muted-foreground">Nothing chosen yet.</p>}
        <ol className="grid gap-1">
          {items.map((it, i) => (
            <li
              key={it.id}
              className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm"
            >
              <span>{it.name}</span>
              <span className="flex gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Move ${it.name} up`}
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                >
                  Up
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Move ${it.name} down`}
                  disabled={i === items.length - 1}
                  onClick={() => move(i, 1)}
                >
                  Down
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove ${it.name}`}
                  onClick={() => setItems((xs) => xs.filter((x) => x.id !== it.id))}
                >
                  Remove
                </Button>
              </span>
            </li>
          ))}
        </ol>
        <ErrorNote error={save.error} />
        {save.isSuccess && (
          <p role="status" className="text-sm">
            Saved. The till shows these items from now on.
          </p>
        )}
        <div>
          <Button disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? 'Saving…' : 'Save quick picks'}
          </Button>
        </div>
      </div>
      <div className="grid content-start gap-2">
        <Field label="Find a product to add" htmlFor="fav-search">
          <Input id="fav-search" value={term} onChange={(e) => setTerm(e.target.value)} />
        </Field>
        {full && (
          <p className="text-sm text-muted-foreground">
            The grid is full. Remove one to add another.
          </p>
        )}
        <ul className="grid gap-1" aria-label="Matching products">
          {found.data?.items.map((p) => {
            const chosen = items.some((i) => i.id === p.id);
            return (
              <li
                key={p.id}
                className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm"
              >
                <span>{p.name}</span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={chosen || full}
                  aria-label={`Add ${p.name}`}
                  onClick={() => setItems((xs) => [...xs, p])}
                >
                  {chosen ? 'Added' : 'Add'}
                </Button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
