import { businessDate } from '@gdas/shared';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const farmer = { 'GET /auth/me': meOf('FARM_MANAGER', { locationIds: ['loc-akr'] }) };
const ops = { 'GET /auth/me': meOf('OPS_MANAGER'), 'GET /approvals/pending-count': { count: 0 } };
const page = (items: object[]) => ({ items, page: 1, pageSize: 25, total: items.length });

const cycle = (over: object = {}) => ({
  id: 'cy1',
  number: 'CC-2026-000001',
  status: 'GROWING',
  version: 3,
  farmId: 'f1',
  farmName: 'Akure farm',
  plotId: 'p1',
  plotCode: 'A-01',
  plotAreaM2: '10000',
  cropId: 'c1',
  cropName: 'Maize',
  varietyText: null,
  startDate: '2026-10-01',
  expectedHarvestDate: '2027-01-15',
  notes: null,
  counts: { nurseries: 0, transplantings: 0, treatments: 0, harvests: 1 },
  yield: {
    totalMarketable: '100.000',
    totalWaste: '8.000',
    perHectare: '100.000',
    wastePct: '7.4',
  },
  ...over,
});
const cycleRoutes = (over: Record<string, unknown> = {}) => ({
  'GET /crop-cycles/cy1': cycle(),
  'GET /treatments': page([]),
  'GET /harvests': page([]),
  'GET /crop-cycles/cy1/transplanting': { items: [] },
  ...over,
});

describe('crop cycle page', () => {
  it('a farm manager sees yield in kilograms and no money', async () => {
    const calls = mockApi({ ...farmer, ...cycleRoutes() });
    renderAt('/farms/cycles/cy1');
    expect(await screen.findByRole('heading', { name: /^Plot / })).toBeInTheDocument();
    expect(screen.getByText(/cycle CC-2026-000001/)).toBeInTheDocument();
    expect(screen.getByText('Harvest to date')).toBeInTheDocument();
    expect(screen.getByText('Farm costs and profit not shown for your role')).toBeInTheDocument();
    expect(screen.queryByText('Cost, income and profit')).not.toBeInTheDocument();
    expect(calls.some((c) => c.path.endsWith('/money'))).toBe(false);
  });

  it('an Operations Manager also sees the cost, income and profit', async () => {
    mockApi({
      ...ops,
      ...cycleRoutes({
        'GET /crop-cycles/cy1/money': {
          cost: { expenses: '4980.00', stockUse: '20.00', total: '5000.00' },
          income: { salesNet: '6500.00', transferredAtCost: '1400.00', total: '7900.00' },
          productionCostPerKg: { unitCost: '25', costPending: false },
          result: { profit: '2900.00', costPerHectare: '5000.00', profitPerHectare: '2900.00' },
        },
      }),
    });
    renderAt('/farms/cycles/cy1');
    expect(await screen.findByText('Cost, income and profit')).toBeInTheDocument();
    expect(screen.getAllByText('₦5,000.00').length).toBeGreaterThanOrEqual(1);
    expect(
      screen.queryByText('Farm costs and profit not shown for your role'),
    ).not.toBeInTheDocument();
    expect(screen.getAllByText('₦2,900.00').length).toBeGreaterThanOrEqual(1);
  });

  it('a treatment is checked first; the warnings must be ticked before it can be recorded', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...farmer,
      ...cycleRoutes(),
      'GET /products': page([
        {
          id: 'pr1',
          sku: 'S-1',
          name: 'Spray A',
          baseUom: 'L',
          tracksBatch: false,
          allowDecimalQty: true,
          isActive: true,
          type: 'INPUT',
          category: { id: 'c', name: 'Agrochemicals', kind: 'AGROCHEMICAL' },
        },
      ]),
      'POST /crop-cycles/cy1/treatments/check': {
        qtyUsedBase: '0.3',
        baseUom: 'L',
        requiresAdmin: false,
        stock: { status: 'OK', onHand: '100' },
        warnings: [
          {
            code: 'PHI_CONFLICT',
            severity: 'WARNING',
            message: 'Spraying today means waiting until 30 Nov.',
            needsTick: true,
          },
        ],
      },
      'POST /crop-cycles/cy1/treatments': { id: 't1' },
    });
    renderAt('/farms/cycles/cy1');
    await user.click(await screen.findByRole('button', { name: 'Add a treatment' }));
    await user.type(screen.getByLabelText('Find a product'), 'Spray');
    await user.click(await screen.findByRole('button', { name: /Spray A/ }));
    await user.type(screen.getByLabelText('Knapsacks'), '10');
    await user.type(screen.getByLabelText('Dose in each'), '30');
    await user.click(screen.getByRole('button', { name: 'Check it' }));
    expect(await screen.findByText(/waiting until 30 Nov/)).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Record treatment' });
    expect(save).toBeDisabled();
    await user.click(screen.getByRole('checkbox'));
    expect(save).toBeEnabled();
    await user.click(save);
    await waitFor(() => {
      const post = calls.find(
        (c) => c.method === 'POST' && c.path === '/crop-cycles/cy1/treatments',
      );
      expect(post?.body).toMatchObject({
        productId: 'pr1',
        knapsacks: '10',
        dosePerKnapsack: '30',
        acknowledgements: ['PHI_CONFLICT'],
      });
    });
  });

  it('the Operations Manager abandons a cycle directly, giving a reason', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...ops,
      ...cycleRoutes({ 'GET /crop-cycles/cy1/money': apiError(403, 'FORBIDDEN', 'No.') }),
      'POST /crop-cycles/cy1/status': cycle({ status: 'ABANDONED' }),
    });
    renderAt('/farms/cycles/cy1');
    await user.click(await screen.findByRole('button', { name: /Move to abandoned/i }));
    await user.type(screen.getByLabelText('Why'), 'Flooded');
    await user.click(screen.getByRole('button', { name: 'Move' }));
    await waitFor(() => {
      const post = calls.find((c) => c.path === '/crop-cycles/cy1/status');
      expect(post?.body).toMatchObject({ version: 3, status: 'ABANDONED', reason: 'Flooded' });
    });
  });
});

