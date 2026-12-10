import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const admin = { 'GET /auth/me': meOf('ADMIN'), 'GET /approvals/pending-count': { count: 0 } };
const ops = { 'GET /auth/me': meOf('OPS_MANAGER'), 'GET /approvals/pending-count': { count: 0 } };
const REVIEW = {
  previousRun: { number: 'PAY-M-2026-10' },
  joiners: [],
  leavers: [],
  bankChanges: [],
  highlighted: [],
  noAttendance: [],
  changes: [],
};

const line = (over: object = {}) => ({
  id: 'l1',
  version: 1,
  employee: { id: 'e1', fullName: 'Bola Adeyemi', staffCode: 'S1' },
  unitName: 'Oda store',
  basic: '125000.00',
  allowances: '20000.00',
  overtime: '0.00',
  gross: '145000.00',
  pensionEmployee: '11600.00',
  paye: '9870.00',
  nhf: '0.00',
  advanceRecovery: '0.00',
  otherDeductionsTotal: '0.00',
  netPay: '123530.00',
  broughtForward: '0.00',
  salaryDue: '123530.00',
  amountPaid: '0.00',
  balanceRetained: '123530.00',
  comment: null,
  adminComment: null,
  flags: [],
  highlightForAdmin: false,
  bankDetailsChanged: false,
  hasBankDetails: true,
  manuallyAdjusted: false,
  checks: [],
  ...over,
});
const run = (over: object = {}) => ({
  id: 'r1',
  number: 'PAY-M-2026-11',
  frequency: 'MONTHLY',
  status: 'IN_REVIEW',
  periodStart: '2026-11-01',
  periodEnd: '2026-11-30',
  payDate: '2026-11-27',
  rejectedNote: null,
  taxRuleSetName: 'Nigeria Tax Act 2025',
  taxRulesSignedOff: true,
  taxRuleEffectiveFrom: '2026-01-01',
  totals: {
    gross: '7486000.00',
    netPay: '6573660.00',
    remittances: { paye: '600000.00', pensionEmployee: '312340.00' },
    employerCost: '8000000.00',
  },
  comparison: { previousNumber: 'PAY-M-2026-10', grossChangePct: '3.1', joined: 2, left: 1 },
  lines: [line()],
  adjustments: [],
  ...over,
});
const api = (r: object, who = admin) =>
  mockApi({
    ...who,
    'GET /payroll/runs/r1': r,
    'GET /payroll/runs/r1/review': REVIEW,
    'GET /payroll/runs/r1/bank-schedule': { rows: [], missing: [], total: '0.00' },
    'GET /payroll/runs/r1/payslips': { payslips: [] },
  });

const progress = async () => {
  const list = await screen.findByRole('list', { name: 'Payroll progress' });
  return within(list).getAllByRole('listitem');
};

describe('the payroll run: its steps', () => {
  it('waits a draft at Calculated, with the hours and changes already in', async () => {
    api(run({ status: 'DRAFT', totals: null }), ops);
    renderAt('/payroll/runs/r1');
    const steps = await progress();
    expect(steps.map((s) => s.textContent)).toEqual([
      '✓ 1 · Hours & changes in (done)',
      '2 · Calculated (current step)',
      '3 · Review & approve',
      '4 · Send payslips',
    ]);
    expect(steps[1]).toHaveAttribute('aria-current', 'step');
  });

  it('puts a run waiting for the Admin at Review and approve', async () => {
    api(run());
    renderAt('/payroll/runs/r1');
    const steps = await progress();
    expect(steps[2]).toHaveAttribute('aria-current', 'step');
    expect(steps[1]).toHaveTextContent('✓ 2 · Calculated');
  });

  it('puts an approved or paid run at Send payslips, and a locked one past the end', async () => {
    api(run({ status: 'APPROVED' }));
    const first = renderAt('/payroll/runs/r1');
    expect((await progress())[3]).toHaveAttribute('aria-current', 'step');
    first.unmount();

    api(run({ status: 'LOCKED' }));
    renderAt('/payroll/runs/r1');
    const steps = await progress();
    for (const s of steps) expect(s).toHaveTextContent('✓');
  });

  it('shows no steps for a cancelled run', async () => {
    api(run({ status: 'CANCELLED' }));
    renderAt('/payroll/runs/r1');
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Payroll progress' })).not.toBeInTheDocument();
  });
});

