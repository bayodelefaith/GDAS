import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { businessDate, startOfBusinessWeek } from '@gdas/shared';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => vi.unstubAllGlobals());

const monday = startOfBusinessWeek(businessDate());
const week = {
  farmId: 'f1',
  periodStart: monday,
  periodEnd: monday,
  workers: [
    { employeeId: 'e1', fullName: 'Ade Ola', staffCode: 'AW-1', entry: null },
    {
      employeeId: 'e2',
      fullName: 'Bisi Musa',
      staffCode: 'AW-2',
      entry: {
        daysWorked: '5',
        hoursWorked: null,
        overtimeHours: '2',
        absenceDays: null,
        note: null,
        confirmed: true,
      },
    },
  ],
};

describe('attendance at a farm (docs/14 B3)', () => {
  it('shows each weekly-paid worker with a status, saves the week, and never shows pay', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      'GET /auth/me': meOf('FARM_MANAGER', { locationIds: ['l1'] }),
      'GET /approvals/pending-count': { count: 0 },
      'GET /farms': { items: [{ id: 'f1', name: 'Akure farm', locationId: 'l1' }] },
      'GET /farms/:id/attendance': week,
      'PUT /farms/:id/attendance': { employeeId: 'e1', periodStart: monday, confirmed: false },
    });
    renderAt('/farms/attendance');
    expect(await screen.findByText('Ade Ola')).toBeInTheDocument();
    expect(screen.getByText('Not entered')).toBeInTheDocument();
    expect(screen.getByText('Confirmed')).toBeInTheDocument();
    // a confirmed week is read-only here
    expect(screen.getByLabelText('Days for Bisi Musa')).toBeDisabled();
    expect(document.body.textContent).not.toMatch(/₦|rate|salary|bank/i);

    await user.type(screen.getByLabelText('Days for Ade Ola'), '5');
    await user.type(screen.getByLabelText('Overtime hours for Ade Ola'), '3');
    await user.click(screen.getByRole('button', { name: 'Save the week' }));
    const put = calls.find((c) => c.method === 'PUT' && c.path === '/farms/f1/attendance');
    expect(put?.body).toEqual({
      employeeId: 'e1',
      periodStart: monday,
      daysWorked: '5',
      overtimeHours: '3',
    });
    expect(await screen.findByRole('status')).toHaveTextContent('Saved 1 worker.');
  });
});
