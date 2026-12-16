import { Link } from 'react-router';
import { kpiMonthOf, businessDate, previousKpiMonth } from '@gdas/shared';
import { Empty, ErrorNote, Loading, PageHeader } from '@/components/common/common';
import { Banner } from '@/components/ui/leaf';
import { Button } from '@/components/ui/button';
import { Badge, Table, Td, Th } from '@/components/ui/form';
import { useAuth } from '@/lib/auth';
import { useAction, useGet } from '@/lib/query';
import { useUrlState } from '@/lib/url-state';
import { Panel } from '../farms/shared';
import { MonthField } from '../finance/shared';
import { APPEAL_WORDS, type Colour, monthWords, ROLE_WORDS, ScoreBadge } from './shared';

interface Row {
  id: string;
  name: string;
  kpiRole: string;
  own: boolean;
  status: 'OPEN' | 'FINAL';
  trial: boolean;
  total: number | null;
  adjusted: boolean;
  rating: string | null;
  colour: Colour | null;
  complete: boolean;
  rated: boolean;
  canRate: boolean;
  appeal: string | null;
  quarter: { months: string[]; average: number | null; counted: number };
}
interface List {
  month: string;
  trial: boolean;
  canCalculate: boolean;
  items: Row[];
}
interface Appeals {
  items: { scorecardId: string; name: string; month: string; status: string; reason: string }[];
}

/**
 * Staff scorecards (D43): your own, and your team's if you rate anyone. The Admin sees everyone, works a month out and
 * sets the targets. Scores are confidential and are for reviews, not pay.
 */
