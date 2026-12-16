import { confirmsRestrictedThemselves } from '@gdas/shared';
import { Printer, Save, ShoppingCart } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ErrorNote, Loading } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Field, Textarea } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { apiFetch } from '@/lib/api-client';
import { date, naira, qty } from '@/lib/format';
import { useAuth } from '@/lib/auth';
import type { Consultation } from './ConsultationForm';
import { DemoBadge, SEVERITY_WORD, Status, type Warning } from './shared';
import { WhereElseButton } from '@/features/inventory/WhereElse';

/** What the advisor has chosen from the options so far. Empty rounds or packs mean "as worked out". */
export interface Chosen {
  protocolId: string;
  rounds: string;
  packsToBuy: string;
  instructions: string;
}

interface Dose {
  kind: 'CROP' | 'ANIMAL';
  assumed: { rounds?: number; durationDays?: number };
  knapsacksPerApplication?: number | null;
  qtyPerApplicationBase?: string;
  perDayBase?: string;
  totalQtyBase: string;
  packsToBuy: number;
  baseUom: string;
  earliestSaleDates?: { meat: string | null; milk: string | null; eggs: string | null };
}
interface OptionCard {
  protocolId: string;
  productId: string;
  productName: string;
  productSku: string;
  packName: string | null;
  isDemo: boolean;
  efficacyRating: number;
  isFirstLine: boolean;
  stageSpecific: boolean;
  dose: Dose;
  stock: {
    status: string;
    onHand: string;
    baseUom: string;
    otherLocations: { locationId: string; name: string; qtyOnHand: string }[];
  };
  substitutes: { productId: string; name: string; qtyOnHand: string; baseUom: string }[];
  packPrice?: string | null;
  treatmentPrice?: string | null;
  warnings: Warning[];
  safety: {
    phiDays?: number | null;
    reiHours?: number | null;
    intervalDays?: number | null;
    maxApplicationsPerSeason?: number | null;
    method: string | null;
    ppe: string | null;
    sourceRef: string | null;
  };
  rank: number;
}
interface OptionsResult {
  options: OptionCard[];
  skipped: { protocolId: string; productName: string; reason: string }[];
}

/** "10 knapsacks each time (300 ml), 3 applications. Buy 4 × 250 ml." */
export function doseSummary(o: Pick<OptionCard, 'dose' | 'packName'>, rounds?: number): string {
  const d = o.dose;
  const unit = d.baseUom.toLowerCase();
  const pack = `${d.packsToBuy} × ${o.packName ?? unit}`;
  if (d.kind === 'CROP') {
    const each = d.knapsacksPerApplication
      ? `${d.knapsacksPerApplication} knapsacks each time (${qty(d.qtyPerApplicationBase, unit)})`
      : `${qty(d.qtyPerApplicationBase, unit)} each time`;
    const n = rounds ?? d.assumed.rounds ?? 1;
    return `${each}, ${n} application${n === 1 ? '' : 's'}. Total ${qty(d.totalQtyBase, unit)}. Buy ${pack}.`;
  }
  return `${qty(d.perDayBase, unit)} a day for ${d.assumed.durationDays ?? 1} day${(d.assumed.durationDays ?? 1) === 1 ? '' : 's'}. Total ${qty(d.totalQtyBase, unit)}. Buy ${pack}.`;
}

const NOT_SET = 'Not set in the knowledge base';

/**
 * What the knowledge base says about waiting periods and safety. A value that has not been set says so: it is never left blank
 * and never filled in by the screen (CLAUDE.md rule 8). The hazard class is not stored anywhere yet, so it is not shown.
 */
