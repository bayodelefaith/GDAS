import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const admin = { 'GET /auth/me': meOf('ADMIN'), 'GET /approvals/pending-count': { count: 0 } };
const ops = { 'GET /auth/me': meOf('OPS_MANAGER'), 'GET /approvals/pending-count': { count: 0 } };
const posted = (calls: { method: string; path: string; body: unknown }[], path: string) =>
  calls.filter((c) => c.method === 'POST' && c.path === path);

const line = (over: object = {}) => ({
  id: 'l1',
  version: 1,
  employee: { id: 'e1', fullName: 'Monthly Manager', staffCode: 'M1' },
  unitName: 'Cathedral store',
  basic: '250000.00',
  allowances: '50000.00',
  overtime: '0.00',
  gross: '300000.00',
  pensionEmployee: '24000.00',
  paye: '29030.00',
  nhf: '7500.00',
  advanceRecovery: '0.00',
  otherDeductionsTotal: '0.00',
  netPay: '239470.00',
  broughtForward: '0.00',
  salaryDue: '239470.00',
  amountPaid: '0.00',
  balanceRetained: '239470.00',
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
  status: 'DRAFT',
  periodStart: '2026-11-01',
  periodEnd: '2026-11-30',
  payDate: '2026-11-30',
  rejectedNote: null,
  taxRuleSetName: 'Nigeria Tax Act 2025',
  taxRulesSignedOff: true,
  taxRuleEffectiveFrom: '2026-01-01',
  totals: null,
  comparison: { previousNumber: null, grossChangePct: null, joined: 0, left: 0 },
  lines: [line()],
  adjustments: [],
  ...over,
});
const totals = {
  gross: '300000.00',
  netPay: '239470.00',
  remittances: { paye: '29030.00', pensionEmployee: '24000.00' },
  employerCost: '333000.00',
};

