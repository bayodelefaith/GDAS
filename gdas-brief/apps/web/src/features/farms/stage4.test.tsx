import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { navFor } from '@/app/navigation';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => vi.unstubAllGlobals());

const as = (role: Parameters<typeof meOf>[0]) => ({
  'GET /auth/me': meOf(role),
  'GET /approvals/pending-count': { count: 0 },
  'GET /farms': { items: [{ id: 'f1', name: 'Akure farm', locationId: 'l1' }] },
});
const harvest = {
  id: 'h1',
  number: 'HV-2026-000003',
  date: '2026-12-01',
  cycleNumber: 'CC-1',
  cropName: 'Tomato',
  farmName: 'Akure farm',
  plotCode: 'A1',
  marketableQty: '100',
  wasteQty: '0',
  allocated: '60',
  remaining: '40',
};
const sale = (over: Record<string, unknown> = {}) => ({
  id: 's1',
  number: 'FS-2026-000009',
  date: '2026-12-02',
  farmName: 'Akure farm',
  qtySold: '10',
  buyerName: null,
  customerName: 'Bulk buyer',
  customerId: 'c1',
  marketDestination: null,
  agentName: null,
  status: 'RECORDED',
  fromHarvest: true,
  unitPrice: null,
  total: null,
  net: null,
  amountPaid: null,
  invoiceNumber: null,
  ...over,
});

describe('recording a farm sale from a harvest (docs/14 D7)', () => {
  it('the farm manager picks the harvest and sees how much is left; the sale names it', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...as('FARM_MANAGER'),
      'GET /farm-sales': { items: [], page: 1, pageSize: 25, total: 0 },
      'GET /harvests': { items: [harvest], page: 1, pageSize: 50, total: 1 },
      'POST /farm-sales': sale(),
    });
    renderAt('/farms/sales');
    await user.click(await screen.findByRole('button', { name: /Record a sale/ }));
    const pick = await screen.findByLabelText('From which harvest');
    expect(within(pick).queryByText('No recorded harvest')).not.toBeInTheDocument(); // Admin and Ops only
    await user.selectOptions(pick, 'h1');
    expect(screen.getByText('40 kg left to share out.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Kilograms'), '10');
    await user.type(screen.getByLabelText('Who bought it'), 'Iya Sade');
    await user.click(screen.getByRole('button', { name: 'Save sale' }));
    const post = calls.find((c) => c.method === 'POST' && c.path === '/farm-sales');
    expect(post?.body).toMatchObject({ harvestId: 'h1', qtySold: '10', buyerName: 'Iya Sade' });
  });

  it('Ops may record one with no harvest, and must say why', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...as('OPS_MANAGER'),
      'GET /farm-sales': { items: [], page: 1, pageSize: 25, total: 0 },
      'GET /harvests': { items: [], page: 1, pageSize: 50, total: 0 },
      'POST /farm-sales': sale({ fromHarvest: false }),
    });
    renderAt('/farms/sales');
    await user.click(await screen.findByRole('button', { name: /Record a sale/ }));
    await user.selectOptions(await screen.findByLabelText('From which harvest'), 'NONE');
    await user.type(screen.getByLabelText('Kilograms'), '3');
    await user.type(screen.getByLabelText('Who bought it'), 'Walk-in');
    expect(screen.getByRole('button', { name: 'Save sale' })).toBeDisabled();
    await user.type(screen.getByLabelText('Why there is no harvest'), 'Sold before go-live');
    await user.click(screen.getByRole('button', { name: 'Save sale' }));
    const post = calls.find((c) => c.method === 'POST' && c.path === '/farm-sales');
    expect(post?.body).toMatchObject({ reason: 'Sold before go-live' });
    expect(post?.body).not.toHaveProperty('harvestId');
  });
});