describe('the payroll run: header and totals', () => {
  it('names a monthly run by its month and a weekly run by its first day', async () => {
    api(run());
    const first = renderAt('/payroll/runs/r1');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'November 2026 · monthly' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /PAY-M-2026-11 · Monthly · 1 Nov 2026 to 30 Nov 2026 · pay date 27 Nov 2026 · 1 person \(2 joined · 1 left\)/,
      ),
    ).toBeVisible();
    first.unmount();

    api(
      run({
        number: 'PAY-W-2026-W47',
        frequency: 'WEEKLY',
        periodStart: '2026-11-16',
        periodEnd: '2026-11-22',
      }),
    );
    renderAt('/payroll/runs/r1');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Week of 16 Nov 2026 · weekly' }),
    ).toBeInTheDocument();
  });

  it('shows the gross against the last run, the deductions, the net and what GDAS adds on top', async () => {
    api(run());
    renderAt('/payroll/runs/r1');
    const gross = await screen.findByLabelText('Gross pay');
    expect(gross).toHaveTextContent('₦7,486,000.00');
    expect(gross).toHaveTextContent('▲ +3.1% vs PAY-M-2026-10');

    // the line's 9,870.00 PAYE + 11,600.00 pension
    expect(screen.getByLabelText('Deductions')).toHaveTextContent('₦21,470.00');

    const net = screen.getByLabelText('Net pay');
    expect(net).toHaveTextContent('₦6,573,660.00');
    expect(net).toHaveTextContent('To 1 bank account · pay date 27 Nov 2026');
    expect(net.querySelector('.kpi.brand')).not.toBeNull();

    // 8,000,000.00 cost to GDAS less the 7,486,000.00 gross
    const employer = screen.getByLabelText('Employer costs');
    expect(employer).toHaveTextContent('₦514,000.00');
    expect(employer).toHaveTextContent('cost to GDAS ₦8,000,000.00');
  });

  it('says a fall with a down arrow, no movement in words, and a first run as such', async () => {
    api(
      run({
        comparison: {
          previousNumber: 'PAY-M-2026-10',
          grossChangePct: '-25.0',
          joined: 0,
          left: 0,
        },
      }),
    );
    const a = renderAt('/payroll/runs/r1');
    expect(await screen.findByLabelText('Gross pay')).toHaveTextContent(
      '▼ −25.0% vs PAY-M-2026-10',
    );
    a.unmount();

    api(
      run({
        comparison: { previousNumber: 'PAY-M-2026-10', grossChangePct: '0.0', joined: 0, left: 0 },
      }),
    );
    const b = renderAt('/payroll/runs/r1');
    expect(await screen.findByLabelText('Gross pay')).toHaveTextContent(
      'No change vs PAY-M-2026-10',
    );
    b.unmount();

    api(run({ comparison: { previousNumber: null, grossChangePct: null, joined: 0, left: 0 } }));
    renderAt('/payroll/runs/r1');
    expect(await screen.findByLabelText('Gross pay')).toHaveTextContent(
      'First run: nothing to compare with',
    );
  });

  it('shows the Admin a yellow "Awaiting your approval" chip, and others the plain status', async () => {
    api(run());
    const a = renderAt('/payroll/runs/r1');
    expect(await screen.findByText('Awaiting your approval')).toBeInTheDocument();
    a.unmount();

    api(run(), ops);
    renderAt('/payroll/runs/r1');
    expect(await screen.findByText('In review')).toBeInTheDocument();
    expect(screen.queryByText('Awaiting your approval')).not.toBeInTheDocument();
  });
});

describe('the payroll run: checks to clear', () => {
  const flagged = () =>
    run({
      lines: [
        line(),
        line({
          id: 'l2',
          employee: { id: 'e2', fullName: 'Musa Kabiru', staffCode: 'S2' },
          unitName: 'Akure farm',
          checks: [
            { code: 'OVERTIME_SPIKE', text: 'Overtime up 38 h' },
            { code: 'PAY_CHANGED', text: 'Pay up 12.3%' },
          ],
        }),
        line({
          id: 'l3',
          employee: { id: 'e3', fullName: 'Tolu Akande', staffCode: 'S3' },
          unitName: 'Ibadan farm',
          hasBankDetails: false,
          checks: [{ code: 'MISSING_BANK', text: 'Missing bank details' }],
        }),
      ],
    });

  it('counts them in a yellow region and names each one with the person', async () => {
    api(flagged());
    renderAt('/payroll/runs/r1');
    const region = await screen.findByRole('region', { name: 'Checks to clear' });
    expect(within(region).getByText('3 checks to clear')).toBeInTheDocument();
    const links = within(region).getAllByRole('link');
    expect(links.map((l) => l.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      '▲ Overtime up 38 h · Musa Kabiru',
      '▲ Pay up 12.3% · Musa Kabiru',
      '● Missing bank details · Tolu Akande',
    ]);
    expect(region.querySelector('.banner.warn')).not.toBeNull();
  });

  it('takes you to the person’s row when you choose one', async () => {
    const user = userEvent.setup();
    api(flagged());
    renderAt('/payroll/runs/r1');
    const link = await screen.findByRole('link', { name: /Missing bank details · Tolu Akande/ });
    const row = document.getElementById('line-l3') as HTMLElement;
    row.scrollIntoView = vi.fn();
    await user.click(link);
    expect(row.scrollIntoView).toHaveBeenCalled();
    expect(row).toHaveFocus();
  });

  it('links each check in a row to where it is put right', async () => {
    api(flagged());
    renderAt('/payroll/runs/r1');
    const table = await screen.findByRole('table');
    expect(
      within(table).getByRole('link', { name: 'Open employee for Tolu Akande' }),
    ).toHaveAttribute('href', '/payroll/employees/e3');
    expect(
      within(table).getByRole('link', { name: 'Open attendance for Musa Kabiru' }),
    ).toHaveAttribute('href', '/payroll/attendance');
    expect(
      within(table).getByRole('link', { name: 'Open employee for Musa Kabiru' }),
    ).toHaveAttribute('href', '/payroll/employees/e2');
  });

  it('lists each line’s checks in its row, and highlights those rows', async () => {
    api(flagged());
    renderAt('/payroll/runs/r1');
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row');
    expect(within(rows[1]!).queryByRole('listitem')).not.toBeInTheDocument();
    expect(rows[1]!.className).not.toContain('flagged');
    expect(rows[2]!.className).toContain('flagged');
    expect(within(rows[2]!).getByText('Overtime up 38 h')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('Pay up 12.3%')).toBeInTheDocument();
    expect(within(rows[3]!).getByText('Missing bank details')).toBeInTheDocument();
  });

  it('says so when there is nothing to clear', async () => {
    api(run());
    renderAt('/payroll/runs/r1');
    const region = await screen.findByRole('region', { name: 'Checks to clear' });
    expect(within(region).getByText('No checks to clear')).toBeInTheDocument();
    expect(within(region).queryByRole('link')).not.toBeInTheDocument();
  });

  it('is not shown once the run is approved', async () => {
    api(run({ status: 'APPROVED' }));
    renderAt('/payroll/runs/r1');
    await progress();
    expect(screen.queryByRole('region', { name: 'Checks to clear' })).not.toBeInTheDocument();
  });
});

