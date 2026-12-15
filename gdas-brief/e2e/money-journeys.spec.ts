import { expect, test } from '@playwright/test';
import { apiError, fakeApi, reply, scrollsSideways } from './fake-api';

/**
 * Three money journeys from docs/13 and docs/14 (plan item 14-E1), in a real browser with the API faked at the
 * network layer and kept stateful: one finance, one payroll and one piggery. Each runs on the desktop and phone
 * projects; the phone must never scroll sideways.
 */

const expense = (over: Record<string, unknown> = {}) => ({
  id: 'e1',
  number: 'EXP-2026-000010',
  date: '2026-11-28',
  status: 'APPROVED',
  description: 'Generator diesel',
  categoryName: 'Gasoline fuel and oil',
  unitName: 'Cathedral store',
  version: 2,
  queryNote: null,
  receiptFileIds: [],
  submittedById: 'u2',
  amount: '4500.00',
  source: 'MANUAL',
  sourceRefType: null,
  sourceRefId: null,
  paidAt: null,
  paidMethod: null,
  paidReference: null,
  ...over,
});

test('finance: the Admin marks an expense paid in a closed month, giving a reason', async ({
  page,
}) => {
  let current = expense();
  let tries = 0;
  const calls = await fakeApi(page, 'ADMIN', {
    'GET /expenses/e1': () => reply(200, current),
    'POST /expenses/e1/mark-paid': ({ body }) => {
      if (++tries === 1)
        return apiError(
          409,
          'INVALID_STATE',
          'November 2026 is closed. Only the Admin can change it, with a reason.',
          { closedMonth: '2026-11', canOverride: true },
        );
      const b = body as { paidAt: string; method: string; reference?: string };
      current = expense({ paidAt: b.paidAt, paidMethod: b.method, paidReference: b.reference });
      return reply(200, current);
    },
  });
  await page.goto('/finance/expenses/e1');

  await page.getByLabel('Paid on').fill('2026-11-28');
  await page.getByLabel('How').selectOption('CASH');
  await page.getByLabel('Reference (optional)').fill('PV-17');
  await page.getByRole('button', { name: 'Mark paid' }).click();

  // Money actions ask first; nothing is sent until the person confirms.
  const ask = page.getByRole('dialog', { name: 'Mark EXP-2026-000010 paid?' });
  await expect(ask).toContainText('₦4,500.00');
  expect(calls.some((c) => c.path === '/expenses/e1/mark-paid')).toBe(false);
  await ask.getByRole('button', { name: 'Mark paid' }).click();

  // The month is closed: the Admin is asked why, and the same request goes again with the reason.
  const closed = page.getByRole('dialog', { name: 'November 2026 is closed' });
  const go = closed.getByRole('button', { name: 'Change it anyway' });
  await expect(go).toBeDisabled();
  await closed.getByLabel('Why is this change needed?').fill('Receipt came in late');
  await go.click();

  await expect(page.getByText(/28 Nov 2026 by cash, PV-17/)).toBeVisible();
  const posts = calls.filter((c) => c.method === 'POST' && c.path === '/expenses/e1/mark-paid');
  expect(posts).toHaveLength(2);
  expect(posts[0]!.headers['x-closed-month-reason']).toBeUndefined();
  expect(decodeURIComponent(posts[1]!.headers['x-closed-month-reason']!)).toBe(
    'Receipt came in late',
  );
  expect(posts[1]!.body).toMatchObject({
    paidAt: '2026-11-28',
    method: 'CASH',
    reference: 'PV-17',
  });
  expect(await scrollsSideways(page)).toBe(false);
});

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

