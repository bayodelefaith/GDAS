import { useState } from 'react';
import { useParams } from 'react-router';
import { SUPERVISOR_POINT_LABELS } from '@gdas/shared';
import { ConfirmDialog, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Button } from '@/components/ui/button';
import { Badge, Field, Select, Textarea } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Banner } from '@/components/ui/leaf';
import { date, dateTime } from '@/lib/format';
import { useAction, useGet } from '@/lib/query';
import { Panel } from '../farms/shared';
import {
  APPEAL_WORDS,
  type Colour,
  monthWords,
  PART_WORDS,
  ROLE_WORDS,
  ScoreBadge,
} from './shared';

interface Evidence {
  label: string;
  detail?: string;
  ok?: boolean;
}
interface Result {
  key: string;
  part: 'COMPLIANCE' | 'PERFORMANCE' | 'SUPERVISOR';
  label: string;
  howMeasured: string;
  value: number | null;
  display: string;
  note: string | null;
  target: string | null;
  bands: { limit: number | null; score: number }[];
  score: number | null;
  weight: number;
  evidence: Evidence[];
}
interface Card {
  id: string;
  month: string;
  name: string;
  kpiRole: string;
  own: boolean;
  status: 'OPEN' | 'FINAL';
  trial: boolean;
  computedAt: string;
  finalisedAt: string | null;
  total: number | null;
  workedOutTotal: number | null;
  adjusted: boolean;
  rating: string | null;
  colour: Colour | null;
  complete: boolean;
  parts: Record<string, { score: number | null; weight: number }>;
  results: Result[];
  supervisorPoints: string[];
  supervisorRating: {
    points: Record<string, number | null>;
    quality: number | null;
    comment: string;
    rater: string | null;
    at: string;
  } | null;
  raters: string[];
  canRate: boolean;
  appeal: {
    status: string;
    reason: string;
    raisedAt: string;
    supervisorComment: string | null;
    supervisor: string | null;
    decisionReason: string | null;
    decidedBy: string | null;
    decidedAt: string | null;
    totalBefore: number | null;
    totalAfter: number | null;
  } | null;
  appealUntil: string | null;
  canAppeal: boolean;
  canCommentAppeal: boolean;
  canDecideAppeal: boolean;
}

const PARTS = ['COMPLIANCE', 'PERFORMANCE', 'SUPERVISOR'] as const;
const OUT_OF_5 = ['', '1', '2', '3', '4', '5'];

function bandsInWords(r: Result): string | null {
  if (!r.bands.length) return null;
  const lower =
    r.key.endsWith('voids') || /approvalSpeed|shrinkage|overdue|refused|payrollOnTime/.test(r.key);
  return r.bands
    .map((b) =>
      b.limit === null ? `${b.score} otherwise` : `${b.score} at ${lower ? '≤' : '≥'} ${b.limit}`,
    )
    .join(', ');
}

/** One person's scorecard: each KPI with the records behind it, the supervisor's rating, and any appeal. */
export function ScorecardDetailPage() {
  const { id } = useParams();
  const q = useGet<Card>(`/kpi/scorecards/${id}`);
  const c = q.data;
  return (
    <section>
      <PageHeader
        title={c ? `${c.name}, ${monthWords(c.month)}` : 'Scorecard'}
        back={{ to: c ? `/scorecards?month=${c.month}` : '/scorecards', label: 'Scorecards' }}
        badge={c ? <ScoreBadge total={c.total} rating={c.rating} colour={c.colour} /> : undefined}
        description={
          c
            ? `${ROLE_WORDS[c.kpiRole] ?? c.kpiRole}. ${c.status === 'OPEN' ? 'The month so far' : 'Final'}, worked out ${dateTime(c.computedAt)}.`
            : undefined
        }
      />
      {q.isPending && <Loading />}
      <ErrorNote error={q.error} onRetry={() => void q.refetch()} />
      {c && (
        <>
          {c.trial && (
            <Banner tone="yellow" className="mb-4">
              A trial month: this score does not count.
            </Banner>
          )}
          {c.adjusted && (
            <Banner tone="info" className="mb-4">
              Changed on appeal from {c.workedOutTotal} to {c.total}.
            </Banner>
          )}
          {!c.complete && (
            <Banner className="mb-4">
              Waiting for the supervisor's rating ({c.raters.join(' or ') || 'nobody yet'}). Until
              then the score is worked out from the other parts.
            </Banner>
          )}
          <div className="mb-6 grid gap-3 sm:grid-cols-3">
            {PARTS.map((p) => (
              <div key={p} className="kpi">
                <div className="kpi-label">
                  {PART_WORDS[p]} · {c.parts[p]?.weight}%
                </div>
                <div className="kpi-value">{c.parts[p]?.score ?? '—'}</div>
              </div>
            ))}
          </div>
          {(['COMPLIANCE', 'PERFORMANCE'] as const).map((part) => (
            <Panel key={part} title={`${PART_WORDS[part]} (${c.parts[part]?.weight}%)`}>
              <div className="grid gap-3">
                {c.results
                  .filter((r) => r.part === part)
                  .map((r) => (
                    <KpiRow key={r.key} r={r} />
                  ))}
              </div>
            </Panel>
          ))}
          <RatingPanel card={c} onSaved={() => void q.refetch()} />
          <AppealPanel card={c} onSaved={() => void q.refetch()} />
        </>
      )}
    </section>
  );
}

