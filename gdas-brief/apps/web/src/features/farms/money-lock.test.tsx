import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const farms = {
  'GET /farms': {
    items: [{ id: 'f1', name: 'Akure farm', locationId: 'loc-akr', sizeHa: null, isActive: true }],
  },
};
const sale = (over: object = {}) => ({
  id: 's1',
  number: 'FS-2026-000001',
  date: '2026-11-24',
  farmName: 'Akure farm',
  qtySold: '120',
  buyerName: 'Mama Ngozi',
  customerName: null,
  marketDestination: 'Akure market',
  agentName: null,
  status: 'RECORDED',
  fromHarvest: false,
  ...over,
});
const list = (items: object[]) => ({
  'GET /farm-sales': { items, page: 1, pageSize: 25, total: 1 },
});

describe('money columns follow what the API sent, and a lock note shows where it did not', () => {
  it('a farm manager gets no prices from the server, so the screen shows a lock note and no price columns', async () => {
    mockApi({
      'GET /auth/me': meOf('FARM_MANAGER', { locationIds: ['loc-akr'] }),
      ...farms,
      ...list([sale()]),
    });
    renderAt('/farms/sales');
    expect(
      await screen.findByText(
        /Prices, totals and what is left after costs aren't sent to your role/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Price per kg' })).not.toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Kilograms' })).toBeInTheDocument();
  });

  it('an Operations Manager gets prices (null until priced) and sees the columns, with no lock note', async () => {
    mockApi({
      'GET /auth/me': meOf('OPS_MANAGER'),
      'GET /approvals/pending-count': { count: 0 },
      ...farms,
      ...list([sale({ unitPrice: null, total: null, net: null, agentFee: null })]),
    });
    renderAt('/farms/sales');
    expect(await screen.findByRole('columnheader', { name: 'Price per kg' })).toBeInTheDocument();
    expect(screen.queryByText(/aren't sent to your role/)).not.toBeInTheDocument();
  });

  it('shows the price when the API sends it, whatever the role says', async () => {
    mockApi({
      'GET /auth/me': meOf('OPS_MANAGER'),
      'GET /approvals/pending-count': { count: 0 },
      ...farms,
      ...list([
        sale({ status: 'PRICED', unitPrice: '1200.00', total: '144000.00', net: '140000.00' }),
      ]),
    });
    renderAt('/farms/sales');
    expect(await screen.findByText('₦144,000.00')).toBeInTheDocument();
  });
});
