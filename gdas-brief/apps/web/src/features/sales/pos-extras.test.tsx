import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

// A fake camera reader: it "sees" one barcode as soon as it is started.
vi.mock('@zxing/browser', () => ({
  BrowserMultiFormatReader: class {
    static listVideoInputDevices() {
      return Promise.resolve([]);
    }
    decodeFromConstraints(
      _constraints: unknown,
      _video: unknown,
      cb: (r: { getText: () => string } | undefined) => void,
    ) {
      setTimeout(() => cb({ getText: () => '6001234567890' }), 0);
      return Promise.resolve({ stop: vi.fn() });
    }
  },
}));

afterEach(() => vi.unstubAllGlobals());

const shift = {
  id: 'sh1',
  locationId: 'loc-cat',
  status: 'OPEN',
  openingFloat: '5000.00',
  openedAt: '2026-11-22T08:00:00.000Z',
  expectedCashNow: '5000.00',
  totals: { cashSales: '0.00' },
};
const emptySale = {
  id: 's1',
  number: null,
  status: 'HELD',
  locationId: 'loc-cat',
  subtotal: '0.00',
  discountTotal: '0.00',
  total: '0.00',
  paidNow: '0.00',
  creditAmount: '0.00',
  changeGiven: '0.00',
  heldLabel: null,
  billDiscount: null,
  customer: null,
  lines: [],
  requirements: {
    needsDiscountApproval: false,
    needsRestrictedApproval: false,
    discountApproved: false,
    restrictedApproved: false,
  },
  approvals: [],
  priceChanges: [],
};
const tomatoes = {
  id: 'p-tom',
  sku: 'PRO-1',
  name: 'Tomatoes',
  baseUom: 'KG',
  allowDecimalQty: true,
  sellingPrice: '1200.00',
  matchedPackId: null,
  qtyOnHand: '80',
  packs: [],
};
const maize = {
  id: 'p-maize',
  sku: 'SEED-1',
  name: 'Maize seed 5kg',
  baseUom: 'BAG',
  allowDecimalQty: false,
  sellingPrice: '2500.00',
  matchedPackId: null,
  qtyOnHand: '40',
  packs: [],
};
const base = {
  'GET /auth/me': meOf('STORE_ATTENDANT'),
  'GET /locations': {
    items: [{ id: 'loc-cat', code: 'LOC-CAT', name: 'Cathedral store', type: 'STORE' }],
  },
  'GET /shifts/current': { items: [shift] },
  'GET /pos/favourites': { items: [] },
  'POST /sales': emptySale,
  'PUT /sales/:id/lines': emptySale,
};

