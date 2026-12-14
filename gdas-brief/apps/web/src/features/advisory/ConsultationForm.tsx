import { useState } from 'react';
import { ErrorNote } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Field, Select, Textarea } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useLocations } from '@/features/inventory/shared';
import { CustomerPicker } from '@/features/sales/CustomerPicker';
import { type Page, useGet } from '@/lib/query';
import { type Crop, CropSelect, type Species, SpeciesSelect, type Subject, isQty } from './shared';

export interface Consultation {
  id: string;
  number: string;
  status: 'DRAFT' | 'PRESCRIBED' | 'CLOSED_NO_PRESCRIPTION' | 'CANCELLED';
  subject: Subject;
  mode: 'STORE' | 'FARM';
  locationId: string;
  locationName: string;
  advisorName: string | null;
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  cropId: string | null;
  cropName: string | null;
  stageId: string | null;
  stageName: string | null;
  varietyText: string | null;
  farmSize: string | null;
  farmSizeUom: string | null;
  plotSizeM2: string | null;
  speciesId: string | null;
  speciesName: string | null;
  animalClassId: string | null;
  animalClassName: string | null;
  animalCount: number | null;
  avgWeightKg: string | null;
  ageText: string | null;
  symptomIds: string[];
  extraSymptomsText: string | null;
  /** Photos of the crop or animal (docs/07 §3.2 step 3). */
  photoFileIds?: string[];
  severity: string | null;
  spreadPct: number | null;
  previousTreatmentsText: string | null;
  plannedHarvestDate: string | null;
  suggestedProblems: Match[];
  confirmedProblemId: string | null;
  confirmedProblemName: string | null;
  closeReason: string | null;
  notes: string | null;
  version: number;
  createdAt: string;
  repeatProblem?: { message: string; prescriptionId: string } | null;
}
export interface Match {
  problemId: string;
  name: string;
  percent: number;
  matched: number;
  kind: string;
  description: string | null;
  /** A demo knowledge-base problem (rule 8). Absent on suggestions saved before 2026-12-14. */
  isDemo?: boolean;
}

interface FormState {
  locationId: string;
  subject: Subject;
  customer: { id: string; name: string } | null;
  cropId: string;
  stageId: string;
  varietyText: string;
  farmSize: string;
  farmSizeUom: string;
  plotSizeM2: string;
  plannedHarvestDate: string;
  previousTreatmentsText: string;
  speciesId: string;
  animalClassId: string;
  animalCount: string;
  avgWeightKg: string;
  ageText: string;
  notes: string;
}
const trimNum = (v: string | null) => (v === null ? '' : String(Number(v)));

const fromConsultation = (c: Consultation): FormState => ({
  locationId: c.locationId,
  subject: c.subject,
  customer: c.customerId ? { id: c.customerId, name: c.customerName ?? '' } : null,
  cropId: c.cropId ?? '',
  stageId: c.stageId ?? '',
  varietyText: c.varietyText ?? '',
  farmSize: trimNum(c.farmSize),
  farmSizeUom: c.farmSizeUom ?? 'HA',
  plotSizeM2: trimNum(c.plotSizeM2),
  plannedHarvestDate: c.plannedHarvestDate ?? '',
  previousTreatmentsText: c.previousTreatmentsText ?? '',
  speciesId: c.speciesId ?? '',
  animalClassId: c.animalClassId ?? '',
  animalCount: c.animalCount === null ? '' : String(c.animalCount),
  avgWeightKg: trimNum(c.avgWeightKg),
  ageText: c.ageText ?? '',
  notes: c.notes ?? '',
});

/**
 * What the advisor knows about the farmer's problem: the crop and farm size, or the animals. Used to start a consultation and
 * again as the first step of the stepper. When editing, fields left empty are sent as null so they really are cleared.
 */
