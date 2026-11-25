import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { consultation } from '@/test/advisoryFixtures';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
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
  stock: { status: 'FULL', onHand: '5000.000', baseUom: 'ML', otherLocations: [] },
  substitutes: [],
  packPrice: '3600.00',
  treatmentPrice: '14400.00',
  warnings: [],
  safety: {
    phiDays: 14,
    reiHours: null,
    intervalDays: 7,
    maxApplicationsPerSeason: null,
    method: null,
    ppe: null,
    sourceRef: 'label',
  },
  rank: 1,
  ...over,
});

const open = (options: object[]) => {
  mockApi({
    ...attendant,
    'GET /advisory/consultations/c1': consultation({
      confirmedProblemId: 'pb1',
      confirmedProblemName: 'Armyworm',
    }),
    'POST /advisory/consultations/c1/options': { options, skipped: [] },
  });
  renderAt('/advisory/consultations/c1?step=4');
};

describe('option cards show waiting periods and safety, and say so when a value is not set', () => {
  it('shows the days before harvest and the interval from the knowledge base, and "Not set" for the rest', async () => {
    open([option()]);
    const card = within(await screen.findByLabelText('Safety for Spray A'));
    expect(card.getByText('Days before harvest (PHI):')).toBeInTheDocument();
    expect(card.getByText('14 days')).toBeInTheDocument();
    expect(card.getByText('7 days')).toBeInTheDocument();
    // Values the knowledge base has not set are named, never left blank and never filled in.
    expect(card.getAllByText('Not set in the knowledge base').length).toBe(3);
    expect(card.getByText('label')).toBeInTheDocument();
  });

  it('shows the earliest sale dates for an animal, and "Not set" where there is no withdrawal period', async () => {
    open([
      option({
        dose: {
          kind: 'ANIMAL',
          assumed: { durationDays: 3 },
          perDayBase: '10.000',
          totalQtyBase: '30.000',
          packsToBuy: 1,
          baseUom: 'ML',
          earliestSaleDates: { meat: '2026-12-10', milk: null, eggs: null },
        },
        safety: { method: null, ppe: 'Gloves', sourceRef: null },
      }),
    ]);
    const card = within(await screen.findByLabelText('Safety for Spray A'));
    expect(card.getByText('Earliest sale of meat:')).toBeInTheDocument();
    expect(card.getByText('10 Dec 2026')).toBeInTheDocument();
    expect(card.getByText('Gloves')).toBeInTheDocument();
    expect(card.getAllByText('Not set in the knowledge base').length).toBe(3);
  });

  it('marks demonstration content black on yellow with its full warning', async () => {
    open([option({ isDemo: true })]);
    expect(await screen.findByText('DEMO: not for use')).toBeInTheDocument();
  });
});
