import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiError, meOf, mockApi, renderAt } from '@/test/mockApi';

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
const line = (over: Record<string, unknown> = {}) => ({
  id: 'l1',
  lineNo: 1,
  productId: 'p1',
  productName: 'Maize seed 5kg',
  packId: null,
  packName: null,
  qty: '1.000',
  unitPrice: '2500.00',
  discountKind: null,
  discountValue: null,
  discountAmount: '0.00',
  lineTotal: '2500.00',
  needsManagerApproval: false,
  returnedQty: '0',
  ...over,
});
const sale = (over: Record<string, unknown> = {}) => ({
  id: 's1',
  number: null,
  status: 'HELD',
  locationId: 'loc-cat',
  subtotal: '2500.00',
  discountTotal: '0.00',
  total: '2500.00',
  paidNow: '0.00',
  creditAmount: '0.00',
  changeGiven: '0.00',
  heldLabel: null,
  billDiscount: null,
  customer: null,
  lines: [line()],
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
const product = {
  id: 'p1',
  sku: 'SEED-000001',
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
};

describe('point of sale', () => {
  it('asks for the opening float before anything can be sold', async () => {
    const calls = mockApi({
      ...base,
      'GET /shifts/current': { items: [] },
      'POST /shifts/open': shift,
    });
    renderAt('/sales');
    const input = await screen.findByLabelText('Opening cash float (₦)');
    expect(screen.getByRole('button', { name: 'Open shift' })).toBeDisabled();
    await userEvent.type(input, '5000');
    await userEvent.click(screen.getByRole('button', { name: 'Open shift' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/shifts/open')?.body).toEqual({
        locationId: 'loc-cat',
        openingFloat: '5000',
      }),
    );
  });

  it('adds a product to the cart and sends the whole line set', async () => {
    const calls = mockApi({
      ...base,
      'GET /shifts/current': { items: [shift] },
      'GET /products/lookup': { items: [product] },
      'POST /sales': sale({ lines: [] }),
      'PUT /sales/:id/lines': sale(),
    });
    renderAt('/sales');
    await userEvent.type(await screen.findByLabelText(/Search product/), 'maize');
    await userEvent.click(await screen.findByRole('button', { name: /bag · ₦2,500.00/ }));
    expect(await screen.findByLabelText('Quantity of Maize seed 5kg')).toHaveValue('1');
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
      lines: [{ productId: 'p1', qty: '1' }],
    });
    expect(screen.getByRole('button', { name: /Pay ₦2,500.00/ })).toBeEnabled();
  });

  it('blocks payment until a manager approves a discount that needs approval', async () => {
    mockApi({
      ...base,
      'GET /shifts/current': { items: [shift] },
      'GET /sales/held': {
        items: [{ id: 's1', heldLabel: 'Mr Ade', total: '2500.00', customer: null }],
      },
      'GET /sales/:id': sale({
        requirements: {
          needsDiscountApproval: true,
          needsRestrictedApproval: false,
          discountApproved: false,
          restrictedApproved: false,
        },
      }),
    });
    renderAt('/sales');
    await userEvent.click(await screen.findByRole('button', { name: 'Held carts' }));
    await userEvent.click(await screen.findByRole('button', { name: /Resume Mr Ade/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/manager’s approval/);
    expect(screen.getByRole('button', { name: /Pay/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Get manager approval' })).toBeInTheDocument();
  });

  it('takes cash, shows the change, completes with an idempotency key and offers the receipt', async () => {
    const calls = mockApi({
      ...base,
      'GET /shifts/current': { items: [shift] },
      'GET /sales/held': {
        items: [{ id: 's1', heldLabel: 'x', total: '2500.00', customer: null }],
      },
      'GET /sales/:id': sale(),
      'POST /sales/:id/complete': sale({
        status: 'COMPLETED',
        number: 'RC-000001',
        changeGiven: '500.00',
      }),
    });
    renderAt('/sales');
    await userEvent.click(await screen.findByRole('button', { name: 'Held carts' }));
    await userEvent.click(
      await within(await screen.findByRole('dialog', { name: 'Held carts' })).findByRole('button', {
        name: /^Resume x/,
      }),
    );
    await userEvent.click(await screen.findByRole('button', { name: /Pay ₦2,500.00/ }));
    const cash = await screen.findByLabelText('Cash');
    await userEvent.clear(cash);
    await userEvent.type(cash, '3000');
    expect(await screen.findByText('Change to give: ₦500.00')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    expect(await screen.findByRole('heading', { name: 'Sale complete' })).toBeInTheDocument();
    const done = calls.find((c) => c.path === '/sales/s1/complete')!;
    expect(done.headers['Idempotency-Key']).toBeTruthy();
    expect(done.body).toEqual({ payments: [{ method: 'CASH', amount: '2500.00' }] });
    expect(screen.getByRole('button', { name: 'Print receipt' })).toBeInTheDocument();
  });

  it('explains why credit is off when there is no approved customer', async () => {
    mockApi({
      ...base,
      'GET /shifts/current': { items: [shift] },
      'GET /sales/held': {
        items: [{ id: 's1', heldLabel: 'x', total: '2500.00', customer: null }],
      },
      'GET /sales/:id': sale({
        customer: {
          id: 'c1',
          name: 'Mrs Bello',
          phone: '+2348031234567',
          creditStatus: 'CASH_ONLY',
        },
      }),
    });
    renderAt('/sales');
    await userEvent.click(await screen.findByRole('button', { name: 'Held carts' }));
    await userEvent.click(
      await within(await screen.findByRole('dialog', { name: 'Held carts' })).findByRole('button', {
        name: /^Resume x/,
      }),
    );
    await userEvent.click(await screen.findByRole('button', { name: /Pay ₦2,500.00/ }));
    expect(await screen.findByLabelText('Credit')).toBeDisabled();
    expect(screen.getByText(/Mrs Bello is not approved for credit/)).toBeInTheDocument();
  });

  it('offers a manager exception when the server refuses credit over the limit', async () => {
    mockApi({
      ...base,
      'GET /shifts/current': { items: [shift] },
      'GET /sales/held': {
        items: [{ id: 's1', heldLabel: 'x', total: '2500.00', customer: null }],
      },
      'GET /sales/:id': sale({
        customer: { id: 'c1', name: 'Mrs Bello', phone: null, creditStatus: 'APPROVED' },
      }),
      'POST /sales/:id/complete': apiError(409, 'CREDIT_LIMIT_EXCEEDED', 'Over the limit.', {
        reason: 'OVER_LIMIT',
        amountOver: '1000.00',
      }),
    });
    renderAt('/sales');
    await userEvent.click(await screen.findByRole('button', { name: 'Held carts' }));
    await userEvent.click(
      await within(await screen.findByRole('dialog', { name: 'Held carts' })).findByRole('button', {
        name: /^Resume x/,
      }),
    );
    await userEvent.click(await screen.findByRole('button', { name: /Pay ₦2,500.00/ }));
    const credit = await screen.findByLabelText('Credit');
    const cash = screen.getByLabelText('Cash');
    await userEvent.clear(cash);
    await userEvent.type(credit, '2500');
    await userEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('Over the limit.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ask a manager to approve' })).toBeInTheDocument();
  });

  describe('closing a cart for good', () => {
    it('a held cart can be closed from the list, after confirming, with a reason for the record', async () => {
      let held = [
        { id: 's1', heldLabel: 'Mr Ade', total: '2500.00', customer: null, _count: { lines: 1 } },
      ];
      const calls = mockApi({
        ...base,
        'GET /shifts/current': { items: [shift] },
        'GET /sales/held': () => ({ items: held }),
        'POST /sales/:id/void': () => {
          held = [];
          return sale({ status: 'VOIDED' });
        },
      });
      renderAt('/sales');
      await userEvent.click(await screen.findByRole('button', { name: 'Held carts' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Close Mr Ade' }));
      const confirm = await screen.findByRole('dialog', { name: 'Close this cart for good?' });
      expect(confirm).toHaveTextContent('Mr Ade (1 item, ₦2,500.00) will be closed and emptied.');
      expect(confirm).toHaveTextContent('Nothing is sold and no stock moves.');
      // Nothing happens until it is confirmed.
      expect(calls.some((c) => c.path === '/sales/s1/void')).toBe(false);
      await userEvent.selectOptions(
        within(confirm).getByLabelText('Why is it being closed?'),
        'Started by mistake',
      );
      await userEvent.click(within(confirm).getByRole('button', { name: 'Close cart' }));
      await waitFor(() =>
        expect(calls.find((c) => c.path === '/sales/s1/void')?.body).toEqual({
          reason: 'Started by mistake',
        }),
      );
      expect(await screen.findByText('Cart closed')).toBeInTheDocument();
      expect(await screen.findByText('No carts are on hold.')).toBeInTheDocument();
    });

    it('the cart on screen can be closed too, and cancelling keeps it', async () => {
      const calls = mockApi({
        ...base,
        'GET /shifts/current': { items: [shift] },
        'GET /products/lookup': { items: [product] },
        'POST /sales': sale({ lines: [] }),
        'PUT /sales/:id/lines': sale(),
        'POST /sales/:id/void': sale({ status: 'VOIDED' }),
      });
      renderAt('/sales');
      await userEvent.type(await screen.findByLabelText(/Search product/), 'maize');
      await userEvent.click(await screen.findByRole('button', { name: /bag · ₦2,500.00/ }));
      await screen.findByLabelText('Quantity of Maize seed 5kg');
      await userEvent.click(screen.getByRole('button', { name: 'Close cart' }));
      let confirm = await screen.findByRole('dialog', { name: 'Close this cart for good?' });
      await userEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }));
      expect(screen.getByLabelText('Quantity of Maize seed 5kg')).toBeInTheDocument();
      expect(calls.some((c) => c.path === '/sales/s1/void')).toBe(false);

      await userEvent.click(screen.getByRole('button', { name: 'Close cart' }));
      confirm = await screen.findByRole('dialog', { name: 'Close this cart for good?' });
      await userEvent.click(within(confirm).getByRole('button', { name: 'Close cart' }));
      await waitFor(() =>
        expect(screen.queryByLabelText('Quantity of Maize seed 5kg')).not.toBeInTheDocument(),
      );
      expect(calls.find((c) => c.path === '/sales/s1/void')?.body).toEqual({
        reason: 'Customer changed their mind',
      });
    });
  });
});