export function ConsultationForm({
  initial,
  busy,
  error,
  submitLabel,
  onSubmit,
}: {
  initial?: Consultation;
  busy: boolean;
  error: unknown;
  submitLabel: string;
  onSubmit: (body: Record<string, unknown>) => void;
}) {
  const edit = Boolean(initial);
  const { locations } = useLocations();
  const places = locations.filter((l) => l.type === 'STORE' || l.type === 'FARM');
  const [f, setF] = useState<FormState>(
    initial
      ? fromConsultation(initial)
      : {
          locationId: '',
          subject: 'CROP',
          customer: null,
          cropId: '',
          stageId: '',
          varietyText: '',
          farmSize: '',
          farmSizeUom: 'HA',
          plotSizeM2: '',
          plannedHarvestDate: '',
          previousTreatmentsText: '',
          speciesId: '',
          animalClassId: '',
          animalCount: '',
          avgWeightKg: '',
          ageText: '',
          notes: '',
        },
  );
  const [choosing, setChoosing] = useState(false);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((x) => ({ ...x, [k]: v }));
  // With only one place to choose from there is nothing to choose.
  const locationId = f.locationId || (!edit && places.length === 1 ? places[0]!.id : '');

  const isFarm =
    places.find((l) => l.id === locationId)?.type === 'FARM' || initial?.mode === 'FARM';
  const crops = useGet<Page<Crop>>(
    '/advisory/crops',
    { pageSize: 200 },
    { enabled: f.subject === 'CROP' },
  );
  const species = useGet<Page<Species>>(
    '/advisory/species',
    { pageSize: 200 },
    { enabled: f.subject === 'ANIMAL' },
  );
  const stages = crops.data?.items.find((c) => c.id === f.cropId)?.stages ?? [];
  const classes = species.data?.items.find((s) => s.id === f.speciesId)?.classes ?? [];

  const cropOk =
    Boolean(f.cropId) &&
    (f.farmSize === '' || isQty(f.farmSize)) &&
    (f.farmSizeUom !== 'PLOT' || f.farmSize === '' || isQty(f.plotSizeM2));
  const animalOk =
    Boolean(f.speciesId) &&
    (f.animalCount === '' || /^[1-9]\d*$/.test(f.animalCount)) &&
    (f.avgWeightKg === '' || isQty(f.avgWeightKg));
  const valid = Boolean(locationId) && (f.subject === 'CROP' ? cropOk : animalOk);

  function body(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    const put = (key: string, value: unknown, empty: boolean) => {
      if (!empty) out[key] = value;
      else if (edit) out[key] = null;
    };
    if (!edit) {
      out.locationId = locationId;
      out.subject = f.subject;
    }
    if (!isFarm) put('customerId', f.customer?.id, !f.customer);
    put('notes', f.notes.trim(), !f.notes.trim());
    if (f.subject === 'CROP') {
      out.cropId = f.cropId;
      put('stageId', f.stageId, !f.stageId);
      put('varietyText', f.varietyText.trim(), !f.varietyText.trim());
      put('farmSize', f.farmSize, !f.farmSize);
      put('farmSizeUom', f.farmSizeUom, !f.farmSize);
      put('plotSizeM2', f.plotSizeM2, !(f.farmSize && f.farmSizeUom === 'PLOT'));
      put('plannedHarvestDate', f.plannedHarvestDate, !f.plannedHarvestDate);
      put(
        'previousTreatmentsText',
        f.previousTreatmentsText.trim(),
        !f.previousTreatmentsText.trim(),
      );
    } else {
      out.speciesId = f.speciesId;
      put('animalClassId', f.animalClassId, !f.animalClassId);
      put('animalCount', Number(f.animalCount), !f.animalCount);
      put('avgWeightKg', f.avgWeightKg, !f.avgWeightKg);
      put('ageText', f.ageText.trim(), !f.ageText.trim());
    }
    return out;
  }

  return (
    <form
      className="grid max-w-3xl gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onSubmit(body());
      }}
    >
      {!edit && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Where" htmlFor="c-place">
            <Select
              id="c-place"
              value={f.locationId}
              onChange={(e) => set('locationId', e.target.value)}
            >
              <option value="">Choose a store or farm…</option>
              {places.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </Select>
          </Field>
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">Advice about</legend>
            <div className="flex gap-4 pt-1.5">
              {(['CROP', 'ANIMAL'] as const).map((s) => (
                <label key={s} className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="subject"
                    className="size-4"
                    checked={f.subject === s}
                    onChange={() => setF({ ...f, subject: s })}
                  />
                  {s === 'CROP' ? 'A crop' : 'Animals'}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      )}

      {!isFarm && (
        <div className="grid gap-1.5">
          <span className="text-sm font-medium">Customer</span>
          {choosing ? (
            <CustomerPicker
              onPick={(c) => {
                set('customer', { id: c.id, name: c.name });
                setChoosing(false);
              }}
              onCancel={() => setChoosing(false)}
            />
          ) : (
            <p className="flex flex-wrap items-center gap-2 text-sm">
              {f.customer ? (
                <strong>{f.customer.name}</strong>
              ) : (
                <span className="text-muted-foreground">
                  No customer chosen. A prescription needs one.
                </span>
              )}
              <Button type="button" variant="outline" size="sm" onClick={() => setChoosing(true)}>
                {f.customer ? 'Change customer' : 'Choose customer'}
              </Button>
              {f.customer && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => set('customer', null)}
                >
                  Remove
                </Button>
              )}
            </p>
          )}
        </div>
      )}

      {f.subject === 'CROP' ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Crop" htmlFor="c-crop">
              <CropSelect
                id="c-crop"
                value={f.cropId}
                onChange={(v) => setF({ ...f, cropId: v, stageId: '' })}
              />
            </Field>
            <Field label="Growth stage" htmlFor="c-stage">
              <Select
                id="c-stage"
                value={f.stageId}
                onChange={(e) => set('stageId', e.target.value)}
                disabled={stages.length === 0}
              >
                <option value="">Not sure</option>
                {stages.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Variety (optional)" htmlFor="c-variety">
              <Input
                id="c-variety"
                value={f.varietyText}
                onChange={(e) => set('varietyText', e.target.value)}
              />
            </Field>
            <Field
              label="Planned harvest date (optional)"
              htmlFor="c-harvest"
              hint="Lets the system warn if a spray would still be waiting at harvest."
            >
              <Input
                id="c-harvest"
                type="date"
                value={f.plannedHarvestDate}
                onChange={(e) => set('plannedHarvestDate', e.target.value)}
              />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-[1fr_10rem_1fr]">
            <Field label="Farm size" htmlFor="c-size" hint="Needed to work out how much to buy.">
              <Input
                id="c-size"
                inputMode="decimal"
                value={f.farmSize}
                onChange={(e) => set('farmSize', e.target.value)}
              />
            </Field>
            <Field label="Unit" htmlFor="c-uom">
              <Select
                id="c-uom"
                value={f.farmSizeUom}
                onChange={(e) => set('farmSizeUom', e.target.value)}
              >
                <option value="HA">hectares</option>
                <option value="ACRE">acres</option>
                <option value="M2">square metres</option>
                <option value="PLOT">plots</option>
              </Select>
            </Field>
            {f.farmSizeUom === 'PLOT' && (
              <Field label="Size of one plot (m²)" htmlFor="c-plot">
                <Input
                  id="c-plot"
                  inputMode="decimal"
                  value={f.plotSizeM2}
                  onChange={(e) => set('plotSizeM2', e.target.value)}
                />
              </Field>
            )}
          </div>
          <Field label="What has been used already (optional)" htmlFor="c-prev">
            <Textarea
              id="c-prev"
              value={f.previousTreatmentsText}
              onChange={(e) => set('previousTreatmentsText', e.target.value)}
            />
          </Field>
        </>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Animal" htmlFor="c-species">
            <SpeciesSelect
              id="c-species"
              value={f.speciesId}
              onChange={(v) => setF({ ...f, speciesId: v, animalClassId: '' })}
            />
          </Field>
          <Field label="Class" htmlFor="c-class">
            <Select
              id="c-class"
              value={f.animalClassId}
              onChange={(e) => set('animalClassId', e.target.value)}
              disabled={classes.length === 0}
            >
              <option value="">Not sure</option>
              {classes.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="How many animals" htmlFor="c-count">
            <Input
              id="c-count"
              inputMode="numeric"
              value={f.animalCount}
              onChange={(e) => set('animalCount', e.target.value)}
            />
          </Field>
          <Field
            label="Average weight (kg)"
            htmlFor="c-weight"
            hint="Needed for a dose by body weight."
          >
            <Input
              id="c-weight"
              inputMode="decimal"
              value={f.avgWeightKg}
              onChange={(e) => set('avgWeightKg', e.target.value)}
            />
          </Field>
          <Field label="Age (optional)" htmlFor="c-age">
            <Input id="c-age" value={f.ageText} onChange={(e) => set('ageText', e.target.value)} />
          </Field>
        </div>
      )}
      <Field label="Notes (optional)" htmlFor="c-notes">
        <Textarea id="c-notes" value={f.notes} onChange={(e) => set('notes', e.target.value)} />
      </Field>
      <ErrorNote error={error} />
      <div>
        <Button type="submit" disabled={!valid || busy}>
          {busy ? 'Saving…' : submitLabel}
        </Button>
      </div>
    </form>
  );
}