describe('harvest page', () => {
  const harvest = (over: object = {}) => ({
    id: 'h1',
    number: 'HRV-2026-000001',
    date: '2026-11-20',
    cropCycleId: 'cy1',
    cycleNumber: 'CC-2026-000001',
    cropName: 'Maize',
    farmName: 'Akure farm',
    plotCode: 'A-01',
    marketableQty: '100',
    wasteQty: '5',
    plantMortality: null,
    notes: null,
    allocated: '40.000',
    remaining: '60.000',
    allocations: [
      {
        id: 'a1',
        destination: 'SUPPLY',
        qty: '40',
        locationName: null,
        transferId: null,
        transferNumber: null,
        transferStatus: null,
        farmSaleId: null,
      },
    ],
    ...over,
  });
  const trace = {
    harvest: { number: 'HRV-2026-000001', date: '2026-11-20', marketableQty: '100' },
    farmName: 'Akure farm',
    plot: { code: 'A-01', areaM2: '10000' },
    cycle: { number: 'CC-2026-000001', crop: 'Maize', variety: null, startDate: '2026-10-01' },
    seedLots: [],
    treatments: [
      {
        number: 'TRT-1',
        date: '2026-11-17',
        kind: 'INSECTICIDE',
        product: 'Spray A',
        lotNo: null,
        qtyUsed: '2',
        uom: 'L',
        operator: 'Ade',
        daysBeforeHarvest: 3,
        waitingPeriodDays: 7,
        waitingPeriod: 'TOO_SOON',
      },
    ],
  };

  it('a farm manager sees no cost column; the trace says a spray was too close to harvest', async () => {
    mockApi({
      ...farmer,
      'GET /harvests/h1': harvest(),
      'GET /harvests/h1/traceability': trace,
      'GET /locations': {
        items: [{ id: 'loc-cat', code: 'LOC-CAT', name: 'Cathedral store', type: 'STORE' }],
      },
    });
    renderAt('/farms/harvests/h1');
    expect(await screen.findByRole('heading', { name: /HRV-2026-000001/ })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Cost per kg' })).not.toBeInTheDocument();
    expect(await screen.findByText(/Harvested too soon after spraying/)).toBeInTheDocument();
  });

  it('shares out what is left: waste needs only kilograms', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...farmer,
      'GET /harvests/h1': harvest(),
      'GET /harvests/h1/traceability': trace,
      'GET /locations': { items: [] },
      'POST /harvests/h1/allocations': harvest(),
    });
    renderAt('/farms/harvests/h1');
    await user.selectOptions(await screen.findByLabelText('Send to'), 'WASTE');
    await user.type(screen.getByLabelText('Kilograms'), '5');
    await user.click(screen.getByRole('button', { name: 'Share it out' }));
    await waitFor(() => {
      const post = calls.find((c) => c.method === 'POST' && c.path === '/harvests/h1/allocations');
      expect(post?.body).toEqual({ destination: 'WASTE', qty: '5', date: businessDate() }); // today unless changed
    });
  });

  it('the Operations Manager sees the cost per kilogram and can set it', async () => {
    mockApi({
      ...ops,
      'GET /harvests/h1': harvest({
        allocations: [
          {
            id: 'a1',
            destination: 'STORE',
            qty: '40',
            locationName: 'Cathedral store',
            transferId: 't1',
            transferNumber: 'TRF-1',
            transferStatus: 'DISPATCHED',
            farmSaleId: null,
            unitCost: '20',
            value: '800.00',
            costPending: false,
          },
        ],
      }),
      'GET /harvests/h1/traceability': trace,
      'GET /locations': { items: [] },
    });
    renderAt('/farms/harvests/h1');
    expect(await screen.findByRole('columnheader', { name: 'Cost per kg' })).toBeInTheDocument();
    expect(screen.getByText('₦800.00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set cost' })).toBeInTheDocument();
  });
});

