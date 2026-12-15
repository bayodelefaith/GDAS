import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Plus, Star } from 'lucide-react';
import { CATEGORY_KINDS, createVendorSchema, updateVendorSchema } from '@gdas/shared';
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
import { useAuth } from '@/lib/auth';
import { date, label, naira, qty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import {
  isAmount,
  linkClass,
  PurchasableItemPicker,
  type PurchasableItem,
  usePaysVendors,
} from './shared';
import { useUrlState } from '@/lib/url-state';

export interface Vendor {
  id: string;
  name: string;
  contactPerson: string | null;
  phones: string[];
  emails: string[];
  address: string | null;
  categoryKinds: string[];
  paymentTermsDays: number;
  paymentTermsText: string | null;
  bankName: string | null;
  accountNumber: string | null;
  bankAccountName: string | null;
  taxId: string | null;
  notes: string | null;
  isActive: boolean;
  version: number;
  productCount?: number;
}

interface Listing {
  id: string;
  product: { id: string; name: string; sku: string; baseUom: string };
  pack: { id: string; name: string; unitsPerPack: string };
  leadTimeDays: number | null;
  minOrderQty: string | null;
  isPreferred: boolean;
  isActive: boolean;
  price: string | null;
  priceEffectiveFrom: string | null;
  upcomingPrice: { price: string; effectiveFrom: string } | null;
  history: { price: string; effectiveFrom: string }[];
}

const lines = (text: string): string[] =>
  text
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);

/** Issues from the shared schema, in plain words, so the form says what is wrong before anything is sent. */
const issuesOf = (r: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}) =>
  r.success
    ? []
    : (r.error?.issues.map((i) => `${i.path.join('.') || 'Form'}: ${i.message}`) ?? []);

// ------------------------------------------------------------------------------------------------ list

