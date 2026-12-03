import { expect, test, type Page } from '@playwright/test';

/**
 * The purchasing journey of docs/09 §3, in a real browser with the API faked at the network layer and kept stateful:
 * an attendant drafts an order from the reorder list and never sees a price; an Operations Manager approves it, and
 * only then presses the separate Send. Phone width is checked for sideways scroll as well (docs/07 §1).
 */

const attendantRules = [
  { action: 'read', subject: ['Product', 'Category', 'Price', 'Stock', 'Dashboard', 'Report'] },
  { action: ['create', 'read', 'update'], subject: ['PurchaseOrder', 'GoodsReceipt'] },
  { action: ['read', 'update'], subject: 'Notification' },
];
const opsRules = [{ action: 'manage', subject: 'all' }];

type Role = 'STORE_ATTENDANT' | 'OPS_MANAGER';

const orderLine = (priced: boolean) => ({
  id: 'l1',
  lineNo: 1,
  product: { id: 'p1', sku: 'DRENCH-1', name: 'Cattle drench', baseUom: 'ML' },
  pack: { id: 'k1', name: 'Carton of 12', unitsPerPack: '12' },
  qtyPacks: '3',
  qtyReceivedBase: '0',
  qtyReceivedPacks: '0',
  note: null,
  ...(priced ? { unitPrice: '5000.00', lineTotal: '15000.00' } : {}),
});

async function fakePurchasing(page: Page, role: Role, startStatus: string) {
  let status = startStatus;
  const posted: { path: string; body: unknown }[] = [];
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace('/api/v1', '');
    const method = req.method();
    const json = (body: unknown, code = 200) =>
      route.fulfill({ status: code, contentType: 'application/json', body: JSON.stringify(body) });
    const manager = role === 'OPS_MANAGER';
    const order = () => ({
      id: 'po1',
      number: 'PO-2026-000001',
      displayNumber: 'PO-2026-000001',
      revision: 0,
      status,
      vendor: { id: 'v1', name: 'Agro Supplies Ltd', isActive: true },
      deliveryLocation: { id: 'loc-cat', name: 'Cathedral store' },
      deliverToPiggery: false,
      orderDate: '2026-11-23',
      expectedDate: '2026-11-30',
      promisedDate: null,
      notes: null,
      version: 1,
      createdById: 'u-att',
      approvedAt: null,
      sentAt: status === 'SENT' ? '2026-11-23T10:00:00Z' : null,
      confirmedAt: null,
      cancelReason: null,
      splitFlagged: false,
      unpricedLines: 0,
      lines: [orderLine(manager)],
      ...(manager
        ? { subtotal: '15000.00', total: '15000.00', needsAdmin: false, openApprovalId: null }
        : {}),
    });

    if (path === '/csrf') return json({ csrfToken: 'e2e-token' });
    if (path === '/auth/me')
      return json({
        id: manager ? 'u-ops' : 'u-att',
        name: manager ? 'Test Ops' : 'Test Attendant',
        email: 't@example.com',
        phone: null,
        role,
        isAdvisor: false,
        discountLimitPct: null,
        locationIds: manager ? [] : ['loc-cat'],
        unitIds: [],
        totpEnabled: false,
        hasPin: false,
        locked: false,
        pending: [],
        requiresTwoFactor: false,
        abilityRules: [
          ...(manager ? opsRules : attendantRules),
          { action: ['read', 'update'], subject: 'Notification' },
        ],
      });
    if (path === '/locations')
      return json({
        items: [{ id: 'loc-cat', code: 'LOC-CAT', name: 'Cathedral store', type: 'STORE' }],
      });
    if (path === '/notifications/unread-count') return json({ unread: 0 });
    if (path === '/approvals/pending-count') return json({ count: 0 });

    if (path === '/inventory/reorder-list')
      return json({
        items: [
          {
            productId: 'p1',
            sku: 'DRENCH-1',
            name: 'Cattle drench',
            baseUom: 'ML',
            locationId: 'loc-cat',
            locationName: 'Cathedral store',
            qtyOnHand: '10',
            minLevel: '12',
            qtyOnOpenPos: '0',
            pack: { id: 'k1', name: 'Carton of 12', unitsPerPack: '12' },
            suggestion: { packs: '3', qtyBase: '36', avgDailySales: '2' },
            hasVendor: true,
          },
        ],
      });
    if (path === '/inventory/reorder-list/draft-pos' && method === 'POST') {
      posted.push({ path, body: req.postDataJSON() });
      status = 'DRAFT';
      return json({
        orders: [
          {
            id: 'po1',
            number: 'PO-2026-000001',
            vendorId: 'v1',
            locationId: 'loc-cat',
            lineCount: 1,
          },
        ],
        skipped: [],
      });
    }
    if (path === '/purchase-orders/po1' && method === 'GET') return json(order());
    if (path === '/purchase-orders/po1/revisions') return json({ items: [] });
    if (path === '/purchase-orders/po1/messages')
      return json({
        items:
          status === 'SENT'
            ? [
                {
                  id: 'm1',
                  channel: 'EMAIL',
                  toAddress: 'orders@agro.example',
                  subject: 'PO',
                  status: 'QUEUED',
                  lastError: null,
                  createdAt: '2026-11-23T10:00:00Z',
                },
              ]
            : [],
      });
    if (path === '/purchase-orders/po1/submit' && method === 'POST') {
      status = 'PENDING_APPROVAL';
      return json(order());
    }
    if (path === '/purchase-orders/po1/approve' && method === 'POST') {
      posted.push({ path, body: null });
      status = 'APPROVED';
      return json(order());
    }
    if (path === '/purchase-orders/po1/send-preview')
      return json({
        poNumber: 'PO-2026-000001',
        status,
        mode: 'send',
        vendor: {
          id: 'v1',
          name: 'Agro Supplies Ltd',
          emails: ['orders@agro.example'],
          phones: ['+2348031234567'],
        },
        email: {
          to: ['orders@agro.example'],
          cc: ['admin@gdas.example'],
          subject: 'Purchase order PO-2026-000001 from GDAS',
          body: 'Please find the order attached.',
        },
        sms: { to: ['+2348031234567'], body: 'GDAS: Purchase order PO-2026-000001 has been sent.' },
        pdf: null,
      });
    if (path === '/purchase-orders/po1/send' && method === 'POST') {
      posted.push({ path, body: req.postDataJSON() });
      status = 'SENT';
      return json({ status: 'SENT', resent: false, messageIds: ['m1', 'm2'] });
    }
    if (path === '/purchase-orders' && method === 'GET')
      return json({ items: [], page: 1, pageSize: 25, total: 0 });
    return json({ items: [], page: 1, pageSize: 25, total: 0 });
  });
  return posted;
}

