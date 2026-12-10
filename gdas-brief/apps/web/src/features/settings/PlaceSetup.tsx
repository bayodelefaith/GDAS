import { useState } from 'react';
import { Link } from 'react-router';
import { CheckCircle2 } from 'lucide-react';
import { ErrorNote } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { FormErrors } from '@/lib/form-errors';
import { type Page, useAction, useGet } from '@/lib/query';

interface Person {
  id: string;
  name: string;
  role: string;
  status: string;
}
interface Made {
  location: { id: string; code: string; name: string };
  farm: { id: string } | null;
  staffAssigned: number;
  reorderCopied: number;
  receiptPrefix: string | null;
}

const empty = {
  name: '',
  address: '',
  phone: '',
  staff: [] as string[],
  copyFrom: '',
  sizeHa: '',
  waterSource: '',
  managerUserId: '',
};

/**
 * Admin adds a new store or farm in one step (GDAS fix 7). The server makes the unit, the stock location, the receipt
 * numbers (store), the farm record and its supply source (farm), assigns the staff and copies reorder levels.
 */
export function PlaceSetup({ stores }: { stores: { id: string; name: string }[] }) {
  const [kind, setKind] = useState<'STORE' | 'FARM'>('STORE');
  const [f, setF] = useState(empty);
  const [made, setMade] = useState<Made | null>(null);
  const role = kind === 'STORE' ? 'STORE_ATTENDANT' : 'FARM_MANAGER';
  const people = useGet<Page<Person>>('/users', { role, pageSize: 200 });
  const staff = (people.data?.items ?? []).filter((p) => p.status !== 'DEACTIVATED');
  const save = useAction<Made>(
    () => ({
      path: '/locations/setup',
      body: {
        kind,
        name: f.name.trim(),
        ...(f.address.trim() ? { address: f.address.trim() } : {}),
        ...(f.phone.trim() ? { phone: f.phone.trim() } : {}),
        staffUserIds: f.staff,
        ...(kind === 'STORE' && f.copyFrom ? { copyReorderFromLocationId: f.copyFrom } : {}),
        ...(kind === 'FARM' && f.sizeHa.trim() ? { sizeHa: f.sizeHa.trim() } : {}),
        ...(kind === 'FARM' && f.waterSource.trim() ? { waterSource: f.waterSource.trim() } : {}),
        ...(kind === 'FARM' && f.managerUserId ? { managerUserId: f.managerUserId } : {}),
      },
    }),
    {
      invalidate: ['/locations', '/units', '/farms', '/users'],
      onSuccess: (res) => {
        setMade(res);
        setF(empty);
      },
    },
  );
  const pick = (k: 'STORE' | 'FARM') => {
    setKind(k);
    setF({ ...empty, name: f.name, address: f.address, phone: f.phone });
    save.reset();
  };
  const toggle = (id: string, on: boolean) =>
    setF({ ...f, staff: on ? [...f.staff, id] : f.staff.filter((x) => x !== id) });
  const word = kind === 'STORE' ? 'store' : 'farm';

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="text-base">Add a store or farm</CardTitle>
        <CardDescription>
          Everything it needs is set up at once, so staff can start using it straight away.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <FormErrors error={save.error}>
          {made && (
            <div role="status" className="rounded-lg border border-line bg-surface-2 p-4 text-sm">
              <p className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="size-4 text-ok-fg" aria-hidden />
                {made.location.name} is ready ({made.location.code}).
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-ink-2">
                {made.receiptPrefix && (
                  <li>Receipts will be numbered {made.receiptPrefix}-2026-000001 and so on.</li>
                )}
                <li>
                  {made.staffAssigned === 0
                    ? 'Nobody works here yet. Assign people under Users.'
                    : `${made.staffAssigned} ${made.staffAssigned === 1 ? 'person' : 'people'} can now work here.`}
                </li>
                {made.reorderCopied > 0 && (
                  <li>
                    {made.reorderCopied} reorder {made.reorderCopied === 1 ? 'level' : 'levels'}{' '}
                    copied.
                  </li>
                )}
                <li>
                  {made.farm ? (
                    <>
                      Next: <Link to="/farms/plots">add its plots</Link>, then send it seed and
                      inputs with a <Link to="/inventory/transfers/new">transfer</Link>.
                    </>
                  ) : (
                    <>
                      Next: stock it with a <Link to="/inventory/transfers/new">transfer</Link> from
                      another store or a <Link to="/purchasing/orders/new">purchase order</Link>.
                    </>
                  )}
                </li>
              </ul>
            </div>
          )}

          <fieldset>
            <legend className="mb-2 text-sm font-medium">What are you adding?</legend>
            <div className="flex flex-wrap gap-2">
              {(['STORE', 'FARM'] as const).map((k) => (
                <Button
                  key={k}
                  type="button"
                  variant={kind === k ? 'default' : 'outline'}
                  aria-pressed={kind === k}
                  onClick={() => pick(k)}
                >
                  {k === 'STORE' ? 'A store' : 'A farm'}
                </Button>
              ))}
            </div>
          </fieldset>

          <div className="grid gap-3 sm:grid-cols-3">
            <Field
              label={kind === 'STORE' ? 'Store name' : 'Farm name'}
              htmlFor="p-name"
              name="name"
              required
              check={(v) => (v.length < 2 ? 'Use at least two letters.' : undefined)}
              hint={kind === 'STORE' ? 'For example: Ikeja store' : 'For example: Oyo farm'}
            >
              <Input
                id="p-name"
                value={f.name}
                onChange={(e) => setF({ ...f, name: e.target.value })}
              />
            </Field>
            <Field
              label="Address"
              htmlFor="p-address"
              name="address"
              hint="Optional. Printed on receipts."
            >
              <Input
                id="p-address"
                value={f.address}
                onChange={(e) => setF({ ...f, address: e.target.value })}
              />
            </Field>
            <Field label="Phone" htmlFor="p-phone" name="phone" hint="Optional.">
              <Input
                id="p-phone"
                inputMode="tel"
                value={f.phone}
                onChange={(e) => setF({ ...f, phone: e.target.value })}
              />
            </Field>
          </div>

          {kind === 'FARM' && (
            <div className="grid gap-3 sm:grid-cols-3">
              <Field
                label="Size (hectares)"
                htmlFor="p-size"
                name="sizeHa"
                hint="Optional."
                check={(v) =>
                  /^\d+(\.\d{1,2})?$/.test(v) ? undefined : 'Enter a number, for example 12.5.'
                }
              >
                <Input
                  id="p-size"
                  inputMode="decimal"
                  value={f.sizeHa}
                  onChange={(e) => setF({ ...f, sizeHa: e.target.value })}
                />
              </Field>
              <Field label="Water source" htmlFor="p-water" hint="Optional. For example: borehole.">
                <Input
                  id="p-water"
                  value={f.waterSource}
                  onChange={(e) => setF({ ...f, waterSource: e.target.value })}
                />
              </Field>
              <Field label="Farm manager" htmlFor="p-manager" hint="Gets the farm's alerts.">
                <Select
                  id="p-manager"
                  value={f.managerUserId}
                  onChange={(e) => setF({ ...f, managerUserId: e.target.value })}
                >
                  <option value="">Choose later</option>
                  {staff.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          )}

          {kind === 'STORE' && (
            <Field
              label="Reorder levels"
              htmlFor="p-copy"
              hint="Start with the same low-stock levels as another store. You can change them later."
            >
              <Select
                id="p-copy"
                value={f.copyFrom}
                onChange={(e) => setF({ ...f, copyFrom: e.target.value })}
                className="sm:max-w-xs"
              >
                <option value="">Set them later</option>
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    Copy from {s.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}

          <fieldset>
            <legend className="mb-1 text-sm font-medium">
              {kind === 'STORE'
                ? 'Store attendants who will work here'
                : 'Farm managers who will work here'}
            </legend>
            <p className="mb-2 text-xs text-ink-2">
              They keep the places they already work at. To add someone new, use Users first.
            </p>
            {people.isPending && <p className="text-sm text-ink-2">Loading people…</p>}
            {people.data && staff.length === 0 && (
              <p className="text-sm text-ink-2">
                There are no {kind === 'STORE' ? 'store attendants' : 'farm managers'} yet.
              </p>
            )}
            <div className="grid gap-1 sm:grid-cols-2">
              {staff.map((p) => (
                <label key={p.id} className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4"
                    checked={f.staff.includes(p.id) || f.managerUserId === p.id}
                    disabled={f.managerUserId === p.id}
                    onChange={(e) => toggle(p.id, e.target.checked)}
                  />
                  {p.name}
                  {p.status === 'INVITED' && <span className="text-xs text-ink-2">(invited)</span>}
                </label>
              ))}
            </div>
          </fieldset>

          <ErrorNote error={save.error} />
          <div>
            <Button
              disabled={save.isPending || f.name.trim().length < 2}
              onClick={() => {
                setMade(null);
                save.mutate();
              }}
            >
              {save.isPending ? `Adding ${word}…` : `Add ${word}`}
            </Button>
          </div>
        </FormErrors>
      </CardContent>
    </Card>
  );
}
