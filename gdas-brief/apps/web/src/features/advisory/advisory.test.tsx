import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { followUp, page, prescription, protocol, rxLine } from '@/test/advisoryFixtures';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const admin = { 'GET /auth/me': meOf('ADMIN'), 'GET /approvals/pending-count': { count: 0 } };
const ops = { 'GET /auth/me': meOf('OPS_MANAGER'), 'GET /approvals/pending-count': { count: 0 } };
const attendant = { 'GET /auth/me': meOf('STORE_ATTENDANT') };

const problem = {
  id: 'pb1',
  name: 'Armyworm',
  kind: 'PEST',
  subject: 'CROP',
  description: 'Eats leaves',
  isActive: true,
  isDemo: false,
  hosts: [{ id: 'h1', cropId: 'cr1', speciesId: null, name: 'Maize' }],
  symptoms: [{ symptomId: 's1', description: 'Holes in leaves', weight: 4 }],
  protocolCount: 2,
};
const crop = {
  id: 'cr1',
  name: 'Maize',
  botanicalName: null,
  isActive: true,
  stages: [{ id: 'st1', name: 'Vegetative', sortOrder: 0 }],
};
const editorRoutes = {
  'GET /advisory/protocols/pr1': protocol(),
  'GET /advisory/protocols/pr1/revisions': {
    items: [
      {
        id: 'rev1',
        version: 1,
        changedAt: '2026-11-20T08:00:00.000Z',
        changedById: 'u9',
        changeNote: 'Label changed',
      },
    ],
  },
  'GET /advisory/problems': page([problem]),
  'GET /advisory/crops': page([crop]),
};
const preview = {
  kind: 'CROP',
  assumed: { rounds: 3 },
  areaHa: '1',
  knapsacksPerApplication: 20,
  qtyPerApplicationBase: '600.000',
  totalQtyBase: '1800.000',
  packsToBuy: 8,
  baseUom: 'ML',
  packName: '250 ml',
  unitsPerPack: '250',
};

