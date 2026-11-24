import { useState } from 'react';
import { TREATMENT_KINDS } from '@gdas/shared';
import { ConfirmDialog, ErrorNote } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Field, Select, Table, Td, Textarea, Th } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { date, label, qty } from '@/lib/format';
import { type Page, useAction, useGet } from '@/lib/query';
import { ProductPicker, type ProductRow } from '../inventory/shared';
import { Panel, StatusPill } from './shared';

interface TreatmentRow {
  id: string;
  number: string;
  status: string;
  kind: string;
  productName: string;
  baseUom: string;
  qtyUsedBase: string;
  appliedDate: string;
  plannedFor: string | null;
  operatorName: string | null;
  problemText: string | null;
  plotCodes: string[];
}
interface Checked {
  qtyUsedBase: string;
  baseUom: string;
  requiresAdmin: boolean;
  stock: { status: string; onHand: string };
  warnings: { code: string; severity: string; message: string; needsTick: boolean }[];
}

const UNITS = ['ML', 'L', 'G', 'KG'];
const today = () => new Date().toISOString().slice(0, 10);

/** Treatments on one crop cycle: what was done, what is planned, and a form that checks the warnings before it saves. */
export function TreatmentPanel({ cycleId, active }: { cycleId: string; active: boolean }) {
  const { me } = useAuth();
  const manager = me?.role === 'ADMIN' || me?.role === 'OPS_MANAGER';
  const list = useGet<Page<TreatmentRow>>('/treatments', { cropCycleId: cycleId, pageSize: 50 });
  const [open, setOpen] = useState(false);
  const [product, setProduct] = useState<ProductRow | null>(null);
  const [kind, setKind] = useState('INSECTICIDE');
  const [mode, setMode] = useState<'done' | 'planned'>('done');
  const [day, setDay] = useState(today());
  const [knapsacks, setKnapsacks] = useState('');
  const [dose, setDose] = useState('');
  const [uom, setUom] = useState('ML');
  const [direct, setDirect] = useState('');
  const [problem, setProblem] = useState('');
  const [checked, setChecked] = useState<Checked | null>(null);
  const [ticks, setTicks] = useState<string[]>([]);
  const [acting, setActing] = useState<{ id: string; what: 'complete' | 'cancel' | 'void' } | null>(
    null,
  );
  const [reason, setReason] = useState('');
  const [doneOn, setDoneOn] = useState(today());

  const body = () => ({
    kind,
    productId: product!.id,
    ...(mode === 'done' ? { appliedDate: day } : { plannedFor: day }),
    ...(knapsacks && dose ? { knapsacks, dosePerKnapsack: dose, dosePerKnapsackUom: uom } : {}),
    ...(!(knapsacks && dose) && direct ? { qtyUsedBase: direct } : {}),
    ...(problem.trim() ? { problemText: problem.trim() } : {}),
  });
  const reset = () => {
    setOpen(false);
    setProduct(null);
    setKnapsacks('');
    setDose('');
    setDirect('');
    setProblem('');
    setChecked(null);
    setTicks([]);
  };
  const check = useAction<Checked>(
    () => ({ path: `/crop-cycles/${cycleId}/treatments/check`, body: body() }),
    {
      onSuccess: (r) => {
        setChecked(r);
        setTicks([]);
      },
    },
  );
  const save = useAction(
    () => ({
      path: `/crop-cycles/${cycleId}/treatments`,
      body: { ...body(), acknowledgements: ticks },
    }),
    { invalidate: ['/treatments', '/crop-cycles', '/farm-'], onSuccess: reset },
  );
  const act = useAction(
    () => {
      const a = acting!;
      const path = `/treatments/${a.id}/${a.what}`;
      return a.what === 'complete'
        ? { path, body: { appliedDate: doneOn, acknowledgements: ticks } }
        : { path, body: { reason } };
    },
    {
      invalidate: ['/treatments', '/crop-cycles', '/farm-'],
      onSuccess: () => {
        setActing(null);
        setReason('');
        setTicks([]);
      },
    },
  );

  // A plan being marked done may raise warnings the person has not yet seen: the server names them, and they are ticked here.
  const missingTicks =
    act.error instanceof ApiError
      ? ((act.error.details as { missing?: { code: string; message: string }[] } | undefined)
          ?.missing ?? [])
      : [];
  const needTicks = checked?.warnings.filter((w) => w.needsTick) ?? [];
  const allTicked = needTicks.every((w) => ticks.includes(w.code));
  const restricted = checked?.requiresAdmin && mode === 'done' && me?.role !== 'ADMIN';
  const valid =
    !!product &&
    !!day &&
    ((knapsacks && dose) || (direct && Number(direct) > 0)) &&
    !(!!knapsacks !== !!dose);

  return (
    <Panel
      title="Treatments"
      actions={
        active && !open ? (
          <Button size="sm" onClick={() => setOpen(true)}>
            Add a treatment
          </Button>
        ) : undefined
      }
    >
      {list.data?.items.length === 0 && !open && (
        <p className="text-sm text-muted-foreground">No treatments recorded yet.</p>
      )}
      {list.data && list.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Treatment</Th>
              <Th>Date</Th>
              <Th>Product</Th>
              <Th>Used</Th>
              <Th>Status</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {list.data.items.map((t) => (
              <tr key={t.id}>
                <Td>
                  {t.number}
                  <div className="text-xs text-muted-foreground">
                    {label(t.kind)}
                    {t.problemText ? `, ${t.problemText}` : ''}
                  </div>
                </Td>
                <Td>
                  {date(t.status === 'PLANNED' ? (t.plannedFor ?? t.appliedDate) : t.appliedDate)}
                </Td>
                <Td>{t.productName}</Td>
                <Td>
                  {qty(t.qtyUsedBase)} {t.baseUom}
                </Td>
                <Td>
                  <StatusPill status={t.status} />
                </Td>
                <Td className="whitespace-nowrap text-right">
                  {t.status === 'PLANNED' && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setActing({ id: t.id, what: 'complete' })}
                      >
                        Mark done
                      </Button>{' '}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setActing({ id: t.id, what: 'cancel' })}
                      >
                        Cancel
                      </Button>
                    </>
                  )}
                  {t.status === 'DONE' && manager && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setActing({ id: t.id, what: 'void' })}
                    >
                      Void
                    </Button>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      {open && (
        <form
          className="mt-4 grid gap-4 border-t pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!checked) check.mutate();
            else save.mutate();
          }}
        >
          <h3 className="font-medium">New treatment</h3>
          {product ? (
            <p className="text-sm">
              <strong>{product.name}</strong> ({product.baseUom}){' '}
              <button
                type="button"
                className="underline"
                onClick={() => {
                  setProduct(null);
                  setChecked(null);
                }}
              >
                change
              </button>
            </p>
          ) : (
            <ProductPicker
              onPick={(p) => {
                setProduct(p);
                setChecked(null);
              }}
            />
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Kind" htmlFor="tr-kind">
              <Select
                id="tr-kind"
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value);
                  setChecked(null);
                }}
              >
                {TREATMENT_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {label(k)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Was it" htmlFor="tr-mode">
              <Select
                id="tr-mode"
                value={mode}
                onChange={(e) => {
                  setMode(e.target.value as 'done' | 'planned');
                  setChecked(null);
                }}
              >
                <option value="done">Done</option>
                <option value="planned">Planned for later</option>
              </Select>
            </Field>
            <Field label={mode === 'done' ? 'Day it was done' : 'Planned for'} htmlFor="tr-day">
              <Input
                id="tr-day"
                type="date"
                value={day}
                onChange={(e) => {
                  setDay(e.target.value);
                  setChecked(null);
                }}
              />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Knapsacks" htmlFor="tr-knap">
              <Input
                id="tr-knap"
                inputMode="decimal"
                value={knapsacks}
                onChange={(e) => {
                  setKnapsacks(e.target.value);
                  setChecked(null);
                }}
              />
            </Field>
            <Field label="Dose in each" htmlFor="tr-dose">
              <Input
                id="tr-dose"
                inputMode="decimal"
                value={dose}
                onChange={(e) => {
                  setDose(e.target.value);
                  setChecked(null);
                }}
              />
            </Field>
            <Field label="Unit" htmlFor="tr-uom">
              <Select
                id="tr-uom"
                value={uom}
                onChange={(e) => {
                  setUom(e.target.value);
                  setChecked(null);
                }}
              >
                {UNITS.map((u) => (
                  <option key={u}>{u}</option>
                ))}
              </Select>
            </Field>
            <Field label="Or the quantity used" htmlFor="tr-direct" hint="When there is no dose.">
              <Input
                id="tr-direct"
                inputMode="decimal"
                value={direct}
                onChange={(e) => {
                  setDirect(e.target.value);
                  setChecked(null);
                }}
              />
            </Field>
          </div>
          <Field label="Problem treated" htmlFor="tr-problem">
            <Textarea
              id="tr-problem"
              value={problem}
              onChange={(e) => setProblem(e.target.value)}
            />
          </Field>

          {checked && (
            <div className="rounded-md border bg-muted/40 p-3 text-sm" role="status">
              <p>
                This uses{' '}
                <strong>
                  {qty(checked.qtyUsedBase)} {checked.baseUom}
                </strong>
                . The farm has {qty(checked.stock.onHand)} {checked.baseUom} on hand.
              </p>
              {checked.warnings.length === 0 && <p className="mt-1">No warnings.</p>}
              <ul className="mt-2 grid gap-2">
                {checked.warnings.map((w) => (
                  <li key={w.code} className="flex items-start gap-2">
                    {w.needsTick ? (
                      <label className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          className="mt-1"
                          checked={ticks.includes(w.code)}
                          onChange={(e) =>
                            setTicks((t) =>
                              e.target.checked ? [...t, w.code] : t.filter((x) => x !== w.code),
                            )
                          }
                        />
                        <span>
                          <strong>Warning:</strong> {w.message} I have read this.
                        </span>
                      </label>
                    ) : (
                      <span>
                        <strong>{w.severity === 'CRITICAL' ? 'Needs an Admin:' : 'Note:'}</strong>{' '}
                        {w.message}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {restricted && (
                <p className="mt-2 font-medium">
                  A restricted product can only be recorded as done by an Admin. Plan it instead,
                  and an Admin marks it done.
                </p>
              )}
            </div>
          )}
          <ErrorNote error={check.error ?? save.error} />
          <div className="flex gap-2">
            {!checked ? (
              <Button type="submit" disabled={!valid || check.isPending}>
                {check.isPending ? 'Checking…' : 'Check it'}
              </Button>
            ) : (
              <Button type="submit" disabled={!allTicked || !!restricted || save.isPending}>
                {save.isPending
                  ? 'Saving…'
                  : mode === 'done'
                    ? 'Record treatment'
                    : 'Plan treatment'}
              </Button>
            )}
            <Button type="button" variant="ghost" onClick={reset}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      <ConfirmDialog
        open={acting !== null}
        title={
          acting?.what === 'complete'
            ? 'Mark this treatment done'
            : acting?.what === 'void'
              ? 'Void this treatment'
              : 'Cancel this plan'
        }
        body={
          acting?.what === 'complete'
            ? 'The product leaves the farm’s stock. If the warnings need a tick, tick them first.'
            : acting?.what === 'void'
              ? 'The stock it used goes back by a reversing movement.'
              : 'Nothing was used, so nothing is put back.'
        }
        confirmLabel={
          acting?.what === 'complete'
            ? 'Mark done'
            : acting?.what === 'void'
              ? 'Void it'
              : 'Cancel the plan'
        }
        destructive={acting?.what !== 'complete'}
        busy={act.isPending}
        onConfirm={() => act.mutate()}
        onCancel={() => setActing(null)}
      >
        {acting?.what === 'complete' ? (
          <Field label="Day it was done" htmlFor="done-on">
            <Input
              id="done-on"
              type="date"
              value={doneOn}
              onChange={(e) => setDoneOn(e.target.value)}
            />
          </Field>
        ) : (
          <Field label="Why" htmlFor="act-why">
            <Textarea id="act-why" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
        {missingTicks.length > 0 && (
          <ul className="grid gap-2 text-sm">
            {missingTicks.map((w) => (
              <li key={w.code}>
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={ticks.includes(w.code)}
                    onChange={(e) =>
                      setTicks((t) =>
                        e.target.checked ? [...t, w.code] : t.filter((x) => x !== w.code),
                      )
                    }
                  />
                  <span>
                    <strong>Warning:</strong> {w.message} I have read this.
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        <ErrorNote error={act.error} />
      </ConfirmDialog>
    </Panel>
  );
}
