import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Plus } from 'lucide-react';
import { PROBLEM_KINDS } from '@gdas/shared';
import { Empty, ErrorNote, Loading, PageHeader, Pagination } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select, Table, Td, Textarea, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { label } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import {
  type Crop,
  DemoBadge,
  type Problem,
  type Species,
  type Subject,
  type Symptom,
  linkClass,
  useIsEditor,
} from './shared';
import { useUrlState } from '@/lib/url-state';

// ------------------------------------------------------------------------------------------------ list

export function ProblemsPage() {
  const editor = useIsEditor();
  const [q, setQ] = useUrlState('q', '');
  const [subject, setSubject] = useState('');
  const [active, setActive] = useUrlState('active', 'true');
  const [page, setPage] = useUrlState('page', 1);
  const list = useGet<Page<Problem>>('/advisory/problems', {
    q,
    subject,
    active,
    page,
    pageSize: 25,
  });
  return (
    <section>
      <PageHeader
        title="Problems"
        description="The pests, diseases, weeds and animal conditions the knowledge base knows, the crops or animals each affects, and the symptoms that point to it."
        actions={
          editor && (
            <Button asChild>
              <Link to="/advisory/problems/new">
                <Plus aria-hidden /> New problem
              </Link>
            </Button>
          )
        }
      />
      <div className="mb-4 grid max-w-2xl gap-3 sm:grid-cols-3">
        <Input
          aria-label="Search problems"
          placeholder="Search by name"
          value={q}
          onChange={(e) => {
            setPage(1);
            setQ(e.target.value);
          }}
        />
        <Select
          aria-label="For"
          value={subject}
          onChange={(e) => {
            setPage(1);
            setSubject(e.target.value);
          }}
        >
          <option value="">Crops and animals</option>
          <option value="CROP">Crops</option>
          <option value="ANIMAL">Animals</option>
        </Select>
        <Select
          aria-label="Show"
          value={active}
          onChange={(e) => {
            setPage(1);
            setActive(e.target.value);
          }}
        >
          <option value="true">In use</option>
          <option value="false">Switched off</option>
          <option value="all">All</option>
        </Select>
      </div>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data?.items.length === 0 && (
        <Empty
          title="No problems found"
          hint="The knowledge base starts empty. Add the problems you advise on, or import them."
        />
      )}
      {list.data && list.data.items.length > 0 && (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Problem</Th>
                <Th>Kind</Th>
                <Th>Affects</Th>
                <Th className="text-right">Protocols</Th>
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((p) => (
                <tr key={p.id}>
                  <Td>
                    <Link to={`/advisory/problems/${p.id}`} className={linkClass}>
                      {p.name}
                    </Link>{' '}
                    <DemoBadge show={p.isDemo} />
                    {!p.isActive && <Badge tone="neutral">Switched off</Badge>}
                  </Td>
                  <Td>{label(p.kind)}</Td>
                  <Td>{p.hosts.map((h) => h.name).join(', ')}</Td>
                  <Td className="text-right">{p.protocolCount}</Td>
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

// ------------------------------------------------------------------------------------------------ crops or animals to tick

/** Tick the crops (or animals) a problem affects. */
function HostPicker({
  subject,
  value,
  onChange,
  disabled,
}: {
  subject: Subject;
  value: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
}) {
  const crops = useGet<Page<Crop>>(
    '/advisory/crops',
    { pageSize: 200 },
    { enabled: subject === 'CROP' },
  );
  const species = useGet<Page<Species>>(
    '/advisory/species',
    { pageSize: 200 },
    { enabled: subject === 'ANIMAL' },
  );
  const items = (subject === 'CROP' ? crops.data?.items : species.data?.items) ?? [];
  return (
    <fieldset className="grid gap-2" disabled={disabled}>
      <legend className="text-sm font-medium">
        {subject === 'CROP' ? 'Crops it affects' : 'Animals it affects'}
      </legend>
      {items.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Add {subject === 'CROP' ? 'crops' : 'animals'} first (Crops and animals tab).
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        {items.map((h) => (
          <label key={h.id} className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4"
              checked={value.includes(h.id)}
              onChange={(e) =>
                onChange(e.target.checked ? [...value, h.id] : value.filter((x) => x !== h.id))
              }
            />
            {h.name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const hostsBody = (subject: Subject, ids: string[]) =>
  ids.map((id) => (subject === 'CROP' ? { cropId: id } : { speciesId: id }));

// ------------------------------------------------------------------------------------------------ new

export function NewProblemPage() {
  const nav = useNavigate();
  const [f, setF] = useState({
    name: '',
    kind: 'PEST',
    subject: 'CROP' as Subject,
    description: '',
  });
  const [hosts, setHosts] = useState<string[]>([]);
  const create = useAction<{ id: string }, void>(
    () => ({
      path: '/advisory/problems',
      body: {
        name: f.name.trim(),
        kind: f.kind,
        subject: f.subject,
        hosts: hostsBody(f.subject, hosts),
        ...(f.description.trim() ? { description: f.description.trim() } : {}),
      },
    }),
    { invalidate: ['/advisory/problems'], onSuccess: (r) => nav(`/advisory/problems/${r.id}`) },
  );
  const valid = f.name.trim().length > 0 && hosts.length > 0;
  return (
    <section className="max-w-2xl">
      <PageHeader title="New problem" back={{ to: '/advisory/problems', label: 'Problems' }} />
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) create.mutate();
        }}
      >
        <Field label="Name" htmlFor="problem-name">
          <Input
            id="problem-name"
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Kind" htmlFor="problem-kind">
            <Select
              id="problem-kind"
              value={f.kind}
              onChange={(e) => setF({ ...f, kind: e.target.value })}
            >
              {PROBLEM_KINDS.map((k) => (
                <option key={k} value={k}>
                  {label(k)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="For" htmlFor="problem-subject">
            <Select
              id="problem-subject"
              value={f.subject}
              onChange={(e) => {
                setF({ ...f, subject: e.target.value as Subject });
                setHosts([]);
              }}
            >
              <option value="CROP">Crops</option>
              <option value="ANIMAL">Animals</option>
            </Select>
          </Field>
        </div>
        <HostPicker subject={f.subject} value={hosts} onChange={setHosts} />
        <Field
          label="Description (optional)"
          htmlFor="problem-description"
          hint="A sentence the advisor can read to the farmer."
        >
          <Textarea
            id="problem-description"
            value={f.description}
            onChange={(e) => setF({ ...f, description: e.target.value })}
          />
        </Field>
        <ErrorNote error={create.error} />
        <div>
          <Button type="submit" disabled={!valid || create.isPending}>
            {create.isPending ? 'Saving…' : 'Save problem'}
          </Button>
        </div>
      </form>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ one problem

export function ProblemPage() {
  const { id = '' } = useParams();
  const q = useGet<Problem>(`/advisory/problems/${id}`);
  if (q.isPending) return <Loading />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const p = q.data;
  // The editor starts again whenever the saved problem changes, so what is shown is always what was saved.
  const saved = JSON.stringify([p.name, p.kind, p.description, p.isActive, p.hosts, p.symptoms]);
  return <ProblemEditor key={saved} id={id} p={p} />;
}

function ProblemEditor({ id, p }: { id: string; p: Problem }) {
  const editor = useIsEditor();
  const [f, setF] = useState({ name: p.name, kind: p.kind, description: p.description ?? '' });
  const [hosts, setHosts] = useState<string[]>(p.hosts.map((h) => h.cropId ?? h.speciesId ?? ''));
  const [rows, setRows] = useState<{ symptomId: string; weight: number }[]>(
    p.symptoms.map((s) => ({ symptomId: s.symptomId, weight: s.weight })),
  );
  const [pick, setPick] = useState('');
  const symptoms = useGet<Page<Symptom>>('/advisory/symptoms', {
    subject: p.subject,
    pageSize: 200,
  });
  const save = useAction<unknown, void>(
    () => ({
      path: `/advisory/problems/${id}`,
      method: 'PATCH',
      body: {
        name: f.name.trim(),
        kind: f.kind,
        description: f.description.trim() || null,
        hosts: hostsBody(p.subject, hosts),
      },
    }),
    { invalidate: ['/advisory/problems'] },
  );
  const toggle = useAction<unknown, boolean>(
    (isActive) => ({ path: `/advisory/problems/${id}`, method: 'PATCH', body: { isActive } }),
    { invalidate: ['/advisory/problems'] },
  );
  const saveSymptoms = useAction<unknown, void>(
    () => ({ path: `/advisory/problems/${id}/symptoms`, method: 'PUT', body: { symptoms: rows } }),
    {
      invalidate: ['/advisory/problems'],
    },
  );
  const nameOf = (sid: string) =>
    symptoms.data?.items.find((s) => s.id === sid)?.description ??
    p.symptoms.find((s) => s.symptomId === sid)?.description ??
    sid;

  return (
    <section className="max-w-3xl">
      <PageHeader
        title={p.name}
        back={{ to: '/advisory/problems', label: 'Problems' }}
        description={`${label(p.kind)} · ${p.subject === 'CROP' ? 'crops' : 'animals'}`}
        actions={
          <>
            <Button asChild variant="outline">
              <Link to={`/advisory/protocols?problemId=${p.id}`}>
                Protocols ({p.protocolCount})
              </Link>
            </Button>
            {editor && (
              <Button
                variant="outline"
                disabled={toggle.isPending}
                onClick={() => toggle.mutate(!p.isActive)}
              >
                {p.isActive ? 'Switch off' : 'Switch on'}
              </Button>
            )}
          </>
        }
      />
      <div className="mb-3 flex gap-2">
        <DemoBadge show={p.isDemo} />
        {!p.isActive && <Badge tone="neutral">Switched off</Badge>}
      </div>
      <ErrorNote error={save.error ?? toggle.error ?? saveSymptoms.error} />

      <div className="grid gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor="p-name">
            <Input
              id="p-name"
              value={f.name}
              disabled={!editor}
              onChange={(e) => setF({ ...f, name: e.target.value })}
            />
          </Field>
          <Field label="Kind" htmlFor="p-kind">
            <Select
              id="p-kind"
              value={f.kind}
              disabled={!editor}
              onChange={(e) => setF({ ...f, kind: e.target.value })}
            >
              {PROBLEM_KINDS.map((k) => (
                <option key={k} value={k}>
                  {label(k)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Description" htmlFor="p-desc">
          <Textarea
            id="p-desc"
            value={f.description}
            disabled={!editor}
            onChange={(e) => setF({ ...f, description: e.target.value })}
          />
        </Field>
        <HostPicker subject={p.subject} value={hosts} onChange={setHosts} disabled={!editor} />
        {editor && (
          <div>
            <Button
              onClick={() => save.mutate()}
              disabled={save.isPending || !f.name.trim() || hosts.length === 0}
            >
              {save.isPending ? 'Saving…' : 'Save details'}
            </Button>
          </div>
        )}

        <h2 className="mt-4 text-lg font-semibold">Symptoms that point to it</h2>
        <p className="text-sm text-muted-foreground">
          Give each a strength from 1 (weak) to 5 (strong). The system adds up the strengths of the
          symptoms ticked to suggest likely problems.
        </p>
        {rows.length === 0 && (
          <p className="text-sm text-muted-foreground">No symptoms linked yet.</p>
        )}
        <ul className="grid gap-2">
          {rows.map((r, i) => (
            <li
              key={r.symptomId}
              className="flex items-center justify-between gap-3 rounded-md border px-3 py-2"
            >
              <span className="text-sm">{nameOf(r.symptomId)}</span>
              <span className="flex items-center gap-2">
                <label className="text-sm" htmlFor={`w-${r.symptomId}`}>
                  Strength
                </label>
                <Select
                  id={`w-${r.symptomId}`}
                  className="w-20"
                  value={String(r.weight)}
                  disabled={!editor}
                  onChange={(e) =>
                    setRows(
                      rows.map((x, j) => (j === i ? { ...x, weight: Number(e.target.value) } : x)),
                    )
                  }
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </Select>
                {editor && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setRows(rows.filter((_, j) => j !== i))}
                  >
                    Remove
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
        {editor && (
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Add a symptom" htmlFor="p-add-symptom" className="min-w-64 flex-1">
              <Select id="p-add-symptom" value={pick} onChange={(e) => setPick(e.target.value)}>
                <option value="">Choose…</option>
                {symptoms.data?.items
                  .filter((s) => s.isActive && !rows.some((r) => r.symptomId === s.id))
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.description}
                    </option>
                  ))}
              </Select>
            </Field>
            <Button
              variant="outline"
              disabled={!pick}
              onClick={() => {
                setRows([...rows, { symptomId: pick, weight: 3 }]);
                setPick('');
              }}
            >
              Add
            </Button>
            <Button onClick={() => saveSymptoms.mutate()} disabled={saveSymptoms.isPending}>
              {saveSymptoms.isPending ? 'Saving…' : 'Save symptoms'}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