describe('weigh produce on the till', () => {
  it('asks for the weight on a keypad, shows the exact total, and adds that weight', async () => {
    const calls = mockApi({ ...base, 'GET /products/lookup': { items: [tomatoes] } });
    renderAt('/sales');
    await userEvent.type(await screen.findByLabelText(/Search product/), 'tomato');
    await userEvent.click(await screen.findByRole('button', { name: /kg · ₦1,200.00/ }));

    const pad = within(await screen.findByRole('dialog', { name: 'Weigh the item' }));
    expect(pad.getByLabelText('Line total')).toHaveTextContent('—');
    for (const k of ['2', '.', '5', '1'])
      await userEvent.click(pad.getByRole('button', { name: k }));
    expect(pad.getByLabelText('Weight')).toHaveTextContent('2.51 kg');
    expect(pad.getByLabelText('Line total')).toHaveTextContent('₦3,012.00'); // 2.51 × 1,200, exact
    await userEvent.click(pad.getByRole('button', { name: 'Delete the last digit' }));
    expect(pad.getByLabelText('Line total')).toHaveTextContent('₦3,000.00');
    await userEvent.click(pad.getByRole('button', { name: 'Add to cart' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
        lines: [{ productId: 'p-tom', qty: '2.5' }],
      }),
    );
  });

  it('will not add zero, and stops at three decimals', async () => {
    mockApi({ ...base, 'GET /products/lookup': { items: [tomatoes] } });
    renderAt('/sales');
    await userEvent.type(await screen.findByLabelText(/Search product/), 'tomato');
    await userEvent.click(await screen.findByRole('button', { name: /kg · ₦1,200.00/ }));
    const pad = within(await screen.findByRole('dialog', { name: 'Weigh the item' }));
    expect(pad.getByRole('button', { name: 'Add to cart' })).toBeDisabled();
    await userEvent.click(pad.getByRole('button', { name: '0' }));
    expect(pad.getByRole('button', { name: 'Add to cart' })).toBeDisabled();
    for (const k of ['.', '1', '2', '3', '4'])
      await userEvent.click(pad.getByRole('button', { name: k }));
    expect(pad.getByLabelText('Weight')).toHaveTextContent('0.123 kg'); // the fourth decimal is ignored
  });

  it('a whole item (a bag) is added straight away, with no keypad', async () => {
    const calls = mockApi({ ...base, 'GET /products/lookup': { items: [maize] } });
    renderAt('/sales');
    await userEvent.type(await screen.findByLabelText(/Search product/), 'maize');
    await userEvent.click(await screen.findByRole('button', { name: /bag · ₦2,500.00/ }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
        lines: [{ productId: 'p-maize', qty: '1' }],
      }),
    );
    expect(screen.queryByRole('dialog', { name: 'Weigh the item' })).not.toBeInTheDocument();
  });
});

describe('quick picks on the till', () => {
  it('shows the Admin’s grid before anything is searched and adds with one tap', async () => {
    const calls = mockApi({ ...base, 'GET /pos/favourites': { items: [maize] } });
    renderAt('/sales');
    const grid = within(await screen.findByRole('region', { name: 'Quick picks' }));
    // A quick pick is a tile with a button for each way to sell it: the price is the button.
    expect(grid.getByText('Maize seed 5kg')).toBeInTheDocument();
    await userEvent.click(grid.getByRole('button', { name: /bag · ₦2,500.00/ }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
        lines: [{ productId: 'p-maize', qty: '1' }],
      }),
    );
  });

  it('hides the grid while searching, and a weighed item in the grid opens the keypad', async () => {
    mockApi({
      ...base,
      'GET /pos/favourites': { items: [tomatoes] },
      'GET /products/lookup': { items: [maize] },
    });
    renderAt('/sales');
    await userEvent.click(
      within(await screen.findByRole('region', { name: 'Quick picks' })).getByRole('button', {
        name: /kg · ₦1,200.00/,
      }),
    );
    expect(await screen.findByRole('dialog', { name: 'Weigh the item' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await userEvent.type(screen.getByLabelText(/Search product/), 'maize');
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Quick picks' })).not.toBeInTheDocument(),
    );
  });

  it('shows no grid at all when nothing has been set', async () => {
    mockApi(base);
    renderAt('/sales');
    await screen.findByLabelText(/Search product/);
    expect(screen.queryByRole('region', { name: 'Quick picks' })).not.toBeInTheDocument();
  });
});

describe('camera scan', () => {
  it('looks the scanned barcode up as a barcode', async () => {
    vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia: vi.fn() } });
    let barcode: string | null = null;
    mockApi({
      ...base,
      'GET /products/lookup': ({ url }: { url: URL }) => {
        barcode = url.searchParams.get('barcode');
        return { items: [maize] };
      },
    });
    renderAt('/sales');
    await userEvent.click(await screen.findByRole('button', { name: /Scan/ }));
    await waitFor(() => expect(barcode).toBe('6001234567890'));
    expect(screen.getByLabelText(/Search product/)).toHaveValue('6001234567890');
  });

  it('says so when the device has no camera to open', async () => {
    vi.stubGlobal('navigator', { ...navigator, mediaDevices: undefined });
    mockApi(base);
    renderAt('/sales');
    await userEvent.click(await screen.findByRole('button', { name: /Scan/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/cannot open the camera/);
  });
});