function SafetyFacts({ o }: { o: OptionCard }) {
  const s = o.safety;
  const days = (v: number | null | undefined, unit: string) =>
    v === null || v === undefined ? null : `${v} ${unit}${v === 1 ? '' : 's'}`;
  const sale = o.dose.earliestSaleDates;
  const rows: [string, string | null][] =
    o.dose.kind === 'CROP'
      ? [
          ['Days before harvest (PHI)', days(s.phiDays, 'day')],
          ['Keep out after spraying (REI)', days(s.reiHours, 'hour')],
          ['Days between sprays', days(s.intervalDays, 'day')],
          [
            'Most sprays in a season',
            s.maxApplicationsPerSeason === null || s.maxApplicationsPerSeason === undefined
              ? null
              : String(s.maxApplicationsPerSeason),
          ],
        ]
      : [
          ['Earliest sale of meat', sale?.meat ? date(sale.meat) : null],
          ['Earliest sale of milk', sale?.milk ? date(sale.milk) : null],
          ['Earliest sale of eggs', sale?.eggs ? date(sale.eggs) : null],
        ];
  rows.push(['Protective equipment', s.ppe], ['Source', s.sourceRef]);
  return (
    <dl
      aria-label={`Safety for ${o.productName}`}
      className="mt-2 grid gap-x-6 gap-y-1 border-t border-line pt-2 text-sm sm:grid-cols-2"
    >
      {rows.map(([term, value]) => (
        <div key={term} className="flex flex-wrap gap-x-2">
          <dt className="font-bold">{term}:</dt>
          <dd className={value ? '' : 'font-bold text-warning'}>{value ?? NOT_SET}</dd>
        </div>
      ))}
    </dl>
  );
}

const tone = (s: Warning['severity']) =>
  s === 'CRITICAL' ? 'bad' : s === 'WARNING' ? 'warn' : 'neutral';

export const WarningList = ({ warnings }: { warnings: Warning[] }) =>
  warnings.length === 0 ? null : (
    <ul className="grid gap-1" aria-label="Warnings">
      {warnings.map((w) => (
        <li key={w.code} className="flex flex-wrap items-start gap-2 text-sm">
          <Badge tone={tone(w.severity)}>{SEVERITY_WORD[w.severity]}</Badge>
          <span>{w.message}</span>
        </li>
      ))}
    </ul>
  );

// ------------------------------------------------------------------------------------------------ step 4: options