describe('the payroll run: the Admin’s decision and the payslips', () => {
  it('gives the Admin Approve and a Reject that waits for a note', async () => {
    const user = userEvent.setup();
    const calls = api(run());
    renderAt('/payroll/runs/r1');
    const card = await screen.findByRole('region', { name: 'Your decision' });
    expect(within(card).getByRole('button', { name: 'Approve payroll run' })).toBeEnabled();
    const back = within(card).getByRole('button', { name: 'Reject with note' });
    expect(back).toBeDisabled();
    await user.type(within(card).getByLabelText('Note (required to reject)'), 'Check Musa');
    await user.click(back);
    expect(calls.some((c) => c.method === 'POST' && c.path === '/payroll/runs/r1/reject')).toBe(
      true,
    );
    expect(calls.find((c) => c.path === '/payroll/runs/r1/reject')?.body).toEqual({
      note: 'Check Musa',
    });
  });

  it('gives the Operations Manager no decision, only the wait', async () => {
    api(run(), ops);
    renderAt('/payroll/runs/r1');
    expect(await screen.findByText('Waiting for the Admin to approve this run.')).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Your decision' })).not.toBeInTheDocument();
  });

  it('shows a disabled, dashed Send payslips that says why, before approval', async () => {
    api(
      run({
        lines: [line(), line({ id: 'l2', employee: { id: 'e2', fullName: 'B', staffCode: 'S2' } })],
      }),
    );
    renderAt('/payroll/runs/r1');
    const send = await screen.findByRole('button', { name: 'Send 2 payslips · approve first' });
    expect(send).toBeDisabled();
    expect(
      screen.getByText(/2 password-protected PDFs, emailed to each staff member/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Nothing goes out by itself/)).toBeInTheDocument();
  });

  it('says payslip in the singular for one person', async () => {
    api(run());
    renderAt('/payroll/runs/r1');
    expect(
      await screen.findByRole('button', { name: 'Send 1 payslip · approve first' }),
    ).toBeDisabled();
  });
});

describe('the payroll run: the staff table', () => {
  it('shows each person as the template does and narrows by name or place', async () => {
    const user = userEvent.setup();
    api(
      run({
        lines: [
          line({
            employee: {
              id: 'e1',
              fullName: 'Bola Adeyemi',
              staffCode: 'S1',
              designation: 'Store attendant',
            },
            advanceBalance: '20000.00',
            highlightForAdmin: true,
          }),
          line({
            id: 'l2',
            employee: {
              id: 'e2',
              fullName: 'Musa Kabiru',
              staffCode: 'S2',
              designation: 'Farm hand',
            },
            unitName: 'Akure farm',
            broughtForward: '5000.00',
            salaryDue: '128530.00',
          }),
        ],
      }),
    );
    renderAt('/payroll/runs/r1');
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row');
    expect(rows[1]).toHaveTextContent('Own line changed');
    expect(rows[1]).toHaveTextContent('Store attendant · Oda store');
    // basic 125,000 + allowances 20,000
    expect(rows[1]).toHaveTextContent('₦145,000.00');
    expect(rows[1]).toHaveTextContent('₦20,000.00');
    expect(rows[2]).toHaveTextContent('incl. ₦5,000.00 brought forward');
    expect(screen.getByText('Showing 2 of 2 staff')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Search staff'), 'musa');
    expect(screen.getByText('Showing 1 of 2 staff')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Search staff'));
    await user.selectOptions(screen.getByLabelText('Location'), 'Oda store');
    expect(within(table).getAllByRole('row')[1]).toHaveTextContent('Bola Adeyemi');
    expect(screen.getByText('Showing 1 of 2 staff')).toBeInTheDocument();
  });
});
