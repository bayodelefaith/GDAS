import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { MOA_SCHEMES } from '@gdas/shared';
import { Empty, ErrorNote, Loading, PageHeader, Pagination } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge, Field, Select, Table, Td, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { type Page, useAction, useGet } from '@/lib/query';
import {
  type Crop,
  type Species,
  type Subject,
  type Symptom,
  type Named,
  useIsEditor,
} from './shared';
import { useUrlState } from '@/lib/url-state';

/** A one-line "name and Add" form, used for stages, classes and the like. */
function AddOne({
  id,
  text,
  placeholder,
  busy,
  onAdd,
}: {
  id: string;
  text: string;
  placeholder: string;
  busy: boolean;
  onAdd: (value: string) => void;
}) {
  const [value, setValue] = useState('');
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!value.trim()) return;
        onAdd(value.trim());
        setValue('');
      }}
    >
      <Field label={text} htmlFor={id} className="flex-1">
        <Input
          id={id}
          value={value}
          placeholder={placeholder}
          onChange={(e) => setValue(e.target.value)}
        />
      </Field>
      <Button type="submit" variant="outline" disabled={busy || !value.trim()}>
        <Plus aria-hidden /> Add
      </Button>
    </form>
  );
}

// ------------------------------------------------------------------------------------------------ crops and animals