function KpiRow({ r }: { r: Result }) {
  const [open, setOpen] = useState(false);
  const tone =
    r.score === null ? 'neutral' : r.score >= 100 ? 'good' : r.score >= 70 ? 'warn' : 'bad';
  return (
    <article className="rounded-lg border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-medium">{r.label}</h3>
          <p className="text-[13px] text-ink-3">{r.howMeasured}</p>
        </div>
        <Badge tone={tone}>{r.score === null ? 'Left out this month' : `Scores ${r.score}`}</Badge>
      </div>
      <p className="mt-2 text-sm">{r.display}</p>
      {r.target && <p className="text-[13px] text-ink-3">Target: {r.target}</p>}
      {bandsInWords(r) && <p className="text-[13px] text-ink-3">Bands: {bandsInWords(r)}</p>}
      {r.note && <p className="text-[13px] text-ink-3">{r.note}</p>}
      {r.evidence.length > 0 && (
        <>
          <Button
            variant="ghost"
            className="mt-1 px-0 text-brand-text"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            {open ? 'Hide the records' : `The records behind it (${r.evidence.length})`}
          </Button>
          {open && (
            <ul className="mt-1 grid gap-1 text-[13px]">
              {r.evidence.map((e, i) => (
                <li key={i} className="flex flex-wrap justify-between gap-2 border-b py-1">
                  <span>
                    {e.ok === true && <span aria-hidden>✓ </span>}
                    {e.ok === false && <span aria-hidden>✗ </span>}
                    {e.label}
                    {e.ok === false && <span className="sr-only"> (counted against)</span>}
                  </span>
                  {e.detail && <span className="text-ink-3">{e.detail}</span>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </article>
  );
}

function RatingPanel({ card, onSaved }: { card: Card; onSaved: () => void }) {
  const r = card.supervisorRating;
  const [editing, setEditing] = useState(false);
  const [points, setPoints] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      card.supervisorPoints.map((p) => [p, r?.points[p] ? String(r.points[p]) : '']),
    ),
  );
  const [quality, setQuality] = useState(r?.quality ? String(r.quality) : '');
  const [comment, setComment] = useState(r?.comment ?? '');
  const save = useAction(
    () => ({
      path: `/kpi/scorecards/${card.id}/rating`,
      method: 'PUT',
      body: {
        points: Object.fromEntries(
          card.supervisorPoints.map((p) => [p, points[p] ? Number(points[p]) : null]),
        ),
        ...(card.kpiRole === 'NO_APP' ? { quality: quality ? Number(quality) : null } : {}),
        comment: comment.trim(),
      },
    }),
    {
      invalidate: ['/kpi'],
      onSuccess: () => {
        setEditing(false);
        onSaved();
      },
    },
  );
  const showForm = card.canRate && (editing || !r);
  return (
    <Panel
      title={`${PART_WORDS.SUPERVISOR} (${card.parts.SUPERVISOR?.weight}%)`}
      actions={
        card.canRate && r && !editing ? (
          <Button variant="outline" onClick={() => setEditing(true)}>
            Change the rating
          </Button>
        ) : undefined
      }
    >
      <div id="rate" />
      {r && !showForm && (
        <div className="grid gap-2 text-sm">
          <ul className="grid gap-1 sm:grid-cols-2">
            {card.supervisorPoints.map((p) => (
              <li key={p} className="flex justify-between border-b py-1">
                <span>{SUPERVISOR_POINT_LABELS[p as keyof typeof SUPERVISOR_POINT_LABELS]}</span>
                <span className="font-medium">
                  {r.points[p] ? `${r.points[p]} out of 5` : 'Not rated'}
                </span>
              </li>
            ))}
            {card.kpiRole === 'NO_APP' && (
              <li className="flex justify-between border-b py-1">
                <span>{SUPERVISOR_POINT_LABELS.quality}</span>
                <span className="font-medium">
                  {r.quality ? `${r.quality} out of 5` : 'Not rated'}
                </span>
              </li>
            )}
          </ul>
          <blockquote className="rounded-md bg-surface-2 p-3">{r.comment}</blockquote>
          <p className="text-[13px] text-ink-3">
            {r.rater}, {dateTime(r.at)}
          </p>
        </div>
      )}
      {!r && !card.canRate && (
        <p className="text-sm text-ink-3">Not rated yet. {card.raters.join(' or ')} rates this.</p>
      )}
      {showForm && (
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <p className="text-sm text-ink-3">
            Rate each point from 1 (poor) to 5 (excellent), or leave it blank if it does not apply.
            The person rated can read your comment.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {card.supervisorPoints.map((p) => (
              <Field
                key={p}
                label={SUPERVISOR_POINT_LABELS[p as keyof typeof SUPERVISOR_POINT_LABELS]}
                htmlFor={`pt-${p}`}
              >
                <Select
                  id={`pt-${p}`}
                  value={points[p] ?? ''}
                  onChange={(e) => setPoints({ ...points, [p]: e.target.value })}
                >
                  {OUT_OF_5.map((v) => (
                    <option key={v} value={v}>
                      {v ? `${v} out of 5` : 'Does not apply'}
                    </option>
                  ))}
                </Select>
              </Field>
            ))}
            {card.kpiRole === 'NO_APP' && (
              <Field
                label={SUPERVISOR_POINT_LABELS.quality}
                htmlFor="pt-quality"
                hint="Counts in performance"
              >
                <Select
                  id="pt-quality"
                  value={quality}
                  onChange={(e) => setQuality(e.target.value)}
                >
                  {OUT_OF_5.map((v) => (
                    <option key={v} value={v}>
                      {v ? `${v} out of 5` : 'Not rated'}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>
          <Field label="Comment" htmlFor="rate-comment" name="comment" hint="At least a sentence">
            <Textarea
              id="rate-comment"
              rows={3}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </Field>
          <ErrorNote error={save.error} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? 'Saving…' : 'Save the rating'}
            </Button>
            {r && (
              <Button type="button" variant="outline" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      )}
    </Panel>
  );
}

function AppealPanel({ card, onSaved }: { card: Card; onSaved: () => void }) {
  const a = card.appeal;
  const [reason, setReason] = useState('');
  const [comment, setComment] = useState('');
  const [decision, setDecision] = useState<'CONFIRM' | 'CHANGE'>('CONFIRM');
  const [total, setTotal] = useState('');
  const [why, setWhy] = useState('');
  const [asking, setAsking] = useState(false);
  const raise = useAction(
    () => ({ path: `/kpi/scorecards/${card.id}/appeal`, body: { reason: reason.trim() } }),
    {
      invalidate: ['/kpi'],
      onSuccess: onSaved,
      success: {
        title: 'Appeal sent',
        body: 'Your supervisor comments first, then the Admin decides.',
      },
    },
  );
  const addComment = useAction(
    () => ({
      path: `/kpi/scorecards/${card.id}/appeal/comment`,
      body: { comment: comment.trim() },
    }),
    { invalidate: ['/kpi'], onSuccess: onSaved },
  );
  const decide = useAction(
    () => ({
      path: `/kpi/scorecards/${card.id}/appeal/decision`,
      body: {
        decision,
        ...(decision === 'CHANGE' ? { total: Number(total) } : {}),
        reason: why.trim(),
      },
    }),
    {
      invalidate: ['/kpi'],
      onSuccess: () => {
        setAsking(false);
        onSaved();
      },
    },
  );
  if (!a && !card.canAppeal) {
    return card.own && card.status === 'FINAL' && card.appealUntil ? (
      <p className="text-[13px] text-ink-3">
        The time to appeal ended on {date(card.appealUntil)}.
      </p>
    ) : null;
  }
  return (
    <Panel title="Appeal">
      {a && (
        <div className="mb-3 grid gap-2 text-sm">
          <Badge tone={a.status === 'CHANGED' || a.status === 'CONFIRMED' ? 'good' : 'warn'}>
            {APPEAL_WORDS[a.status] ?? a.status}
          </Badge>
          <p>
            <span className="font-medium">Reason, {date(a.raisedAt)}:</span> {a.reason}
          </p>
          {a.supervisorComment && (
            <p>
              <span className="font-medium">{a.supervisor}'s comment:</span> {a.supervisorComment}
            </p>
          )}
          {a.decisionReason && (
            <p>
              <span className="font-medium">
                {a.decidedBy}'s decision{a.decidedAt ? `, ${date(a.decidedAt)}` : ''}:
              </span>{' '}
              {a.status === 'CHANGED'
                ? `score changed from ${a.totalBefore} to ${a.totalAfter}. `
                : 'score kept. '}
              {a.decisionReason}
            </p>
          )}
        </div>
      )}
      {card.canAppeal && (
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            raise.mutate();
          }}
        >
          <p className="text-sm text-ink-3">
            If something looks wrong, say what and why
            {card.appealUntil ? ` by ${date(card.appealUntil)}` : ''}. Your supervisor comments,
            then the Admin decides. The Admin's decision is final.
          </p>
          <Field label="Why you are appealing" htmlFor="appeal-reason" name="reason">
            <Textarea
              id="appeal-reason"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <ErrorNote error={raise.error} />
          <div>
            <Button type="submit" disabled={raise.isPending}>
              {raise.isPending ? 'Sending…' : 'Appeal this score'}
            </Button>
          </div>
        </form>
      )}
      {card.canCommentAppeal && (
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            addComment.mutate();
          }}
        >
          <Field label="Your comment for the Admin" htmlFor="appeal-comment" name="comment">
            <Textarea
              id="appeal-comment"
              rows={3}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
          </Field>
          <ErrorNote error={addComment.error} />
          <div>
            <Button type="submit" disabled={addComment.isPending}>
              Add your comment
            </Button>
          </div>
        </form>
      )}
      {card.canDecideAppeal && (
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setAsking(true);
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Decision" htmlFor="appeal-decision">
              <Select
                id="appeal-decision"
                value={decision}
                onChange={(e) => setDecision(e.target.value as 'CONFIRM' | 'CHANGE')}
              >
                <option value="CONFIRM">Keep the score ({card.total})</option>
                <option value="CHANGE">Change the score</option>
              </Select>
            </Field>
            {decision === 'CHANGE' && (
              <Field label="New score (0 to 100)" htmlFor="appeal-total" name="total">
                <Input
                  id="appeal-total"
                  inputMode="decimal"
                  value={total}
                  onChange={(e) => setTotal(e.target.value)}
                />
              </Field>
            )}
          </div>
          <Field
            label="Reason"
            htmlFor="appeal-why"
            name="reason"
            hint="The staff member reads this"
          >
            <Textarea
              id="appeal-why"
              rows={3}
              value={why}
              onChange={(e) => setWhy(e.target.value)}
            />
          </Field>
          <ErrorNote error={decide.error} />
          <div>
            <Button type="submit">Decide the appeal</Button>
          </div>
          <ConfirmDialog
            open={asking}
            title="Decide this appeal?"
            body={
              decision === 'CHANGE'
                ? `The score changes from ${card.total} to ${total || '?'}. The decision is final and stays on record.`
                : `The score stays at ${card.total}. The decision is final and stays on record.`
            }
            confirmLabel="Decide"
            busy={decide.isPending}
            onConfirm={() => decide.mutate()}
            onCancel={() => setAsking(false)}
          />
        </form>
      )}
    </Panel>
  );
}