test('payroll: the Admin clears a check, then approves the run after a confirmation', async ({
  page,
}) => {
  let status = 'IN_REVIEW';
  const run = () => ({
    id: 'r1',
    number: 'PAY-M-2026-11',
    frequency: 'MONTHLY',
    status,
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
    payDate: '2026-11-27',
    rejectedNote: null,
    taxRuleSetName: 'Nigeria Tax Act 2025',
    taxRulesSignedOff: true,
    taxRuleEffectiveFrom: '2026-01-01',
    totals: {
      gross: '290000.00',
      netPay: '247060.00',
      remittances: { paye: '19740.00', pensionEmployee: '23200.00' },
      employerCost: '320000.00',
    },
    comparison: { previousNumber: 'PAY-M-2026-10', grossChangePct: '3.1', joined: 0, left: 0 },
    lines: [
      line(),
      line({
        id: 'l2',
        employee: { id: 'e2', fullName: 'Tolu Akande', staffCode: 'S2' },
        unitName: 'Ibadan farm',
        hasBankDetails: false,
        checks: [{ code: 'MISSING_BANK', text: 'Missing bank details' }],
      }),
    ],
    adjustments: [],
  });
  const calls = await fakeApi(page, 'ADMIN', {
    'GET /payroll/runs/r1': () => reply(200, run()),
    'GET /payroll/runs/r1/review': {
      previousRun: { number: 'PAY-M-2026-10' },
      joiners: [],
      leavers: [],
      bankChanges: [],
      highlighted: [],
      noAttendance: [],
      changes: [],
    },
    'GET /payroll/runs/r1/bank-schedule': { rows: [], missing: [], total: '0.00' },
    'GET /payroll/runs/r1/payslips': { payslips: [] },
    'POST /payroll/runs/r1/approve': () => {
      status = 'APPROVED';
      return reply(200, run());
    },
  });
  await page.goto('/payroll/runs/r1');

  // The check names the person and links to where it is put right.
  const checks = page.getByRole('region', { name: 'Checks to clear' });
  await expect(checks).toContainText('1 check to clear');
  await expect(page.getByRole('link', { name: 'Open employee for Tolu Akande' })).toHaveAttribute(
    'href',
    '/payroll/employees/e2',
  );

  await page
    .getByRole('region', { name: 'Your decision' })
    .getByRole('button', { name: 'Approve payroll run' })
    .click();
  const ask = page.getByRole('dialog', { name: 'Approve PAY-M-2026-11?' });
  await expect(ask).toContainText('2 people');
  await expect(ask).toContainText('₦247,060.00');
  expect(calls.some((c) => c.path === '/payroll/runs/r1/approve')).toBe(false);
  await ask.getByRole('button', { name: 'Approve payroll run' }).click();

  await expect(ask).toBeHidden();
  const steps = page.getByRole('list', { name: 'Payroll progress' }).getByRole('listitem');
  await expect(steps.nth(3)).toHaveAttribute('aria-current', 'step');
  await expect(page.getByRole('region', { name: 'Checks to clear' })).toBeHidden();
  expect(calls.filter((c) => c.path === '/payroll/runs/r1/approve')).toHaveLength(1);
  expect(await scrollsSideways(page)).toBe(false);
});

test('piggery: the Admin voids a pig sale with a reason, and its invoice goes with it', async ({
  page,
}) => {
  let voided = false;
  const sale = () => ({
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
    status: voided ? 'VOIDED' : 'UNPAID',
    invoice: { number: 'INV-2026-000060' },
  });
  const calls = await fakeApi(page, 'ADMIN', {
    'GET /piggery/summary': () =>
      reply(200, {
        pnl: {
          revenue: voided ? '0' : '90000',
          expensesTotal: '0',
          payrollCost: '0',
          operatingResult: voided ? '0' : '90000',
        },
        sales: {
          count: voided ? 0 : 1,
          pigs: voided ? 0 : 3,
          weightKg: null,
          amount: voided ? '0' : '90000',
        },
        headcount: null,
        feedAndDrugs: [],
      }),
    'GET /piggery/sales': () => reply(200, [sale()]),
    'GET /customers': { items: [], page: 1, pageSize: 100, total: 0 },
    'POST /piggery/sales/p1/void': () => {
      voided = true;
      return reply(200, sale());
    },
  });
  await page.goto('/finance/piggery');

  await page.getByRole('button', { name: 'Void' }).click();
  const ask = page.getByRole('dialog');
  await expect(ask).toContainText('invoice INV-2026-000060 is cancelled');
  const go = ask.getByRole('button', { name: 'Void the sale' });
  await ask.getByLabel(/Why/).fill('Wrong buyer entered');
  await go.click();

  await expect(ask).toBeHidden();
  await expect(page.getByRole('button', { name: 'Void' })).toBeHidden();
  const post = calls.find((c) => c.method === 'POST' && c.path === '/piggery/sales/p1/void');
  expect(post?.body).toEqual({ reason: 'Wrong buyer entered' });
  expect(await scrollsSideways(page)).toBe(false);
});
