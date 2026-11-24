import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => vi.unstubAllGlobals());

const locations = {
  'GET /locations': {
    items: [{ id: 'loc-cat', code: 'LOC-CAT', name: 'Cathedral store', type: 'STORE' }],
  },
};
const detail = {
  id: 's1',
  number: 'RC-000007',
  status: 'COMPLETED',
  locationId: 'loc-cat',
  subtotal: '5000.00',
  discountTotal: '0.00',
  total: '5000.00',
  paidNow: '5000.00',
  creditAmount: '0.00',
  changeGiven: '0.00',
  completedAt: '2026-11-22T09:30:00.000Z',
  customer: { id: 'c1', name: 'Mrs Bello', phone: null, creditStatus: 'CASH_ONLY' },
  lines: [
    {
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
    },
  ],
  payments: [{ id: 'pay1', method: 'CASH', amount: '5000.00', reference: null }],
  returns: [],
  requirements: {},
  approvals: [],
  priceChanges: [],
};

describe('sales history and detail', () => {
  it('lists sales with their status in words', async () => {
    mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT'),
      ...locations,
      'GET /sales': {
        items: [
          {
            id: 's1',
            number: 'RC-000007',
            status: 'COMPLETED',
            total: '5000.00',
            completedAt: '2026-11-22T09:30:00.000Z',
            customer: { id: 'c1', name: 'Mrs Bello' },
            locationId: 'loc-cat',
          },
          {
            id: 's2',
            number: 'RC-000008',
            status: 'VOIDED',
            total: '900.00',
            completedAt: '2026-11-22T10:00:00.000Z',
            customer: null,
            locationId: 'loc-cat',
          },
        ],
        page: 1,
        pageSize: 25,
        total: 2,
      },
    });
    renderAt('/sales/history');
    expect(await screen.findByRole('link', { name: 'RC-000007' })).toHaveAttribute(
      'href',
      '/sales/s1',
    );
    const table = within(screen.getByRole('table'));
    expect(table.getByText('Voided')).toBeInTheDocument();
    expect(table.getByText('Walk-in')).toBeInTheDocument();
    expect(table.getByText('₦5,000.00')).toBeInTheDocument();
  });

  it('offers a return on a completed sale, never a void', async () => {
    mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT'),
      ...locations,
      'GET /sales/s1': detail,
    });
    renderAt('/sales/s1');
    expect(await screen.findByRole('heading', { name: 'Receipt RC-000007' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Take a return' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Void|Discard/ })).not.toBeInTheDocument();
  });

  it('creates and submits a return, and says when a manager has to approve it', async () => {
    const calls = mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT'),
      ...locations,
      'GET /sales/s1': detail,
      'POST /sale-returns': { id: 'r1' },
      'POST /sale-returns/:id/submit': { status: 'PENDING_APPROVAL', number: null },
    });
    renderAt('/sales/s1');
    await userEvent.click(await screen.findByRole('button', { name: 'Take a return' }));
    await userEvent.type(await screen.findByLabelText(/Return of Maize seed 5kg/), '1');
    await userEvent.type(screen.getByLabelText('Reason for the return'), 'Wrong variety');
    await userEvent.click(screen.getByRole('button', { name: 'Submit return' }));
    expect(await screen.findByText(/waiting for a manager/)).toBeInTheDocument();
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/sale-returns')?.body).toEqual({
        saleId: 's1',
        reason: 'Wrong variety',
        refundMethod: 'CASH',
        lines: [{ saleLineId: 'l1', qty: '1', restock: true }],
      }),
    );
  });

  it('will not let a return exceed what was sold', async () => {
    mockApi({
      'GET /auth/me': meOf('STORE_ATTENDANT'),
      ...locations,
      'GET /sales/s1': detail,
    });
    renderAt('/sales/s1');
    await userEvent.click(await screen.findByRole('button', { name: 'Take a return' }));
    await userEvent.type(await screen.findByLabelText(/Return of Maize seed 5kg/), '3');
    await userEvent.type(screen.getByLabelText('Reason for the return'), 'x');
    expect(screen.getByRole('alert')).toHaveTextContent('cannot return more than was sold');
    expect(screen.getByRole('button', { name: 'Submit return' })).toBeDisabled();
  });
});
