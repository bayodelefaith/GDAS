import { Fragment, useState } from 'react';
import { Link } from 'react-router';
import {
  ConfirmButton,
  ConfirmDialog,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
} from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge, Field, Select, Table, Td, Textarea, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth';
import { PlaceSetup } from './PlaceSetup';
import { UserEditor } from './UserEditor';
import { date, dateTime, label } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { useUrlState } from '@/lib/url-state';

export const SECTIONS = [
  {
    to: '/settings/users',
    title: 'Users',
    text: 'Add people, set their role and locations, deactivate leavers.',
  },
  {
    to: '/settings/delegations',
    title: 'Delegations',
    text: 'Lend your approval rights to someone for a few days.',
  },
  {
    to: '/settings/system',
    title: 'Business settings',
    text: 'Thresholds, limits, schedules and company details.',
  },
  {
    to: '/settings/locations',
    title: 'Locations and units',
    text: 'Add a new store or farm, and the places stock is kept.',
  },
  {
    to: '/settings/sequences',
    title: 'Document numbers',
    text: 'Numbering for receipts, transfers, counts and more.',
  },
  {
    to: '/settings/categories',
    title: 'Categories',
    text: 'Product groups. Add, rename or switch one off.',
  },
  {
    to: '/settings/favourites',
    title: 'Till quick picks',
    text: 'The one-tap items on each store’s till.',
  },
  {
    to: '/settings/templates',
    title: 'Message templates',
    text: 'The wording of receipts, reminders and alerts.',
  },
  { to: '/settings/audit', title: 'Audit log', text: 'Who did what, and when. Export to Excel.' },
  {
    to: '/settings/imports',
    title: 'Imports',
    text: 'Load products, prices and opening stock from a spreadsheet.',
  },
  {
    to: '/settings/sms',
    title: 'Text messages',
    text: 'The SMS company, your API key with them, and the sender ID.',
  },
  {
    to: '/settings/messages',
    title: 'Message log',
    text: 'Every email and text sent, whether it arrived, and send it again.',
  },
  {
    to: '/settings/jobs',
    title: 'Background jobs',
    text: 'What runs by itself, when, how it went, and Run now.',
  },
  {
    to: '/settings/backups',
    title: 'Backups and reset',
    text: 'Download everything in a Zip, restore points, and starting a place or everything again.',
  },
];

