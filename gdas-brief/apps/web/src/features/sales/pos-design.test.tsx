import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => vi.unstubAllGlobals());

const shift = {
  id: 'sh1',
  locationId: 'loc-cat',
  status: 'OPEN',
  openingFloat: '5000.00',
  openedAt: '2026-11-25T07:00:00.000Z',
  expectedCashNow: '5000.00',
  totals: { cashSales: '0.00' },
};
const line = {
  id: 'l1',
  lineNo: 1,
  productId: 'p1',
  productName: 'Maize seed 5kg',
  packId: null,
  packName: null,
  qty: '2.000',
  unitPrice: '2500.00',
  discountKind: null,
  discountValue: null,
  discountAmount: '0.00',
  lineTotal: '5000.00',
  needsManagerApproval: false,
  returnedQty: '0',
};
const sale = (over: Record<string, unknown> = {}) => ({
  id: 's1',
  number: null,
  status: 'HELD',
  locationId: 'loc-cat',
  subtotal: '5000.00',
  discountTotal: '0.00',
  total: '5000.00',
  paidNow: '0.00',
  creditAmount: '0.00',
  changeGiven: '0.00',
  heldLabel: null,
  billDiscount: null,
  customer: null,
  lines: [line],
  requirements: {
    needsDiscountApproval: false,
    needsRestrictedApproval: false,
    discountApproved: false,
    restrictedApproved: false,
  },
  approvals: [],
  priceChanges: [],
  ...over,
});
const product = (over: Record<string, unknown> = {}) => ({
  id: 'p1',
  sku: 'SEED-1',
  name: 'Maize seed 5kg',
  baseUom: 'BAG',
  allowDecimalQty: false,
  sellingPrice: '2500.00',
  matchedPackId: null,
  qtyOnHand: '40',
  stockLevel: null,
  otherStores: [],
  packs: [],
  ...over,
});
const base = {
  'GET /auth/me': meOf('STORE_ATTENDANT'),
  'GET /locations': {
    items: [{ id: 'loc-cat', code: 'LOC-CAT', name: 'Cathedral store', type: 'STORE' }],
  },
  'GET /shifts/current': { items: [shift] },
  'GET /pos/favourites': { items: [] },
  'POST /sales': sale(),
  'PUT /sales/:id/lines': sale(),
};

const search = async (term: string) =>
  userEvent.type(await screen.findByLabelText(/Search product/), term);

describe('product tiles on the till', () => {
  it('shows what is left, and the price as the button that adds it', async () => {
    mockApi({ ...base, 'GET /products/lookup': { items: [product()] } });
    renderAt('/sales');
    await search('maize');
    const item = await screen.findByRole('listitem');
    const tile = within(item);
    expect(tile.getByText('Maize seed 5kg')).toBeInTheDocument();
    expect(item).toHaveTextContent('40 in stock');
    expect(tile.getByRole('button', { name: /bag · ₦2,500.00/ })).toBeInTheDocument();
  });

  it('marks low stock with a symbol and a word, and the item can still be sold', async () => {
    mockApi({
      ...base,
      'GET /products/lookup': { items: [product({ qtyOnHand: '2', stockLevel: 'LOW' })] },
    });
    renderAt('/sales');
    await search('maize');
    expect(await screen.findByText(/Low · 2/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /bag · ₦2,500.00/ })).toBeEnabled();
  });

  it('shows "out soon" as low too: it is still on the shelf', async () => {
    mockApi({
      ...base,
      'GET /products/lookup': { items: [product({ qtyOnHand: '4', stockLevel: 'OUT_SOON' })] },
    });
    renderAt('/sales');
    await search('maize');
    expect(await screen.findByText(/Low · 4/)).toBeInTheDocument();
  });

  it('makes a dashed tile when there is none here: where else there is some, and a way to ask for a transfer, but nothing to sell', async () => {
    mockApi({
      ...base,
      'GET /products/lookup': {
        items: [
          product({
            name: 'Motorised mist blower',
            qtyOnHand: '0',
            stockLevel: 'OUT',
            otherStores: [{ locationName: 'Oda store', qtyOnHand: '3' }],
          }),
        ],
      },
    });
    renderAt('/sales');
    await search('blower');
    const tile = await screen.findByRole('listitem');
    expect(tile.className).toContain('border-dashed');
    expect(within(tile).getByText('Out here · 3 at Oda store')).toBeInTheDocument();
    expect(within(tile).getByRole('link', { name: 'Request transfer' })).toHaveAttribute(
      'href',
      '/inventory/transfers/new',
    );
    // nothing to sell from here, only where else to find it
    expect(within(tile).queryByRole('button', { name: /₦/ })).not.toBeInTheDocument();
    expect(within(tile).getByRole('button', { name: /Where else?/ })).toBeInTheDocument();
  });

  it('"Request transfer" opens the transfer form with the product, from the store that has it into this one', async () => {
    mockApi({
      ...base,
      'GET /locations': {
        items: [
          { id: 'loc-cat', code: 'LOC-CAT', name: 'Cathedral store', type: 'STORE' },
          { id: 'loc-oda', code: 'LOC-ODA', name: 'Oda store', type: 'STORE' },
        ],
      },
      'GET /products/lookup': {
        items: [
          product({
            name: 'Motorised mist blower',
            qtyOnHand: '0',
            stockLevel: 'OUT',
            locationId: 'loc-cat',
            otherStores: [{ locationId: 'loc-oda', locationName: 'Oda store', qtyOnHand: '3' }],
          }),
        ],
      },
    });
    renderAt('/sales');
    await search('blower');
    const link = within(await screen.findByRole('listitem')).getByRole('link', {
      name: 'Request transfer',
    });
    expect(link.className).toContain('min-h-11');
    await userEvent.click(link);
    expect(await screen.findByText('Motorised mist blower')).toBeInTheDocument();
    expect(screen.getByLabelText(/^From/)).toHaveValue('loc-oda');
    expect(screen.getByLabelText(/^To/)).toHaveValue('loc-cat');
  });

  it('says when no other store has any either', async () => {
    mockApi({
      ...base,
      'GET /products/lookup': {
        items: [product({ qtyOnHand: '0', stockLevel: 'OUT', otherStores: [] })],
      },
    });
    renderAt('/sales');
    await search('maize');
    expect(await screen.findByText('Out here · none in the other stores')).toBeInTheDocument();
  });

  it('shows a product with no price as unpriced, not as something to sell', async () => {
    mockApi({
      ...base,
      'GET /products/lookup': { items: [product({ sellingPrice: null })] },
    });
    renderAt('/sales');
    await search('maize');
    expect(await screen.findByText('No price set')).toBeInTheDocument();
  });
});

