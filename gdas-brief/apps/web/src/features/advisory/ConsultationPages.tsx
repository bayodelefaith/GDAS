import { Fragment, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Check, Plus } from 'lucide-react';
import {
  ConfirmDialog,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
  Pagination,
} from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge, Field, Select, Table, Td, Textarea, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { date, dateTime, initials, label } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { cn } from '@/lib/utils';
import { type Consultation, ConsultationForm, type Match } from './ConsultationForm';
import {
  loadChosen,
  OptionsStep,
  PrescriptionStep,
  storeChosen,
  type Chosen,
} from './PrescribeSteps';
import { DemoBadge, linkClass, type Problem, Status, type Symptom } from './shared';
import { PhotoPicker, PhotoStrip } from '@/components/common/PhotoPicker';
import { useUrlState } from '@/lib/url-state';

// ------------------------------------------------------------------------------------------------ list

export function ConsultationsPage() {
  const [status, setStatus] = useUrlState('status', '');
  const [mine, setMine] = useUrlState('mine', false);
  const [page, setPage] = useUrlState('page', 1);
  const list = useGet<Page<Consultation>>('/advisory/consultations', {
    status,
    mine: mine ? 'true' : undefined,
    page,
    pageSize: 25,
  });
  return (
    <section>
      <PageHeader
        title="Consultations"
        description="Each time someone asks for advice about a crop or animals."
        actions={
          <Button asChild>
            <Link to="/advisory/consultations/new">
              <Plus aria-hidden /> New consultation
            </Link>
          </Button>
        }
      />
      <div className="mb-4 grid max-w-xl gap-3 sm:grid-cols-2">
        <Select
          aria-label="Status"
          value={status}
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value);
          }}
        >
          <option value="">Every status</option>
          <option value="DRAFT">Still open</option>
          <option value="PRESCRIBED">Prescribed</option>
          <option value="CLOSED_NO_PRESCRIPTION">Closed, no prescription</option>
          <option value="CANCELLED">Cancelled</option>
        </Select>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4"
            checked={mine}
            onChange={(e) => {
              setPage(1);
              setMine(e.target.checked);
            }}
          />
          Only mine
        </label>
      </div>
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} />
      {list.data?.items.length === 0 && (
        <Empty
          title="No consultations yet"
          hint="Start one when a farmer comes in with a problem."
          action={
            <Button asChild>
              <Link to="/advisory/consultations/new">New consultation</Link>
            </Button>
          }
        />
      )}
      {list.data && list.data.items.length > 0 && (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Number</Th>
                <Th>Customer</Th>
                <Th>About</Th>
                <Th>Problem</Th>
                <Th>Status</Th>
                <Th>Started</Th>
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((c) => (
                <tr key={c.id}>
                  <Td>
                    <Link to={`/advisory/consultations/${c.id}`} className={linkClass}>
                      {c.number}
                    </Link>
                  </Td>
                  <Td>{c.customerName ?? '—'}</Td>
                  <Td>{c.cropName ?? c.speciesName}</Td>
                  <Td>{c.confirmedProblemName ?? '—'}</Td>
                  <Td>
                    <Status value={c.status} />
                  </Td>
                  <Td>{date(c.createdAt)}</Td>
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

// ------------------------------------------------------------------------------------------------ new

export function NewConsultationPage() {
  const nav = useNavigate();
  const create = useAction<{ id: string }, Record<string, unknown>>(
    (body) => ({ path: '/advisory/consultations', body }),
    {
      invalidate: ['/advisory/consultations'],
      onSuccess: (r) => nav(`/advisory/consultations/${r.id}?step=2`),
    },
  );
  return (
    <section>
      <PageHeader
        title="New consultation"
        back={{ to: '/advisory/consultations', label: 'Consultations' }}
        description="Start with what you know. You can change it later."
      />
      <ConsultationForm
        busy={create.isPending}
        error={create.error}
        submitLabel="Start consultation"
        onSubmit={(b) => create.mutate(b)}
      />
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ the stepper

const STEPS = ['Details', 'Symptoms', 'Problem', 'Options', 'Prescription'] as const;

export function ConsultationPage() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const q = useGet<Consultation>(`/advisory/consultations/${id}`);
  const c = q.data;
  // Kept for this consultation, so moving between steps or reloading the page does not lose what was picked.
  const [chosen, setChosenState] = useState<Chosen[]>(() => loadChosen(id));
  const setChosen = (next: Chosen[]) => {
    setChosenState(next);
    storeChosen(id, next);
  };
  const [closing, setClosing] = useState<'close' | 'cancel' | null>(null);
  const [reason, setReason] = useState('');
  const refresh = [`/advisory/consultations`];
  const finish = useAction<unknown, void>(
    () => ({ path: `/advisory/consultations/${id}/${closing}`, body: { reason: reason.trim() } }),
    {
      invalidate: refresh,
      onSuccess: () => {
        setClosing(null);
        setReason('');
      },
    },
  );
  const prescription = useGet<Page<{ id: string; number: string | null; status: string }>>(
    '/advisory/prescriptions',
    { consultationId: id },
    { enabled: Boolean(c && c.status !== 'DRAFT') },
  );

  if (q.isPending) return <Loading />;
  if (q.error || !c) return <ErrorNote error={q.error} />;
  const open = c.status === 'DRAFT';
  const step = Math.min(
    5,
    Math.max(1, Number(params.get('step')) || (c.confirmedProblemId ? 4 : 2)),
  );
  const go = (n: number) => setParams({ step: String(n) }, { replace: true });

  return (
    <section>
      <PageHeader
        title={`Consultation ${c.number}`}
        back={{ to: '/advisory/consultations', label: 'Consultations' }}
        description={[
          c.locationName,
          c.advisorName ? `advisor ${c.advisorName}` : null,
          `started ${dateTime(c.createdAt)}`,
        ]
          .filter(Boolean)
          .join(' · ')}
        actions={
          open && (
            <>
              <Button variant="outline" onClick={() => setClosing('close')}>
                Close without a prescription
              </Button>
              <Button variant="ghost" onClick={() => setClosing('cancel')}>
                Cancel
              </Button>
            </>
          )
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Status value={c.status} />
        {c.mode === 'FARM' && (
          <span className="text-sm text-muted-foreground">
            Farm consultation: no customer, no prescription document.
          </span>
        )}
      </div>
      {c.repeatProblem && (
        <p role="note" className="mb-4 rounded-xl bg-warn-bg text-warn-fg px-3 py-2 text-sm">
          {c.repeatProblem.message}{' '}
          <Link
            to={`/advisory/prescriptions/${c.repeatProblem.prescriptionId}`}
            className={linkClass}
          >
            See that prescription
          </Link>
        </p>
      )}

      {!open ? (
        <Card>
          <CardContent className="grid gap-2 p-5 text-sm">
            <p>
              {c.status === 'PRESCRIBED' && 'A prescription was issued for this consultation.'}
              {c.status === 'CLOSED_NO_PRESCRIPTION' &&
                `Closed without a prescription: ${c.closeReason}`}
              {c.status === 'CANCELLED' && `Cancelled: ${c.closeReason}`}
            </p>
            {c.confirmedProblemName && <p>Problem: {c.confirmedProblemName}</p>}
            {prescription.data?.items.map((p) => (
              <p key={p.id}>
                <Link to={`/advisory/prescriptions/${p.id}`} className={linkClass}>
                  Prescription {p.number ?? '(draft)'}
                </Link>
              </p>
            ))}
          </CardContent>
        </Card>
      ) : (
        <>
          <ol aria-label="Steps" className="mb-4 grid grid-cols-5 gap-1.5">
            {STEPS.map((name, i) => {
              const now = step === i + 1;
              const done = i + 1 < step || (i === 2 && Boolean(c.confirmedProblemId));
              return (
                <li key={name} className="min-w-0">
                  <button
                    type="button"
                    aria-current={now ? 'step' : undefined}
                    className={cn(
                      'flex min-h-11 w-full min-w-0 items-center justify-center gap-2 rounded-xl border px-2.5 py-2 text-[12.5px] lg:justify-start',
                      now
                        ? 'border-transparent bg-dark text-on-dark'
                        : 'border-[var(--card-line)] bg-surface text-ink-3 hover:text-ink',
                      done && !now && 'text-ink-2',
                    )}
                    onClick={() => go(i + 1)}
                  >
                    <span
                      className={cn(
                        'grid size-6 shrink-0 place-items-center rounded-full text-[11.5px] font-semibold',
                        now || done ? 'bg-brand-bright text-white' : 'bg-surface-3 text-ink-2',
                      )}
                    >
                      {done && !now ? <Check className="size-3.5" aria-hidden /> : i + 1}
                    </span>
                    <span className="hidden truncate lg:inline">{name}</span>
                    <span className="sr-only lg:hidden">{name}</span>
                  </button>
                </li>
              );
            })}
          </ol>

          <div className="grid items-start gap-4 lg:grid-cols-12">
            <div className="grid gap-4 lg:sticky lg:top-[76px] lg:col-span-3">
              <ConsultationSummary c={c} />
              {(c.photoFileIds ?? []).length > 0 && (
                <section className="leaf-card p-[18px]" aria-label="Photos">
                  <PhotoStrip
                    ids={c.photoFileIds}
                    label={`Photos (${(c.photoFileIds ?? []).length})`}
                  />
                </section>
              )}
            </div>
            <div className="min-w-0 lg:col-span-9">
              {step === 1 && <DetailsStep c={c} onSaved={() => go(2)} />}
              {step === 2 && <SymptomsStep c={c} onMatched={() => go(3)} />}
              {step === 3 && <ProblemStep c={c} onConfirmed={() => go(4)} />}
              {step === 4 && (
                <OptionsStep c={c} chosen={chosen} setChosen={setChosen} onNext={() => go(5)} />
              )}
              {step === 5 && (
                <PrescriptionStep
                  c={c}
                  chosen={chosen}
                  onBack={() => go(4)}
                  onDetails={() => go(1)}
                />
              )}
            </div>
          </div>
        </>
      )}

      <ConfirmDialog
        open={closing !== null}
        title={closing === 'cancel' ? 'Cancel this consultation' : 'Close without a prescription'}
        body={
          closing === 'cancel'
            ? 'It will stay on record as cancelled.'
            : 'For example the farmer was sent to a vet, or the product is not available.'
        }
        confirmLabel={closing === 'cancel' ? 'Cancel consultation' : 'Close consultation'}
        destructive={closing === 'cancel'}
        busy={finish.isPending}
        onConfirm={() => reason.trim() && finish.mutate()}
        onCancel={() => setClosing(null)}
      >
        <Field label="Reason" htmlFor="close-reason">
          <Input id="close-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <ErrorNote error={finish.error} />
      </ConfirmDialog>
    </section>
  );
}

// ------------------------------------------------------------------------------------------------ the summary

const SEVERITY_TONE: Record<string, 'good' | 'warn' | 'bad' | 'neutral'> = {
  LOW: 'good',
  MEDIUM: 'warn',
  HIGH: 'bad',
};

/** Who and what this consultation is about, beside every step (templates/advisory.html). */
function ConsultationSummary({ c }: { c: Consultation }) {
  const symptoms = useGet<Page<Symptom>>(
    '/advisory/symptoms',
    { subject: c.subject, pageSize: 200 },
    { enabled: c.symptomIds.length > 0 },
  );
  const names = (symptoms.data?.items ?? [])
    .filter((s) => c.symptomIds.includes(s.id))
    .map((s) => s.description);
  const crop = c.subject === 'CROP';
  const rows: [string, string | null][] = [
    ['Subject', crop ? 'Crop' : 'Animals'],
    crop
      ? [
          'Crop',
          [c.cropName, c.varietyText && `(${c.varietyText})`].filter(Boolean).join(' ') || null,
        ]
      : ['Animals', [c.speciesName, c.animalClassName].filter(Boolean).join(' · ') || null],
    crop ? ['Stage', c.stageName] : ['Age', c.ageText],
    crop
      ? [
          'Farm size',
          c.farmSize
            ? `${c.farmSize} ${c.farmSizeUom ? label(c.farmSizeUom).toLowerCase() : ''}`.trim()
            : null,
        ]
      : ['How many', c.animalCount === null ? null : String(c.animalCount)],
    crop
      ? ['Harvest', c.plannedHarvestDate ? `from ${date(c.plannedHarvestDate)}` : null]
      : ['Weight', c.avgWeightKg ? `${c.avgWeightKg} kg on average` : null],
    ['Previous', c.previousTreatmentsText],
    ['Problem', c.confirmedProblemName ?? 'Not confirmed yet'],
  ];
  return (
    <aside className="leaf-card p-[18px]" aria-label="Consultation summary">
      <div className="flex items-center gap-2.5">
        <span className="avatar" aria-hidden="true">
          {initials(c.customerName ?? 'Farm')}
        </span>
        <div className="min-w-0">
          <p className="truncate font-medium">{c.customerName ?? 'No customer'}</p>
          <p className="text-[11.5px] text-ink-3">
            {c.mode === 'FARM'
              ? 'Farm consultation'
              : [c.customerPhone, 'store consultation'].filter(Boolean).join(' · ')}
          </p>
        </div>
      </div>
      <hr className="my-3.5 border-line" />
      <dl className="kv [&_dd]:text-left">
        {rows
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <Fragment key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </Fragment>
          ))}
      </dl>
      {(names.length > 0 || c.extraSymptomsText || c.severity || c.spreadPct !== null) && (
        <>
          <hr className="my-3.5 border-line" />
          {(names.length > 0 || c.extraSymptomsText) && (
            <>
              <p className="mb-1.5 text-[12px] text-ink-3">Symptoms</p>
              <ul className="mb-3 flex flex-wrap gap-1.5" aria-label="Symptoms">
                {names.map((n) => (
                  <li key={n} className="chip outline">
                    {n}
                  </li>
                ))}
                {c.extraSymptomsText && <li className="chip outline">{c.extraSymptomsText}</li>}
              </ul>
            </>
          )}
          <dl className="kv">
            {c.severity && (
              <>
                <dt>Severity</dt>
                <dd>
                  <Badge tone={SEVERITY_TONE[c.severity] ?? 'neutral'}>{label(c.severity)}</Badge>
                </dd>
              </>
            )}
            {c.spreadPct !== null && (
              <>
                <dt>Spread</dt>
                <dd>
                  ~{c.spreadPct}% of {crop ? 'plants' : 'animals'}
                </dd>
              </>
            )}
          </dl>
        </>
      )}
    </aside>
  );
}

// ------------------------------------------------------------------------------------------------ step 1: details

function DetailsStep({ c, onSaved }: { c: Consultation; onSaved: () => void }) {
  const save = useAction<unknown, Record<string, unknown>>(
    (body) => ({
      path: `/advisory/consultations/${c.id}`,
      method: 'PATCH',
      body: { ...body, version: c.version },
    }),
    {
      invalidate: ['/advisory/consultations'],
      onSuccess: onSaved,
    },
  );
  return (
    <ConsultationForm
      initial={c}
      busy={save.isPending}
      error={save.error}
      submitLabel="Save and continue"
      onSubmit={(b) => save.mutate(b)}
    />
  );
}

// ------------------------------------------------------------------------------------------------ step 2: symptoms

function SymptomsStep({ c, onMatched }: { c: Consultation; onMatched: () => void }) {
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<string[]>(c.symptomIds);
  const [extra, setExtra] = useState(c.extraSymptomsText ?? '');
  const [severity, setSeverity] = useState(c.severity ?? '');
  const [spread, setSpread] = useState(c.spreadPct === null ? '' : String(c.spreadPct));
  const [photos, setPhotos] = useState<string[]>(c.photoFileIds ?? []);
  const list = useGet<Page<Symptom>>('/advisory/symptoms', {
    subject: c.subject,
    active: 'true',
    pageSize: 200,
  });
  const shown = (list.data?.items ?? []).filter((s) =>
    s.description.toLowerCase().includes(text.trim().toLowerCase()),
  );
  const match = useAction<unknown, void>(
    () => ({
      path: `/advisory/consultations/${c.id}/match-problems`,
      body: { symptomIds: picked },
    }),
    {
      invalidate: ['/advisory/consultations'],
      onSuccess: onMatched,
    },
  );
  const details = useAction<unknown, void>(
    () => ({
      path: `/advisory/consultations/${c.id}`,
      method: 'PATCH',
      body: {
        version: c.version,
        extraSymptomsText: extra.trim() || null,
        severity: severity || null,
        spreadPct: spread === '' ? null : Number(spread),
        photoFileIds: photos,
      },
    }),
    { invalidate: ['/advisory/consultations'] },
  );
  const changed =
    (c.extraSymptomsText ?? '') !== extra.trim() ||
    (c.severity ?? '') !== severity ||
    (c.spreadPct === null ? '' : String(c.spreadPct)) !== spread ||
    (c.photoFileIds ?? []).join() !== photos.join();
  const go = async () => {
    // Details first: saving them changes the consultation's version, and matching then continues from the new one.
    if (changed) await details.mutateAsync();
    match.mutate();
  };
  return (
    <div className="grid max-w-3xl gap-5">
      <p className="text-sm text-muted-foreground">
        Tick what the farmer describes. You can skip this and choose the problem yourself on the
        next step.
      </p>
      <Input
        aria-label="Search symptoms"
        placeholder="Search symptoms"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {list.isPending && <Loading />}
      {list.data?.items.length === 0 && (
        <Empty
          title="No symptoms in the knowledge base yet"
          hint="Skip to the next step and pick the problem by name."
        />
      )}
      <ul className="grid gap-1 sm:grid-cols-2" aria-label="Symptoms">
        {shown.map((s) => (
          <li key={s.id}>
            <label className="flex items-start gap-2 rounded-md border px-3 py-2 text-sm hover:bg-accent">
              <input
                type="checkbox"
                className="mt-0.5 size-4"
                checked={picked.includes(s.id)}
                onChange={(e) =>
                  setPicked(e.target.checked ? [...picked, s.id] : picked.filter((x) => x !== s.id))
                }
              />
              {s.description}
            </label>
          </li>
        ))}
      </ul>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field
          label="Anything else they said (optional)"
          htmlFor="s-extra"
          className="sm:col-span-3"
        >
          <Textarea id="s-extra" value={extra} onChange={(e) => setExtra(e.target.value)} />
        </Field>
        <Field label="How bad" htmlFor="s-severity">
          <Select id="s-severity" value={severity} onChange={(e) => setSeverity(e.target.value)}>
            <option value="">Not said</option>
            <option value="LOW">Mild</option>
            <option value="MEDIUM">Moderate</option>
            <option value="HIGH">Severe</option>
          </Select>
        </Field>
        <Field label="How much has it spread (%)" htmlFor="s-spread">
          <Input
            id="s-spread"
            inputMode="numeric"
            value={spread}
            onChange={(e) => setSpread(e.target.value)}
          />
        </Field>
      </div>
      {/* What the crop or animal looks like (docs/07 §3.2 step 3, docs/14 A2). */}
      <PhotoPicker
        purpose="advisory-photo"
        label="Photos of the problem (optional)"
        value={photos}
        onChange={setPhotos}
      />
      <ErrorNote error={match.error ?? details.error} />
      <div className="flex flex-wrap gap-2">
        <Button
          onClick={() => void go()}
          disabled={match.isPending || details.isPending || picked.length === 0}
        >
          {match.isPending ? 'Looking…' : `Find likely problems (${picked.length} ticked)`}
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            void (changed ? details.mutateAsync().then(onMatched) : Promise.resolve(onMatched()))
          }
        >
          Skip: I will choose the problem
        </Button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ step 3: the problem

function ProblemStep({ c, onConfirmed }: { c: Consultation; onConfirmed: () => void }) {
  const [text, setText] = useState('');
  const photos = <PhotoStrip ids={c.photoFileIds} label="Photos the farmer showed" />;
  const confirm = useAction<unknown, string>(
    (problemId) => ({
      path: `/advisory/consultations/${c.id}/confirm-problem`,
      body: { problemId },
    }),
    {
      invalidate: ['/advisory/consultations'],
      onSuccess: onConfirmed,
    },
  );
  const found = useGet<Page<Problem>>('/advisory/problems', {
    subject: c.subject,
    cropId: c.cropId ?? undefined,
    speciesId: c.speciesId ?? undefined,
    q: text.trim() || undefined,
    active: 'true',
    pageSize: 20,
  });
  const suggestions: Match[] = c.suggestedProblems ?? [];
  return (
    <div className="grid max-w-3xl gap-4">
      {photos}
      {c.confirmedProblemName && (
        <p className="flex flex-wrap items-center gap-x-2 rounded-xl bg-ok-bg px-3 py-2 text-sm text-ok-fg">
          <Check className="size-4" aria-hidden />
          <span>
            Confirmed: <strong>{c.confirmedProblemName}</strong>.
          </span>
          <Button variant="link" className="h-auto min-h-0 p-0" onClick={onConfirmed}>
            Continue to the options
          </Button>
        </p>
      )}
      {/* templates/advisory.html step "Likely problems": ranked rows with the match in large type and a bar. */}
      <section className="leaf-card p-[18px]" aria-labelledby="likely-title">
        <div className="card-head">
          <div>
            <h2 id="likely-title" className="card-title">
              Likely problems
            </h2>
            <p className="card-sub">
              Ranked by match with the symptoms. Confirm one, or choose another below.
            </p>
          </div>
        </div>
        {suggestions.length === 0 ? (
          <p className="text-sm text-ink-3">Nothing suggested. Choose the problem below.</p>
        ) : (
          <ul className="grid gap-2" aria-label="Likely problems">
            {suggestions.map((m, i) => (
              <li
                key={m.problemId}
                className="grid grid-cols-[56px_1fr] items-center gap-x-3.5 gap-y-3 rounded-2xl border border-line bg-surface p-3.5 sm:grid-cols-[64px_1fr_auto]"
              >
                <div>
                  <div className="text-[22px] font-light leading-none tracking-[-0.02em] tabular-nums">
                    {m.percent}%
                  </div>
                  <div className="mt-1 text-xs text-ink-3">match</div>
                </div>
                <div className="min-w-0">
                  <p className="font-medium">
                    {m.name} <DemoBadge show={m.isDemo} />
                  </p>
                  <p className="mt-1 text-sm text-ink-3">
                    {label(m.kind)} · {m.matched} symptom{m.matched === 1 ? '' : 's'} matched
                    {m.description ? ` · ${m.description}` : ''}
                  </p>
                  <span className="progress mt-2 block" aria-hidden>
                    <span
                      style={{
                        width: `${Math.max(0, Math.min(100, m.percent))}%`,
                        ...(i === 0 ? {} : { background: 'var(--brand-lime)' }),
                      }}
                    />
                  </span>
                </div>
                <Button
                  variant={i === 0 ? 'default' : 'outline'}
                  className="col-span-2 sm:col-span-1"
                  aria-label={`Confirm ${m.name}`}
                  onClick={() => confirm.mutate(m.problemId)}
                  disabled={confirm.isPending}
                >
                  {i === 0 && <Check aria-hidden />}
                  Confirm
                </Button>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-ink-3">
          These are suggestions. You decide what the problem is.
        </p>
      </section>
      <section className="leaf-card p-[18px]" aria-labelledby="choose-title">
        <div className="card-head">
          <div>
            <h2 id="choose-title" className="card-title">
              Or choose it yourself
            </h2>
            <p className="card-sub">Every problem listed for this crop or animal.</p>
          </div>
        </div>
        <Input
          aria-label="Search problems for this crop or animal"
          placeholder="Search by name"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {found.data?.items.length === 0 && (
          <p className="mt-2 text-sm text-ink-3">
            No problems are listed for this {c.subject === 'CROP' ? 'crop' : 'animal'}.
          </p>
        )}
        <ul className="mt-2 grid gap-2" aria-label="Problems for this crop or animal">
          {found.data?.items.map((p) => (
            <li
              key={p.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-3.5"
            >
              <p className="text-sm">
                <span className="font-medium">{p.name}</span>{' '}
                <span className="text-ink-3">· {label(p.kind)}</span> <DemoBadge show={p.isDemo} />
              </p>
              <Button
                variant="outline"
                aria-label={`Choose ${p.name}`}
                onClick={() => confirm.mutate(p.id)}
                disabled={confirm.isPending}
              >
                Choose
              </Button>
            </li>
          ))}
        </ul>
      </section>
      <ErrorNote error={confirm.error} />
    </div>
  );
}
