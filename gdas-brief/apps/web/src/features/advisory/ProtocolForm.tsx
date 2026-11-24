import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { UOM_VALUES, createProtocolSchema } from '@gdas/shared';
import { ErrorNote } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Field, Select, Textarea } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ProductPicker } from '@/features/inventory/shared';
import { apiFetch } from '@/lib/api-client';
import { label, qty } from '@/lib/format';
import { type Page, useGet } from '@/lib/query';
import { type Crop, DemoBadge, type Problem, type Protocol, type Species } from './shared';

/** Everything a person types for a protocol, as text. Empty means "not given". */
export interface ProtocolFormState {
  problemId: string;
  hostId: string;
  stageIds: string[];
  animalClassIds: string[];
  productId: string;
  productName: string;
  productBaseUom: string;
  efficacyRating: string;
  isFirstLine: boolean;
  dosePerKnapsack: string;
  dosePerKnapsackUom: string;
  knapsackLitres: string;
  sprayVolumeLitresPerHa: string;
  dosePerHa: string;
  dosePerHaUom: string;
  dosePerKgBw: string;
  dosePerKgBwUom: string;
  dosePerHead: string;
  dosePerHeadUom: string;
  route: string;
  durationDays: string;
  intervalDays: string;
  roundsRecommended: string;
  maxApplicationsPerSeason: string;
  phiDays: string;
  reiHours: string;
  withdrawalDaysMeat: string;
  withdrawalDaysMilk: string;
  withdrawalDaysEggs: string;
  method: string;
  ppe: string;
  warnings: string;
  notes: string;
  sourceRef: string;
}

export const emptyProtocol = (): ProtocolFormState => ({
  problemId: '',
  hostId: '',
  stageIds: [],
  animalClassIds: [],
  productId: '',
  productName: '',
  productBaseUom: '',
  efficacyRating: '3',
  isFirstLine: false,
  dosePerKnapsack: '',
  dosePerKnapsackUom: 'ML',
  knapsackLitres: '',
  sprayVolumeLitresPerHa: '',
  dosePerHa: '',
  dosePerHaUom: 'ML',
  dosePerKgBw: '',
  dosePerKgBwUom: 'ML',
  dosePerHead: '',
  dosePerHeadUom: 'ML',
  route: '',
  durationDays: '',
  intervalDays: '',
  roundsRecommended: '',
  maxApplicationsPerSeason: '',
  phiDays: '',
  reiHours: '',
  withdrawalDaysMeat: '',
  withdrawalDaysMilk: '',
  withdrawalDaysEggs: '',
  method: '',
  ppe: '',
  warnings: '',
  notes: '',
  sourceRef: '',
});

export const formFromProtocol = (p: Protocol): ProtocolFormState => {
  const t = (v: string | number | null) => (v === null ? '' : String(v));
  // The API sends quantities with trailing zeros ("30.000"); the form shows what a person would type.
  const q = (v: string | null) => (v === null ? '' : String(Number(v)));
  return {
    problemId: p.problemId,
    hostId: p.cropId ?? p.speciesId ?? '',
    stageIds: p.stageIds,
    animalClassIds: p.animalClassIds,
    productId: p.productId,
    productName: p.productName,
    productBaseUom: p.productBaseUom,
    efficacyRating: String(p.efficacyRating),
    isFirstLine: p.isFirstLine,
    dosePerKnapsack: q(p.dosePerKnapsack),
    dosePerKnapsackUom: p.dosePerKnapsackUom ?? 'ML',
    knapsackLitres: q(p.knapsackLitres),
    sprayVolumeLitresPerHa: q(p.sprayVolumeLitresPerHa),
    dosePerHa: q(p.dosePerHa),
    dosePerHaUom: p.dosePerHaUom ?? 'ML',
    dosePerKgBw: q(p.dosePerKgBw),
    dosePerKgBwUom: p.dosePerKgBwUom ?? 'ML',
    dosePerHead: q(p.dosePerHead),
    dosePerHeadUom: p.dosePerHeadUom ?? 'ML',
    route: t(p.route),
    durationDays: t(p.durationDays),
    intervalDays: t(p.intervalDays),
    roundsRecommended: t(p.roundsRecommended),
    maxApplicationsPerSeason: t(p.maxApplicationsPerSeason),
    phiDays: t(p.phiDays),
    reiHours: t(p.reiHours),
    withdrawalDaysMeat: t(p.withdrawalDaysMeat),
    withdrawalDaysMilk: t(p.withdrawalDaysMilk),
    withdrawalDaysEggs: t(p.withdrawalDaysEggs),
    method: t(p.method),
    ppe: t(p.ppe),
    warnings: t(p.warnings),
    notes: t(p.notes),
    sourceRef: t(p.sourceRef),
  };
};