export function SettingsHubPage() {
  return (
    <section>
      <PageHeader
        title="Settings"
        description="Your own account is under Profile. Everything here is for the Admin."
      />
      <ul className="leaf-card px-[18px] py-1" aria-label="Settings areas">
        {SECTIONS.map((s) => (
          <li key={s.to} className="set-row">
            <div>
              <h2 className="text-sm font-medium">{s.title}</h2>
              <p className="mt-0.5 text-[12.5px] text-ink-3">{s.text}</p>
            </div>
            <Link
              to={s.to}
              className="inline-flex min-h-10 items-center rounded-[9px] border border-line-2 bg-surface px-3 text-[12.5px] font-medium hover:bg-surface-2"
              aria-label={`Open ${s.title}`}
            >
              Open
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------- users

interface UserRow {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: string;
  status: string;
  totpEnabled: boolean;
  lastLoginAt: string | null;
  locationIds: string[];
  version: number;
}
const ROLE_OPTIONS = [
  'ADMIN',
  'OPS_MANAGER',
  'SALES_MANAGER',
  'STORE_ATTENDANT',
  'SUPPLY_OFFICER',
  'FARM_MANAGER',
];
const SCOPED = ['SALES_MANAGER', 'STORE_ATTENDANT', 'SUPPLY_OFFICER', 'FARM_MANAGER'];
const STATUS_TONE: Record<string, 'good' | 'warn' | 'bad' | 'neutral'> = {
  ACTIVE: 'good',
  INVITED: 'warn',
  LOCKED: 'bad',
  DEACTIVATED: 'neutral',
};

export function UsersPage() {
  const twoStep = useAuth().me?.twoFactorOn ?? false;
  const [q, setQ] = useUrlState('q', '');
  const [role, setRole] = useUrlState('role', '');
  const [status, setStatus] = useUrlState('status', '');
  const [page, setPage] = useUrlState('page', 1);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [acting, setActing] = useState<{
    user: UserRow;
    action: 'deactivate' | 'reactivate' | 'force-password-reset' | 'reset-2fa';
  } | null>(null);
  const [reason, setReason] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const list = useGet<Page<UserRow>>('/users', { q, role, status, page, pageSize: 25 });
  const locations = useGet<{ items: { id: string; name: string; type: string }[] }>('/locations');
  const act = useAction<{ resetLink?: string }>(
    () => ({
      path: `/users/${acting!.user.id}/${acting!.action}`,
      body: { reason: reason.trim() },
    }),
    {
      invalidate: ['/users'],
      onSuccess: (r) => {
        setActing(null);
        setReason('');
        if (r?.resetLink) setLink(r.resetLink);
      },
    },
  );

  return (
    <section>
      <PageHeader
        title="Users"
        back={{ to: '/settings/overview', label: 'Settings' }}
        actions={<Button onClick={() => setAdding(true)}>Add a user</Button>}
      />
      {link && (
        <div role="status" className="mb-4 rounded-md border bg-muted/50 p-3 text-sm">
          <p className="font-medium">
            Give this link to the person. It works once, for 30 minutes.
          </p>
          <p className="mt-1 break-all font-mono text-xs">{link}</p>
          <Button size="sm" variant="outline" className="mt-2" onClick={() => setLink(null)}>
            Hide
          </Button>
        </div>
      )}
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Field label="Search" htmlFor="u-q">
          <Input
            id="u-q"
            value={q}
            onChange={(e) => {
              setPage(1);
              setQ(e.target.value);
            }}
            placeholder="Name, email or phone"
          />
        </Field>
        <Field label="Role" htmlFor="u-role">
          <Select
            id="u-role"
            value={role}
            onChange={(e) => {
              setPage(1);
              setRole(e.target.value);
            }}
          >
            <option value="">All roles</option>
            {ROLE_OPTIONS.map((r) => (
              <option key={r} value={r}>
                {label(r)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Status" htmlFor="u-status">
          <Select
            id="u-status"
            value={status}
            onChange={(e) => {
              setPage(1);
              setStatus(e.target.value);
            }}
          >
            <option value="">All</option>
            {['ACTIVE', 'INVITED', 'LOCKED', 'DEACTIVATED'].map((s) => (
              <option key={s} value={s}>
                {label(s)}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data && list.data.items.length === 0 && <Empty title="No users match" />}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Name</Th>
              <Th>Role</Th>
              <Th>Status</Th>
              {twoStep && <Th>Two-step</Th>}
              <Th>Last sign-in</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((u) => (
              <tr key={u.id}>
                <Td>
                  {u.name}
                  <div className="text-xs text-muted-foreground">{u.email ?? u.phone}</div>
                </Td>
                <Td>{label(u.role)}</Td>
                <Td>
                  <Badge tone={STATUS_TONE[u.status] ?? 'neutral'}>{label(u.status)}</Badge>
                </Td>
                {twoStep && <Td>{u.totpEnabled ? 'On' : 'Off'}</Td>}
                <Td className="whitespace-nowrap">{dateTime(u.lastLoginAt)}</Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    {u.status === 'DEACTIVATED' ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setActing({ user: u, action: 'reactivate' })}
                      >
                        Reactivate
                      </Button>
                    ) : (
                      <>
                        <Button size="sm" variant="outline" onClick={() => setEditing(u.id)}>
                          Edit
                        </Button>
                        <Button size="sm" variant="outline" asChild>
                          <Link to={`/settings/users/${u.id}/history`}>Sign-ins</Link>
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setActing({ user: u, action: 'force-password-reset' })}
                        >
                          Reset password
                        </Button>
                        {twoStep && u.totpEnabled && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setActing({ user: u, action: 'reset-2fa' })}
                          >
                            Reset two-step
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setActing({ user: u, action: 'deactivate' })}
                        >
                          Deactivate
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
      {list.data && (
        <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} />
      )}

      {editing && (
        <UserEditor
          userId={editing}
          locations={locations.data?.items ?? []}
          onClose={() => setEditing(null)}
        />
      )}
      {adding && (
        <AddUser
          locations={locations.data?.items ?? []}
          onClose={() => setAdding(false)}
          onCreated={(l) => {
            setAdding(false);
            setLink(l);
          }}
        />
      )}

      <ConfirmDialog
        open={!!acting}
        title={
          acting
            ? {
                deactivate: `Deactivate ${acting.user.name}?`,
                reactivate: `Reactivate ${acting.user.name}?`,
                'force-password-reset': `Reset ${acting.user.name}'s password?`,
                'reset-2fa': `Reset two-step verification for ${acting.user.name}?`,
              }[acting.action]
            : ''
        }
        body={
          acting
            ? {
                deactivate:
                  'They are signed out at once and cannot sign in. Their history is kept.',
                reactivate: 'They can sign in again.',
                'force-password-reset':
                  'They are signed out and must choose a new password. You get a link to give them.',
                'reset-2fa': 'They will set up their authenticator app again at next sign-in.',
              }[acting.action]
            : ''
        }
        confirmLabel="Confirm"
        destructive={acting?.action === 'deactivate'}
        busy={act.isPending}
        onCancel={() => {
          setActing(null);
          setReason('');
        }}
        onConfirm={() => act.mutate()}
      >
        <Field label="Reason (required)" htmlFor="u-reason">
          <Textarea id="u-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ErrorNote error={act.error} />
      </ConfirmDialog>
    </section>
  );
}

function AddUser({
  locations,
  onClose,
  onCreated,
}: {
  locations: { id: string; name: string; type: string }[];
  onClose: () => void;
  onCreated: (link: string) => void;
}) {
  const [f, setF] = useState({
    name: '',
    email: '',
    phone: '',
    role: 'STORE_ATTENDANT',
    locationIds: [] as string[],
  });
  const create = useAction<{ inviteLink: string }>(
    () => ({
      path: '/users',
      body: {
        name: f.name.trim(),
        email: f.email.trim() || undefined,
        phone: f.phone.trim() || undefined,
        role: f.role,
        locationIds: SCOPED.includes(f.role) ? f.locationIds : [],
      },
    }),
    { invalidate: ['/users'], onSuccess: (r) => onCreated(r.inviteLink) },
  );
  const scoped = SCOPED.includes(f.role);
  const fits = (t: string) =>
    f.role === 'STORE_ATTENDANT' || f.role === 'SALES_MANAGER'
      ? t === 'STORE'
      : f.role === 'FARM_MANAGER'
        ? t === 'FARM'
        : t === 'SUPPLY_HOLDING';
  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="text-base">Add a user</CardTitle>
        <CardDescription>They get a link to choose their password.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Full name" htmlFor="nu-name">
            <Input
              id="nu-name"
              value={f.name}
              onChange={(e) => setF({ ...f, name: e.target.value })}
            />
          </Field>
          <Field label="Role" htmlFor="nu-role">
            <Select
              id="nu-role"
              value={f.role}
              onChange={(e) => setF({ ...f, role: e.target.value, locationIds: [] })}
            >
              {ROLE_OPTIONS.map((r) => (
                <option key={r} value={r}>
                  {label(r)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Email" htmlFor="nu-email">
            <Input
              id="nu-email"
              type="email"
              value={f.email}
              onChange={(e) => setF({ ...f, email: e.target.value })}
            />
          </Field>
          <Field label="Phone" htmlFor="nu-phone" hint="Email or phone is needed.">
            <Input
              id="nu-phone"
              value={f.phone}
              onChange={(e) => setF({ ...f, phone: e.target.value })}
            />
          </Field>
        </div>
        {scoped && (
          <fieldset className="grid gap-1">
            <legend className="mb-1 text-sm font-medium">Locations this person works at</legend>
            {locations
              .filter((l) => fits(l.type))
              .map((l) => (
                <label key={l.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={f.locationIds.includes(l.id)}
                    onChange={(e) =>
                      setF({
                        ...f,
                        locationIds: e.target.checked
                          ? [...f.locationIds, l.id]
                          : f.locationIds.filter((x) => x !== l.id),
                      })
                    }
                  />
                  {l.name}
                </label>
              ))}
          </fieldset>
        )}
        <ErrorNote error={create.error} />
        <div className="flex gap-2">
          <Button
            disabled={
              create.isPending ||
              f.name.trim().length < 2 ||
              (!f.email && !f.phone) ||
              (scoped && f.locationIds.length === 0)
            }
            onClick={() => create.mutate()}
          >
            Add user
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------- delegations

interface Delegation {
  id: string;
  toUserId: string;
  startsAt: string;
  endsAt: string;
  poLimit: string | null;
  reason: string;
  revokedAt: string | null;
  active: boolean;
}

export function DelegationsPage() {
  const { me } = useAuth();
  const list = useGet<{ items: Delegation[] }>('/delegations');
  const users = useGet<Page<UserRow>>('/users', { status: 'ACTIVE', pageSize: 200 });
  const [f, setF] = useState({ toUserId: '', startsAt: '', endsAt: '', poLimit: '', reason: '' });
  const create = useAction(
    () => ({
      path: '/delegations',
      body: {
        toUserId: f.toUserId,
        startsAt: new Date(`${f.startsAt}T00:00:00+01:00`).toISOString(),
        endsAt: new Date(`${f.endsAt}T23:59:59+01:00`).toISOString(),
        poLimit: f.poLimit || null,
        reason: f.reason.trim(),
      },
    }),
    {
      invalidate: ['/delegations'],
      onSuccess: () => setF({ toUserId: '', startsAt: '', endsAt: '', poLimit: '', reason: '' }),
    },
  );
  const revoke = useAction<unknown, string>((id) => ({ path: `/delegations/${id}/revoke` }), {
    invalidate: ['/delegations'],
  });
  const nameOf = (id: string) => users.data?.items.find((u) => u.id === id)?.name ?? 'Someone';
  return (
    <section className="mx-auto max-w-3xl">
      <PageHeader
        title="Delegations"
        description="While you are away, a named person can approve what only you could. Every approval they make is recorded as made on your behalf."
        back={{ to: '/settings/overview', label: 'Settings' }}
      />
      <Card className="mb-6">
        <CardContent className="grid gap-3 p-5 sm:grid-cols-2">
          <Field label="Delegate to" htmlFor="d-to">
            <Select
              id="d-to"
              value={f.toUserId}
              onChange={(e) => setF({ ...f, toUserId: e.target.value })}
            >
              <option value="">Choose…</option>
              {users.data?.items
                .filter((u) => u.id !== me?.id)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name} ({label(u.role)})
                  </option>
                ))}
            </Select>
          </Field>
          <Field label="Purchase order limit (₦)" htmlFor="d-po" hint="Blank means no limit.">
            <Input
              id="d-po"
              inputMode="decimal"
              value={f.poLimit}
              onChange={(e) => setF({ ...f, poLimit: e.target.value })}
            />
          </Field>
          <Field label="From" htmlFor="d-from">
            <Input
              id="d-from"
              type="date"
              value={f.startsAt}
              onChange={(e) => setF({ ...f, startsAt: e.target.value })}
            />
          </Field>
          <Field label="Until" htmlFor="d-until">
            <Input
              id="d-until"
              type="date"
              value={f.endsAt}
              onChange={(e) => setF({ ...f, endsAt: e.target.value })}
            />
          </Field>
          <Field label="Reason" htmlFor="d-reason" className="sm:col-span-2">
            <Input
              id="d-reason"
              value={f.reason}
              onChange={(e) => setF({ ...f, reason: e.target.value })}
            />
          </Field>
          <div className="sm:col-span-2">
            <ErrorNote error={create.error} />
          </div>
          <div>
            <Button
              disabled={
                create.isPending ||
                !f.toUserId ||
                !f.startsAt ||
                !f.endsAt ||
                f.reason.trim().length < 3
              }
              onClick={() => create.mutate()}
            >
              Delegate
            </Button>
          </div>
        </CardContent>
      </Card>
      {list.isPending && <Loading />}
      {list.data && list.data.items.length === 0 && <Empty title="No delegations" />}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>To</Th>
              <Th>Period</Th>
              <Th>Reason</Th>
              <Th>Status</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((d) => (
              <tr key={d.id}>
                <Td>{nameOf(d.toUserId)}</Td>
                <Td className="whitespace-nowrap">
                  {date(d.startsAt)} to {date(d.endsAt)}
                </Td>
                <Td>{d.reason}</Td>
                <Td>
                  {d.revokedAt ? (
                    <Badge>Revoked</Badge>
                  ) : d.active ? (
                    <Badge tone="good">Active</Badge>
                  ) : (
                    <Badge tone="neutral">Not active</Badge>
                  )}
                </Td>
                <Td>
                  {!d.revokedAt && (
                    <ConfirmButton
                      size="sm"
                      destructive
                      title="Revoke this delegation?"
                      body={`${nameOf(d.toUserId)} loses what was delegated to them straight away.`}
                      confirmLabel="Revoke"
                      onConfirm={() => revoke.mutateAsync(d.id)}
                    >
                      Revoke
                    </ConfirmButton>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------- settings

interface SettingRow {
  key: string;
  value: unknown;
  effectiveFrom: string;
  note: string | null;
}

const display = (v: unknown): string =>
  v === null ? 'Not set' : typeof v === 'object' ? JSON.stringify(v) : String(v);
const FIXED = new Set(['system.timezone', 'system.currency']);

export function SystemSettingsPage() {
  const list = useGet<{ items: SettingRow[] }>('/settings');
  const [editing, setEditing] = useState<SettingRow | null>(null);
  const [text, setText] = useState('');
  const [from, setFrom] = useState('');
  const [note, setNote] = useState('');
  const [filter, setFilter] = useState('');
  const history = useGet<{ history: SettingRow[] }>(`/settings/${editing?.key ?? ''}`, undefined, {
    enabled: !!editing,
  });
  const parse = (): unknown => {
    const t = text.trim();
    if (editing && typeof editing.value === 'number') return Number(t);
    if (editing && typeof editing.value === 'boolean') return t === 'true';
    if (
      editing &&
      (Array.isArray(editing.value) || (editing.value && typeof editing.value === 'object'))
    )
      return JSON.parse(t);
    return t;
  };
  const save = useAction(
    () => ({
      path: `/settings/${editing!.key}`,
      body: {
        value: parse(),
        effectiveFrom: from ? new Date(`${from}T00:00:00+01:00`).toISOString() : undefined,
        note: note.trim() || undefined,
      },
    }),
    { invalidate: ['/settings'], onSuccess: () => setEditing(null) },
  );
  const groups = [
    ...(list.data?.items ?? [])
      .filter((s) => s.key.includes(filter.toLowerCase()))
      .reduce(
        (m, s) => m.set(s.key.split('.')[0]!, [...(m.get(s.key.split('.')[0]!) ?? []), s]),
        new Map<string, SettingRow[]>(),
      ),
  ];
  return (
    <section className="mx-auto max-w-4xl">
      <PageHeader
        title="Business settings"
        description="Thresholds, limits and schedules. A new value applies from the date you choose; earlier documents keep the value that applied then."
        back={{ to: '/settings/overview', label: 'Settings' }}
      />
      <div className="mb-4 max-w-sm">
        <Field label="Find a setting" htmlFor="s-filter">
          <Input
            id="s-filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="For example refund"
          />
        </Field>
      </div>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      <div className="grid gap-5">
        {groups.map(([group, rows]) => (
          <Card key={group}>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">{label(group)}</CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <tbody>
                  {rows.map((s) => (
                    <tr key={s.key}>
                      <Td className="w-1/2">
                        <span className="font-medium">{s.key}</span>
                        {s.note && <div className="text-xs text-muted-foreground">{s.note}</div>}
                      </Td>
                      <Td className="break-all tabular-nums">{display(s.value)}</Td>
                      <Td className="text-right">
                        {!FIXED.has(s.key) && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setEditing(s);
                              setText(
                                typeof s.value === 'object' && s.value !== null
                                  ? JSON.stringify(s.value)
                                  : s.value === null
                                    ? ''
                                    : String(s.value),
                              );
                              setFrom('');
                              setNote('');
                            }}
                          >
                            Change
                          </Button>
                        )}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </CardContent>
          </Card>
        ))}
      </div>
      <ConfirmDialog
        open={!!editing}
        title={`Change ${editing?.key ?? ''}`}
        body="The old value stays in the history."
        confirmLabel="Save"
        busy={save.isPending}
        onCancel={() => setEditing(null)}
        onConfirm={() => save.mutate()}
      >
        <Field
          label="New value"
          htmlFor="s-value"
          hint={editing && typeof editing.value === 'boolean' ? 'Type true or false.' : undefined}
        >
          <Input id="s-value" value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        <Field label="Starts on" htmlFor="s-from" hint="Blank means now.">
          <Input id="s-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Note" htmlFor="s-note">
          <Input id="s-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {history.data && history.data.history.length > 0 && (
          <p className="text-xs text-muted-foreground">
            History:{' '}
            {history.data.history
              .slice(0, 4)
              .map((h) => `${display(h.value)} from ${date(h.effectiveFrom)}`)
              .join(' · ')}
          </p>
        )}
        <ErrorNote error={save.error} />
      </ConfirmDialog>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------- locations and sequences

interface LocRow {
  id: string;
  code: string;
  name: string;
  type: string;
  isActive: boolean;
  unitId: string;
  address: string | null;
  phone: string | null;
}

export function LocationsPage() {
  const locs = useGet<{ items: LocRow[] }>('/locations', {
    includeInactive: true,
    includeHidden: true,
  });
  const units = useGet<{ items: { id: string; code: string; name: string; type: string }[] }>(
    '/units',
  );
  const [f, setF] = useState({ code: '', name: '', type: 'STORE', unitId: '' });
  const [editing, setEditing] = useState<LocRow | null>(null);
  const [details, setDetails] = useState({ name: '', address: '', phone: '' });
  const create = useAction(
    () => ({
      path: '/locations',
      body: { code: f.code.trim(), name: f.name.trim(), type: f.type, unitId: f.unitId },
    }),
    {
      invalidate: ['/locations'],
      onSuccess: () => setF({ code: '', name: '', type: 'STORE', unitId: '' }),
    },
  );
  const toggle = useAction<unknown, { id: string; isActive: boolean }>(
    ({ id, isActive }) => ({ path: `/locations/${id}`, method: 'PATCH', body: { isActive } }),
    { invalidate: ['/locations'] },
  );
  const saveDetails = useAction(
    () => ({
      path: `/locations/${editing!.id}`,
      method: 'PATCH',
      body: {
        name: details.name.trim(),
        address: details.address.trim() || null,
        phone: details.phone.trim() || null,
      },
    }),
    { invalidate: ['/locations'], onSuccess: () => setEditing(null) },
  );
  const edit = (l: LocRow) => {
    setEditing(l);
    setDetails({ name: l.name, address: l.address ?? '', phone: l.phone ?? '' });
    saveDetails.reset();
  };
  const unitName = (id: string) => units.data?.items.find((u) => u.id === id)?.name ?? '—';
  const stores = (locs.data?.items ?? []).filter((l) => l.type === 'STORE' && l.isActive);
  return (
    <section className="mx-auto max-w-5xl">
      <PageHeader
        title="Locations and units"
        description="A unit is a business line, such as a store or a farm. A location is a place that holds stock."
        back={{ to: '/settings/overview', label: 'Settings' }}
      />
      {locs.isPending && <Loading />}
      {locs.data && (
        <Table>
          <thead>
            <tr>
              <Th>Name</Th>
              <Th>Code</Th>
              <Th>Type</Th>
              <Th>Unit</Th>
              <Th>Address</Th>
              <Th>Status</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {locs.data.items.map((l) => (
              <tr key={l.id}>
                <Td className="font-medium">{l.name}</Td>
                <Td className="font-mono text-xs">{l.code}</Td>
                <Td>{label(l.type)}</Td>
                <Td>{unitName(l.unitId)}</Td>
                <Td className="text-ink-2">{l.address ?? '—'}</Td>
                <Td>{l.isActive ? <Badge tone="good">Active</Badge> : <Badge>Inactive</Badge>}</Td>
                <Td>
                  {l.type !== 'PIGGERY' && (
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button size="sm" variant="outline" onClick={() => edit(l)}>
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={toggle.isPending}
                        onClick={() => toggle.mutate({ id: l.id, isActive: !l.isActive })}
                      >
                        {l.isActive ? 'Deactivate' : 'Activate'}
                      </Button>
                    </div>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <ErrorNote error={toggle.error} />

      <PlaceSetup stores={stores} />

      <details className="mt-6 rounded-xl border border-line bg-surface p-4">
        <summary className="cursor-pointer text-sm font-medium">
          Add another kind of location to an existing unit
        </summary>
        <p className="mt-2 text-sm text-ink-2">
          For example a second stockroom for a store. To add a new store or farm, use the form
          above.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-4">
          <Field label="Code" htmlFor="l-code">
            <Input
              id="l-code"
              value={f.code}
              onChange={(e) => setF({ ...f, code: e.target.value })}
              placeholder="LOC-XYZ"
            />
          </Field>
          <Field label="Name" htmlFor="l-name">
            <Input
              id="l-name"
              value={f.name}
              onChange={(e) => setF({ ...f, name: e.target.value })}
            />
          </Field>
          <Field label="Type" htmlFor="l-type">
            <Select
              id="l-type"
              value={f.type}
              onChange={(e) => setF({ ...f, type: e.target.value })}
            >
              {['STORE', 'FARM', 'SUPPLY_HOLDING', 'CENTRAL'].map((t) => (
                <option key={t} value={t}>
                  {label(t)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Unit" htmlFor="l-unit">
            <Select
              id="l-unit"
              value={f.unitId}
              onChange={(e) => setF({ ...f, unitId: e.target.value })}
            >
              <option value="">Choose…</option>
              {units.data?.items.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>
          </Field>
          <div className="sm:col-span-4">
            <ErrorNote error={create.error} />
          </div>
          <div>
            <Button
              variant="outline"
              disabled={
                create.isPending ||
                f.code.trim().length < 2 ||
                f.name.trim().length < 2 ||
                !f.unitId
              }
              onClick={() => create.mutate()}
            >
              Add location
            </Button>
          </div>
        </div>
      </details>

      <ConfirmDialog
        open={!!editing}
        title={editing ? `Edit ${editing.name}` : ''}
        body="The address and phone number are printed on this place's receipts."
        confirmLabel="Save"
        busy={saveDetails.isPending}
        onConfirm={() => saveDetails.mutate()}
        onCancel={() => setEditing(null)}
      >
        <div className="grid gap-3">
          <Field label="Name" htmlFor="e-name">
            <Input
              id="e-name"
              value={details.name}
              onChange={(e) => setDetails({ ...details, name: e.target.value })}
            />
          </Field>
          <Field label="Address" htmlFor="e-address">
            <Input
              id="e-address"
              value={details.address}
              onChange={(e) => setDetails({ ...details, address: e.target.value })}
            />
          </Field>
          <Field label="Phone" htmlFor="e-phone">
            <Input
              id="e-phone"
              value={details.phone}
              onChange={(e) => setDetails({ ...details, phone: e.target.value })}
            />
          </Field>
          <ErrorNote error={saveDetails.error} />
        </div>
      </ConfirmDialog>
    </section>
  );
}

interface Seq {
  id: string;
  key: string;
  prefix: string;
  nextValue: number;
  padding: number;
  resetPolicy: string;
}

export function SequencesPage() {
  const list = useGet<{ items: Seq[] }>('/sequences');
  const [editing, setEditing] = useState<Seq | null>(null);
  const [next, setNext] = useState('');
  const [reason, setReason] = useState('');
  const save = useAction(
    () => ({
      path: `/sequences/${editing!.key}`,
      method: 'PATCH',
      body: { nextValue: Number(next), reason: reason.trim() },
    }),
    {
      invalidate: ['/sequences'],
      onSuccess: () => {
        setEditing(null);
        setReason('');
      },
    },
  );
  return (
    <section className="mx-auto max-w-3xl">
      <PageHeader
        title="Document numbers"
        description="The next number only ever goes up, so no two documents can share a number."
        back={{ to: '/settings/overview', label: 'Settings' }}
      />
      {list.isPending && <Loading />}
      {list.data && (
        <Table>
          <thead>
            <tr>
              <Th>Document</Th>
              <Th>Looks like</Th>
              <Th className="text-right">Next number</Th>
              <Th>Restarts</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {list.data.items
              .filter((s) => !s.key.startsWith('sku.'))
              .map((s) => (
                <tr key={s.id}>
                  <Td>{s.key}</Td>
                  <Td className="font-mono text-xs">
                    {s.prefix}-{new Date().getFullYear()}-
                    {String(s.nextValue).padStart(s.padding, '0')}
                  </Td>
                  <Td className="text-right tabular-nums">{s.nextValue}</Td>
                  <Td>{s.resetPolicy === 'YEARLY' ? 'Every year' : 'Never'}</Td>
                  <Td>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEditing(s);
                        setNext(String(s.nextValue));
                      }}
                    >
                      Change
                    </Button>
                  </Td>
                </tr>
              ))}
          </tbody>
        </Table>
      )}
      <ConfirmDialog
        open={!!editing}
        title={`Change the next number for ${editing?.key ?? ''}`}
        body="Use this when moving over from paper numbering. It cannot go down."
        confirmLabel="Save"
        busy={save.isPending}
        onCancel={() => setEditing(null)}
        onConfirm={() => save.mutate()}
      >
        <Field label="Next number" htmlFor="seq-next">
          <Input
            id="seq-next"
            inputMode="numeric"
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
        </Field>
        <Field label="Reason (required)" htmlFor="seq-reason">
          <Input id="seq-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ErrorNote error={save.error} />
      </ConfirmDialog>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------- audit log and jobs

interface AuditRow {
  id: string;
  at: string;
  actorName: string | null;
  onBehalfOfName: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  reason: string | null;
  before: unknown;
  after: unknown;
  ip: string | null;
}

export function AuditLogPage() {
  const [f, setF] = useState({ q: '', action: '', entityType: '', from: '', to: '' });
  const [page, setPage] = useUrlState('page', 1);
  const [open, setOpen] = useState<string | null>(null);
  const query = {
    q: f.q,
    action: f.action,
    entityType: f.entityType,
    from: f.from ? new Date(`${f.from}T00:00:00+01:00`).toISOString() : undefined,
    to: f.to ? new Date(`${f.to}T23:59:59+01:00`).toISOString() : undefined,
  };
  const list = useGet<Page<AuditRow>>('/audit-logs', { ...query, page, pageSize: 50 });
  const [busy, setBusy] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const exportXlsx = async () => {
    setBusy(true);
    setExportError(null);
    try {
      const params = new URLSearchParams(
        Object.entries(query).filter(([, v]) => v) as [string, string][],
      );
      const res = await fetch(`/api/v1/audit-logs/export?${params}`, {
        credentials: 'same-origin',
      });
      if (!res.ok) throw new Error('The export failed.');
      const url = URL.createObjectURL(await res.blob());
      const a = Object.assign(document.createElement('a'), {
        href: url,
        download: 'audit-log.xlsx',
      });
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setExportError(e instanceof Error ? e.message : 'The export failed.');
    } finally {
      setBusy(false);
    }
  };
  const set = (p: Partial<typeof f>) => {
    setPage(1);
    setF({ ...f, ...p });
  };
  return (
    <section>
      <PageHeader
        title="Audit log"
        description="Every sensitive action, who did it and when. Entries cannot be changed or deleted. Exporting is itself recorded."
        back={{ to: '/settings/overview', label: 'Settings' }}
        actions={
          <Button variant="outline" onClick={() => void exportXlsx()} disabled={busy}>
            {busy ? 'Preparing…' : 'Export to Excel'}
          </Button>
        }
      />
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="Search" htmlFor="a-q">
          <Input id="a-q" value={f.q} onChange={(e) => set({ q: e.target.value })} />
        </Field>
        <Field label="Action" htmlFor="a-action">
          <Input
            id="a-action"
            value={f.action}
            onChange={(e) => set({ action: e.target.value })}
            placeholder="e.g. PRICE_CHANGED"
          />
        </Field>
        <Field label="About" htmlFor="a-entity">
          <Input
            id="a-entity"
            value={f.entityType}
            onChange={(e) => set({ entityType: e.target.value })}
            placeholder="e.g. Product"
          />
        </Field>
        <Field label="From" htmlFor="a-from">
          <Input
            id="a-from"
            type="date"
            value={f.from}
            onChange={(e) => set({ from: e.target.value })}
          />
        </Field>
        <Field label="To" htmlFor="a-to">
          <Input id="a-to" type="date" value={f.to} onChange={(e) => set({ to: e.target.value })} />
        </Field>
      </div>
      {exportError && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {exportError}
        </p>
      )}
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data && list.data.items.length === 0 && <Empty title="No entries match" />}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>When</Th>
              <Th>Who</Th>
              <Th>Action</Th>
              <Th>About</Th>
              <Th>Reason</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((r) => (
              <Fragment key={r.id}>
                <tr>
                  <Td className="whitespace-nowrap">{dateTime(r.at)}</Td>
                  <Td>
                    {r.actorName ?? '—'}
                    {r.onBehalfOfName && (
                      <div className="text-xs text-muted-foreground">for {r.onBehalfOfName}</div>
                    )}
                  </Td>
                  <Td className="font-mono text-xs">{r.action}</Td>
                  <Td>
                    {r.entityType}
                    {r.entityId && (
                      <div className="max-w-40 truncate text-xs text-muted-foreground">
                        {r.entityId}
                      </div>
                    )}
                  </Td>
                  <Td className="max-w-xs">{r.reason ?? ''}</Td>
                  <Td>
                    {Boolean(r.before || r.after) && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setOpen(open === r.id ? null : r.id)}
                      >
                        {open === r.id ? 'Hide' : 'Details'}
                      </Button>
                    )}
                  </Td>
                </tr>
                {open === r.id && (
                  <tr>
                    <Td colSpan={6}>
                      <div className="grid gap-3 text-xs md:grid-cols-2">
                        <div>
                          <p className="mb-1 font-semibold">Before</p>
                          <pre className="overflow-auto bg-muted p-2">
                            {JSON.stringify(r.before, null, 2) ?? 'None'}
                          </pre>
                        </div>
                        <div>
                          <p className="mb-1 font-semibold">After</p>
                          <pre className="overflow-auto bg-muted p-2">
                            {JSON.stringify(r.after, null, 2) ?? 'None'}
                          </pre>
                        </div>
                      </div>
                    </Td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </Table>
      )}
      {list.data && (
        <Pagination page={page} pageSize={50} total={list.data.total} onPage={setPage} />
      )}
    </section>
  );
}