export function CropsAnimalsPage() {
  const editor = useIsEditor();
  const crops = useGet<Page<Crop>>('/advisory/crops', { active: 'all', pageSize: 200 });
  const species = useGet<Page<Species>>('/advisory/species', { active: 'all', pageSize: 200 });
  const refresh = ['/advisory/crops', '/advisory/species'];
  const addCrop = useAction<unknown, string>(
    (name) => ({ path: '/advisory/crops', body: { name } }),
    { invalidate: refresh },
  );
  const addStage = useAction<unknown, { cropId: string; name: string }>(
    (v) => ({ path: `/advisory/crops/${v.cropId}/stages`, body: { name: v.name } }),
    { invalidate: refresh },
  );
  const dropStage = useAction<unknown, string>(
    (id) => ({ path: `/advisory/crop-stages/${id}`, method: 'DELETE' }),
    { invalidate: refresh },
  );
  const toggleCrop = useAction<unknown, { id: string; isActive: boolean }>(
    (v) => ({ path: `/advisory/crops/${v.id}`, method: 'PATCH', body: { isActive: v.isActive } }),
    { invalidate: refresh },
  );
  const addSpecies = useAction<unknown, string>(
    (name) => ({ path: '/advisory/species', body: { name } }),
    { invalidate: refresh },
  );
  const addClass = useAction<
    unknown,
    { speciesId: string; name: string; minWeightKg?: string; maxWeightKg?: string }
  >(
    (v) => {
      const { speciesId, ...body } = v;
      return { path: `/advisory/species/${speciesId}/classes`, body };
    },
    { invalidate: refresh },
  );
  const dropClass = useAction<unknown, string>(
    (id) => ({ path: `/advisory/animal-classes/${id}`, method: 'DELETE' }),
    { invalidate: refresh },
  );
  const toggleSpecies = useAction<unknown, { id: string; isActive: boolean }>(
    (v) => ({ path: `/advisory/species/${v.id}`, method: 'PATCH', body: { isActive: v.isActive } }),
    { invalidate: refresh },
  );
  const [weights, setWeights] = useState<Record<string, { min: string; max: string }>>({});
  const err =
    addCrop.error ??
    addStage.error ??
    dropStage.error ??
    toggleCrop.error ??
    addSpecies.error ??
    addClass.error ??
    dropClass.error ??
    toggleSpecies.error;

  return (
    <section>
      <PageHeader
        title="Crops and animals"
        description="What the advisory knowledge base is about: the crops and their growth stages, the animals and their classes. Only the Admin and Operations Manager change these."
      />
      <ErrorNote error={err} />
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="grid content-start gap-3">
          <h2 className="text-lg font-semibold">Crops</h2>
          {editor && (
            <AddOne
              id="new-crop"
              text="New crop"
              placeholder="For example Maize"
              busy={addCrop.isPending}
              onAdd={(n) => addCrop.mutate(n)}
            />
          )}
          {crops.isPending && <Loading />}
          <ErrorNote error={crops.error} />
          {crops.data?.items.length === 0 && (
            <Empty
              title="No crops yet"
              hint="The knowledge base starts empty: add the crops you advise on."
            />
          )}
          {crops.data?.items.map((c) => (
            <Card key={c.id}>
              <CardContent className="grid gap-3 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-medium">
                    {c.name}
                    {c.botanicalName && (
                      <span className="ml-2 text-sm italic text-muted-foreground">
                        {c.botanicalName}
                      </span>
                    )}
                  </h3>
                  <span className="flex items-center gap-2">
                    {!c.isActive && <Badge tone="neutral">Switched off</Badge>}
                    {editor && (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={toggleCrop.isPending}
                        onClick={() => toggleCrop.mutate({ id: c.id, isActive: !c.isActive })}
                      >
                        {c.isActive ? 'Switch off' : 'Switch on'}
                      </Button>
                    )}
                  </span>
                </div>
                <ul className="flex flex-wrap gap-2" aria-label={`Stages of ${c.name}`}>
                  {c.stages.length === 0 && (
                    <li className="text-sm text-muted-foreground">No growth stages yet.</li>
                  )}
                  {c.stages.map((s) => (
                    <li
                      key={s.id}
                      className="flex items-center gap-1 rounded-[10px] border px-3 py-1 text-sm"
                    >
                      {s.name}
                      {editor && (
                        <button
                          type="button"
                          aria-label={`Remove ${s.name}`}
                          className="relative -my-1 grid size-7 place-items-center rounded-full text-muted-foreground after:absolute after:-inset-2 after:content-[''] hover:bg-surface-2 hover:text-destructive disabled:opacity-45"
                          disabled={dropStage.isPending}
                          onClick={() => dropStage.mutate(s.id)}
                        >
                          <X className="size-3.5" aria-hidden />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
                {editor && (
                  <AddOne
                    id={`stage-${c.id}`}
                    text={`New stage for ${c.name}`}
                    placeholder="For example Flowering"
                    busy={addStage.isPending}
                    onAdd={(name) => addStage.mutate({ cropId: c.id, name })}
                  />
                )}
              </CardContent>
            </Card>
          ))}
        </div>

        <div className="grid content-start gap-3">
          <h2 className="text-lg font-semibold">Animals</h2>
          {editor && (
            <AddOne
              id="new-species"
              text="New animal"
              placeholder="For example Pig"
              busy={addSpecies.isPending}
              onAdd={(n) => addSpecies.mutate(n)}
            />
          )}
          {species.isPending && <Loading />}
          <ErrorNote error={species.error} />
          {species.data?.items.length === 0 && (
            <Empty
              title="No animals yet"
              hint="Add the animals you advise on, then their age or size classes."
            />
          )}
          {species.data?.items.map((s) => {
            const w = weights[s.id] ?? { min: '', max: '' };
            return (
              <Card key={s.id}>
                <CardContent className="grid gap-3 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-medium">{s.name}</h3>
                    <span className="flex items-center gap-2">
                      {!s.isActive && <Badge tone="neutral">Switched off</Badge>}
                      {editor && (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={toggleSpecies.isPending}
                          onClick={() => toggleSpecies.mutate({ id: s.id, isActive: !s.isActive })}
                        >
                          {s.isActive ? 'Switch off' : 'Switch on'}
                        </Button>
                      )}
                    </span>
                  </div>
                  <ul className="flex flex-wrap gap-2" aria-label={`Classes of ${s.name}`}>
                    {s.classes.length === 0 && (
                      <li className="text-sm text-muted-foreground">No classes yet.</li>
                    )}
                    {s.classes.map((k) => (
                      <li
                        key={k.id}
                        className="flex items-center gap-1 rounded-[10px] border px-3 py-1 text-sm"
                      >
                        {k.name}
                        {(k.minWeightKg || k.maxWeightKg) && (
                          <span className="text-muted-foreground">
                            {' '}
                            ({k.minWeightKg ? Number(k.minWeightKg) : 0}–
                            {k.maxWeightKg ? `${Number(k.maxWeightKg)}` : 'more'} kg)
                          </span>
                        )}
                        {editor && (
                          <button
                            type="button"
                            aria-label={`Remove ${k.name}`}
                            className="relative -my-1 grid size-7 place-items-center rounded-full text-muted-foreground after:absolute after:-inset-2 after:content-[''] hover:bg-surface-2 hover:text-destructive disabled:opacity-45"
                            disabled={dropClass.isPending}
                            onClick={() => dropClass.mutate(k.id)}
                          >
                            <X className="size-3.5" aria-hidden />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                  {editor && (
                    <form
                      className="grid gap-2 sm:grid-cols-[1fr_6rem_6rem_auto] sm:items-end"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const name = (new FormData(e.currentTarget).get('name') as string).trim();
                        if (!name) return;
                        addClass.mutate({
                          speciesId: s.id,
                          name,
                          ...(w.min ? { minWeightKg: w.min } : {}),
                          ...(w.max ? { maxWeightKg: w.max } : {}),
                        });
                        e.currentTarget.reset();
                        setWeights((x) => ({ ...x, [s.id]: { min: '', max: '' } }));
                      }}
                    >
                      <Field label={`New class for ${s.name}`} htmlFor={`class-${s.id}`}>
                        <Input id={`class-${s.id}`} name="name" placeholder="For example Grower" />
                      </Field>
                      <Field label="From kg" htmlFor={`min-${s.id}`}>
                        <Input
                          id={`min-${s.id}`}
                          inputMode="decimal"
                          value={w.min}
                          onChange={(e) =>
                            setWeights((x) => ({ ...x, [s.id]: { ...w, min: e.target.value } }))
                          }
                        />
                      </Field>
                      <Field label="To kg" htmlFor={`max-${s.id}`}>
                        <Input
                          id={`max-${s.id}`}
                          inputMode="decimal"
                          value={w.max}
                          onChange={(e) =>
                            setWeights((x) => ({ ...x, [s.id]: { ...w, max: e.target.value } }))
                          }
                        />
                      </Field>
                      <Button type="submit" variant="outline" disabled={addClass.isPending}>
                        <Plus aria-hidden /> Add
                      </Button>
                    </form>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ symptoms

export function SymptomsPage() {
  const editor = useIsEditor();
  const [q, setQ] = useUrlState('q', '');
  const [subject, setSubject] = useState('');
  const [page, setPage] = useUrlState('page', 1);
  const [text, setText] = useState('');
  const [newSubject, setNewSubject] = useState<Subject>('CROP');
  const list = useGet<Page<Symptom>>('/advisory/symptoms', {
    q,
    subject,
    active: 'all',
    page,
    pageSize: 25,
  });
  const add = useAction<unknown, void>(
    () => ({ path: '/advisory/symptoms', body: { description: text.trim(), subject: newSubject } }),
    {
      invalidate: ['/advisory/symptoms'],
      onSuccess: () => setText(''),
    },
  );
  const toggle = useAction<unknown, { id: string; isActive: boolean }>(
    (v) => ({
      path: `/advisory/symptoms/${v.id}`,
      method: 'PATCH',
      body: { isActive: v.isActive },
    }),
    { invalidate: ['/advisory/symptoms'] },
  );
  return (
    <section>
      <PageHeader
        title="Symptoms"
        description="What an advisor can tick when a farmer describes the problem. How strongly each points to a problem is set on the problem."
      />
      {editor && (
        <form
          className="mb-5 grid gap-3 rounded-lg border p-4 sm:grid-cols-[1fr_10rem_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) add.mutate();
          }}
        >
          <Field label="New symptom" htmlFor="new-symptom">
            <Input
              id="new-symptom"
              value={text}
              placeholder="For example Holes in the leaves"
              onChange={(e) => setText(e.target.value)}
            />
          </Field>
          <Field label="For" htmlFor="new-symptom-subject">
            <Select
              id="new-symptom-subject"
              value={newSubject}
              onChange={(e) => setNewSubject(e.target.value as Subject)}
            >
              <option value="CROP">Crops</option>
              <option value="ANIMAL">Animals</option>
            </Select>
          </Field>
          <Button type="submit" disabled={add.isPending || !text.trim()}>
            <Plus aria-hidden /> Add symptom
          </Button>
        </form>
      )}
      <ErrorNote error={add.error ?? toggle.error} />
      <div className="mb-4 grid max-w-xl gap-3 sm:grid-cols-2">
        <Input
          aria-label="Search symptoms"
          placeholder="Search"
          value={q}
          onChange={(e) => {
            setPage(1);
            setQ(e.target.value);
          }}
        />
        <Select
          aria-label="Show"
          value={subject}
          onChange={(e) => {
            setPage(1);
            setSubject(e.target.value);
          }}
        >
          <option value="">Crops and animals</option>
          <option value="CROP">Crops only</option>
          <option value="ANIMAL">Animals only</option>
        </Select>
      </div>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data?.items.length === 0 && (
        <Empty
          title="No symptoms found"
          hint="Add the signs farmers describe, then link them to problems."
        />
      )}
      {list.data && list.data.items.length > 0 && (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Symptom</Th>
                <Th>For</Th>
                <Th>Status</Th>
                {editor && <Th />}
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((s) => (
                <tr key={s.id}>
                  <Td>{s.description}</Td>
                  <Td>{s.subject === 'CROP' ? 'Crops' : 'Animals'}</Td>
                  <Td>
                    {s.isActive ? (
                      <Badge tone="good">In use</Badge>
                    ) : (
                      <Badge tone="neutral">Switched off</Badge>
                    )}
                  </Td>
                  {editor && (
                    <Td className="text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={toggle.isPending}
                        onClick={() => toggle.mutate({ id: s.id, isActive: !s.isActive })}
                      >
                        {s.isActive ? 'Switch off' : 'Switch on'}
                      </Button>
                    </Td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination
            page={list.data.page}
            pageSize={list.data.pageSize}
            total={list.data.total}
            onPage={setPage}
          />
        </>
      )}
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ ingredients

interface Ingredient extends Named {
  moaScheme: string;
  moaGroup: string | null;
  notes: string | null;
  productCount: number;
}
interface MixPair {
  id: string;
  ingredientAName: string;
  ingredientBName: string;
  note: string | null;
}

export function IngredientsPage() {
  const editor = useIsEditor();
  const [q, setQ] = useUrlState('q', '');
  const [page, setPage] = useUrlState('page', 1);
  const list = useGet<Page<Ingredient>>('/advisory/ingredients', { q, page, pageSize: 25 });
  const all = useGet<Page<Ingredient>>(
    '/advisory/ingredients',
    { pageSize: 200 },
    { key: ['/advisory/ingredients', 'all'] },
  );
  const pairs = useGet<{ items: MixPair[] }>('/advisory/do-not-mix');
  const [form, setForm] = useState({ name: '', moaScheme: 'OTHER', moaGroup: '' });
  const [mix, setMix] = useState({ a: '', b: '', note: '' });
  const add = useAction<unknown, void>(
    () => ({
      path: '/advisory/ingredients',
      body: {
        name: form.name.trim(),
        moaScheme: form.moaScheme,
        ...(form.moaGroup.trim() ? { moaGroup: form.moaGroup.trim() } : {}),
      },
    }),
    {
      invalidate: ['/advisory/ingredients'],
      onSuccess: () => setForm({ name: '', moaScheme: 'OTHER', moaGroup: '' }),
    },
  );
  const addPair = useAction<unknown, void>(
    () => ({
      path: '/advisory/do-not-mix',
      body: {
        ingredientAId: mix.a,
        ingredientBId: mix.b,
        ...(mix.note.trim() ? { note: mix.note.trim() } : {}),
      },
    }),
    { invalidate: ['/advisory/do-not-mix'], onSuccess: () => setMix({ a: '', b: '', note: '' }) },
  );
  const dropPair = useAction<unknown, string>(
    (id) => ({ path: `/advisory/do-not-mix/${id}`, method: 'DELETE' }),
    { invalidate: ['/advisory/do-not-mix'] },
  );

  return (
    <section>
      <PageHeader
        title="Ingredients"
        description="The active ingredients in the products, and how each works (its group), so the system can warn when the same group is used again too soon. Link an ingredient to a product on the product's page."
      />
      <ErrorNote error={add.error ?? addPair.error ?? dropPair.error} />
      {editor && (
        <form
          className="mb-5 grid gap-3 rounded-lg border p-4 sm:grid-cols-[1fr_10rem_8rem_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (form.name.trim()) add.mutate();
          }}
        >
          <Field label="New ingredient" htmlFor="ing-name">
            <Input
              id="ing-name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </Field>
          <Field label="How it works (scheme)" htmlFor="ing-scheme">
            <Select
              id="ing-scheme"
              value={form.moaScheme}
              onChange={(e) => setForm({ ...form, moaScheme: e.target.value })}
            >
              {MOA_SCHEMES.map((m) => (
                <option key={m} value={m}>
                  {m === 'OTHER' ? 'Other or not known' : m}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Group" htmlFor="ing-group" hint="For example 3A. Leave blank if not known.">
            <Input
              id="ing-group"
              value={form.moaGroup}
              onChange={(e) => setForm({ ...form, moaGroup: e.target.value })}
            />
          </Field>
          <Button type="submit" disabled={add.isPending || !form.name.trim()}>
            <Plus aria-hidden /> Add
          </Button>
        </form>
      )}
      <Input
        aria-label="Search ingredients"
        className="mb-4 max-w-sm"
        placeholder="Search"
        value={q}
        onChange={(e) => {
          setPage(1);
          setQ(e.target.value);
        }}
      />
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data?.items.length === 0 && (
        <Empty
          title="No ingredients found"
          hint="Add the active ingredients, then link them to products."
        />
      )}
      {list.data && list.data.items.length > 0 && (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Ingredient</Th>
                <Th>Scheme</Th>
                <Th>Group</Th>
                <Th className="text-right">Products</Th>
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((i) => (
                <tr key={i.id}>
                  <Td>{i.name}</Td>
                  <Td>{i.moaScheme === 'OTHER' ? 'Not known' : i.moaScheme}</Td>
                  <Td>{i.moaGroup ?? '—'}</Td>
                  <Td className="text-right">{i.productCount}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination
            page={list.data.page}
            pageSize={list.data.pageSize}
            total={list.data.total}
            onPage={setPage}
          />
        </>
      )}

      <h2 className="mb-2 mt-8 text-lg font-semibold">Never mix these</h2>
      <p className="mb-3 text-sm text-muted-foreground">
        Two ingredients that must not go in one tank. An advisor is warned when a prescription has
        both.
      </p>
      {editor && (
        <form
          className="mb-4 grid gap-3 rounded-lg border p-4 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (mix.a && mix.b) addPair.mutate();
          }}
        >
          <Field label="First ingredient" htmlFor="mix-a">
            <Select
              id="mix-a"
              value={mix.a}
              onChange={(e) => setMix({ ...mix, a: e.target.value })}
            >
              <option value="">Choose…</option>
              {all.data?.items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Second ingredient" htmlFor="mix-b">
            <Select
              id="mix-b"
              value={mix.b}
              onChange={(e) => setMix({ ...mix, b: e.target.value })}
            >
              <option value="">Choose…</option>
              {all.data?.items.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Why (optional)" htmlFor="mix-note">
            <Input
              id="mix-note"
              value={mix.note}
              onChange={(e) => setMix({ ...mix, note: e.target.value })}
            />
          </Field>
          <Button type="submit" variant="outline" disabled={addPair.isPending || !mix.a || !mix.b}>
            <Plus aria-hidden /> Add pair
          </Button>
        </form>
      )}
      {pairs.data?.items.length === 0 && (
        <p className="text-sm text-muted-foreground">No pairs listed.</p>
      )}
      <ul className="grid gap-2">
        {pairs.data?.items.map((p) => (
          <li
            key={p.id}
            className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm"
          >
            <span>
              <strong>{p.ingredientAName}</strong> and <strong>{p.ingredientBName}</strong>
              {p.note && <span className="text-muted-foreground"> · {p.note}</span>}
            </span>
            {editor && (
              <Button
                variant="ghost"
                size="sm"
                disabled={dropPair.isPending}
                onClick={() => dropPair.mutate(p.id)}
              >
                Remove
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