describe('protocols', () => {
  it('the editor shows the saved figures, works an example out as they change, and saves against the version', async () => {
    const calls = mockApi({
      ...admin,
      ...editorRoutes,
      'POST /advisory/protocols/dose-preview': preview,
      'PATCH /advisory/protocols/pr1': protocol({ version: 2 }),
    });
    const user = userEvent.setup();
    renderAt('/advisory/protocols/pr1');
    expect(await screen.findByRole('heading', { name: 'Armyworm: Spray A' })).toBeInTheDocument();
    expect(screen.getByLabelText('Amount in each knapsack')).toHaveValue('30');
    expect(screen.getByLabelText('Source of these figures')).toHaveValue('Made-up label');
    expect(screen.getByTestId('chosen-product')).toHaveTextContent('Spray A');
    expect(screen.getByTestId('outcome-summary')).toHaveTextContent(
      'Of 4 outcomes recorded, 50% got better (1 resolved, 1 improved, 1 no change, 1 worse)',
    );
    expect(await screen.findByText(/Label changed/)).toBeInTheDocument();

    // the example appears on its own, using the figures on the screen
    const example = await screen.findByRole('complementary', { name: 'Example calculation' });
    expect(await within(example).findByText('20')).toBeInTheDocument();
    expect(within(example).getByText('8 × 250 ml')).toBeInTheDocument();
    const first = calls.find((c) => c.path === '/advisory/protocols/dose-preview')!.body as {
      protocol: Record<string, unknown>;
      crop: Record<string, unknown>;
    };
    expect(first.protocol).toMatchObject({
      problemId: 'pb1',
      cropId: 'cr1',
      productId: 'p1',
      dosePerKnapsack: '30',
      dosePerKnapsackUom: 'ML',
      sourceRef: 'Made-up label',
    });
    expect(first.crop).toEqual({ size: '1', uom: 'HA' });

    // changing a figure asks again
    const dose = screen.getByLabelText('Amount in each knapsack');
    await user.clear(dose);
    await user.type(dose, '40');
    await waitFor(
      () => {
        const last = calls.filter((c) => c.path === '/advisory/protocols/dose-preview').at(-1)!
          .body as { protocol: { dosePerKnapsack: string } };
        expect(last.protocol.dosePerKnapsack).toBe('40');
      },
      { timeout: 3000 },
    );

    await user.type(screen.getByLabelText('What you changed (optional)'), 'Dose corrected');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    const patch = calls.find((c) => c.method === 'PATCH')!.body as Record<string, unknown>;
    expect(patch).toMatchObject({
      version: 1,
      dosePerKnapsack: '40',
      changeNote: 'Dose corrected',
      speciesId: null,
      dosePerKgBw: null,
      durationDays: null,
    });
  });

  it('will not save without a source, and says what is still missing', async () => {
    mockApi({
      ...admin,
      ...editorRoutes,
      'GET /advisory/protocols/pr1': protocol({ sourceRef: null }),
      'POST /advisory/protocols/dose-preview': preview,
    });
    const user = userEvent.setup();
    renderAt('/advisory/protocols/pr1');
    const save = await screen.findByRole('button', { name: 'Save changes' });
    expect(save).toBeDisabled();
    expect(
      screen.getByText(/Fill in the problem, the product, a dose and the source/),
    ).toBeInTheDocument();
    await user.type(screen.getByLabelText('Source of these figures'), 'Product label');
    expect(save).toBeEnabled();
  });

  it('an advisor reads the protocol in words, cannot edit it, and can say something looks wrong', async () => {
    const calls = mockApi({
      ...attendant,
      'GET /advisory/protocols/pr1': protocol({ outcomes: undefined }),
      'POST /advisory/flags': { id: 'f1' },
    });
    const user = userEvent.setup();
    renderAt('/advisory/protocols/pr1');
    expect(await screen.findByRole('heading', { name: 'Armyworm: Spray A' })).toBeInTheDocument();
    expect(screen.getByText('30 ml per knapsack of 15 litres')).toBeInTheDocument();
    expect(screen.getByText('Spray in the evening')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark as reviewed' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Review queue' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Something looks wrong/ }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('What looks wrong'), 'Dose looks high');
    await user.click(within(dialog).getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/advisory/flags')?.body).toEqual({
        protocolId: 'pr1',
        message: 'Dose looks high',
      }),
    );
  });

  it('an editor marks a protocol reviewed from its page', async () => {
    const calls = mockApi({
      ...ops,
      ...editorRoutes,
      'GET /advisory/protocols/pr1': protocol({
        reviewOverdue: true,
        nextReviewDue: '2026-01-01',
        openFlags: 2,
      }),
      'POST /advisory/protocols/dose-preview': preview,
      'POST /advisory/protocols/pr1/review': protocol(),
    });
    const user = userEvent.setup();
    renderAt('/advisory/protocols/pr1');
    expect(await screen.findByText('Review overdue')).toBeInTheDocument();
    expect(screen.getByText('2 open flags')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mark as reviewed' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Mark as reviewed' }));
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/advisory/protocols/pr1/review')).toBe(true),
    );
  });

  it('the list marks overdue ones, filters by them, and starts empty with a way to add', async () => {
    const calls = mockApi({
      ...admin,
      'GET /advisory/protocols': page([
        protocol({
          reviewOverdue: true,
          nextReviewDue: '2026-01-01',
          productIsRestricted: true,
          isDemo: true,
        }),
      ]),
    });
    const user = userEvent.setup();
    renderAt('/advisory/protocols');
    const row = within(await screen.findByRole('row', { name: /Armyworm/ }));
    expect(row.getByText('Overdue')).toBeInTheDocument();
    expect(row.getByText('Restricted')).toBeInTheDocument();
    expect(row.getByText('DEMO: not for use')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Past their review date'));
    await waitFor(() =>
      expect(calls.filter((c) => c.path === '/advisory/protocols').length).toBeGreaterThan(1),
    );
  });

  it('with nothing entered yet it says the knowledge base starts empty', async () => {
    mockApi({ ...admin, 'GET /advisory/protocols': page([]) });
    renderAt('/advisory/protocols');
    expect(await screen.findByText('No protocols found')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'New protocol' }).length).toBeGreaterThanOrEqual(1);
  });
});

