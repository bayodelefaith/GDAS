import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { consultation, page, prescription, rxLine } from '@/test/advisoryFixtures';
import { apiError, meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  sessionStorage.clear(); // the products picked for a consultation are kept there
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const attendant = {
  'GET /auth/me': meOf('STORE_ATTENDANT'),
  'GET /locations': {
    items: [{ id: 'loc-cat', code: 'LOC-CAT', name: 'Cathedral store', type: 'STORE' }],
  },
};

const option = (over: object = {}) => ({
  protocolId: 'pr1',
  productName: 'Spray A',
  productSku: 'AGR-000001',
  packName: '250 ml',
  isDemo: false,
  efficacyRating: 4,
  isFirstLine: true,
  stageSpecific: false,
  dose: {
    kind: 'CROP',
    assumed: { rounds: 3 },
    knapsacksPerApplication: 10,
    qtyPerApplicationBase: '300.000',
    totalQtyBase: '900.000',
    packsToBuy: 4,
    baseUom: 'ML',
  },
  stock: {
    status: 'FULL',
    onHand: '5000.000',
    baseUom: 'ML',
    otherLocations: [{ locationId: 'loc-oda', name: 'Oda store', qtyOnHand: '800.000' }],
  },
  substitutes: [{ productId: 'p9', name: 'Spray E', qtyOnHand: '300.000', baseUom: 'ML' }],
  packPrice: '3600.00',
  treatmentPrice: '14400.00',
  warnings: [],
  safety: { method: null, ppe: null, sourceRef: 'label' },
  rank: 1,
  ...over,
});

describe('the consultation stepper', () => {
  it('keeps who and what it is about beside every step, with symptoms, severity and spread', async () => {
    mockApi({
      ...attendant,
      'GET /advisory/consultations/c1': consultation({
        customerName: 'Olawale Adeyemi',
        customerPhone: '+2348031234567',
        advisorName: 'Bisi Adeyemi',
        cropName: 'Tomato',
        varietyText: 'Roma VF',
        stageName: 'Fruiting',
        farmSize: '0.5',
        farmSizeUom: 'HECTARE',
        plannedHarvestDate: '2026-12-18',
        previousTreatmentsText: 'Fungicide, 2 weeks ago',
        symptomIds: ['s1'],
        severity: 'MEDIUM',
        spreadPct: 30,
      }),
      'GET /advisory/symptoms': page([
        { id: 's1', description: 'Leaf mines', subject: 'CROP', isActive: true },
        { id: 's2', description: 'Not this one', subject: 'CROP', isActive: true },
      ]),
    });
    renderAt('/advisory/consultations/c1');
    const aside = within(
      await screen.findByRole('complementary', { name: 'Consultation summary' }),
    );
    expect(aside.getByText('Olawale Adeyemi')).toBeInTheDocument();
    expect(aside.getByText('Tomato (Roma VF)')).toBeInTheDocument();
    expect(aside.getByText('Fruiting')).toBeInTheDocument();
    expect(aside.getByText('from 18 Dec 2026')).toBeInTheDocument();
    expect(aside.getByText('Fungicide, 2 weeks ago')).toBeInTheDocument();
    const symptoms = within(await aside.findByRole('list', { name: 'Symptoms' }));
    expect(symptoms.getByText('Leaf mines')).toBeInTheDocument();
    expect(symptoms.queryByText('Not this one')).not.toBeInTheDocument();
    expect(aside.getByText('Medium')).toBeInTheDocument();
    expect(aside.getByText('~30% of plants')).toBeInTheDocument();
    expect(screen.getByText(/advisor Bisi Adeyemi · started/)).toBeInTheDocument();
  });

  it('finds likely problems, confirms one, shows ranked options, and saves the prescription with every warning ticked', async () => {
    let c = consultation();
    const calls = mockApi({
      ...attendant,
      'GET /advisory/consultations/c1': () => c,
      'GET /advisory/symptoms': page([
        { id: 's1', description: 'Holes in leaves', subject: 'CROP', isActive: true },
        { id: 's2', description: 'Frass in the whorl', subject: 'CROP', isActive: true },
      ]),
      'POST /advisory/consultations/c1/match-problems': () => {
        c = consultation({
          version: 2,
          symptomIds: ['s1'],
          suggestedProblems: [
            {
              problemId: 'pb1',
              name: 'Armyworm',
              percent: 80,
              matched: 1,
              kind: 'PEST',
              description: 'Eats leaves',
              isDemo: true,
            },
          ],
        });
        return { matches: c.suggestedProblems, symptomIds: ['s1'], version: 2 };
      },
      'GET /advisory/problems': page([
        { id: 'pb1', name: 'Armyworm', kind: 'PEST', isDemo: false },
      ]),
      'POST /advisory/consultations/c1/confirm-problem': () => {
        c = consultation({
          version: 3,
          confirmedProblemId: 'pb1',
          confirmedProblemName: 'Armyworm',
          suggestedProblems: c.suggestedProblems,
        });
        return c;
      },
      'POST /advisory/consultations/c1/options': {
        options: [
          option(),
          option({
            protocolId: 'pr2',
            productName: 'Spray B',
            rank: 2,
            isFirstLine: false,
            stock: { status: 'NONE', onHand: '0.000', baseUom: 'ML', otherLocations: [] },
            substitutes: [],
            warnings: [
              { code: 'OUT_OF_STOCK', severity: 'INFO', message: 'Not in stock at this place.' },
            ],
          }),
        ],
        skipped: [],
      },
      'POST /advisory/consultations/c1/prescription-preview': {
        followUpDate: '2026-11-30',
        requiresAdminConfirmation: false,
        lines: [
          {
            protocolId: 'pr1',
            productName: 'Spray A',
            packName: '250 ml',
            rounds: 3,
            packsToBuy: 4,
            dose: option().dose,
            warnings: [
              {
                code: 'PHI_CONFLICT',
                severity: 'WARNING',
                message: 'Spraying today means waiting until 7 Dec before harvest.',
                needsTick: true,
              },
            ],
            doseText: ['Mix 30 ml in each 15 litre knapsack.'],
          },
        ],
      },
      'POST /advisory/consultations/c1/prescription': { id: 'rx1' },
      'GET /advisory/prescriptions/rx1': prescription({ status: 'DRAFT', number: null }),
    });
    const user = userEvent.setup();
    renderAt('/advisory/consultations/c1?step=2');

    // symptoms
    await user.click(await screen.findByLabelText('Holes in leaves'));
    await user.click(screen.getByRole('button', { name: /Find likely problems \(1 ticked\)/ }));
    expect(calls.find((x) => x.path === '/advisory/consultations/c1/match-problems')?.body).toEqual(
      { symptomIds: ['s1'] },
    );

    // problem
    // Ranked as in templates/advisory.html: the match in large type, the demo badge, one Confirm per problem.
    const likely = await screen.findByRole('list', { name: 'Likely problems' });
    const top = within(likely).getAllByRole('listitem')[0]!;
    expect(within(top).getByText('80%')).toBeInTheDocument();
    expect(within(top).getByText('DEMO: not for use')).toBeInTheDocument();
    expect(within(top).getByText(/1 symptom matched · Eats leaves/)).toBeInTheDocument();
    expect(screen.getByText(/These are suggestions\. You decide/)).toBeInTheDocument();
    await user.click(within(top).getByRole('button', { name: 'Confirm Armyworm' }));

    // options
    const options = await screen.findByRole('list', { name: 'Options' });
    const first = within(options).getAllByRole('listitem')[0]!;
    expect(
      within(first).getByText(
        /10 knapsacks each time \(300 ml\), 3 applications\. Total 900 ml\. Buy 4 × 250 ml\./,
      ),
    ).toBeInTheDocument();
    expect(within(first).getByText('In stock')).toBeInTheDocument();
    expect(within(first).getByText(/Also at Oda store \(800 ml\)/)).toBeInTheDocument();
    expect(
      within(first).getByText(/In stock with the same ingredients: Spray E/),
    ).toBeInTheDocument();
    expect(within(first).getByText(/₦14,400\.00 for the treatment/)).toBeInTheDocument();
    const second = within(options).getAllByRole('listitem')[1]!;
    expect(within(second).getByText('Out of stock')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Review the prescription/ })).toBeDisabled();
    await user.click(within(first).getByLabelText('Prescribe Spray A'));
    await user.click(screen.getByRole('button', { name: 'Review the prescription (1 chosen)' }));

    // prescription: the warning must be ticked before it can be saved
    expect(await screen.findByText(/Spraying today means waiting until 7 Dec/)).toBeInTheDocument();
    const save = screen.getByRole('button', { name: /Save as a draft/ });
    expect(save).toBeDisabled();
    expect(screen.getByText('Tick each warning to say you have read it.')).toBeInTheDocument();
    expect(screen.getByLabelText('Follow-up date')).toHaveValue('2026-11-30');
    await user.click(screen.getByRole('checkbox', { name: /I have read this/ }));
    expect(save).toBeEnabled();
    await user.click(save);

    await screen.findByRole('heading', { name: /Prescription \(draft\)/ });
    const body = calls.find(
      (x) => x.method === 'POST' && x.path === '/advisory/consultations/c1/prescription',
    )?.body;
    expect(body).toEqual({
      lines: [{ protocolId: 'pr1' }],
      acknowledgements: [{ protocolId: 'pr1', code: 'PHI_CONFLICT' }],
      followUpDate: '2026-11-30',
    });
  });

  it('changes of rounds and packs go to the server, which works the dose out; the screen never does', async () => {
    const calls = mockApi({
      ...attendant,
      'GET /advisory/consultations/c1': consultation({
        confirmedProblemId: 'pb1',
        confirmedProblemName: 'Armyworm',
      }),
      'POST /advisory/consultations/c1/options': { options: [option()], skipped: [] },
      'POST /advisory/consultations/c1/prescription-preview': {
        followUpDate: '2026-11-30',
        requiresAdminConfirmation: false,
        lines: [],
      },
    });
    const user = userEvent.setup();
    renderAt('/advisory/consultations/c1?step=4');
    await user.click(await screen.findByLabelText('Prescribe Spray A'));
    await user.type(screen.getByLabelText('Applications'), '2');
    await user.type(screen.getByLabelText('Packs to buy'), '5');
    await user.type(screen.getByLabelText('Extra instructions'), 'Spray in the evening');
    await user.click(screen.getByRole('button', { name: /Review the prescription/ }));
    await waitFor(() =>
      expect(calls.some((x) => x.path.endsWith('/prescription-preview'))).toBe(true),
    );
    expect(calls.filter((x) => x.path.endsWith('/prescription-preview')).at(-1)?.body).toEqual({
      lines: [
        { protocolId: 'pr1', rounds: 2, packsToBuy: 5, instructions: 'Spray in the evening' },
      ],
    });
  });

  it('options that could not be worked out are listed with the reason, beside the ones that could', async () => {
    mockApi({
      ...attendant,
      'GET /advisory/consultations/c1': consultation({
        confirmedProblemId: 'pb1',
        confirmedProblemName: 'Armyworm',
      }),
      'POST /advisory/consultations/c1/options': {
        options: [option()],
        skipped: [
          {
            protocolId: 'pr9',
            productName: 'Pig drench',
            reason: 'Enter the average weight of the animals.',
          },
        ],
      },
    });
    renderAt('/advisory/consultations/c1?step=4');
    expect(await screen.findByText(/Pig drench/)).toBeInTheDocument();
    expect(screen.getByText(/Enter the average weight of the animals\./)).toBeInTheDocument();
  });

  it('with no protocol for the problem it says so and offers a way out', async () => {
    mockApi({
      ...attendant,
      'GET /advisory/consultations/c1': consultation({
        confirmedProblemId: 'pb1',
        confirmedProblemName: 'Armyworm',
      }),
      'POST /advisory/consultations/c1/options': { options: [], skipped: [] },
    });
    renderAt('/advisory/consultations/c1?step=4');
    expect(
      await screen.findByText(/no protocol for this problem on this crop yet/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Close without a prescription' }),
    ).toBeInTheDocument();
  });

  it('shows the repeat-problem hint, and the problem as suggestions only (the advisor decides)', async () => {
    mockApi({
      ...attendant,
      'GET /advisory/consultations/c1': consultation({
        repeatProblem: {
          message: 'Same problem treated on 12 Nov 2026 with Spray A.',
          prescriptionId: 'rx0',
        },
        suggestedProblems: [],
      }),
      'GET /advisory/problems': page([{ id: 'pb1', name: 'Armyworm', kind: 'PEST', isDemo: true }]),
    });
    renderAt('/advisory/consultations/c1?step=3');
    expect(
      await screen.findByText(/Same problem treated on 12 Nov 2026 with Spray A\./),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See that prescription' })).toHaveAttribute(
      'href',
      '/advisory/prescriptions/rx0',
    );
    expect(await screen.findByText('DEMO: not for use')).toBeInTheDocument(); // demonstration content is always marked
    expect(screen.getByText('Nothing suggested. Choose the problem below.')).toBeInTheDocument();
  });

  it('D44: an attendant prescribes a restricted product without waiting for the Admin', async () => {
    mockApi({
      ...attendant,
      'GET /advisory/consultations/c1': consultation({
        confirmedProblemId: 'pb1',
        confirmedProblemName: 'Armyworm',
      }),
      'POST /advisory/consultations/c1/options': {
        options: [
          option({
            warnings: [
              {
                code: 'RESTRICTED_PRODUCT',
                severity: 'CRITICAL',
                message: 'This is a restricted product.',
              },
            ],
          }),
        ],
        skipped: [],
      },
      'POST /advisory/consultations/c1/prescription-preview': {
        followUpDate: '2026-11-30',
        requiresAdminConfirmation: true,
        lines: [
          {
            protocolId: 'pr1',
            productName: 'Spray A',
            packName: '250 ml',
            rounds: 3,
            packsToBuy: 4,
            dose: option().dose,
            warnings: [
              {
                code: 'RESTRICTED_PRODUCT',
                severity: 'CRITICAL',
                message: 'This is a restricted product.',
                needsTick: false,
              },
            ],
            doseText: [],
          },
        ],
      },
    });
    const user = userEvent.setup();
    renderAt('/advisory/consultations/c1?step=4');
    await user.click(await screen.findByLabelText('Prescribe Spray A'));
    await user.click(screen.getByRole('button', { name: /Review the prescription/ }));
    expect(await screen.findByRole('button', { name: /Issue and send to the till/ })).toBeEnabled(); // CRITICAL needs no tick, and no Admin for store staff
    expect(screen.queryByRole('button', { name: 'Send for Admin confirmation' })).toBeNull();
    expect(screen.queryByText(/An Admin has to confirm/)).toBeNull();
  });

  it('a farm consultation has no prescription step, and a missing customer is explained', async () => {
    mockApi({
      ...attendant,
      'GET /advisory/consultations/c1': consultation({
        mode: 'FARM',
        customerId: null,
        customerName: null,
        confirmedProblemId: 'pb1',
      }),
    });
    renderAt('/advisory/consultations/c1?step=5');
    expect(await screen.findByText(/A farm consultation has no prescription/)).toBeInTheDocument();
  });

  it('closing without a prescription needs a reason', async () => {
    const calls = mockApi({
      ...attendant,
      'GET /advisory/consultations/c1': consultation(),
      'GET /advisory/symptoms': page([]),
      'POST /advisory/consultations/c1/close': consultation({
        status: 'CLOSED_NO_PRESCRIPTION',
        closeReason: 'Referred to a vet',
      }),
    });
    const user = userEvent.setup();
    renderAt('/advisory/consultations/c1?step=2');
    await user.click(await screen.findByRole('button', { name: 'Close without a prescription' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Close consultation' }));
    expect(calls.some((x) => x.path.endsWith('/close'))).toBe(false);
    await user.type(within(dialog).getByLabelText('Reason'), 'Referred to a vet');
    await user.click(within(dialog).getByRole('button', { name: 'Close consultation' }));
    await waitFor(() =>
      expect(calls.find((x) => x.path.endsWith('/close'))?.body).toEqual({
        reason: 'Referred to a vet',
      }),
    );
  });

  it('a finished consultation is read-only and links to its prescription', async () => {
    mockApi({
      ...attendant,
      'GET /advisory/consultations/c1': consultation({
        status: 'PRESCRIBED',
        confirmedProblemName: 'Armyworm',
      }),
      'GET /advisory/prescriptions': page([prescription({ lines: [rxLine()] })]),
    });
    renderAt('/advisory/consultations/c1');
    expect(
      await screen.findByText('A prescription was issued for this consultation.'),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('link', { name: 'Prescription RX-2026-000001' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Steps' })).not.toBeInTheDocument();
  });

  it('shows the server’s refusal when a warning was left unticked', async () => {
    mockApi({
      ...attendant,
      'GET /advisory/consultations/c1': consultation({
        confirmedProblemId: 'pb1',
        confirmedProblemName: 'Armyworm',
      }),
      'POST /advisory/consultations/c1/options': { options: [option()], skipped: [] },
      'POST /advisory/consultations/c1/prescription-preview': {
        followUpDate: '2026-11-30',
        requiresAdminConfirmation: false,
        lines: [
          {
            protocolId: 'pr1',
            productName: 'Spray A',
            packName: null,
            rounds: 3,
            packsToBuy: 4,
            dose: option().dose,
            warnings: [],
            doseText: ['Total 900 ml.'],
          },
        ],
      },
      'POST /advisory/consultations/c1/prescription': apiError(
        400,
        'VALIDATION_FAILED',
        'Tick each warning to say you have read it.',
      ),
    });
    const user = userEvent.setup();
    renderAt('/advisory/consultations/c1?step=4');
    await user.click(await screen.findByLabelText('Prescribe Spray A'));
    await user.click(screen.getByRole('button', { name: /Review the prescription/ }));
    await user.click(await screen.findByRole('button', { name: /Save as a draft/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Tick each warning to say you have read it.',
    );
  });
});

describe('finishing the prescription', () => {
  const preview = (restricted = false) => ({
    followUpDate: '2026-11-30',
    requiresAdminConfirmation: restricted,
    lines: [
      {
        protocolId: 'pr1',
        productName: 'Spray A',
        packName: '250 ml',
        rounds: 3,
        packsToBuy: 4,
        dose: option().dose,
        warnings: [],
        doseText: ['Total 900 ml.'],
      },
    ],
  });
  const routes = (restricted = false) => ({
    'GET /advisory/consultations/c1': consultation({
      confirmedProblemId: 'pb1',
      confirmedProblemName: 'Armyworm',
    }),
    'POST /advisory/consultations/c1/options': { options: [option()], skipped: [] },
    'POST /advisory/consultations/c1/prescription-preview': preview(restricted),
    'POST /advisory/consultations/c1/prescription': { id: 'rx1' },
    'POST /advisory/prescriptions/rx1/issue': prescription(),
    'POST /advisory/prescriptions/rx1/to-cart': { id: 's1' },
    'GET /advisory/prescriptions/rx1': prescription(),
  });

  it('with nothing chosen, the step says so and offers the way back instead of a dead end', async () => {
    const user = userEvent.setup();
    mockApi({ ...attendant, ...routes() });
    renderAt('/advisory/consultations/c1?step=5');
    await user.click(await screen.findByRole('button', { name: 'Choose the products' }));
    expect(await screen.findByLabelText('Prescribe Spray A')).toBeInTheDocument();
  });

  it('remembers the products picked when the steps bar is used to come back', async () => {
    const user = userEvent.setup();
    mockApi({ ...attendant, ...routes() });
    renderAt('/advisory/consultations/c1?step=4');
    await user.click(await screen.findByLabelText('Prescribe Spray A'));
    await user.click(screen.getByRole('button', { name: /Details$/ }));
    await user.click(screen.getByRole('button', { name: /Prescription$/ }));
    expect(await screen.findByRole('button', { name: /Issue and print/ })).toBeEnabled();
  });

  it('saves, issues and sends it to the till in one press', async () => {
    const user = userEvent.setup();
    const calls = mockApi({ ...attendant, ...routes() });
    renderAt('/advisory/consultations/c1?step=4');
    await user.click(await screen.findByLabelText('Prescribe Spray A'));
    await user.click(screen.getByRole('button', { name: /Review the prescription/ }));
    await user.click(await screen.findByRole('button', { name: /Issue and send to the till/ }));
    await waitFor(() =>
      expect(calls.some((c) => c.path === '/advisory/prescriptions/rx1/to-cart')).toBe(true),
    );
    expect(
      calls
        .filter((c) => c.method === 'POST' && /prescription$|issue$|to-cart$/.test(c.path))
        .map((c) => c.path),
    ).toEqual([
      '/advisory/consultations/c1/prescription',
      '/advisory/prescriptions/rx1/issue',
      '/advisory/prescriptions/rx1/to-cart',
    ]);
  });

  it('the Admin is not asked to send a restricted product to themselves', async () => {
    const user = userEvent.setup();
    mockApi({ ...attendant, 'GET /auth/me': meOf('ADMIN'), ...routes(true) });
    renderAt('/advisory/consultations/c1?step=4');
    await user.click(await screen.findByLabelText('Prescribe Spray A'));
    await user.click(screen.getByRole('button', { name: /Review the prescription/ }));
    expect(await screen.findByRole('button', { name: /Issue and print/ })).toBeEnabled();
    expect(
      screen.queryByRole('button', { name: 'Send for Admin confirmation' }),
    ).not.toBeInTheDocument();
  });
});
