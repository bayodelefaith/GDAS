import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a new product', () => {
  it('takes a selling price for its pack, and is not saved with half a pack', async () => {
    const calls = mockApi({
      'GET /auth/me': meOf('ADMIN'),
      'GET /approvals/pending-count': { count: 0 },
      'GET /categories': { items: [{ id: 'c1', name: 'Agrochemicals', kind: 'AGROCHEMICAL' }] },
      'POST /products': { id: 'p1' },
    });
    renderAt('/catalogue/new');
    await userEvent.type(await screen.findByLabelText('Name'), 'Cyper force 1L');
    await userEvent.selectOptions(await screen.findByLabelText('Category'), 'Agrochemicals');
    await userEvent.type(screen.getByLabelText('Selling price (₦)'), '4500');
    await userEvent.type(screen.getByLabelText('Pack name'), 'Bottle');
    // Without the size the pack used to be dropped, and ₦4,500 became the price of one unit.
    const create = screen.getByRole('button', { name: 'Create product' });
    expect(create).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Say how many units one pack holds.');
    expect(screen.getByText('For one Bottle.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Units in one pack'), '1000');
    await userEvent.click(create);
    const sent = calls.find((c) => c.method === 'POST' && c.path === '/products');
    expect(sent?.body).toMatchObject({
      sellingPrice: '4500',
      defaultPack: { name: 'Bottle', unitsPerPack: '1000' },
    });
  });
});