const NUM_FIELDS = [
  'dosePerKnapsack',
  'knapsackLitres',
  'sprayVolumeLitresPerHa',
  'dosePerHa',
  'dosePerKgBw',
  'dosePerHead',
] as const;
const INT_FIELDS = [
  'durationDays',
  'intervalDays',
  'roundsRecommended',
  'maxApplicationsPerSeason',
  'phiDays',
  'reiHours',
  'withdrawalDaysMeat',
  'withdrawalDaysMilk',
  'withdrawalDaysEggs',
] as const;
const TEXT_FIELDS = ['route', 'method', 'ppe', 'warnings', 'notes'] as const;
const UOM_FOR = {
  dosePerKnapsack: 'dosePerKnapsackUom',
  dosePerHa: 'dosePerHaUom',
  dosePerKgBw: 'dosePerKgBwUom',
  dosePerHead: 'dosePerHeadUom',
} as const;

/**
 * The request for a new protocol (`clear` false: fields left empty are left out) or for an edit (`clear` true: fields left empty
 * are sent as null, so a dose or a limit that was removed really is removed).
 */
export function protocolBody(
  f: ProtocolFormState,
  subject: 'CROP' | 'ANIMAL',
  clear: boolean,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    problemId: f.problemId,
    productId: f.productId,
    efficacyRating: Number(f.efficacyRating),
    isFirstLine: f.isFirstLine,
    sourceRef: f.sourceRef.trim(),
  };
  const put = (key: string, value: unknown, empty: boolean) => {
    if (!empty) body[key] = value;
    else if (clear) body[key] = null;
  };
  if (subject === 'CROP') {
    body.cropId = f.hostId;
    if (clear) body.speciesId = null;
    body.stageIds = f.stageIds;
  } else {
    body.speciesId = f.hostId;
    if (clear) body.cropId = null;
    body.animalClassIds = f.animalClassIds;
  }
  const cropOnly = [
    'dosePerKnapsack',
    'knapsackLitres',
    'sprayVolumeLitresPerHa',
    'dosePerHa',
    'phiDays',
    'reiHours',
  ];
  const animalOnly = [
    'dosePerKgBw',
    'dosePerHead',
    'route',
    'durationDays',
    'withdrawalDaysMeat',
    'withdrawalDaysMilk',
    'withdrawalDaysEggs',
  ];
  const skip = new Set(subject === 'CROP' ? animalOnly : cropOnly);
  for (const k of NUM_FIELDS) {
    if (skip.has(k)) {
      put(k, null, true);
      if (k in UOM_FOR) put(UOM_FOR[k as keyof typeof UOM_FOR], null, true);
      continue;
    }
    const v = f[k].trim();
    put(k, v, v === '');
    if (k in UOM_FOR)
      put(UOM_FOR[k as keyof typeof UOM_FOR], f[UOM_FOR[k as keyof typeof UOM_FOR]], v === '');
  }
  for (const k of INT_FIELDS) {
    if (skip.has(k)) put(k, null, true);
    else put(k, Number(f[k]), f[k].trim() === '');
  }
  for (const k of TEXT_FIELDS) {
    if (skip.has(k)) put(k, null, true);
    else put(k, f[k].trim(), f[k].trim() === '');
  }
  return body;
}

interface PreviewResult {
  kind: 'CROP' | 'ANIMAL';
  assumed: {
    knapsackLitres?: string;
    sprayVolumeLPerHa?: string;
    rounds?: number;
    durationDays?: number;
  };
  areaHa?: string;
  knapsacksPerApplication?: number | null;
  qtyPerApplicationBase?: string;
  perDayBase?: string;
  totalQtyBase: string;
  packsToBuy: number;
  baseUom: string;
  packName: string | null;
  unitsPerPack: string;
  earliestSaleDates?: { meat: string | null; milk: string | null; eggs: string | null };
}