describe('the rest of the knowledge base', () => {
  it('problems: editors can add one, advisors cannot', async () => {
    mockApi({ ...admin, 'GET /advisory/problems': page([problem]) });
    const { unmount } = renderAt('/advisory/problems');
    expect(await screen.findByRole('link', { name: 'Armyworm' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /New problem/ })).toBeInTheDocument();
    unmount();
    mockApi({ ...attendant, 'GET /advisory/problems': page([problem]) });
    renderAt('/advisory/problems');
    expect(await screen.findByRole('link', { name: 'Armyworm' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /New problem/ })).not.toBeInTheDocument();
  });

  it('a problem: symptoms are weighted 1 to 5 and saved as a whole list', async () => {
    const calls = mockApi({
      ...ops,
      'GET /advisory/problems/pb1': problem,
      'GET /advisory/symptoms': page([
        { id: 's1', description: 'Holes in leaves', subject: 'CROP', isActive: true },
        { id: 's2', description: 'Frass in the whorl', subject: 'CROP', isActive: true },
      ]),
      'GET /advisory/crops': page([crop]),
      'PUT /advisory/problems/pb1/symptoms': problem,
    });
    const user = userEvent.setup();
    renderAt('/advisory/problems/pb1');
    expect(await screen.findByRole('heading', { name: 'Armyworm' })).toBeInTheDocument();
    await user.selectOptions(await screen.findByLabelText('Add a symptom'), 's2');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    // The new row is drawn after the click: wait for its weight select rather than assume it is there.
    await waitFor(() => expect(document.getElementById('w-s2')).not.toBeNull());
    await user.selectOptions(document.getElementById('w-s2') as HTMLSelectElement, '5');
    await user.click(screen.getByRole('button', { name: 'Save symptoms' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
        symptoms: [
          { symptomId: 's1', weight: 4 },
          { symptomId: 's2', weight: 5 },
        ],
      }),
    );
  });

  it('crops and animals: an editor adds a stage; an advisor only reads', async () => {
    const routes = {
      'GET /advisory/crops': page([crop]),
      'GET /advisory/species': page([
        {
          id: 'sp1',
          name: 'Pig',
          isActive: true,
          classes: [
            {
              id: 'k1',
              name: 'Grower',
              minWeightKg: '15.000',
              maxWeightKg: '60.000',
              minAgeDays: null,
              maxAgeDays: null,
            },
          ],
        },
      ]),
    };
    const calls = mockApi({
      ...admin,
      ...routes,
      'POST /advisory/crops/cr1/stages': { id: 'st2' },
    });
    const user = userEvent.setup();
    const { unmount } = renderAt('/advisory/crops-animals');
    expect(await screen.findByText('Grower')).toBeInTheDocument();
    expect(screen.getByText(/15–60 kg/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('New stage for Maize'), 'Flowering');
    await user.click(screen.getAllByRole('button', { name: /Add/ })[1]!);
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/advisory/crops/cr1/stages')?.body).toEqual({
        name: 'Flowering',
      }),
    );
    unmount();
    mockApi({ ...attendant, ...routes });
    renderAt('/advisory/crops-animals');
    expect(await screen.findByText('Vegetative')).toBeInTheDocument();
    expect(screen.queryByLabelText('New crop')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove Vegetative' })).not.toBeInTheDocument();
  });

  it('ingredients: the group is entered with the scheme, and pairs never to mix are listed', async () => {
    const calls = mockApi({
      ...ops,
      'GET /advisory/ingredients': page([
        {
          id: 'i1',
          name: 'Lambda',
          moaScheme: 'IRAC',
          moaGroup: '3A',
          notes: null,
          productCount: 2,
        },
      ]),
      'GET /advisory/do-not-mix': {
        items: [
          { id: 'm1', ingredientAName: 'Lambda', ingredientBName: 'Copper', note: 'precipitates' },
        ],
      },
      'POST /advisory/ingredients': { id: 'i2' },
    });
    const user = userEvent.setup();
    renderAt('/advisory/ingredients');
    expect(await screen.findByText('3A')).toBeInTheDocument();
    expect(screen.getByText(/precipitates/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('New ingredient'), 'Mancozeb');
    await user.selectOptions(screen.getByLabelText('How it works (scheme)'), 'FRAC');
    await user.type(screen.getByLabelText('Group'), 'M3');
    await user.click(screen.getByRole('button', { name: /^Add$/ }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.method === 'POST' && c.path === '/advisory/ingredients')?.body,
      ).toEqual({ name: 'Mancozeb', moaScheme: 'FRAC', moaGroup: 'M3' }),
    );
  });

  it('the review queue: mark a protocol reviewed, and answer a flag with a note', async () => {
    const calls = mockApi({
      ...admin,
      'GET /advisory/review-queue': {
        overdueProtocols: [protocol({ reviewOverdue: true, nextReviewDue: '2026-01-01' })],
        openFlags: [
          {
            id: 'f1',
            message: 'Dose looks high',
            status: 'OPEN',
            protocolId: 'pr1',
            problemName: 'Armyworm',
            productName: 'Spray A',
            raisedByName: 'Ngozi',
            createdAt: '2026-11-20T08:00:00.000Z',
          },
        ],
        counts: { overdueProtocols: 1, openFlags: 1 },
      },
      'POST /advisory/protocols/pr1/review': protocol(),
      'POST /advisory/flags/f1/resolve': { id: 'f1' },
    });
    const user = userEvent.setup();
    renderAt('/advisory/review');
    expect(await screen.findByText(/Dose looks high/)).toBeInTheDocument();
    expect(screen.getByText(/raised by Ngozi/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mark as reviewed' }));
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/advisory/protocols/pr1/review')).toBe(true),
    );
    await user.click(screen.getByRole('button', { name: 'Nothing to change' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(calls.some((c) => c.path === '/advisory/flags/f1/resolve')).toBe(false); // a note is needed
    await user.type(within(dialog).getByLabelText('Note'), 'Matches the label');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/advisory/flags/f1/resolve')?.body).toEqual({
        status: 'DISMISSED',
        note: 'Matches the label',
      }),
    );
  });

  it('the import tab offers only the knowledge base templates, to the Operations Manager too', async () => {
    mockApi({
      ...ops,
      'GET /imports/types': {
        items: [
          { key: 'products', label: 'Products', columns: [] },
          {
            key: 'kb-crops',
            label: 'Knowledge base: crops and growth stages',
            columns: [{ name: 'name', required: true, note: 'The crop.' }],
          },
          { key: 'kb-protocols', label: 'Knowledge base: protocols', columns: [] },
        ],
      },
      'GET /imports': page([]),
    });
    renderAt('/advisory/import');
    const select = await screen.findByLabelText('Import type');
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Knowledge base: crops and growth stages', 'Knowledge base: protocols']);
    expect(
      screen.getByText(/Every protocol needs its source and the date it was checked/),
    ).toBeInTheDocument();
  });

  it('after an import, the page opened a moment ago shows the new rows', async () => {
    let saved = false;
    const job = {
      id: 'j1',
      type: 'kb-crops',
      status: 'VALID',
      summary: { totalRows: 1, create: 1, update: 0, skip: 0, errorCount: 0 },
      errors: [],
      createdAt: '2027-01-02T10:00:00Z',
      committedAt: null,
    };
    mockApi({
      ...ops,
      'GET /advisory/crops': () =>
        page(saved ? [crop, { ...crop, id: 'cr2', name: 'Yam' }] : [crop]),
      'GET /advisory/species': page([]),
      'GET /imports/types': {
        items: [{ key: 'kb-crops', label: 'Knowledge base: crops', columns: [] }],
      },
      'GET /imports': page([]),
      'POST /files/presign': { key: 'k.upload', uploadUrl: '/api/v1/storage-put', headers: {} },
      'PUT /storage-put': {},
      'POST /files/confirm': { id: 'f1', key: 'k', originalName: 'c.xlsx', mimeType: 'x' },
      'POST /imports': job,
      'POST /imports/j1/commit': () => {
        saved = true;
        return { ...job, status: 'COMMITTED' };
      },
    });
    const user = userEvent.setup();
    renderAt('/advisory/crops-animals');
    expect(await screen.findByText('Maize')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Import' }));
    await user.upload(await screen.findByLabelText(/Choose your file/), new File(['x'], 'c.xlsx'));
    await user.click(screen.getByRole('button', { name: 'Check the file' }));
    await user.click(await screen.findByRole('button', { name: 'Save import' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save import' }),
    );
    expect(await screen.findByText(/Saved: 1 added/)).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Crops and animals' }));
    expect(await screen.findByText('Yam')).toBeInTheDocument();
  });

  it('the Sales Manager adds and edits by hand, and is not offered an import the server refuses', async () => {
    mockApi({
      'GET /auth/me': meOf('SALES_MANAGER'),
      'GET /approvals/pending-count': { count: 0 },
      'GET /advisory/crops': page([crop]),
      'GET /advisory/species': page([]),
    });
    renderAt('/advisory/crops-animals');
    expect(await screen.findByLabelText('New crop')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Review queue' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Import' })).not.toBeInTheDocument();
  });
});

describe('prescriptions', () => {
  const rxRoutes = (rx: object) => ({ 'GET /advisory/prescriptions/rx1': rx });

  it('an issued prescription: dose in words, what was bought against what was prescribed, and the ways to give it out', async () => {
    const calls = mockApi({
      ...attendant,
      ...rxRoutes(
        prescription({
          lines: [rxLine({ packsPurchased: '1.000', packsRemaining: '3' })],
          purchase: { status: 'PARTIAL', packsPrescribed: 4, packsPurchased: 1 },
          sales: [{ id: 's1', number: 'CAT-R-2026-000001', status: 'COMPLETED' }],
        }),
      ),
      'POST /advisory/prescriptions/rx1/to-cart': { id: 'sale1' },
      'POST /advisory/prescriptions/rx1/email': { queued: true, to: 'ada@example.com' },
    });
    const user = userEvent.setup();
    renderAt('/advisory/prescriptions/rx1');
    expect(
      await screen.findByRole('heading', { name: 'Prescription RX-2026-000001' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Mix 30 ml in each 15 litre knapsack.')).toBeInTheDocument();
    expect(screen.getByTestId('bought-rl1')).toHaveTextContent('Bought 1 of 4 · 3 still to buy');
    expect(screen.getByText('Part bought')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'CAT-R-2026-000001' })).toBeInTheDocument();
    expect(screen.getByText('Always read and follow the product label.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print or download' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Email it' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/On record: ada@example.com/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Sent to ada@example.com.')).toBeInTheDocument();
    expect(calls.find((c) => c.path.endsWith('/email'))?.body).toEqual({});

    await user.click(screen.getByRole('button', { name: 'Send to the till' }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/to-cart'))).toBe(true));
  });

  it('once everything is bought there is no add to cart', async () => {
    mockApi({
      ...attendant,
      ...rxRoutes(
        prescription({
          purchase: { status: 'ALL', packsPrescribed: 4, packsPurchased: 4 },
          lines: [rxLine({ packsPurchased: '4.000', packsRemaining: '0' })],
        }),
      ),
    });
    renderAt('/advisory/prescriptions/rx1');
    expect(await screen.findByText('All bought')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send to the till' })).not.toBeInTheDocument();
  });

  it('a draft is issued with one press; the Admin sees a restricted one waiting and confirms it, an advisor can only wait', async () => {
    const calls = mockApi({
      ...attendant,
      ...rxRoutes(prescription({ status: 'DRAFT', number: null, issuedAt: null, followUp: null })),
      'POST /advisory/prescriptions/rx1/issue': prescription(),
    });
    const user = userEvent.setup();
    const first = renderAt('/advisory/prescriptions/rx1');
    expect(
      await screen.findByRole('heading', { name: 'Prescription (draft)' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Issue the prescription' }));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/issue'))).toBe(true));
    first.unmount();

    const waiting = prescription({
      status: 'AWAITING_CONFIRMATION',
      number: null,
      issuedAt: null,
      requiresAdminConfirmation: true,
      followUp: null,
    });
    mockApi({ ...attendant, ...rxRoutes(waiting) });
    const second = renderAt('/advisory/prescriptions/rx1');
    expect(
      await screen.findByText(/needs the Admin's confirmation before this can be issued or sold/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Confirm the restricted product/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Issue the prescription' }),
    ).not.toBeInTheDocument();
    second.unmount();

    const adminCalls = mockApi({
      ...admin,
      ...rxRoutes(waiting),
      'POST /advisory/prescriptions/rx1/confirm-restricted': prescription({ status: 'DRAFT' }),
    });
    renderAt('/advisory/prescriptions/rx1');
    await user.click(await screen.findByRole('button', { name: 'Confirm the restricted product' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Note (optional)'), 'Checked');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    await waitFor(() =>
      expect(adminCalls.find((c) => c.path.endsWith('/confirm-restricted'))?.body).toEqual({
        note: 'Checked',
      }),
    );
  });

  it('cancelling needs a reason, and a cancelled prescription shows why', async () => {
    const calls = mockApi({
      ...attendant,
      ...rxRoutes(prescription()),
      'POST /advisory/prescriptions/rx1/cancel': prescription({ status: 'CANCELLED' }),
    });
    const user = userEvent.setup();
    const first = renderAt('/advisory/prescriptions/rx1');
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel prescription' }));
    expect(calls.some((c) => c.path.endsWith('/cancel'))).toBe(false);
    await user.type(within(dialog).getByLabelText('Reason'), 'Wrong crop');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel prescription' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path.endsWith('/cancel'))?.body).toEqual({ reason: 'Wrong crop' }),
    );
    first.unmount();
    mockApi({
      ...attendant,
      ...rxRoutes(prescription({ status: 'CANCELLED', cancelReason: 'Wrong crop' })),
    });
    renderAt('/advisory/prescriptions/rx1');
    expect(await screen.findByText('Cancelled: Wrong crop')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Email it' })).not.toBeInTheDocument();
  });
});

describe('follow-ups', () => {
  it('lists the ones due this week or late, with who to ring, and records an outcome', async () => {
    const calls = mockApi({
      ...attendant,
      'GET /advisory/follow-ups': page([
        followUp(),
        followUp({
          id: 'fu2',
          dueDate: '2026-11-30',
          overdue: false,
          daysOverdue: 0,
          customerName: 'Bola Farmer',
          customerPhone: null,
        }),
      ]),
      'POST /advisory/follow-ups/fu1/record': followUp({ status: 'DONE', outcome: 'IMPROVED' }),
    });
    const user = userEvent.setup();
    renderAt('/advisory/follow-ups');
    const late = within(await screen.findByRole('row', { name: /Ada Farmer/ }));
    expect(late.getByText('3 days late')).toBeInTheDocument();
    expect(late.getByText('+2348030000001')).toBeInTheDocument();
    expect(calls.find((c) => c.path === '/advisory/follow-ups')).toBeDefined();
    await user.click(late.getByRole('button', { name: 'Record outcome' }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('Outcome'), 'RESOLVED');
    await user.type(within(dialog).getByLabelText('What they said (optional)'), 'All gone');
    await user.click(within(dialog).getByRole('button', { name: 'Save outcome' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/advisory/follow-ups/fu1/record')?.body).toEqual({
        outcome: 'RESOLVED',
        notes: 'All gone',
      }),
    );
  });

  it('skipping needs a reason; the view can be changed to late ones only', async () => {
    const calls = mockApi({
      ...attendant,
      'GET /advisory/follow-ups': page([followUp()]),
      'POST /advisory/follow-ups/fu1/skip': followUp({ status: 'SKIPPED' }),
    });
    const user = userEvent.setup();
    renderAt('/advisory/follow-ups');
    await user.click(await screen.findByRole('button', { name: 'Skip' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Skip it' }));
    expect(calls.some((c) => c.path.endsWith('/skip'))).toBe(false);
    await user.type(within(dialog).getByLabelText('Reason'), 'Phone off');
    await user.click(within(dialog).getByRole('button', { name: 'Skip it' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path.endsWith('/skip'))?.body).toEqual({ reason: 'Phone off' }),
    );
    await user.selectOptions(screen.getByLabelText('Show'), 'overdue');
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/advisory/follow-ups' && c.method === 'GET')).toBe(true),
    );
  });

  it('finished ones show the outcome and no buttons; an empty list says nothing is waiting', async () => {
    mockApi({
      ...attendant,
      'GET /advisory/follow-ups': page([
        followUp({
          status: 'DONE',
          outcome: 'WORSE',
          overdue: false,
          daysOverdue: 0,
          notes: 'Spread to the next field',
        }),
      ]),
    });
    const first = renderAt('/advisory/follow-ups?due=DONE');
    expect(await screen.findByText('Worse')).toBeInTheDocument();
    expect(screen.getByText('Spread to the next field')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record outcome' })).not.toBeInTheDocument();
    first.unmount();
    mockApi({ ...attendant, 'GET /advisory/follow-ups': page([]) });
    renderAt('/advisory/follow-ups');
    expect(await screen.findByText('Nothing here')).toBeInTheDocument();
  });
});

describe('the advisory section', () => {
  it('shows each role only the tabs it can use', async () => {
    mockApi({
      ...attendant,
      'GET /advisory/follow-ups': page([]),
      'GET /advisory/consultations': page([]),
    });
    const first = renderAt('/advisory');
    const tabs = await screen.findByRole('navigation', { name: 'Advisory sections' });
    expect(within(tabs).getByRole('link', { name: 'Consultations' })).toBeInTheDocument();
    expect(within(tabs).getByRole('link', { name: 'Protocols' })).toBeInTheDocument();
    expect(within(tabs).queryByRole('link', { name: 'Review queue' })).not.toBeInTheDocument();
    expect(within(tabs).queryByRole('link', { name: 'Import' })).not.toBeInTheDocument();
    first.unmount();
    mockApi({
      ...ops,
      'GET /advisory/follow-ups': page([]),
      'GET /advisory/consultations': page([]),
      'GET /advisory/review-queue': {
        overdueProtocols: [],
        openFlags: [],
        counts: { overdueProtocols: 3, openFlags: 1 },
      },
    });
    renderAt('/advisory');
    const opsTabs = await screen.findByRole('navigation', { name: 'Advisory sections' });
    expect(within(opsTabs).getByRole('link', { name: 'Review queue' })).toBeInTheDocument();
    expect(within(opsTabs).getByRole('link', { name: 'Import' })).toBeInTheDocument();
    expect(await screen.findByText('protocols past their review date')).toBeInTheDocument();
  });

  it('the dashboard shows the advisory card: conversion and trends for managers, follow-ups and own prescriptions for advisors', async () => {
    mockApi({
      ...admin,
      'GET /dashboards/me': {
        role: 'ADMIN',
        title: 'Admin dashboard',
        placeholder: false,
        tiles: [],
        attention: [
          {
            key: 'followUpsOverdue',
            label: 'Customer follow-ups that are late',
            count: 2,
            link: '/advisory/follow-ups?due=overdue',
            severity: 'warning',
          },
        ],
        sections: {
          advisory: {
            consultations: 12,
            prescriptions: 9,
            conversionPct: '66.7',
            topProblems: [{ problem: 'Armyworm', host: 'Maize', consultations: 5, trend: 'Up' }],
            followUpsDueThisWeek: 4,
            followUpsOverdue: 2,
            protocolsOverdueReview: 1,
            openFlags: 1,
          },
        },
      },
    });
    const first = renderAt('/');
    expect(await screen.findByText('66.7%')).toBeInTheDocument();
    expect(screen.getByText(/4 follow-ups due this week/)).toBeInTheDocument();
    expect(screen.getByText(/2 already late/)).toBeInTheDocument();
    expect(
      within(screen.getByRole('list', { name: 'Most common problems' })).getByText(/rising/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /Customer follow-ups that are late/ }),
    ).toBeInTheDocument();
    first.unmount();
    mockApi({
      ...attendant,
      'GET /dashboards/me': {
        role: 'STORE_ATTENDANT',
        title: 'Store dashboard',
        placeholder: false,
        tiles: [],
        sections: {
          advisory: {
            followUpsDueThisWeek: 1,
            followUpsOverdue: 0,
            recentPrescriptions: [
              {
                id: 'rx1',
                number: 'RX-2026-000001',
                issuedOn: '2026-11-23',
                customerName: 'Ada Farmer',
              },
            ],
          },
        },
      },
    });
    renderAt('/');
    expect(await screen.findByText(/1 follow-up due this week/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'RX-2026-000001' })).toBeInTheDocument();
    expect(screen.queryByText('Led to a sale')).not.toBeInTheDocument();
  });
});