describe('the basket and the till around it', () => {
  const withCart = (over: Record<string, unknown> = {}) => ({
    ...base,
    'GET /products/lookup': { items: [product()] },
    'POST /sales': sale(over),
    'PUT /sales/:id/lines': sale(over),
  });
  const fill = async () => {
    await search('maize');
    await userEvent.click(await screen.findByRole('button', { name: /bag · ₦2,500.00/ }));
    await screen.findByLabelText('Quantity of Maize seed 5kg');
  };

  it('says which advisory slip the cart came from, how many items it added, and for whom', async () => {
    mockApi(
      withCart({
        prescription: { id: 'rx1', number: 'ADV-0918' },
        itemsFromSlip: 2,
        customer: { id: 'c1', name: 'Mr Kehinde Ojo', phone: '0803', creditStatus: 'NONE' },
      }),
    );
    renderAt('/sales');
    await fill();
    const banner = within(await screen.findByLabelText('Advisory slip'));
    expect(banner.getByText('ADV-0918')).toBeInTheDocument();
    expect(banner.getByText(/added 2 items for Mr Kehinde Ojo/)).toBeInTheDocument();
    expect(banner.getByRole('link', { name: 'Open slip' })).toHaveAttribute(
      'href',
      '/advisory/prescriptions/rx1',
    );
  });

  it('has no banner for an ordinary cart', async () => {
    mockApi(withCart({ prescription: null, itemsFromSlip: 0 }));
    renderAt('/sales');
    await fill();
    expect(screen.queryByLabelText('Advisory slip')).not.toBeInTheDocument();
  });

  it('titles the cart "Current sale" with its item count and makes the quantity buttons 48px', async () => {
    mockApi(withCart());
    renderAt('/sales');
    await fill();
    expect(screen.getByRole('heading', { name: 'Current sale' })).toBeInTheDocument();
    expect(screen.getByText('1 item')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Less Maize seed 5kg' }).className).toContain(
      'size-12',
    );
    expect(screen.getByRole('button', { name: 'More Maize seed 5kg' }).className).toContain(
      'size-12',
    );
  });

  it('puts the one "do this next" action in green at 60px: Pay, then Complete sale', async () => {
    mockApi(withCart());
    renderAt('/sales');
    await fill();
    const pay = screen.getByRole('button', { name: /Pay ₦5,000.00/ });
    expect(pay.className).toContain('bg-brand');
    expect(pay.className).toContain('min-h-[3.75rem]');
    await userEvent.click(pay);
    const complete = await screen.findByRole('button', { name: 'Complete sale' });
    expect(complete.className).toContain('bg-brand');
    expect(complete.className).toContain('min-h-[3.75rem]');
  });

  it('tells a cashier that cost and margin are not sent to them, and does not tell a manager so', async () => {
    mockApi(withCart());
    const { unmount } = renderAt('/sales');
    await fill();
    expect(screen.getByText(/Cost and margin aren't sent to the cashier role/)).toBeInTheDocument();
    unmount();
    vi.unstubAllGlobals();
    mockApi({
      ...withCart(),
      'GET /auth/me': meOf('OPS_MANAGER'),
      'GET /approvals/pending-count': { count: 0 },
    });
    renderAt('/sales');
    await fill();
    expect(screen.queryByText(/aren't sent to the cashier role/)).not.toBeInTheDocument();
  });

  it('keeps the side navigation, with a Back button to the counter home', async () => {
    mockApi(withCart());
    renderAt('/sales');
    await search('maize');
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', '/counter');
    // templates/pos.html: the store is the page title, with the shift beside it.
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.getByText(/Shift open since/)).toBeInTheDocument();
  });
});