describe('expense reports', () => {
  it('a farm manager has no amount field; the Operations Manager can enter one', async () => {
    mockApi({
      ...farm,
      'GET /expenses/categories': { items: [{ id: 'k1', name: 'Transport', unitTypes: ['FARM'] }] },
    });
    const { unmount } = renderAt('/finance/expenses/new');
    await screen.findByRole('heading', { name: 'Report an expense' });
    expect(screen.queryByLabelText(/Amount/)).not.toBeInTheDocument();
    unmount();
    mockApi({
      ...ops,
      'GET /expenses/categories': { items: [] },
      'GET /units': { items: [{ id: 'u1', name: 'Head office' }] },
    });
    renderAt('/finance/expenses/new');
    expect(await screen.findByLabelText(/Amount/)).toBeInTheDocument();
  });

  it('a waiting report is confirmed with its amount and the version the manager saw', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...ops,
      'GET /expenses/e1': {
        id: 'e1',
        number: 'EXP-2026-000001',
        date: '2026-11-20',
        status: 'SUBMITTED',
        description: 'Fuel',
        categoryName: 'Transport',
        unitName: 'Akure farm',
        version: 4,
        queryNote: null,
        receiptFileIds: [],
        submittedById: 'u9',
        amount: null,
        source: 'MANUAL',
      },
      'POST /expenses/e1/confirm': { id: 'e1' },
    });
    renderAt('/finance/expenses/e1');
    await user.type(await screen.findByLabelText('Amount (₦)'), '5000');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => {
      const post = calls.find((c) => c.path === '/expenses/e1/confirm');
      expect(post?.body).toEqual({ version: 4, amount: '5000' });
    });
  });

  it('the reporter of a queried report sees the question and can answer it', async () => {
    mockApi({
      ...farm,
      'GET /expenses/e1': {
        id: 'e1',
        number: 'EXP-2026-000001',
        date: '2026-11-20',
        status: 'QUERIED',
        description: 'Fuel',
        categoryName: 'Transport',
        unitName: 'Akure farm',
        version: 5,
        queryNote: 'Which vehicle?',
        receiptFileIds: [],
        submittedById: 'u1',
        source: 'MANUAL',
      },
    });
    renderAt('/finance/expenses/e1');
    expect(await screen.findByText('Which vehicle?')).toBeInTheDocument();
    expect(screen.queryByText(/Amount/)).not.toBeInTheDocument();
  });
});

const farm = farmer;

