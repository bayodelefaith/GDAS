import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { navFor } from '@/app/navigation';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const row = (over: Record<string, unknown> = {}) => ({
  id: 'k1',
  name: 'Ngozi',
  kpiRole: 'STORE_ATTENDANT',
  own: false,
  status: 'FINAL',
  trial: false,
  total: 82.5,
  adjusted: false,
  rating: 'Good',
  colour: 'GREEN',
  complete: false,
  rated: false,
  canRate: true,
  appeal: null,
  quarter: { months: ['2026-10', '2026-11', '2026-12'], average: 80, counted: 2 },
  ...over,
});
const list = (items: object[], over: Record<string, unknown> = {}) => ({
  month: '2026-11',
  trial: false,
  canCalculate: false,
  items,
  ...over,
});
const card = (over: Record<string, unknown> = {}) => ({
  id: 'k1',
  month: '2026-11',
  name: 'Ngozi',
  kpiRole: 'STORE_ATTENDANT',
  own: false,
  status: 'FINAL',
  trial: false,
  computedAt: '2026-12-01T02:15:00Z',
  finalisedAt: '2026-12-01T02:15:00Z',
  total: 82.5,
  workedOutTotal: 82.5,
  adjusted: false,
  rating: 'Good',
  colour: 'GREEN',
  complete: false,
  parts: {
    COMPLIANCE: { score: 85, weight: 45 },
    PERFORMANCE: { score: 80, weight: 35 },
    SUPERVISOR: { score: null, weight: 20 },
  },
  partWeights: { COMPLIANCE: 45, PERFORMANCE: 35, SUPERVISOR: 20 },
  results: [
    {
      key: 'att.cashAccuracy',
      part: 'COMPLIANCE',
      label: 'Cash accuracy',
      howMeasured: 'Shifts closed within the allowed difference',
      value: 90,
      display: '9 of 10 shifts within ₦2,000',
      note: null,
      target: null,
      bands: [
        { limit: 95, score: 100 },
        { limit: 85, score: 70 },
        { limit: null, score: 30 },
      ],
      score: 70,
      weight: 1,
      evidence: [{ label: 'Shift 12 Nov', detail: '₦3,500 short', ok: false }],
    },
  ],
  supervisorPoints: ['punctuality', 'conduct', 'customerCare', 'teamwork'],
  supervisorRating: null,
  raters: ['Femi'],
  canRate: true,
  appeal: null,
  appealUntil: null,
  canAppeal: false,
  canCommentAppeal: false,
  canDecideAppeal: false,
  ...over,
});

