import { expect, test, type Page } from '@playwright/test';

/**
 * The till, in a real browser, with the API faked at the network layer and kept stateful: open the shift, search,
 * add to the cart, take cash, see the change and the receipt. Phone and tablet widths are checked for sideways scroll
 * because the till is used on tablets (docs/07 section 3.1).
 */

const attendantRules = [
  { action: 'read', subject: ['Product', 'Category', 'Price', 'Stock', 'Dashboard', 'Report'] },
  { action: ['create', 'read', 'update', 'void'], subject: 'Sale' },
  { action: ['create', 'read', 'update'], subject: ['Shift', 'Customer'] },
  { action: ['read', 'update'], subject: 'Notification' },
];

const line = {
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
};
const heldSale = {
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
  lines: [line],
  requirements: {
    needsDiscountApproval: false,
    needsRestrictedApproval: false,
    discountApproved: false,
    restrictedApproved: false,
  },
  approvals: [],
  priceChanges: [],
};
const shift = {
  id: 'sh1',
  locationId: 'loc-cat',
  status: 'OPEN',
  openingFloat: '5000.00',
  openedAt: '2026-11-22T08:00:00.000Z',
  expectedCashNow: '5000.00',
  totals: { cashSales: '0.00' },
};

async function fakeTill(page: Page) {
  let shiftOpen = false;
  const completed: unknown[] = [];
  const weighed: unknown[] = [];
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/api/v1', '');
    const method = req.method();
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/csrf') return json({ csrfToken: 'e2e-token' });
    if (path === '/auth/me')
      return json({
        id: 'u1',
        name: 'Test Attendant',
        email: 't@example.com',
        phone: null,
        role: 'STORE_ATTENDANT',
        isAdvisor: true,
        discountLimitPct: null,
        locationIds: ['loc-cat'],
        unitIds: [],
        totpEnabled: false,
        hasPin: false,
        locked: false,
        pending: [],
        requiresTwoFactor: false,
        abilityRules: attendantRules,
      });
    if (path === '/locations')
      return json({
        items: [{ id: 'loc-cat', code: 'LOC-CAT', name: 'Cathedral store', type: 'STORE' }],
      });
    if (path === '/notifications/unread-count') return json({ unread: 0 });
    if (path === '/shifts/current') return json({ items: shiftOpen ? [shift] : [] });
    if (path === '/shifts/open' && method === 'POST') {
      shiftOpen = true;
      return json(shift);
    }
    if (path === '/pos/favourites') return json({ items: [] });
    if (path === '/products/lookup' && url.searchParams.get('q') === 'tomato')
      return json({
        items: [
          {
            id: 'p2',
            sku: 'PRO-1',
            name: 'Tomatoes',
            baseUom: 'KG',
            allowDecimalQty: true,
            sellingPrice: '1200.00',
            matchedPackId: null,
            qtyOnHand: '80',
            packs: [],
          },
        ],
      });
    if (path === '/products/lookup')
      return json({
        items: [
          {
            id: 'p1',
            sku: 'SEED-000001',
            name: 'Maize seed 5kg',
            baseUom: 'BAG',
            allowDecimalQty: false,
            sellingPrice: '2500.00',
            matchedPackId: null,
            qtyOnHand: '40',
            packs: [],
          },
        ],
      });
    if (path === '/sales' && method === 'POST') return json({ ...heldSale, lines: [] });
    if (path === '/sales/s1/lines' && method === 'PUT') {
      weighed.push(JSON.parse(req.postData() ?? '{}'));
      return json(heldSale);
    }
    if (path === '/sales/s1/complete' && method === 'POST') {
      completed.push(JSON.parse(req.postData() ?? '{}'));
      return json({ ...heldSale, status: 'COMPLETED', number: 'RC-000001', changeGiven: '500.00' });
    }
    return json({ error: { code: 'NOT_FOUND', message: 'Not faked.', requestId: 'e2e' } }, 404);
  });
  return { completed, weighed };
}

test.describe('point of sale', () => {
  test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true });

  test('a cashier opens the shift, sells an item for cash and is shown the change', async ({
    page,
  }) => {
    const seen = await fakeTill(page);
    await page.goto('/sales');

    await page.getByLabel('Opening cash float (₦)').fill('5000');
    await page.getByRole('button', { name: 'Open shift' }).click();

    await page.getByLabel(/Search product/).fill('maize');
    await page.getByRole('button', { name: /bag · ₦2,500.00/ }).click();
    await expect(page.getByLabel('Quantity of Maize seed 5kg')).toHaveValue('1');

    await page.getByRole('button', { name: /Pay ₦2,500.00/ }).click();
    const cash = page.getByLabel('Cash', { exact: true });
    await cash.fill('3000');
    await expect(page.getByText('Change to give: ₦500.00')).toBeVisible();
    await page.getByRole('button', { name: 'Complete sale' }).click();

    await expect(page.getByRole('heading', { name: 'Sale complete' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Print receipt' })).toBeVisible();
    expect(seen.completed).toEqual([{ payments: [{ method: 'CASH', amount: '2500.00' }] }]);
  });

  test('produce is weighed on the keypad and the exact total is shown', async ({ page }) => {
    const seen = await fakeTill(page);
    await page.goto('/sales');
    await page.getByLabel('Opening cash float (₦)').fill('1000');
    await page.getByRole('button', { name: 'Open shift' }).click();
    await page.getByLabel(/Search product/).fill('tomato');
    await page.getByRole('button', { name: /kg · ₦1,200.00/ }).click();
    const pad = page.getByRole('dialog', { name: 'Weigh the item' });
    for (const k of ['2', '.', '5'])
      await pad.getByRole('button', { name: k, exact: true }).click();
    await expect(pad.getByLabel('Line total')).toHaveText('₦3,000.00');
    await pad.getByRole('button', { name: 'Add to cart' }).click();
    await expect(pad).toBeHidden();
    await expect.poll(() => seen.weighed).toEqual([{ lines: [{ productId: 'p2', qty: '2.5' }] }]);
  });

  test('F9 opens payment once the cart has something in it', async ({ page }) => {
    await fakeTill(page);
    await page.goto('/sales');
    await page.getByLabel('Opening cash float (₦)').fill('1000');
    await page.getByRole('button', { name: 'Open shift' }).click();
    await page.getByLabel(/Search product/).fill('maize');
    await page.getByRole('button', { name: /bag · ₦2,500.00/ }).click();
    await expect(page.getByLabel('Quantity of Maize seed 5kg')).toBeVisible();
    await page.keyboard.press('F9');
    await expect(page.getByRole('heading', { name: 'Take payment' })).toBeVisible();
  });
});

test.describe('till layout', () => {
  for (const size of [
    { name: 'phone', width: 390, height: 844 },
    { name: 'tablet', width: 820, height: 1180 },
  ]) {
    test(`the till does not scroll sideways on a ${size.name}`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await fakeTill(page);
      await page.goto('/sales');
      await page.getByLabel('Opening cash float (₦)').fill('1000');
      await page.getByRole('button', { name: 'Open shift' }).click();
      await page.getByLabel(/Search product/).fill('maize');
      await page.getByRole('button', { name: /bag · ₦2,500.00/ }).click();
      await expect(page.getByLabel('Quantity of Maize seed 5kg')).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});