export function VendorsPage() {
  const [q, setQ] = useUrlState('q', '');
  const [active, setActive] = useUrlState('active', 'true');
  const [page, setPage] = useUrlState('page', 1);
  const list = useGet<Page<Vendor>>('/vendors', { q, active, page, pageSize: 25 });
  return (
    <section>
      <PageHeader
        title="Vendors"
        description="Who GDAS buys from, what they sell and what they charge."
        actions={
          <Button asChild>
            <Link to="/purchasing/vendors/new">
              <Plus aria-hidden /> New vendor
            </Link>
          </Button>
        }
      />
      <div className="mb-4 grid max-w-xl gap-3 sm:grid-cols-2">
        <Input
          aria-label="Search vendors"
          placeholder="Search by name or contact"
          value={q}
          onChange={(e) => {
            setPage(1);
            setQ(e.target.value);
          }}
        />
        <Select
          aria-label="Show"
          value={active}
          onChange={(e) => {
            setPage(1);
            setActive(e.target.value);
          }}
        >
          <option value="true">Active vendors</option>
          <option value="false">Deactivated vendors</option>
          <option value="all">All vendors</option>
        </Select>
      </div>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data && list.data.items.length === 0 && (
        <Empty
          title="No vendors found"
          hint="Add the people you buy from, then list what they sell."
          action={
            <Button asChild>
              <Link to="/purchasing/vendors/new">New vendor</Link>
            </Button>
          }
        />
      )}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Name</Th>
              <Th>Contact</Th>
              <Th>Phone</Th>
              <Th>Pay within</Th>
              <Th className="text-right">Items listed</Th>
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((v) => (
              <tr key={v.id}>
                <Td>
                  <Link className={linkClass} to={`/purchasing/vendors/${v.id}`}>
                    {v.name}
                  </Link>
                  {!v.isActive && <Badge tone="neutral">Deactivated</Badge>}
                </Td>
                <Td>{v.contactPerson ?? '—'}</Td>
                <Td>{v.phones[0] ?? '—'}</Td>
                <Td>{v.paymentTermsDays ? `${v.paymentTermsDays} days` : 'On delivery'}</Td>
                <Td className="text-right tabular-nums">{v.productCount ?? 0}</Td>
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

// ------------------------------------------------------------------------------------------------ form

interface Draft {
  name: string;
  contactPerson: string;
  phones: string;
  emails: string;
  address: string;
  categoryKinds: string[];
  paymentTermsDays: string;
  paymentTermsText: string;
  bankName: string;
  bankAccountNo: string;
  bankAccountName: string;
  taxId: string;
  notes: string;
}
const blank: Draft = {
  name: '',
  contactPerson: '',
  phones: '',
  emails: '',
  address: '',
  categoryKinds: [],
  paymentTermsDays: '0',
  paymentTermsText: '',
  bankName: '',
  bankAccountNo: '',
  bankAccountName: '',
  taxId: '',
  notes: '',
};
const draftOf = (v: Vendor): Draft => ({
  name: v.name,
  contactPerson: v.contactPerson ?? '',
  phones: v.phones.join('\n'),
  emails: v.emails.join('\n'),
  address: v.address ?? '',
  categoryKinds: v.categoryKinds,
  paymentTermsDays: String(v.paymentTermsDays),
  paymentTermsText: v.paymentTermsText ?? '',
  bankName: v.bankName ?? '',
  bankAccountNo: v.accountNumber ?? '',
  bankAccountName: v.bankAccountName ?? '',
  taxId: v.taxId ?? '',
  notes: v.notes ?? '',
});

function VendorForm({ draft, onChange }: { draft: Draft; onChange: (d: Draft) => void }) {
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => onChange({ ...draft, [k]: v });
  const text = (
    k: keyof Draft,
    labelText: string,
    extra: { hint?: string; inputMode?: 'numeric' } = {},
  ) => (
    <Field label={labelText} htmlFor={`v-${k}`} hint={extra.hint}>
      <Input
        id={`v-${k}`}
        value={draft[k] as string}
        inputMode={extra.inputMode}
        onChange={(e) => set(k, e.target.value as never)}
      />
    </Field>
  );
  return (
    <div className="grid gap-4">
      {text('name', 'Name')}
      <div className="grid gap-3 sm:grid-cols-2">
        {text('contactPerson', 'Contact person')}
        {text('taxId', 'Tax ID')}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Phone numbers"
          htmlFor="v-phones"
          hint="One per line. The first is the one we text."
        >
          <Textarea
            id="v-phones"
            rows={3}
            value={draft.phones}
            onChange={(e) => set('phones', e.target.value)}
          />
        </Field>
        <Field
          label="Email addresses"
          htmlFor="v-emails"
          hint="One per line. The first is the one we send orders to."
        >
          <Textarea
            id="v-emails"
            rows={3}
            value={draft.emails}
            onChange={(e) => set('emails', e.target.value)}
          />
        </Field>
      </div>
      {text('address', 'Address')}
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">What they sell</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {CATEGORY_KINDS.map((k) => (
            <label key={k} className="flex min-h-9 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={draft.categoryKinds.includes(k)}
                onChange={(e) =>
                  set(
                    'categoryKinds',
                    e.target.checked
                      ? [...draft.categoryKinds, k]
                      : draft.categoryKinds.filter((x) => x !== k),
                  )
                }
              />
              {label(k)}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        {text('paymentTermsDays', 'Pay within (days)', {
          inputMode: 'numeric',
          hint: '0 means paid on delivery.',
        })}
        {text('paymentTermsText', 'Payment terms in words')}
      </div>
      <fieldset className="grid gap-3 rounded-lg border p-3">
        <legend className="px-1 text-sm font-medium">
          Bank details (Admin and Operations Manager only)
        </legend>
        <div className="grid gap-3 sm:grid-cols-3">
          {text('bankName', 'Bank')}
          {text('bankAccountNo', 'Account number', { inputMode: 'numeric' })}
          {text('bankAccountName', 'Account name')}
        </div>
      </fieldset>
      <Field label="Notes" htmlFor="v-notes">
        <Textarea
          id="v-notes"
          rows={3}
          value={draft.notes}
          onChange={(e) => set('notes', e.target.value)}
        />
      </Field>
    </div>
  );
}

const optional = (s: string) => s.trim() || undefined;
const createBody = (d: Draft) => ({
  name: d.name,
  contactPerson: optional(d.contactPerson),
  phones: lines(d.phones),
  emails: lines(d.emails),
  address: optional(d.address),
  categoryKinds: d.categoryKinds,
  paymentTermsDays: Number(d.paymentTermsDays || 0),
  paymentTermsText: optional(d.paymentTermsText),
  bankName: optional(d.bankName),
  bankAccountNo: optional(d.bankAccountNo),
  bankAccountName: optional(d.bankAccountName),
  taxId: optional(d.taxId),
  notes: optional(d.notes),
});

export function NewVendorPage() {
  const navigate = useNavigate();
  const [draft, setDraft] = useState<Draft>(blank);
  const [shown, setShown] = useState(false);
  const body = createBody(draft);
  const problems = issuesOf(createVendorSchema.safeParse(body));
  const create = useAction<{ id: string }>(() => ({ path: '/vendors', body }), {
    invalidate: ['/vendors'],
    onSuccess: (v) => void navigate(`/purchasing/vendors/${v.id}`),
  });
  return (
    <section className="mx-auto max-w-3xl">
      <PageHeader title="New vendor" back={{ to: '/purchasing/vendors', label: 'Vendors' }} />
      <VendorForm draft={draft} onChange={setDraft} />
      {shown && problems.length > 0 && (
        <ul
          role="alert"
          className="mt-4 list-disc rounded-md bg-destructive/10 px-8 py-2 text-sm text-destructive"
        >
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      <div className="mt-4 grid gap-3">
        <ErrorNote error={create.error} />
        <div>
          <Button
            disabled={create.isPending}
            onClick={() => (problems.length > 0 ? setShown(true) : create.mutate())}
          >
            Save vendor
          </Button>
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ one vendor

export function VendorPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const payer = usePaysVendors();
  const v = useGet<Vendor>(`/vendors/${id}`);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft>(blank);
  const [shown, setShown] = useState(false);
  const [dialog, setDialog] = useState<null | 'deactivate' | 'reactivate'>(null);
  const [reason, setReason] = useState('');
  const done = () => {
    setDialog(null);
    setReason('');
  };

  const save = useAction<Vendor>(
    () => {
      const d = draft;
      const body = {
        version: v.data!.version,
        name: d.name,
        contactPerson: optional(d.contactPerson) ?? null,
        phones: lines(d.phones),
        emails: lines(d.emails),
        address: optional(d.address) ?? null,
        categoryKinds: d.categoryKinds,
        paymentTermsDays: Number(d.paymentTermsDays || 0),
        paymentTermsText: optional(d.paymentTermsText) ?? null,
        bankName: optional(d.bankName) ?? null,
        bankAccountNo: optional(d.bankAccountNo) ?? null,
        bankAccountName: optional(d.bankAccountName) ?? null,
        taxId: optional(d.taxId) ?? null,
        notes: optional(d.notes) ?? null,
      };
      return { path: `/vendors/${id}`, method: 'PATCH', body };
    },
    { invalidate: ['/vendors'], onSuccess: () => setEditing(false) },
  );
  const status = useAction<unknown, 'deactivate' | 'reactivate'>(
    (a) => ({ path: `/vendors/${id}/${a}`, body: a === 'deactivate' ? { reason } : {} }),
    { invalidate: ['/vendors'], onSuccess: done },
  );

  if (v.isPending) return <Loading />;
  if (v.error || !v.data) return <ErrorNote error={v.error} />;
  const vendor = v.data;
  const startEdit = () => {
    setDraft(draftOf(vendor));
    setShown(false);
    setEditing(true);
  };
  const preview = updateVendorSchema.safeParse({
    version: vendor.version,
    name: draft.name,
    phones: lines(draft.phones),
    emails: lines(draft.emails),
    paymentTermsDays: Number(draft.paymentTermsDays || 0),
    bankAccountNo: optional(draft.bankAccountNo) ?? null,
  });
  const problems = editing ? issuesOf(preview) : [];

  return (
    <section>
      <PageHeader
        title={vendor.name}
        description={
          vendor.isActive ? undefined : 'Deactivated: no new orders can be sent to this vendor.'
        }
        back={{ to: '/purchasing/vendors', label: 'Vendors' }}
        actions={
          <>
            {payer && (
              <Button variant="outline" asChild>
                <Link to={`/purchasing/vendors/${id}/statement`}>Statement</Link>
              </Button>
            )}
            {!editing && can('update', 'Vendor') && (
              <Button variant="outline" onClick={startEdit}>
                Edit
              </Button>
            )}
            {vendor.isActive ? (
              <Button variant="outline" onClick={() => setDialog('deactivate')}>
                Deactivate
              </Button>
            ) : (
              <Button variant="outline" onClick={() => setDialog('reactivate')}>
                Reactivate
              </Button>
            )}
          </>
        }
      />

      {editing ? (
        <div className="mb-8 max-w-3xl">
          <VendorForm draft={draft} onChange={setDraft} />
          {shown && problems.length > 0 && (
            <ul
              role="alert"
              className="mt-4 list-disc rounded-md bg-destructive/10 px-8 py-2 text-sm text-destructive"
            >
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          <div className="mt-4 grid gap-3">
            <ErrorNote error={save.error} />
            <div className="flex gap-2">
              <Button
                disabled={save.isPending}
                onClick={() => (problems.length > 0 ? setShown(true) : save.mutate())}
              >
                Save changes
              </Button>
              <Button variant="outline" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <dl className="mb-8 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
          {(
            [
              ['Contact', vendor.contactPerson],
              ['Phone', vendor.phones.join(', ')],
              ['Email', vendor.emails.join(', ')],
              ['Address', vendor.address],
              ['Sells', vendor.categoryKinds.map(label).join(', ')],
              [
                'Pay within',
                vendor.paymentTermsDays ? `${vendor.paymentTermsDays} days` : 'On delivery',
              ],
              ['Terms', vendor.paymentTermsText],
              ['Tax ID', vendor.taxId],
              [
                'Bank',
                [vendor.bankName, vendor.accountNumber, vendor.bankAccountName]
                  .filter(Boolean)
                  .join(' · '),
              ],
              ['Notes', vendor.notes],
            ] as [string, string | null][]
          ).map(([k, val]) => (
            <div key={k}>
              <dt className="inline text-muted-foreground">{k}: </dt>
              <dd className="inline whitespace-pre-line">{val || '—'}</dd>
            </div>
          ))}
        </dl>
      )}

      <Listings vendorId={id} active={vendor.isActive} />

      <ConfirmDialog
        open={dialog === 'deactivate'}
        title={`Deactivate ${vendor.name}?`}
        body="No new orders can be sent to them, and they stop being the preferred vendor for anything. Past orders and invoices stay."
        confirmLabel="Deactivate"
        destructive
        busy={status.isPending}
        onCancel={done}
        onConfirm={() => status.mutate('deactivate')}
      >
        <Field label="Reason (required)" htmlFor="v-reason">
          <Textarea id="v-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ErrorNote error={status.error} />
      </ConfirmDialog>
      <ConfirmDialog
        open={dialog === 'reactivate'}
        title={`Reactivate ${vendor.name}?`}
        body="Orders can be sent to them again."
        confirmLabel="Reactivate"
        busy={status.isPending}
        onCancel={done}
        onConfirm={() => status.mutate('reactivate')}
      >
        <ErrorNote error={status.error} />
      </ConfirmDialog>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ what they sell

function Listings({ vendorId, active }: { vendorId: string; active: boolean }) {
  const q = useGet<{ items: Listing[] }>(`/vendors/${vendorId}/products`);
  const [adding, setAdding] = useState(false);
  const [priceFor, setPriceFor] = useState<Listing | null>(null);

  const patch = useAction<unknown, { id: string; body: object }>(
    ({ id, body }) => ({ path: `/vendors/${vendorId}/products/${id}`, method: 'PATCH', body }),
    { invalidate: [`/vendors/${vendorId}/products`, '/vendors'] },
  );
  const items = q.data?.items ?? [];
  const showPrices = items.some((l) => l.price !== undefined);

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-lg font-semibold">What they sell, and what they charge</h2>
        {active && !adding && (
          <Button variant="outline" onClick={() => setAdding(true)}>
            <Plus aria-hidden /> Add an item
          </Button>
        )}
      </div>
      {adding && <AddListing vendorId={vendorId} onDone={() => setAdding(false)} />}
      {q.isPending && <Loading />}
      <ErrorNote error={q.error ?? patch.error} />
      {q.data && items.length === 0 && !adding && (
        <Empty
          title="Nothing listed yet"
          hint="List the items this vendor sells with their price per pack, so orders can fill in prices."
        />
      )}
      {items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Item</Th>
              <Th>Pack</Th>
              {showPrices && <Th className="text-right">Price per pack</Th>}
              <Th>Lead time</Th>
              <Th>Smallest order</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {items.map((l) => (
              <tr key={l.id}>
                <Td>
                  {l.product.name}
                  {l.isPreferred && (
                    <Badge tone="good">
                      <Star className="mr-1 inline size-3" aria-hidden />
                      Preferred
                    </Badge>
                  )}
                </Td>
                <Td>{l.pack.name}</Td>
                {showPrices && (
                  <Td className="text-right tabular-nums">
                    {naira(l.price)}
                    {l.priceEffectiveFrom && (
                      <div className="text-xs text-muted-foreground">
                        since {date(l.priceEffectiveFrom)}
                      </div>
                    )}
                    {l.upcomingPrice && (
                      <div className="text-xs text-muted-foreground">
                        {naira(l.upcomingPrice.price)} from {date(l.upcomingPrice.effectiveFrom)}
                      </div>
                    )}
                  </Td>
                )}
                <Td>{l.leadTimeDays !== null ? `${l.leadTimeDays} days` : '—'}</Td>
                <Td>{qty(l.minOrderQty)}</Td>
                <Td className="whitespace-nowrap text-right">
                  {showPrices && (
                    <Button variant="ghost" size="sm" onClick={() => setPriceFor(l)}>
                      New price
                    </Button>
                  )}
                  {!l.isPreferred && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={patch.isPending}
                      onClick={() => patch.mutate({ id: l.id, body: { isPreferred: true } })}
                    >
                      Make preferred
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={patch.isPending}
                    onClick={() => patch.mutate({ id: l.id, body: { isActive: false } })}
                  >
                    Remove
                  </Button>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {priceFor && (
        <NewPriceDialog vendorId={vendorId} listing={priceFor} onClose={() => setPriceFor(null)} />
      )}
    </div>
  );
}

function AddListing({ vendorId, onDone }: { vendorId: string; onDone: () => void }) {
  const [item, setItem] = useState<PurchasableItem | null>(null);
  const [packId, setPackId] = useState('');
  const [price, setPrice] = useState('');
  const [lead, setLead] = useState('');
  const [moq, setMoq] = useState('');
  const [preferred, setPreferred] = useState(false);
  const add = useAction(
    () => ({
      path: `/vendors/${vendorId}/products`,
      body: {
        productId: item!.productId,
        packId: packId || item!.packs[0]!.id,
        price,
        ...(lead ? { leadTimeDays: Number(lead) } : {}),
        ...(moq ? { minOrderQty: moq } : {}),
        isPreferred: preferred,
        rank: 1,
      },
    }),
    { invalidate: [`/vendors/${vendorId}/products`, '/vendors'], onSuccess: onDone },
  );
  return (
    <div className="mb-4 grid gap-3 rounded-lg border p-4">
      {!item ? (
        <Field label="Find the item" htmlFor="al-item">
          <PurchasableItemPicker
            onPick={(i) => {
              setItem(i);
              setPackId(i.packs[0]?.id ?? '');
            }}
          />
        </Field>
      ) : (
        <>
          <p className="text-sm font-medium">{item.name}</p>
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Pack" htmlFor="al-pack">
              <Select id="al-pack" value={packId} onChange={(e) => setPackId(e.target.value)}>
                {item.packs.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Price per pack (₦)" htmlFor="al-price">
              <Input
                id="al-price"
                inputMode="decimal"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </Field>
            <Field label="Lead time (days)" htmlFor="al-lead">
              <Input
                id="al-lead"
                inputMode="numeric"
                value={lead}
                onChange={(e) => setLead(e.target.value)}
              />
            </Field>
            <Field label="Smallest order (packs)" htmlFor="al-moq">
              <Input
                id="al-moq"
                inputMode="decimal"
                value={moq}
                onChange={(e) => setMoq(e.target.value)}
              />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={preferred}
              onChange={(e) => setPreferred(e.target.checked)}
            />
            Make this the preferred vendor for the item
          </label>
        </>
      )}
      <ErrorNote error={add.error} />
      <div className="flex gap-2">
        {item && (
          <Button disabled={!isAmount(price) || add.isPending} onClick={() => add.mutate()}>
            Add to list
          </Button>
        )}
        <Button variant="outline" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function NewPriceDialog({
  vendorId,
  listing,
  onClose,
}: {
  vendorId: string;
  listing: Listing;
  onClose: () => void;
}) {
  const [price, setPrice] = useState('');
  const [from, setFrom] = useState('');
  const [reason, setReason] = useState('');
  const add = useAction(
    () => ({
      path: `/vendors/${vendorId}/products/${listing.id}/prices`,
      body: {
        price,
        ...(from ? { effectiveFrom: from } : {}),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      },
    }),
    { invalidate: [`/vendors/${vendorId}/products`], onSuccess: onClose },
  );
  return (
    <ConfirmDialog
      open
      title={`New price for ${listing.product.name}`}
      body={`Now ${naira(listing.price)} per ${listing.pack.name}. The old price stays in the history.`}
      confirmLabel="Save price"
      busy={add.isPending}
      onCancel={onClose}
      onConfirm={() => isAmount(price) && add.mutate()}
    >
      <div className="grid gap-3">
        <Field label="New price per pack (₦)" htmlFor="np-price">
          <Input
            id="np-price"
            inputMode="decimal"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
        </Field>
        <Field label="Starts on" htmlFor="np-from" hint="Leave blank to start today.">
          <Input id="np-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Why (optional)" htmlFor="np-reason">
          <Input id="np-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ErrorNote error={add.error} />
      </div>
    </ConfirmDialog>
  );
}