describe('requisitions', () => {
  const req = (over: object = {}) => ({
    id: 'r1',
    number: 'REQ-2026-000001',
    status: 'SUBMITTED',
    version: 2,
    requestingLocationName: 'Akure farm store',
    sourceLocationName: 'Cathedral store',
    neededBy: null,
    createdAt: '2026-11-20T08:00:00Z',
    notes: null,
    requestedById: 'u9',
    lines: [
      {
        id: 'l1',
        productId: 'p1',
        productName: 'Seeds',
        baseUom: 'KG',
        qtyRequested: '40',
        qtyApproved: null,
        qtyIssued: '0',
        note: null,
      },
    ],
    transfers: [],
    ...over,
  });

  it('the Operations Manager approves less than was asked', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...ops,
      'GET /requisitions/r1': req(),
      'POST /requisitions/r1/approve': req({ status: 'APPROVED' }),
    });
    renderAt('/inventory/requisitions/r1');
    await user.type(await screen.findByLabelText('Approve only of Seeds'), '30');
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => {
      const post = calls.find((c) => c.path === '/requisitions/r1/approve');
      expect(post?.body).toEqual({ lines: [{ lineId: 'l1', qtyApproved: '30' }] });
    });
  });

  it('the farm manager who asked cannot approve it', async () => {
    mockApi({ ...farm, 'GET /requisitions/r1': req() });
    renderAt('/inventory/requisitions/r1');
    await screen.findByRole('heading', { name: /REQ-2026-000001/ });
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });

  it('the store issues what was approved and sees where it goes', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT'),
      'GET /requisitions/r1': req({
        status: 'APPROVED',
        lines: [
          {
            id: 'l1',
            productId: 'p1',
            productName: 'Seeds',
            baseUom: 'KG',
            qtyRequested: '40',
            qtyApproved: '30',
            qtyIssued: '0',
            note: null,
          },
        ],
      }),
      'POST /requisitions/r1/issue': req({ status: 'ISSUED' }),
    });
    renderAt('/inventory/requisitions/r1');
    await user.type(await screen.findByLabelText('Send now of Seeds'), '30');
    await user.click(screen.getByRole('button', { name: 'Issue what is entered' }));
    await waitFor(() => {
      const post = calls.find((c) => c.path === '/requisitions/r1/issue');
      expect(post?.body).toEqual({ lines: [{ lineId: 'l1', qty: '30' }] });
    });
  });
});

describe('piggery issues', () => {
  it('an attendant sees what went out and no cost', async () => {
    mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT'),
      'GET /piggery-issues/i1': {
        id: 'i1',
        number: 'PIG-2026-000001',
        status: 'ISSUED',
        sourceLocationName: 'Cathedral store',
        issuedAt: '2026-11-20T08:00:00Z',
        createdAt: '2026-11-20T08:00:00Z',
        notes: null,
        lines: [
          {
            id: 'l1',
            productName: 'Pig drug',
            baseUom: 'BOTTLE',
            qty: '2',
            withdrawalNote: 'Withdrawal: meat 14 days',
          },
        ],
        expenses: [],
      },
    });
    renderAt('/inventory/piggery/i1');
    expect(await screen.findByText('Withdrawal: meat 14 days')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Cost' })).not.toBeInTheDocument();
  });
});

describe('errors', () => {
  it('a refused action shows the reason', async () => {
    const user = userEvent.setup();
    mockApi({
      ...farmer,
      'GET /farm-tasks': page([
        {
          id: 't1',
          title: 'Weed',
          type: 'WEED',
          dueDate: '2026-11-25',
          status: 'OPEN',
          overdue: false,
          farmName: 'Akure farm',
          assignedToName: null,
          sourceType: null,
          recurrence: null,
        },
      ]),
      'GET /farms': {
        items: [
          { id: 'f1', name: 'Akure farm', locationId: 'loc-akr', sizeHa: null, isActive: true },
        ],
      },
      'POST /farm-tasks/t1/complete': apiError(
        409,
        'INVALID_STATE',
        'This task is already dealt with.',
      ),
    });
    renderAt('/farms/tasks');
    await user.click(await screen.findByRole('button', { name: 'List' }));
    const row = within(await screen.findByRole('row', { name: /Weed/ }));
    await user.click(row.getByRole('button', { name: 'Done' }));
    expect(await screen.findByText('This task is already dealt with.')).toBeInTheDocument();
  });
});