describe('pricing a farm sale (docs/14 D5, D6)', () => {
  it('opens on the sales waiting for a price when the dashboard links there', async () => {
    let asked: string | null = null;
    mockApi({
      ...as('OPS_MANAGER'),
      'GET /farm-sales': ({ url }: { url: URL }) => {
        asked = url.searchParams.get('status');
        return { items: [sale()], page: 1, pageSize: 25, total: 1 };
      },
    });
    renderAt('/farms/sales?status=RECORDED');
    expect(await screen.findByText('FS-2026-000009')).toBeInTheDocument();
    expect(asked).toBe('RECORDED');
  });

  it('records what was paid, says what is still owed, and that an invoice will be raised', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...as('OPS_MANAGER'),
      'GET /farm-sales': { items: [sale({ unitPrice: null })], page: 1, pageSize: 25, total: 1 },
      'POST /farm-sales/:id/price': sale({ status: 'PRICED' }),
    });
    renderAt('/farms/sales');
    await user.click(await screen.findByRole('button', { name: 'Price it' }));
    const ask = within(await screen.findByRole('dialog'));
    await user.type(ask.getByLabelText('Price per kg (₦)'), '500');
    await user.type(ask.getByLabelText('Paid at the sale (₦)'), '2000');
    await user.selectOptions(ask.getByLabelText('How it was paid'), 'TRANSFER');
    expect(ask.getByRole('status')).toHaveTextContent(
      'Total ₦5,000.00. ₦3,000.00 is still owed: an invoice will be raised for it',
    );
    await user.click(ask.getByRole('button', { name: 'Save price' }));
    const post = calls.find((c) => c.method === 'POST' && c.path === '/farm-sales/s1/price');
    expect(post?.body).toEqual({ unitPrice: '500', amountPaid: '2000', paymentMethod: 'TRANSFER' });
  });

  it('shows the invoice and no "Change price" once it is invoiced', async () => {
    mockApi({
      ...as('OPS_MANAGER'),
      'GET /farm-sales': {
        items: [
          sale({
            status: 'PRICED',
            unitPrice: '500',
            total: '5000',
            net: '5000',
            amountPaid: '2000',
            invoiceNumber: 'INV-2026-000051',
            invoiceStatus: 'ISSUED',
            invoiceBalance: '3000.00',
          }),
        ],
        page: 1,
        pageSize: 25,
        total: 1,
      },
    });
    renderAt('/farms/sales');
    expect(
      await screen.findByText(/INV-2026-000051 · Issued · ₦3,000\.00 owed/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change price' })).not.toBeInTheDocument();
  });
});

describe('the piggery (docs/14 B4, D16)', () => {
  it('has one Piggery item for the Admin and Ops', () => {
    expect(navFor('ADMIN' as never).map((n) => n.label)).toContain('Piggery');
    expect(navFor('OPS_MANAGER' as never).map((n) => n.label)).toContain('Piggery');
    expect(navFor('STORE_ATTENDANT' as never).map((n) => n.label)).not.toContain('Piggery');
  });

  it('the Admin voids a pig sale with a reason, after a confirmation', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...as('ADMIN'),
      'GET /piggery/summary': {
        pnl: { revenue: '90000', expensesTotal: '0', payrollCost: '0', operatingResult: '90000' },
        sales: { count: 1, pigs: 3, weightKg: null, amount: '90000' },
        headcount: null,
        feedAndDrugs: [],
      },
      'GET /piggery/sales': [
        {
          id: 'p1',
          number: 'PGS-2026-000004',
          date: '2026-12-02',
          buyerName: null,
          customerName: 'Pig buyer',
          pigsCount: 3,
          totalWeightKg: null,
          amount: '90000.00',
          amountPaidTotal: '0.00',
          balance: '90000.00',
          status: 'UNPAID',
          invoice: { number: 'INV-2026-000060' },
        },
      ],
      'GET /customers': { items: [], page: 1, pageSize: 100, total: 0 },
      'POST /piggery/sales/:id/void': {},
    });
    renderAt('/finance/piggery');
    await user.click(await screen.findByRole('button', { name: 'Void' }));
    const ask = within(await screen.findByRole('dialog'));
    expect(ask.getByText(/invoice INV-2026-000060 is cancelled/)).toBeInTheDocument();
    await user.type(ask.getByLabelText(/Why/), 'Wrong buyer entered');
    await user.click(ask.getByRole('button', { name: 'Void the sale' }));
    const post = calls.find((c) => c.method === 'POST' && c.path === '/piggery/sales/p1/void');
    expect(post?.body).toEqual({ reason: 'Wrong buyer entered' });
  });
});
