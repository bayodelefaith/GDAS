import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

/**
 * A page a role may not open must say so without asking the API for what it would refuse. mockApi fails the test on any
 * request it was not told about, so leaving /batches and /purchase-orders out proves they are never asked for.
 */
afterEach(() => vi.unstubAllGlobals());

const farmer = {
  'GET /auth/me': meOf('FARM_MANAGER', { locationIds: ['loc-akr'] }),
};

describe('pages a role cannot open do not ask the API for them', () => {
  it('a farm manager on Batches is told it is not theirs, and no batches are asked for', async () => {
    const calls = mockApi(farmer);
    renderAt('/inventory/batches?expired=true');
    expect(await screen.findByRole('heading', { name: /You cannot open/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to my dashboard' })).toHaveAttribute('href', '/');
    expect(calls.some((c) => c.path === '/batches')).toBe(false);
  });

  it('a farm manager on Purchasing is told it is not theirs, and no orders are asked for', async () => {
    const calls = mockApi(farmer);
    renderAt('/purchasing');
    expect(await screen.findByRole('heading', { name: /You cannot open/ })).toBeInTheDocument();
    expect(calls.some((c) => c.path === '/purchase-orders')).toBe(false);
  });
});