const Uom = ({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
}) => (
  <Select id={id} aria-label="Unit" value={value} onChange={(e) => onChange(e.target.value)}>
    {UOM_VALUES.map((u) => (
      <option key={u} value={u}>
        {u.toLowerCase()}
      </option>
    ))}
  </Select>
);

/**
 * The protocol editor: what to recommend, at what dose, and on what authority, with an example calculation that updates as the
 * figures are typed, using the same calculations the consultation uses (docs/modules/advisory.md §2).
 */
export function ProtocolForm({
  initial,
  isEdit,
  isDemo,
  busy,
  error,
  submitLabel,
  onSubmit,
}: {
  initial: ProtocolFormState;
  isEdit?: boolean;
  isDemo?: boolean;
  busy: boolean;
  error: unknown;
  submitLabel: string;
  onSubmit: (body: Record<string, unknown>, changeNote: string) => void;
}) {
  const [f, setF] = useState<ProtocolFormState>(initial);
  const [changeNote, setChangeNote] = useState('');
  const set = <K extends keyof ProtocolFormState>(k: K, v: ProtocolFormState[K]) =>
    setF((x) => ({ ...x, [k]: v }));

  const problems = useGet<Page<Problem>>('/advisory/problems', { pageSize: 200, active: 'all' });
  const problem = problems.data?.items.find((p) => p.id === f.problemId);
  const subject = problem?.subject ?? 'CROP';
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
  const stages = crops.data?.items.find((c) => c.id === f.hostId)?.stages ?? [];
  const classes = species.data?.items.find((s) => s.id === f.hostId)?.classes ?? [];

  const body = protocolBody(f, subject, false);
  const check = createProtocolSchema.safeParse(body);
  const issues = check.success ? [] : check.error.issues.map((i) => i.message);
  const ready =
    Boolean(f.problemId && f.hostId && f.productId && f.sourceRef.trim()) && check.success;

  // ------------------------------------------------------------------ live example
  const [farm, setFarm] = useState({ size: '1', uom: 'HA', plot: '', rounds: '' });
  const [herd, setHerd] = useState({ count: '10', weight: '40' });
  const request: string | null = ready
    ? JSON.stringify({
        protocol: body,
        ...(subject === 'CROP'
          ? {
              crop: {
                size: farm.size,
                uom: farm.uom,
                ...(farm.uom === 'PLOT' && farm.plot ? { plotSizeM2: farm.plot } : {}),
                ...(farm.rounds ? { rounds: Number(farm.rounds) } : {}),
              },
            }
          : {
              animal: {
                count: Number(herd.count),
                ...(herd.weight ? { avgWeightKg: herd.weight } : {}),
              },
            }),
      })
    : null;
  // Wait a moment after the last keystroke before asking the server to work the example out.
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    const handle = setTimeout(() => setSettled(request), 400);
    return () => clearTimeout(handle);
  }, [request]);
  const preview = useQuery({
    queryKey: ['/advisory/protocol-preview', settled],
    queryFn: () =>
      apiFetch<PreviewResult>('/advisory/protocols/dose-preview', {
        method: 'POST',
        body: JSON.parse(settled!) as unknown,
      }),
    enabled: settled !== null && settled === request,
    retry: false,
  });

  const dose = (
    id: string,
    text: string,
    key: 'dosePerKnapsack' | 'dosePerHa' | 'dosePerKgBw' | 'dosePerHead',
    hint?: string,
  ) => (
    <div className="grid grid-cols-[1fr_7rem] items-end gap-2">
      <Field label={text} htmlFor={id} hint={hint}>
        <Input
          id={id}
          inputMode="decimal"
          value={f[key]}
          onChange={(e) => set(key, e.target.value)}
        />
      </Field>
      <Uom id={`${id}-uom`} value={f[UOM_FOR[key]]} onChange={(v) => set(UOM_FOR[key], v)} />
    </div>
  );
  const num = (
    id: string,
    text: string,
    key: (typeof INT_FIELDS)[number] | 'knapsackLitres' | 'sprayVolumeLitresPerHa',
    hint?: string,
  ) => (
    <Field label={text} htmlFor={id} hint={hint}>
      <Input
        id={id}
        inputMode="decimal"
        value={f[key]}
        onChange={(e) => set(key, e.target.value)}
      />
    </Field>
  );

  return (
    <form
      className="grid gap-6 lg:grid-cols-[1fr_20rem]"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onSubmit(protocolBody(f, subject, Boolean(isEdit)), changeNote.trim());
      }}
    >
      <div className="grid content-start gap-5">
        {isDemo && <DemoBadge show />}
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-2 font-semibold">What it is for</legend>
          <Field label="Problem" htmlFor="pr-problem">
            <Select
              id="pr-problem"
              value={f.problemId}
              disabled={isEdit}
              onChange={(e) =>
                setF({
                  ...f,
                  problemId: e.target.value,
                  hostId: '',
                  stageIds: [],
                  animalClassIds: [],
                })
              }
            >
              <option value="">Choose a problem…</option>
              {problems.data?.items.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={subject === 'CROP' ? 'Crop' : 'Animal'} htmlFor="pr-host">
            <Select
              id="pr-host"
              value={f.hostId}
              disabled={isEdit || !problem}
              onChange={(e) =>
                setF({ ...f, hostId: e.target.value, stageIds: [], animalClassIds: [] })
              }
            >
              <option value="">Choose…</option>
              {problem?.hosts.map((h) => (
                <option key={h.id} value={h.cropId ?? h.speciesId ?? ''}>
                  {h.name}
                </option>
              ))}
            </Select>
          </Field>
          {subject === 'CROP' && stages.length > 0 && (
            <fieldset className="sm:col-span-2">
              <legend className="mb-1 text-sm font-medium">
                Only at these stages (none ticked means any)
              </legend>
              <div className="flex flex-wrap gap-3">
                {stages.map((s) => (
                  <label key={s.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="size-4"
                      checked={f.stageIds.includes(s.id)}
                      onChange={(e) =>
                        set(
                          'stageIds',
                          e.target.checked
                            ? [...f.stageIds, s.id]
                            : f.stageIds.filter((x) => x !== s.id),
                        )
                      }
                    />
                    {s.name}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {subject === 'ANIMAL' && classes.length > 0 && (
            <fieldset className="sm:col-span-2">
              <legend className="mb-1 text-sm font-medium">
                Only for these classes (none ticked means any)
              </legend>
              <div className="flex flex-wrap gap-3">
                {classes.map((s) => (
                  <label key={s.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="size-4"
                      checked={f.animalClassIds.includes(s.id)}
                      onChange={(e) =>
                        set(
                          'animalClassIds',
                          e.target.checked
                            ? [...f.animalClassIds, s.id]
                            : f.animalClassIds.filter((x) => x !== s.id),
                        )
                      }
                    />
                    {s.name}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </fieldset>

        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-2 font-semibold">The product</legend>
          <div className="sm:col-span-2">
            {f.productId ? (
              <p className="text-sm" data-testid="chosen-product">
                <strong>{f.productName}</strong>{' '}
                <span className="text-muted-foreground">
                  (counted in {f.productBaseUom.toLowerCase()})
                </span>{' '}
                {!isEdit && (
                  <Button
                    type="button"
                    variant="link"
                    className="h-auto p-0"
                    onClick={() =>
                      setF({ ...f, productId: '', productName: '', productBaseUom: '' })
                    }
                  >
                    Change
                  </Button>
                )}
              </p>
            ) : (
              <ProductPicker
                onPick={(p) =>
                  setF({ ...f, productId: p.id, productName: p.name, productBaseUom: p.baseUom })
                }
                placeholder="Search for the product by name or SKU"
              />
            )}
            <p className="mt-1 text-xs text-muted-foreground">
              A dose is worked out in the product&apos;s own unit, so a dose in ml needs a product
              counted in ml or litres.
            </p>
          </div>
          <Field label="How well it works (1 to 5)" htmlFor="pr-efficacy">
            <Select
              id="pr-efficacy"
              value={f.efficacyRating}
              onChange={(e) => set('efficacyRating', e.target.value)}
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </Select>
          </Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input
              type="checkbox"
              className="size-4"
              checked={f.isFirstLine}
              onChange={(e) => set('isFirstLine', e.target.checked)}
            />
            First choice for this problem
          </label>
        </fieldset>

        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-2 font-semibold">The dose</legend>
          {subject === 'CROP' ? (
            <>
              {dose('pr-knapsack', 'Amount in each knapsack', 'dosePerKnapsack')}
              {num(
                'pr-knapsack-litres',
                'Litres in the knapsack',
                'knapsackLitres',
                'Leave blank to use the usual size.',
              )}
              {num(
                'pr-spray',
                'Water per hectare (litres)',
                'sprayVolumeLitresPerHa',
                'Leave blank to use the usual volume.',
              )}
              {dose(
                'pr-ha',
                'Or amount per hectare',
                'dosePerHa',
                'For products not mixed by knapsack.',
              )}
            </>
          ) : (
            <>
              {dose('pr-kg', 'Amount per kilogram of body weight', 'dosePerKgBw')}
              {dose('pr-head', 'Or amount per animal', 'dosePerHead')}
              <Field
                label="How it is given"
                htmlFor="pr-route"
                hint="For example by mouth, injection."
              >
                <Input
                  id="pr-route"
                  value={f.route}
                  onChange={(e) => set('route', e.target.value)}
                />
              </Field>
              {num('pr-duration', 'Days of treatment', 'durationDays')}
            </>
          )}
        </fieldset>

        <fieldset className="grid gap-4 sm:grid-cols-3">
          <legend className="mb-2 font-semibold">Schedule and safety</legend>
          {num(
            'pr-interval',
            'Days between applications',
            'intervalDays',
            'Also the follow-up date.',
          )}
          {num('pr-rounds', 'Applications recommended', 'roundsRecommended')}
          {num('pr-max', 'Most in one season', 'maxApplicationsPerSeason')}
          {subject === 'CROP' ? (
            <>
              {num('pr-phi', 'Days before harvest', 'phiDays', 'After the last spray.')}
              {num('pr-rei', 'Hours before going back in', 'reiHours')}
            </>
          ) : (
            <>
              {num('pr-meat', 'Days before meat can be sold', 'withdrawalDaysMeat')}
              {num('pr-milk', 'Days before milk can be sold', 'withdrawalDaysMilk')}
              {num('pr-eggs', 'Days before eggs can be sold', 'withdrawalDaysEggs')}
            </>
          )}
        </fieldset>

        <fieldset className="grid gap-4">
          <legend className="mb-2 font-semibold">
            Words for the farmer, and where it came from
          </legend>
          <Field label="How to apply it" htmlFor="pr-method">
            <Input
              id="pr-method"
              value={f.method}
              onChange={(e) => set('method', e.target.value)}
            />
          </Field>
          <Field label="What to wear" htmlFor="pr-ppe">
            <Input id="pr-ppe" value={f.ppe} onChange={(e) => set('ppe', e.target.value)} />
          </Field>
          <Field label="Anything else to warn about" htmlFor="pr-warnings">
            <Textarea
              id="pr-warnings"
              value={f.warnings}
              onChange={(e) => set('warnings', e.target.value)}
            />
          </Field>
          <Field
            label="Source of these figures"
            htmlFor="pr-source"
            hint="For example the product label or a leaflet. Required, so every dose can be traced."
          >
            <Input
              id="pr-source"
              value={f.sourceRef}
              onChange={(e) => set('sourceRef', e.target.value)}
            />
          </Field>
          {isEdit && (
            <Field
              label="What you changed (optional)"
              htmlFor="pr-note"
              hint="Kept with the earlier version."
            >
              <Input
                id="pr-note"
                value={changeNote}
                onChange={(e) => setChangeNote(e.target.value)}
              />
            </Field>
          )}
        </fieldset>

        {issues.length > 0 && f.productId && f.problemId && (
          <ul
            className="list-disc pl-5 text-sm text-muted-foreground"
            aria-label="Still to fill in"
          >
            {issues.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        )}
        <ErrorNote error={error} />
        <div>
          <Button type="submit" disabled={!ready || busy}>
            {busy ? 'Saving…' : submitLabel}
          </Button>
        </div>
      </div>

      <aside
        aria-label="Example calculation"
        className="grid h-fit content-start gap-3 rounded-lg border p-4 lg:sticky lg:top-4"
      >
        <h2 className="font-semibold">Try it</h2>
        <p className="text-sm text-muted-foreground">
          See what an advisor would work out with these figures.
        </p>
        {subject === 'CROP' ? (
          <div className="grid gap-3">
            <div className="grid grid-cols-[1fr_6rem] gap-2">
              <Field label="Farm size" htmlFor="ex-size">
                <Input
                  id="ex-size"
                  inputMode="decimal"
                  value={farm.size}
                  onChange={(e) => setFarm({ ...farm, size: e.target.value })}
                />
              </Field>
              <Field label="Unit" htmlFor="ex-uom">
                <Select
                  id="ex-uom"
                  value={farm.uom}
                  onChange={(e) => setFarm({ ...farm, uom: e.target.value })}
                >
                  <option value="HA">hectares</option>
                  <option value="ACRE">acres</option>
                  <option value="M2">m²</option>
                  <option value="PLOT">plots</option>
                </Select>
              </Field>
            </div>
            {farm.uom === 'PLOT' && (
              <Field label="Size of one plot (m²)" htmlFor="ex-plot">
                <Input
                  id="ex-plot"
                  inputMode="decimal"
                  value={farm.plot}
                  onChange={(e) => setFarm({ ...farm, plot: e.target.value })}
                />
              </Field>
            )}
            <Field
              label="Applications"
              htmlFor="ex-rounds"
              hint="Blank uses the number recommended."
            >
              <Input
                id="ex-rounds"
                inputMode="numeric"
                value={farm.rounds}
                onChange={(e) => setFarm({ ...farm, rounds: e.target.value })}
              />
            </Field>
          </div>
        ) : (
          <div className="grid gap-3">
            <Field label="Number of animals" htmlFor="ex-count">
              <Input
                id="ex-count"
                inputMode="numeric"
                value={herd.count}
                onChange={(e) => setHerd({ ...herd, count: e.target.value })}
              />
            </Field>
            <Field label="Average weight (kg)" htmlFor="ex-weight">
              <Input
                id="ex-weight"
                inputMode="decimal"
                value={herd.weight}
                onChange={(e) => setHerd({ ...herd, weight: e.target.value })}
              />
            </Field>
          </div>
        )}
        <div role="status" aria-live="polite" className="rounded-md bg-muted/50 p-3 text-sm">
          {!ready && (
            <p className="text-muted-foreground">
              Fill in the problem, the product, a dose and the source to see an example.
            </p>
          )}
          {ready && preview.error && <p className="text-destructive">{preview.error.message}</p>}
          {ready && preview.data && settled === request && <PreviewText r={preview.data} />}
        </div>
      </aside>
    </form>
  );
}

function PreviewText({ r }: { r: PreviewResult }) {
  const unit = r.baseUom.toLowerCase();
  return (
    <dl className="grid gap-1">
      {r.kind === 'CROP' ? (
        <>
          {r.knapsacksPerApplication ? (
            <div className="flex justify-between gap-2">
              <dt>Knapsacks each time</dt>
              <dd className="font-medium">{r.knapsacksPerApplication}</dd>
            </div>
          ) : null}
          <div className="flex justify-between gap-2">
            <dt>Each application</dt>
            <dd className="font-medium">{qty(r.qtyPerApplicationBase, unit)}</dd>
          </div>
        </>
      ) : (
        <div className="flex justify-between gap-2">
          <dt>Each day</dt>
          <dd className="font-medium">{qty(r.perDayBase, unit)}</dd>
        </div>
      )}
      <div className="flex justify-between gap-2">
        <dt>In all</dt>
        <dd className="font-medium">{qty(r.totalQtyBase, unit)}</dd>
      </div>
      <div className="flex justify-between gap-2">
        <dt>To buy</dt>
        <dd className="font-medium">
          {r.packsToBuy} × {r.packName ?? label(r.baseUom)}
        </dd>
      </div>
      {r.assumed.knapsackLitres && (
        <p className="text-xs text-muted-foreground">
          Uses the usual {r.assumed.knapsackLitres} litre knapsack.
        </p>
      )}
    </dl>
  );
}
