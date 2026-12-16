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
        title="Scorecards"
        description="Each month's score is worked out from the records you already keep. Compliance weighs 45%, performance 35% and your supervisor's rating 20%. Scores are for reviews, not pay."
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