export function OptionsStep({
  c,
  chosen,
  setChosen,
  onNext,
}: {
  c: Consultation;
  chosen: Chosen[];
  setChosen: (c: Chosen[]) => void;
  onNext: () => void;
}) {
  const q = useQuery({
    queryKey: ['/advisory/consultations', c.id, 'options', c.version],
    queryFn: () =>
      apiFetch<OptionsResult>(`/advisory/consultations/${c.id}/options`, {
        method: 'POST',
        body: {},
      }),
    enabled: Boolean(c.confirmedProblemId),
  });
  if (!c.confirmedProblemId)
    return (
      <p className="text-sm text-muted-foreground">
        Confirm the problem on the previous step first.
      </p>
    );
  if (q.isPending) return <Loading label="Working out the options…" />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const { options, skipped } = q.data;
  const has = (id: string) => chosen.find((x) => x.protocolId === id);
  const patch = (id: string, p: Partial<Chosen>) =>
    setChosen(chosen.map((x) => (x.protocolId === id ? { ...x, ...p } : x)));

  return (
    <div className="grid max-w-4xl gap-4">
      {options.length === 0 && (
        <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
          The knowledge base has no protocol for this problem on this{' '}
          {c.subject === 'CROP' ? 'crop' : 'animal'} yet. You can close the consultation and tell an
          editor, or go back and choose a different problem.
        </p>
      )}
      {skipped.length > 0 && (
        <ul
          className="rounded-xl bg-warn-bg text-warn-fg p-3 text-sm"
          aria-label="Options that could not be worked out"
        >
          {skipped.map((s) => (
            <li key={s.protocolId}>
              <strong>{s.productName}</strong> could not be worked out: {s.reason}
            </li>
          ))}
        </ul>
      )}
      <ol className="grid gap-3" aria-label="Options">
        {options.map((o) => {
          const picked = has(o.protocolId);
          return (
            <li
              key={o.protocolId}
              className={`rounded-lg border p-4 ${picked ? 'border-primary bg-primary/5' : ''}`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold">
                    {o.rank}. {o.productName} <DemoBadge show={o.isDemo} />
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    Works {o.efficacyRating} of 5{o.isFirstLine ? ' · first choice' : ''}
                    {o.stageSpecific ? ' · for this stage' : ''}
                  </p>
                </div>
                <label className="flex items-center gap-2 text-sm font-medium">
                  <input
                    type="checkbox"
                    className="size-4"
                    checked={Boolean(picked)}
                    onChange={(e) =>
                      setChosen(
                        e.target.checked
                          ? [
                              ...chosen,
                              {
                                protocolId: o.protocolId,
                                rounds: '',
                                packsToBuy: '',
                                instructions: '',
                              },
                            ]
                          : chosen.filter((x) => x.protocolId !== o.protocolId),
                      )
                    }
                  />
                  Prescribe {o.productName}
                </label>
              </div>
              <p className="mt-2 text-sm">{doseSummary(o)}</p>
              <SafetyFacts o={o} />
              <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                <Status value={o.stock.status} />
                <span>
                  {qty(o.stock.onHand, o.stock.baseUom)} here
                  {o.stock.otherLocations.length > 0 && (
                    <>
                      . Also at{' '}
                      {o.stock.otherLocations
                        .map((l) => `${l.name} (${qty(l.qtyOnHand, o.stock.baseUom)})`)
                        .join(', ')}
                    </>
                  )}
                </span>
                {/* Ask that place for it, or send the farmer there (docs/14 B2, D11). */}
                {(o.stock.otherLocations.length > 0 || o.stock.status !== 'FULL') && (
                  <WhereElseButton
                    productId={o.productId}
                    productName={o.productName}
                    here={c.locationId}
                    customerName={c.customerName ?? undefined}
                    consultationId={c.id}
                  />
                )}
                {o.treatmentPrice !== null && o.treatmentPrice !== undefined && (
                  <span className="text-muted-foreground">
                    · {naira(o.treatmentPrice)} for the treatment
                  </span>
                )}
              </p>
              {o.substitutes.length > 0 && (
                <p className="mt-1 text-sm text-muted-foreground">
                  In stock with the same ingredients:{' '}
                  {o.substitutes
                    .map((s) => `${s.name} (${qty(s.qtyOnHand, s.baseUom)})`)
                    .join(', ')}
                </p>
              )}
              <div className="mt-2">
                <WarningList warnings={o.warnings} />
              </div>
              {picked && (
                <div className="mt-3 grid gap-3 border-t pt-3 sm:grid-cols-3">
                  {c.subject === 'CROP' && (
                    <Field
                      label="Applications"
                      htmlFor={`rounds-${o.protocolId}`}
                      hint="Blank: as recommended."
                    >
                      <Input
                        id={`rounds-${o.protocolId}`}
                        inputMode="numeric"
                        value={picked.rounds}
                        onChange={(e) => patch(o.protocolId, { rounds: e.target.value })}
                      />
                    </Field>
                  )}
                  <Field
                    label="Packs to buy"
                    htmlFor={`packs-${o.protocolId}`}
                    hint={`Blank: ${o.dose.packsToBuy}.`}
                  >
                    <Input
                      id={`packs-${o.protocolId}`}
                      inputMode="numeric"
                      value={picked.packsToBuy}
                      onChange={(e) => patch(o.protocolId, { packsToBuy: e.target.value })}
                    />
                  </Field>
                  <Field
                    label="Extra instructions"
                    htmlFor={`ins-${o.protocolId}`}
                    className="sm:col-span-3"
                  >
                    <Input
                      id={`ins-${o.protocolId}`}
                      value={picked.instructions}
                      onChange={(e) => patch(o.protocolId, { instructions: e.target.value })}
                    />
                  </Field>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <div>
        <Button onClick={onNext} disabled={chosen.length === 0}>
          Review the prescription ({chosen.length} chosen)
        </Button>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ step 5: the prescription

interface PreviewLine {
  protocolId: string;
  productName: string;
  packName: string | null;
  rounds: number;
  packsToBuy: number;
  dose: Dose;
  warnings: (Warning & { needsTick: boolean })[];
  doseText: string[];
}
interface Preview {
  followUpDate: string;
  requiresAdminConfirmation: boolean;
  lines: PreviewLine[];
}

const lineBody = (x: Chosen) => ({
  protocolId: x.protocolId,
  ...(x.rounds.trim() ? { rounds: Number(x.rounds) } : {}),
  ...(x.packsToBuy.trim() ? { packsToBuy: Number(x.packsToBuy) } : {}),
  ...(x.instructions.trim() ? { instructions: x.instructions.trim() } : {}),
});

/** What happens after the prescription is saved. */
type Then = 'draft' | 'print' | 'till' | 'confirm';

export function PrescriptionStep({
  c,
  chosen,
  onBack,
  onDetails,
}: {
  c: Consultation;
  chosen: Chosen[];
  onBack: () => void;
  /** Back to step 1, to choose the customer. */
  onDetails: () => void;
}) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { me } = useAuth();
  const lines = chosen.map(lineBody);
  const blocked = c.mode === 'FARM' || !c.customerId;
  const q = useQuery({
    queryKey: ['/advisory/consultations', c.id, 'preview', c.version, JSON.stringify(lines)],
    queryFn: () =>
      apiFetch<Preview>(`/advisory/consultations/${c.id}/prescription-preview`, {
        method: 'POST',
        body: { lines },
      }),
    enabled: !blocked && lines.length > 0,
  });
  const [ticks, setTicks] = useState<string[]>([]);
  const [followUp, setFollowUp] = useState('');
  const [notes, setNotes] = useState('');
  // The follow-up date shown is the advisor's, or else the one the server worked out.
  const followUpValue = followUp || q.data?.followUpDate || '';
  const key = (l: { protocolId: string }, w: Warning) => `${l.protocolId}|${w.code}`;
  const needed = (q.data?.lines ?? []).flatMap((l) =>
    l.warnings.filter((w) => w.needsTick).map((w) => key(l, w)),
  );
  const allTicked = needed.every((k) => ticks.includes(k));

  // Saving, then (when asked) issuing it and making the till cart, in that order. A step that fails leaves what was done
  // before it: a saved draft can be saved again, which replaces it.
  const save = useMutation({
    mutationFn: async (then: Then) => {
      const r = await apiFetch<{ id: string }>(`/advisory/consultations/${c.id}/prescription`, {
        method: 'POST',
        body: {
          lines,
          acknowledgements: ticks.map((t) => ({
            protocolId: t.split('|')[0],
            code: t.split('|')[1],
          })),
          ...(followUpValue ? { followUpDate: followUpValue } : {}),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        },
      });
      if (then === 'print' || then === 'till')
        await apiFetch(`/advisory/prescriptions/${r.id}/issue`, { method: 'POST' });
      if (then === 'till')
        await apiFetch(`/advisory/prescriptions/${r.id}/to-cart`, { method: 'POST' });
      return { id: r.id, then };
    },
    onSuccess: async ({ id, then }) => {
      clearChosen(c.id);
      await qc.invalidateQueries({
        predicate: (q) =>
          typeof q.queryKey[0] === 'string' &&
          (q.queryKey[0].startsWith('/advisory') || q.queryKey[0].startsWith('/sales')),
      });
      nav(
        then === 'till'
          ? '/sales'
          : `/advisory/prescriptions/${id}${then === 'print' ? '?print=1' : ''}`,
      );
    },
  });

  // Each reason the prescription cannot be written yet comes with the way to put it right.
  if (c.mode === 'FARM')
    return (
      <StepNote
        text="A farm consultation has no prescription. Record what was applied as a treatment on the farm."
        action="Back to the options"
        onAction={onBack}
      />
    );
  if (!c.customerId)
    return (
      <StepNote
        text="A prescription is for a customer. Choose one in the details."
        action="Choose the customer"
        onAction={onDetails}
      />
    );
  if (lines.length === 0)
    return (
      <StepNote
        text="Choose at least one product on the options step first."
        action="Choose the products"
        onAction={onBack}
      />
    );
  if (q.isPending) return <Loading label="Checking the prescription…" />;
  if (q.error || !q.data) return <ErrorNote error={q.error} />;
  const p = q.data;
  // D44: store advisors and managers prescribe restricted products themselves; anyone else waits for the Admin.
  const waitsForAdmin = p.requiresAdminConfirmation && !confirmsRestrictedThemselves(me?.role);
  const busy = save.isPending ? save.variables : null;

  return (
    <div className="grid max-w-3xl gap-5">
      {waitsForAdmin && (
        <p role="note" className="rounded-xl bg-warn-bg text-warn-fg px-3 py-2 text-sm">
          This prescription includes a restricted product. An Admin has to confirm it before it can
          be issued or sold.
        </p>
      )}
      <ol className="grid gap-3" aria-label="Prescription lines">
        {p.lines.map((l) => (
          <li key={l.protocolId} className="rounded-lg border p-4">
            <h3 className="font-semibold">{l.productName}</h3>
            <ul className="mt-1 list-disc pl-5 text-sm">
              {l.doseText.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
            {l.warnings.length > 0 && (
              <ul className="mt-3 grid gap-2" aria-label={`Warnings for ${l.productName}`}>
                {l.warnings.map((w) => (
                  <li key={w.code} className="flex flex-wrap items-start gap-2 text-sm">
                    <Badge tone={tone(w.severity)}>{SEVERITY_WORD[w.severity]}</Badge>
                    {w.needsTick ? (
                      <label className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          className="mt-0.5 size-4"
                          checked={ticks.includes(key(l, w))}
                          onChange={(e) =>
                            setTicks(
                              e.target.checked
                                ? [...ticks, key(l, w)]
                                : ticks.filter((t) => t !== key(l, w)),
                            )
                          }
                        />
                        <span>
                          {w.message}{' '}
                          <span className="text-muted-foreground">(I have read this)</span>
                        </span>
                      </label>
                    ) : (
                      <span>{w.message}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Follow-up date" htmlFor="rx-follow" hint="When someone will ask how it went.">
          <Input
            id="rx-follow"
            type="date"
            value={followUpValue}
            onChange={(e) => setFollowUp(e.target.value)}
          />
        </Field>
        <Field label="Notes (optional)" htmlFor="rx-notes" className="sm:col-span-2">
          <Textarea id="rx-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
      <ErrorNote error={save.error} />
      {!allTicked && (
        <p className="text-sm text-muted-foreground">Tick each warning to say you have read it.</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {waitsForAdmin ? (
          <Button onClick={() => save.mutate('confirm')} disabled={!allTicked || save.isPending}>
            {busy ? 'Sending…' : 'Send for Admin confirmation'}
          </Button>
        ) : (
          <>
            <Button onClick={() => save.mutate('till')} disabled={!allTicked || save.isPending}>
              <ShoppingCart aria-hidden />
              {busy === 'till' ? 'Making the cart…' : 'Issue and send to the till'}
            </Button>
            <Button
              variant="outline"
              onClick={() => save.mutate('print')}
              disabled={!allTicked || save.isPending}
            >
              <Printer aria-hidden />
              {busy === 'print' ? 'Issuing…' : 'Issue and print'}
            </Button>
            <Button
              variant="outline"
              onClick={() => save.mutate('draft')}
              disabled={!allTicked || save.isPending}
            >
              <Save aria-hidden />
              {busy === 'draft' ? 'Saving…' : 'Save as a draft'}
            </Button>
          </>
        )}
        <Button variant="ghost" onClick={onBack}>
          Back to the options
        </Button>
      </div>
      {waitsForAdmin && (
        <p className="text-sm text-muted-foreground">
          Once the Admin confirms it, it can be issued, printed and sent to the till from the
          prescription.
        </p>
      )}
    </div>
  );
}

/** A step that cannot go on yet: what is missing, and a button to the step that puts it right. */
function StepNote({
  text,
  action,
  onAction,
}: {
  text: string;
  action: string;
  onAction: () => void;
}) {
  return (
    <div className="grid justify-items-start gap-3">
      <p className="text-sm text-muted-foreground">{text}</p>
      <Button variant="outline" onClick={onAction}>
        {action}
      </Button>
    </div>
  );
}

const chosenKey = (consultationId: string) => `gdas-rx-chosen-${consultationId}`;

/** The products chosen on the options step, kept for this consultation so the steps bar and a reload do not lose them. */
export function loadChosen(consultationId: string): Chosen[] {
  try {
    const raw = sessionStorage.getItem(chosenKey(consultationId));
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? (v as Chosen[]) : [];
  } catch {
    return [];
  }
}
export function storeChosen(consultationId: string, chosen: Chosen[]) {
  try {
    if (chosen.length === 0) sessionStorage.removeItem(chosenKey(consultationId));
    else sessionStorage.setItem(chosenKey(consultationId), JSON.stringify(chosen));
  } catch {
    // Private browsing can refuse storage; the choice then lasts as long as the page.
  }
}
function clearChosen(consultationId: string) {
  storeChosen(consultationId, []);
}