describe('staff scorecards', () => {
  it('a supervisor sees their team with what is left to rate, and no Admin buttons', async () => {
    mockApi({
      'GET /auth/me': meOf('SALES_MANAGER'),
      'GET /kpi/scorecards': list([
        row(),
        row({
          id: 'k2',
          name: 'Tunde',
          rated: true,
          total: 58,
          rating: 'Needs improvement',
          colour: 'RED',
        }),
      ]),
      'GET /kpi/appeals': { items: [] },
    });
    renderAt('/scorecards?month=2026-11');
    const table = await screen.findByRole('table');
    expect(within(table).getByText('82.5 · Good')).toBeInTheDocument();
    expect(within(table).getByText('58 · Needs improvement')).toBeInTheDocument();
    expect(within(table).getByRole('link', { name: 'Rate' })).toHaveAttribute(
      'href',
      '/scorecards/k1#rate',
    );
    expect(screen.getByText('1 to rate')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Work out this month now' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Targets and rules' })).toBeNull();
  });

  it('a person sees their own card, waiting for the rating, and the trial note', async () => {
    mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT'),
      'GET /kpi/scorecards': list([row({ own: true, canRate: false })], { trial: true }),
      'GET /kpi/appeals': { items: [] },
    });
    renderAt('/scorecards?month=2026-11');
    expect(await screen.findByText(/Your scorecard for/)).toBeInTheDocument();
    expect(screen.getByText("Waiting for your supervisor's rating.")).toBeInTheDocument();
    expect(screen.getByText(/is a trial month/)).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('the Admin can work a month out', async () => {
    const calls = mockApi({
      'GET /auth/me': meOf('ADMIN'),
      'GET /kpi/scorecards': list([], { canCalculate: true }),
      'GET /kpi/appeals': { items: [] },
      'POST /kpi/scorecards/calculate': { count: 9, final: true },
    });
    renderAt('/scorecards?month=2026-11');
    await userEvent.click(await screen.findByRole('button', { name: 'Work out this month now' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ month: '2026-11' }),
    );
  });

  it('shows the records behind a KPI and saves a rating with a comment', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      'GET /auth/me': meOf('SALES_MANAGER'),
      'GET /kpi/scorecards/k1': card(),
      'PUT /kpi/scorecards/k1/rating': { total: 84 },
    });
    renderAt('/scorecards/k1');
    expect(await screen.findByText('Cash accuracy')).toBeInTheDocument();
    expect(screen.getByText('Scores 70')).toBeInTheDocument();
    expect(screen.getByText(/Waiting for the supervisor's rating \(Femi\)/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'The records behind it (1)' }));
    expect(screen.getByText('₦3,500 short')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Punctuality'), '4');
    await user.selectOptions(screen.getByLabelText('Conduct'), '5');
    await user.type(screen.getByLabelText('Comment'), 'Good month at the till.');
    await user.click(screen.getByRole('button', { name: 'Save the rating' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
        points: { punctuality: 4, conduct: 5, customerCare: null, teamwork: null },
        comment: 'Good month at the till.',
      }),
    );
  });

  it('the person can appeal their own final card', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT'),
      'GET /kpi/scorecards/k1': card({
        own: true,
        canRate: false,
        canAppeal: true,
        appealUntil: '2026-12-15T02:15:00Z',
      }),
      'POST /kpi/scorecards/k1/appeal': { status: 'OPEN' },
    });
    renderAt('/scorecards/k1');
    expect(await screen.findByText(/Femi rates this/)).toBeInTheDocument();
    await user.type(
      screen.getByLabelText('Why you are appealing'),
      'The short shift was a counting error.',
    );
    await user.click(screen.getByRole('button', { name: 'Appeal this score' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
        reason: 'The short shift was a counting error.',
      }),
    );
  });

  it('is its own dashboard, second in the menu for every role, also at /kpi', async () => {
    for (const role of [
      'ADMIN',
      'OPS_MANAGER',
      'SALES_MANAGER',
      'STORE_ATTENDANT',
      'FARM_MANAGER',
      'SUPPLY_OFFICER',
    ] as const)
      expect(
        navFor(role)
          .map((n) => n.label)
          .slice(0, 2),
        role,
      ).toEqual(['Dashboard', 'KPI dashboard']);
    mockApi({
      'GET /auth/me': meOf('SALES_MANAGER'),
      'GET /kpi/scorecards': list([
        row(),
        row({
          id: 'k2',
          name: 'Tunde',
          rated: true,
          total: 58,
          rating: 'Needs improvement',
          colour: 'RED',
        }),
        row({ id: 'k3', name: 'Ade', kpiRole: 'NO_APP', total: null, rating: null, colour: null }),
      ]),
      'GET /kpi/appeals': { items: [] },
    });
    renderAt('/kpi');
    expect(await screen.findByRole('heading', { name: 'KPI dashboard' })).toBeInTheDocument();
    const glance = await screen.findByRole('region', { name: 'This month at a glance' });
    expect(within(glance).getAllByText('70.3')).toHaveLength(2); // (82.5 + 58) / 2, overall and for the attendants
    expect(within(glance).getByText('2 of 3 people scored')).toBeInTheDocument();
    expect(within(glance).getByText('Green: 75 and over')).toBeInTheDocument();
    expect(within(glance).getByText('Red: below 60')).toBeInTheDocument();
    expect(within(glance).getByText('2 for you to rate')).toBeInTheDocument();
    expect(within(glance).getByText('Staff without the app')).toBeInTheDocument();
  });
});
