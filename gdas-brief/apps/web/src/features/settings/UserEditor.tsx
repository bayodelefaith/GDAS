import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ErrorNote, Loading } from '@/components/common/common';
import { label } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';

interface FullUser {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: string;
  isAdvisor: boolean;
  discountLimitPct: string | null;
  locationIds: string[];
  version: number;
}
interface Loc {
  id: string;
  name: string;
  type: string;
}

const ROLES = [
  'ADMIN',
  'OPS_MANAGER',
  'SALES_MANAGER',
  'STORE_ATTENDANT',
  'SUPPLY_OFFICER',
  'FARM_MANAGER',
];
const SCOPED = ['SALES_MANAGER', 'STORE_ATTENDANT', 'SUPPLY_OFFICER', 'FARM_MANAGER'];
const PLACE_TYPE: Record<string, string> = {
  SALES_MANAGER: 'STORE',
  STORE_ATTENDANT: 'STORE',
  FARM_MANAGER: 'FARM',
  SUPPLY_OFFICER: 'SUPPLY_HOLDING',
};
const PCT = /^\d{1,3}(\.\d{1,2})?$/;

/**
 * Change a person's details, role, advisor flag, discount limit and stores. Changing role, flags or stores signs them
 * out everywhere (the server revokes their sessions), so a reason is asked for and the screen says so.
 */
export function UserEditor({
  userId,
  locations,
  onClose,
}: {
  userId: string;
  locations: Loc[];
  onClose: () => void;
}) {
  const q = useGet<FullUser>(`/users/${userId}`);
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  return <Form user={q.data} locations={locations} onClose={onClose} />;
}

function Form({
  user,
  locations,
  onClose,
}: {
  user: FullUser;
  locations: Loc[];
  onClose: () => void;
}) {
  const [f, setF] = useState({
    name: user.name,
    email: user.email ?? '',
    phone: user.phone ?? '',
    role: user.role,
    isAdvisor: user.isAdvisor,
    discount: user.discountLimitPct ?? '',
    locationIds: user.locationIds,
    reason: '',
  });
  const scoped = SCOPED.includes(f.role);
  const sensitive =
    f.role !== user.role ||
    f.isAdvisor !== user.isAdvisor ||
    f.discount !== (user.discountLimitPct ?? '') ||
    (scoped && f.locationIds.slice().sort().join() !== user.locationIds.slice().sort().join());
  const discountOk = f.discount === '' || (PCT.test(f.discount) && Number(f.discount) <= 100);

  const patch = useAction<FullUser, void>(
    () => ({
      path: `/users/${user.id}`,
      method: 'PATCH',
      body: {
        version: user.version,
        name: f.name.trim(),
        email: f.email.trim() || null,
        phone: f.phone.trim() || null,
        role: f.role,
        isAdvisor: f.isAdvisor,
        discountLimitPct: f.discount === '' ? null : f.discount,
        ...(f.reason.trim() ? { reason: f.reason.trim() } : {}),
      },
    }),
    { invalidate: ['/users'] },
  );
  const places = useAction<unknown, void>(
    () => ({
      path: `/users/${user.id}/locations`,
      method: 'PUT',
      body: { locationIds: scoped ? f.locationIds : [] },
    }),
    { invalidate: ['/users'] },
  );

  const run = async () => {
    await patch.mutateAsync();
    const same = f.locationIds.slice().sort().join() === user.locationIds.slice().sort().join();
    if (!same || !scoped) await places.mutateAsync();
    onClose();
  };
  const busy = patch.isPending || places.isPending;
  const fits = (t: string) => t === PLACE_TYPE[f.role];

  return (
    <Card className="mt-6" role="region" aria-label={`Edit ${user.name}`}>
      <CardHeader>
        <CardTitle className="text-base">Edit {user.name}</CardTitle>
        <CardDescription>
          {sensitive
            ? 'Changing role, advisor, discount limit or stores signs this person out everywhere.'
            : 'Changing name, email or phone does not sign anyone out.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Full name" htmlFor="eu-name">
            <Input
              id="eu-name"
              value={f.name}
              onChange={(e) => setF({ ...f, name: e.target.value })}
            />
          </Field>
          <Field label="Role" htmlFor="eu-role">
            <Select
              id="eu-role"
              value={f.role}
              onChange={(e) => setF({ ...f, role: e.target.value, locationIds: [] })}
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {label(r)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Email" htmlFor="eu-email">
            <Input
              id="eu-email"
              type="email"
              value={f.email}
              onChange={(e) => setF({ ...f, email: e.target.value })}
            />
          </Field>
          <Field label="Phone" htmlFor="eu-phone">
            <Input
              id="eu-phone"
              inputMode="tel"
              value={f.phone}
              onChange={(e) => setF({ ...f, phone: e.target.value })}
            />
          </Field>
          <Field
            label="Discount limit (%)"
            htmlFor="eu-discount"
            hint="The most they can give without a manager. Leave empty for the store default."
            error={discountOk ? undefined : 'Use a percentage such as 10 or 7.5'}
          >
            <Input
              id="eu-discount"
              inputMode="decimal"
              value={f.discount}
              onChange={(e) => setF({ ...f, discount: e.target.value })}
            />
          </Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input
              type="checkbox"
              checked={f.isAdvisor}
              onChange={(e) => setF({ ...f, isAdvisor: e.target.checked })}
            />
            Can give advice to farmers
          </label>
        </div>
        {scoped && (
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">Where they work</legend>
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
        <Field label="Reason for the change" htmlFor="eu-reason" hint="Kept in the audit log.">
          <Input
            id="eu-reason"
            value={f.reason}
            onChange={(e) => setF({ ...f, reason: e.target.value })}
          />
        </Field>
        <ErrorNote error={patch.error ?? places.error} />
        <div className="flex gap-2">
          <Button
            disabled={
              busy ||
              f.name.trim().length < 2 ||
              !discountOk ||
              (sensitive && f.reason.trim().length < 3) ||
              (scoped && f.locationIds.length === 0)
            }
            onClick={() => void run().catch(() => undefined)}
          >
            {busy ? 'Saving…' : 'Save changes'}
          </Button>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