describe('farm task board (templates/farm-tasks.html)', () => {
  it('shows the main cycle’s progress, this week’s harvest and the week, and exports the tasks', async () => {
    const today = businessDate();
    const shift = (n: number) => {
      const d = new Date(`${today}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + n);
      return d.toISOString().slice(0, 10);
    };
    mockApi({
      ...farmer,
      'GET /farm-tasks': page([]),
      'GET /farms': { items: [{ id: 'f1', name: 'Akure farm', locationId: 'loc-akr' }] },
      'GET /crop-cycles': page([
        {
          id: 'cy1',
          number: 'CC-2026-000001',
          status: 'GROWING',
          version: 1,
          farmId: 'f1',
          farmName: 'Akure farm',
          plotId: 'p1',
          plotCode: 'A3',
          cropId: 'c1',
          cropName: 'Tomato',
          varietyText: null,
          startDate: shift(-9),
          expectedHarvestDate: shift(90),
        },
      ]),
      'GET /harvests': page([
        {
          id: 'h1',
          number: 'HV-1',
          date: today,
          cycleNumber: 'CC-2026-000001',
          cropName: 'Tomato',
          farmName: 'Akure farm',
          plotCode: 'A3',
          marketableQty: '214.5',
          wasteQty: '0',
          allocated: '0',
          remaining: '214.5',
        },
      ]),
    });
    const created = vi.fn(() => 'blob:x');
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: created, revokeObjectURL: vi.fn() }),
    );
    const user = userEvent.setup();
    renderAt('/farms/tasks');
    const aside = within(
      await screen.findByRole('complementary', { name: 'This week on the farm' }),
    );
    expect(await aside.findByText('Day 10 of about 99')).toBeInTheDocument();
    expect(aside.getByText('Plot A3 · Tomato')).toBeInTheDocument();
    expect(await aside.findByText(/214.5 kg in all/)).toBeInTheDocument();
    expect(screen.getByText(/^Week \d+ · /)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Export' }));
    expect(created).toHaveBeenCalled();
  });
});

describe('adding a crop from the cycle form', () => {
  const farmRoutes = {
    'GET /farms': { items: [{ id: 'f1', name: 'Akure farm', locationId: 'loc-akr' }] },
    'GET /farms/:id/plots': page([]),
  };

  it('the Operations Manager adds a crop by name and it is chosen', async () => {
    const user = userEvent.setup();
    let crops: { id: string; name: string }[] = [];
    const calls = mockApi({
      ...ops,
      ...farmRoutes,
      'GET /farm-crops': () => ({ items: crops }),
      'POST /farm-crops': () => {
        crops = [{ id: 'c9', name: 'Okra' }];
        return crops[0];
      },
    });
    renderAt('/farms/cycles/new');
    const picker = await screen.findByLabelText('Crop');
    await waitFor(() => expect(within(picker).getByText('No crops yet')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Add a crop' }));
    await user.type(screen.getByLabelText('New crop name'), 'Okra{Enter}');
    await waitFor(() => expect(picker).toHaveValue('c9'));
    expect(calls.find((c) => c.path === '/farm-crops' && c.method === 'POST')?.body).toEqual({
      name: 'Okra',
    });
    expect(calls.some((c) => c.path === '/crop-cycles')).toBe(false);
  });

  it('a farm manager cannot add one, and is told who can', async () => {
    mockApi({ ...farmer, ...farmRoutes, 'GET /farm-crops': { items: [] } });
    renderAt('/farms/cycles/new');
    expect(
      await screen.findByText(/Ask the Admin or Operations Manager to add one\./),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a crop' })).not.toBeInTheDocument();
  });
});

describe('abandoning a crop cycle', () => {
  const pending = {
    id: 'ap1',
    reason: 'Flooded',
    requestedByName: 'Bisi',
    requestedAt: '2026-12-05T09:00:00.000Z',
  };

  it('a farm manager asks for approval instead of abandoning it', async () => {
    const user = userEvent.setup();
    let asked = false;
    const calls = mockApi({
      ...farmer,
      ...cycleRoutes({
        'GET /crop-cycles/cy1': () => cycle(asked ? { pendingAbandonment: pending } : {}),
        'POST /crop-cycles/:id/status': () => {
          asked = true;
          return cycle({ pendingAbandonment: pending });
        },
      }),
    });
    renderAt('/farms/cycles/cy1');
    await user.click(await screen.findByRole('button', { name: 'Ask to abandon' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ask to abandon this cycle?' });
    expect(within(dialog).getByText(/must approve this/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Why'), 'Flooded');
    await user.click(within(dialog).getByRole('button', { name: 'Ask for approval' }));
    expect(await screen.findByText('Sent for approval')).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/crop-cycles/cy1/status')?.body).toMatchObject({
      status: 'ABANDONED',
      reason: 'Flooded',
    });
    expect(
      await screen.findByText('Waiting for approval to abandon this cycle'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ask to abandon' })).not.toBeInTheDocument();
  });

  it('the Operations Manager sees the request with a link to decide it', async () => {
    mockApi({
      ...ops,
      ...cycleRoutes({
        'GET /crop-cycles/cy1': cycle({ pendingAbandonment: pending }),
        'GET /crop-cycles/cy1/money': {
          cost: { expenses: '0.00', stockUse: '0.00', total: '0.00' },
          income: { salesNet: '0.00', transferredAtCost: '0.00', total: '0.00' },
          productionCostPerKg: null,
          result: { profit: '0.00', costPerHectare: null, profitPerHectare: null },
        },
      }),
    });
    renderAt('/farms/cycles/cy1');
    expect(await screen.findByRole('link', { name: 'Approve or reject it' })).toHaveAttribute(
      'href',
      '/approvals?id=ap1',
    );
    expect(screen.getByRole('button', { name: 'Move to abandoned' })).toBeInTheDocument();
  });
});