describe('payroll runs', () => {
  it('a draft run shows each person’s pay worked out and can be sent for approval', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...ops,
      'GET /payroll/runs/r1': run(),
      'POST /payroll/runs/r1/submit': { status: 'IN_REVIEW' },
    });
    renderAt('/payroll/runs/r1');
    expect(await screen.findByRole('cell', { name: /Monthly Manager/ })).toBeInTheDocument();
    expect(screen.getByText('₦239,470.00', { selector: 'td.font-semibold' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: "Send for the Admin's approval" }));
    await waitFor(() => expect(posted(calls, '/payroll/runs/r1/submit')).toHaveLength(1));
  });

  it('warns when the tax rules have not been confirmed, and flags a line with no attendance', async () => {
    mockApi({
      ...ops,
      'GET /payroll/runs/r1': run({
        taxRulesSignedOff: false,
        lines: [
          line({
            flags: ['NO_ATTENDANCE'],
            highlightForAdmin: true,
            checks: [
              { code: 'NO_ATTENDANCE', text: 'No attendance' },
              { code: 'OWN_PAY', text: "Operations Manager's own pay" },
            ],
          }),
        ],
      }),
    });
    renderAt('/payroll/runs/r1');
    expect(
      await screen.findByText(/have not been confirmed by the accountant/),
    ).toBeInTheDocument();
    // in the row, as symbol and words
    expect(screen.getByText('No attendance')).toBeInTheDocument();
    expect(screen.getByText("Operations Manager's own pay")).toBeInTheDocument();
  });

  it('a person with no pay set up is flagged, with a link to set it', async () => {
    mockApi({
      ...ops,
      'GET /payroll/runs/r1': run({
        lines: [
          line({
            gross: '0.00',
            netPay: '0.00',
            checks: [{ code: 'NO_PAY', text: 'No pay set up' }],
          }),
        ],
      }),
    });
    renderAt('/payroll/runs/r1');
    expect(
      await screen.findByRole('link', { name: 'Set pay for Monthly Manager' }),
    ).toHaveAttribute('href', '/payroll/employees/e1');
    expect(screen.getByText(/Press Recalculate so this run picks it up/)).toBeInTheDocument();
  });

  it('a new employee is saved with their pay, labelled by how they are paid', async () => {
    const calls = mockApi({
      ...ops,
      'GET /payroll/employees': [],
      'GET /units': { items: [{ id: 'u1', name: 'Akure farm' }] },
      'POST /payroll/employees': { id: 'e9', fullName: 'Ada Obi', payslipPasswordOnce: '123456' },
    });
    const user = userEvent.setup();
    renderAt('/payroll/employees');
    await user.click(await screen.findByRole('button', { name: /Add an employee/ }));
    await user.type(screen.getByLabelText('Staff code'), 'F7');
    await user.type(screen.getByLabelText('Full name'), 'Ada Obi');
    await user.type(screen.getByLabelText('Designation'), 'Farm hand');
    await user.selectOptions(await screen.findByLabelText(/Unit/), 'u1');
    expect(screen.getByLabelText('Salary per month (₦)')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Paid'), 'WEEKLY');
    await user.selectOptions(screen.getByLabelText('Weekly pay is'), 'DAILY');
    await user.type(screen.getByLabelText('Pay per day (₦)'), '4,500');
    await user.click(screen.getByRole('button', { name: 'Save employee' }));
    await waitFor(() => expect(posted(calls, '/payroll/employees')).toHaveLength(1));
    expect(posted(calls, '/payroll/employees')[0]!.body).toMatchObject({
      payFrequency: 'WEEKLY',
      rateBasis: 'DAILY',
      pay: '4500',
    });
  });

  it('only the Admin can approve; the Operations Manager is told it is waiting', async () => {
    const review = {
      previousRun: null,
      joiners: [],
      leavers: [],
      bankChanges: ['Monthly Manager'],
      highlighted: [],
      noAttendance: [],
      changes: [],
    };
    mockApi({
      ...ops,
      'GET /payroll/runs/r1': run({
        status: 'IN_REVIEW',
        totals,
        lines: [
          line({
            bankDetailsChanged: true,
            checks: [{ code: 'NEW_BANK', text: 'New bank details' }],
          }),
        ],
      }),
      'GET /payroll/runs/r1/review': review,
    });
    const { unmount } = renderAt('/payroll/runs/r1');
    expect(
      await screen.findByText('Waiting for the Admin to approve this run.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve payroll run' })).not.toBeInTheDocument();
    expect(
      await screen.findByRole('link', { name: /New bank details · Monthly Manager/ }),
    ).toBeInTheDocument();
    unmount();
    mockApi({
      ...admin,
      'GET /payroll/runs/r1': run({ status: 'IN_REVIEW', totals }),
      'GET /payroll/runs/r1/review': review,
    });
    renderAt('/payroll/runs/r1');
    expect(await screen.findByRole('button', { name: 'Approve payroll run' })).toBeInTheDocument();
  });

  it('approving with unconfirmed tax rules needs the box ticked, and sends that choice', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...admin,
      'GET /payroll/runs/r1': run({ status: 'IN_REVIEW', totals, taxRulesSignedOff: false }),
      'GET /payroll/runs/r1/review': {
        previousRun: null,
        joiners: [],
        leavers: [],
        bankChanges: [],
        highlighted: [],
        noAttendance: [],
        changes: [],
      },
      'POST /payroll/runs/r1/approve': { status: 'APPROVED' },
    });
    renderAt('/payroll/runs/r1');
    const approve = await screen.findByRole('button', { name: 'Approve payroll run' });
    expect(approve).toBeDisabled();
    await user.click(screen.getByLabelText('Approve although the tax rules are not confirmed'));
    await user.click(approve);
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Approve payroll run',
      }),
    );
    await waitFor(() => expect(posted(calls, '/payroll/runs/r1/approve')).toHaveLength(1));
    expect(posted(calls, '/payroll/runs/r1/approve')[0]?.body).toEqual({
      acknowledgeUnsignedTax: true,
    });
  });

  it('records a part payment against what is still due', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...ops,
      'GET /payroll/runs/r1': run({ status: 'APPROVED', totals }),
      'GET /payroll/runs/r1/bank-schedule': { rows: [], missing: [], total: '0.00' },
      'GET /payroll/runs/r1/payslips': { payslips: [] },
      'POST /payroll/runs/r1/payments': { status: 'PARTIALLY_PAID' },
    });
    renderAt('/payroll/runs/r1');
    const amount = await screen.findByLabelText('Amount paid to Monthly Manager');
    expect(amount).toHaveValue('239470.00');
    await user.clear(amount);
    await user.type(amount, '200000.00');
    await user.click(screen.getByRole('button', { name: 'Record payments' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Record payments' }),
    );
    await waitFor(() => expect(posted(calls, '/payroll/runs/r1/payments')).toHaveLength(1));
    expect(posted(calls, '/payroll/runs/r1/payments')[0]?.body).toMatchObject({
      payments: [{ employeeId: 'e1', amount: '200000.00' }],
    });
  });

  it('payslips are only sent when the button is pressed, and the button waits until some exist', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...ops,
      'GET /payroll/runs/r1': run({ status: 'APPROVED', totals }),
      'GET /payroll/runs/r1/bank-schedule': { rows: [], missing: [], total: '0.00' },
      'GET /payroll/runs/r1/payslips': {
        payslips: [
          {
            lineId: 'l1',
            fullName: 'Monthly Manager',
            hasEmail: true,
            hasPayslip: true,
            emailStatus: 'NOT_SENT',
          },
        ],
      },
      'POST /payroll/runs/r1/payslips/send': {
        queued: 1,
        noEmail: 0,
        noPayslip: 0,
        alreadySent: 0,
      },
    });
    renderAt('/payroll/runs/r1');
    expect(await screen.findByText('Made, not sent')).toBeInTheDocument();
    expect(posted(calls, '/payroll/runs/r1/payslips/send')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Send the payslips' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Send the payslips' }),
    );
    await waitFor(() => expect(posted(calls, '/payroll/runs/r1/payslips/send')).toHaveLength(1));
  });
});