export function ScorecardsPage() {
  const { me } = useAuth();
  const admin = me?.role === 'ADMIN';
  const thisMonth = kpiMonthOf(businessDate());
  const [month, setMonth] = useUrlState('month', previousKpiMonth(thisMonth));
  const list = useGet<List>('/kpi/scorecards', { month });
  const appeals = useGet<Appeals>('/kpi/appeals');
  const calculate = useAction(() => ({ path: '/kpi/scorecards/calculate', body: { month } }), {
    invalidate: ['/kpi'],
    success: (r: { count: number; final: boolean }) => ({
      title: `${r.count} scorecards worked out for ${monthWords(month)}`,
      body: r.final
        ? 'The month has ended, so they are final.'
        : 'The month so far. They change as records come in.',
    }),
  });
  const items = list.data?.items ?? [];
  const mine = items.filter((i) => i.own);
  const team = items.filter((i) => !i.own);
  const toRate = team.filter((i) => i.canRate && !i.rated).length;
  return (
    <section>
      <PageHeader
        title="KPI dashboard"
        description="Staff scorecards, separate from the business dashboard. Each month's score is worked out from the records you already keep. Compliance weighs 45%, performance 35% and your supervisor's rating 20%. Scores are for reviews, not pay."
        actions={
          <>
            <MonthField value={month} onChange={setMonth} />
            {admin && (
              <>
                <Button
                  variant="outline"
                  onClick={() => calculate.mutate()}
                  disabled={calculate.isPending}
                >
                  {calculate.isPending ? 'Working out…' : 'Work out this month now'}
                </Button>
                <Button asChild variant="outline">
                  <Link to="/scorecards/settings">Targets and rules</Link>
                </Button>
              </>
            )}
          </>
        }
      />
      <ErrorNote error={calculate.error} />
      {list.data?.trial && (
        <Banner tone="yellow" className="mb-4">
          {monthWords(month)} is a trial month. Scores are shown so targets and records can be put
          right; they do not count.
        </Banner>
      )}
      {(appeals.data?.items.length ?? 0) > 0 && (
        <Panel title="Appeals waiting">
          <ul className="grid gap-2 text-sm">
            {appeals.data!.items.map((a) => (
              <li
                key={a.scorecardId}
                className="flex flex-wrap items-center justify-between gap-2 border-b py-2"
              >
                <span>
                  <Link
                    className="font-medium text-brand-text underline-offset-4 hover:underline"
                    to={`/scorecards/${a.scorecardId}`}
                  >
                    {a.name}, {monthWords(a.month)}
                  </Link>
                  <span className="block text-ink-3">{a.reason}</span>
                </span>
                <Badge tone="warn">{APPEAL_WORDS[a.status] ?? a.status}</Badge>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {list.isPending && <Loading />}
      <ErrorNote error={list.error} onRetry={() => void list.refetch()} />
      {list.data && !items.length && (
        <Empty
          title={`No scorecards for ${monthWords(month)}`}
          hint={
            admin
              ? 'Scorecards are worked out every night from the first scored month. You can work this month out now.'
              : 'Scorecards are worked out every night once scoring has started.'
          }
        />
      )}
      {team.length > 0 && <TeamSummary rows={team} toRate={toRate} />}
      {mine.map((c) => (
        <Panel
          key={c.id}
          title={`Your scorecard for ${monthWords(month)}`}
          actions={
            <Button asChild>
              <Link to={`/scorecards/${c.id}`}>See how it was worked out</Link>
            </Button>
          }
        >
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <ScoreBadge total={c.total} rating={c.rating} colour={c.colour} />
            {!c.complete && (
              <span className="text-ink-3">Waiting for your supervisor's rating.</span>
            )}
            {c.status === 'OPEN' && <span className="text-ink-3">The month so far.</span>}
            {c.appeal && <Badge tone="info">{APPEAL_WORDS[c.appeal]}</Badge>}
            {c.quarter.average !== null && (
              <span className="text-ink-3">
                This quarter: {c.quarter.average} on average over {c.quarter.counted}{' '}
                {c.quarter.counted === 1 ? 'month' : 'months'}
              </span>
            )}
          </div>
        </Panel>
      ))}
      {team.length > 0 && (
        <Panel title={admin || me?.role === 'OPS_MANAGER' ? 'Staff' : 'Your team'}>
          {toRate > 0 && (
            <p className="mb-3 text-sm">
              <Badge tone="warn">{toRate} to rate</Badge> Each rating needs a written comment, which
              the person can read.
            </p>
          )}
          <Table>
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>Role</Th>
                <Th>Score</Th>
                <Th>Supervisor rating</Th>
                <Th>Quarter so far</Th>
                <Th>Appeal</Th>
              </tr>
            </thead>
            <tbody>
              {team.map((c) => (
                <tr key={c.id}>
                  <Td>
                    <Link
                      className="font-medium text-brand-text underline-offset-4 hover:underline"
                      to={`/scorecards/${c.id}`}
                    >
                      {c.name}
                    </Link>
                  </Td>
                  <Td>{ROLE_WORDS[c.kpiRole] ?? c.kpiRole}</Td>
                  <Td>
                    <ScoreBadge total={c.total} rating={c.rating} colour={c.colour} />
                    {c.adjusted && <span className="ml-1 text-xs text-ink-3">(after appeal)</span>}
                  </Td>
                  <Td>
                    {c.rated ? (
                      <Badge tone="good">Rated</Badge>
                    ) : c.canRate ? (
                      <Button asChild variant="outline">
                        <Link to={`/scorecards/${c.id}#rate`}>Rate</Link>
                      </Button>
                    ) : (
                      <Badge tone="neutral">Not rated yet</Badge>
                    )}
                  </Td>
                  <Td>{c.quarter.average ?? '—'}</Td>
                  <Td>{c.appeal ? APPEAL_WORDS[c.appeal] : '—'}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Panel>
      )}
    </section>
  );
}

// The badge draws its own symbol for each tone, so colour is never the only signal.
const COLOUR_WORDS: Record<Colour, { word: string; tone: 'good' | 'warn' | 'bad' }> = {
  GREEN: { word: 'Green: 75 and over', tone: 'good' },
  YELLOW: { word: 'Yellow: 60 to 74', tone: 'warn' },
  RED: { word: 'Red: below 60', tone: 'bad' },
};

const average = (xs: number[]) =>
  xs.length ? Math.round((xs.reduce((s, v) => s + v, 0) / xs.length) * 10) / 10 : null;

/** The month at a glance for the people this viewer sees: how many are scored, the average, the spread and what is waiting. */
function TeamSummary({ rows, toRate }: { rows: Row[]; toRate: number }) {
  const scored = rows.filter((r) => r.total !== null);
  const avg = average(scored.map((r) => r.total!));
  const count = (c: Colour) => scored.filter((r) => r.colour === c).length;
  const appeals = rows.filter((r) => r.appeal === 'OPEN' || r.appeal === 'COMMENTED').length;
  const roles = [...new Set(rows.map((r) => r.kpiRole))]
    .map((role) => {
      const mine = scored.filter((r) => r.kpiRole === role);
      return {
        role,
        people: rows.filter((r) => r.kpiRole === role).length,
        avg: average(mine.map((r) => r.total!)),
      };
    })
    .sort((a, b) => (ROLE_WORDS[a.role] ?? a.role).localeCompare(ROLE_WORDS[b.role] ?? b.role));
  return (
    <section
      aria-label="This month at a glance"
      className={roles.length > 1 ? 'grid gap-3' : 'mb-6 grid gap-3'}
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="kpi white">
          <div className="kpi-label">Average score</div>
          <div className="kpi-value">{avg ?? '—'}</div>
          <div className="text-[13px] text-ink-3">
            {scored.length} of {rows.length} {rows.length === 1 ? 'person' : 'people'} scored
          </div>
        </div>
        <div className="kpi white">
          <div className="kpi-label">How the scores spread</div>
          <ul className="mt-3 grid gap-1.5 text-sm">
            {(['GREEN', 'YELLOW', 'RED'] as const).map((c) => (
              <li key={c} className="flex items-center justify-between gap-2">
                <Badge tone={COLOUR_WORDS[c].tone}>{COLOUR_WORDS[c].word}</Badge>
                <span className="font-medium tabular-nums">{count(c)}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="kpi white">
          <div className="kpi-label">Waiting for a rating</div>
          <div className="kpi-value">{rows.filter((r) => !r.rated).length}</div>
          <div className="text-[13px] text-ink-3">
            {toRate > 0 ? `${toRate} for you to rate` : 'None for you to rate'}
          </div>
        </div>
        <div className="kpi white">
          <div className="kpi-label">Appeals open</div>
          <div className="kpi-value">{appeals}</div>
          <div className="text-[13px] text-ink-3">Decided by the Admin</div>
        </div>
      </div>
      {roles.length > 1 && (
        <Panel title="Average by role">
          <ul className="grid gap-x-10 gap-y-1 text-sm sm:grid-cols-2">
            {roles.map((r) => (
              <li key={r.role} className="flex items-center justify-between gap-2 border-b py-2">
                <span>
                  {ROLE_WORDS[r.role] ?? r.role}{' '}
                  <span className="text-ink-3">
                    ({r.people} {r.people === 1 ? 'person' : 'people'})
                  </span>
                </span>
                <span className="font-medium tabular-nums">{r.avg ?? 'Not scored yet'}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </section>
  );
}