const noSidewaysScroll = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true);

test('an attendant drafts an order from the reorder list, sees quantities only, and sends it for approval', async ({
  page,
}) => {
  const posted = await fakePurchasing(page, 'STORE_ATTENDANT', 'DRAFT');
  await page.goto('/inventory');
  // Store staff reach ordering from Inventory; there is no Purchasing link for them.
  await expect(page.getByRole('link', { name: 'Purchasing' })).toHaveCount(0);
  await page
    .getByRole('navigation', { name: 'Inventory sections' })
    .getByRole('link', { name: 'Reorder list' })
    .click();
  await expect(page.getByRole('heading', { name: 'Reorder list' })).toBeVisible();
  await expect(page.getByText('Cattle drench')).toBeVisible();
  // No vendor and no price are shown to an attendant.
  await expect(page.getByRole('columnheader', { name: 'Vendor' })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: /Price/ })).toHaveCount(0);
  await noSidewaysScroll(page);

  await page.getByRole('button', { name: 'Make draft orders (1)' }).click();
  // The result is on the page once the server has answered, so the request has been seen by then.
  await expect(page.getByRole('link', { name: 'PO-2026-000001' })).toBeVisible();
  expect(posted[0]?.body).toEqual({
    items: [{ productId: 'p1', locationId: 'loc-cat', qtyPacks: '3' }],
  });
  await page.getByRole('link', { name: 'PO-2026-000001' }).click();

  await expect(page.getByRole('heading', { name: 'PO-2026-000001' })).toBeVisible();
  await expect(page.getByText('Cattle drench')).toBeVisible();
  await expect(page.getByRole('columnheader', { name: /Price|Total/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await noSidewaysScroll(page);
  await page.getByRole('button', { name: 'Send for approval' }).click();
  await expect(page.getByText(/Waiting for approval/).first()).toBeVisible();
});

test('an Operations Manager approves an order, and it is only sent by the separate Send step', async ({
  page,
}) => {
  const posted = await fakePurchasing(page, 'OPS_MANAGER', 'PENDING_APPROVAL');
  await page.goto('/purchasing/orders/po1');
  await expect(page.getByRole('heading', { name: 'PO-2026-000001' })).toBeVisible();
  await expect(page.getByText('₦15,000.00').first()).toBeVisible();
  await noSidewaysScroll(page);

  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  const approve = page.getByRole('dialog');
  await expect(approve.getByText(/does not send the order/)).toBeVisible();
  await approve.getByRole('button', { name: 'Approve', exact: true }).click();
  // Approved is not sent: the order now offers Send, and nothing has gone to the vendor.
  await expect(page.getByRole('button', { name: 'Send to the vendor', exact: true })).toBeVisible();
  expect(posted.some((p) => p.path.endsWith('/send'))).toBe(false);

  await page.getByRole('button', { name: 'Send to the vendor', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Send PO-2026-000001' })).toBeVisible();
  await expect(page.getByLabel('Subject')).toHaveValue('Purchase order PO-2026-000001 from GDAS');
  await noSidewaysScroll(page);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  const confirm = page.getByRole('dialog');
  await expect(confirm.getByText(/Send PO-2026-000001 to Agro Supplies Ltd\?/)).toBeVisible();
  expect(posted.some((p) => p.path.endsWith('/send'))).toBe(false); // still nothing sent until confirmed
  await confirm.getByRole('button', { name: 'Send now' }).click();

  // Sending takes us back to the order, which now shows the message that was queued.
  await expect(page).toHaveURL(/\/purchasing\/orders\/po1$/);
  await expect(page.getByRole('heading', { name: 'PO-2026-000001', exact: true })).toBeVisible();
  await expect(page.getByText('orders@agro.example')).toBeVisible();
  expect(posted.find((p) => p.path.endsWith('/send'))?.body).toEqual({
    emailTo: ['orders@agro.example'],
    smsTo: ['+2348031234567'],
  });
});