describe('other payroll screens', () => {
  it('shows tax rules as unconfirmed, and only the Admin can record the accountant’s confirmation', async () => {
    const set = {
      id: 't1',
      name: 'Nigeria Tax Act 2025',
      effectiveFrom: '2026-01-01',
      bands: [
        { upTo: '800000', rate: '0' },
        { upTo: null, rate: '0.25' },
      ],
      rentReliefPct: '0.2',
      rentReliefCap: '500000',
      pensionEmployeePct: '0.08',
      pensionEmployerPct: '0.1',
      nhfPct: '0.025',
      nsitfEmployerPct: '0.01',
      minimumWageAnnual: '840000',
      isActive: true,
      signedOff: false,
      approvedNote: null,
      usedByRuns: 0,
    };
    mockApi({ ...ops, 'GET /payroll/tax-rules': [set] });
    const { unmount } = renderAt('/payroll/tax-rules');
    expect(await screen.findByText('Not confirmed')).toBeInTheDocument();
    expect(screen.getByText('25%')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save confirmation' })).not.toBeInTheDocument();
    unmount();
    mockApi({ ...admin, 'GET /payroll/tax-rules': [set] });
    renderAt('/payroll/tax-rules');
    expect(await screen.findByRole('button', { name: 'Save confirmation' })).toBeDisabled();
  });

  it('shows the month’s tax and pension totals', async () => {
    mockApi({
      ...ops,
      'GET /payroll/remittances': {
        runs: 2,
        gross: '320000.00',
        remittances: {
          paye: '29482.31',
          pensionEmployee: '25600.00',
          pensionEmployer: '32000.00',
          nhf: '7500.00',
          nsitf: '3200.00',
        },
      },
    });
    renderAt('/payroll/remittances');
    expect(await screen.findByText('₦29,482.31')).toBeInTheDocument();
    expect(screen.getByText('₦32,000.00')).toBeInTheDocument();
  });

  it('shows a new employee’s payslip password once, and says to tell them in person', async () => {
    const user = userEvent.setup();
    mockApi({
      ...ops,
      'GET /payroll/employees': [],
      'GET /units': { items: [{ id: 'u1', name: 'Cathedral store' }] },
      'POST /payroll/employees': {
        id: 'e9',
        fullName: 'New Person',
        payslipPasswordOnce: '482913',
      },
    });
    renderAt('/payroll/employees');
    await user.click(await screen.findByRole('button', { name: /Add an employee/ }));
    await screen.findByRole('option', { name: 'Cathedral store' });
    await user.type(screen.getByLabelText('Staff code'), 'N1');
    await user.type(screen.getByLabelText('Full name'), 'New Person');
    await user.type(screen.getByLabelText('Designation'), 'Cashier');
    await user.selectOptions(screen.getByLabelText('Unit (where the pay is charged)'), 'u1');
    await user.click(screen.getByRole('button', { name: 'Save employee' }));
    expect(await screen.findByText('482913')).toBeInTheDocument();
    expect(screen.getByText(/Tell New Person in person/)).toBeInTheDocument();
  });
});
