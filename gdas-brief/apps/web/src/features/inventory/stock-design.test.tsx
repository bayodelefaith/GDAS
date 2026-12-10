import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveCsv } from '@/lib/csv';
import { meOf, mockApi, renderAt } from '@/test/mockApi';

vi.mock('@/lib/csv', () => ({ saveCsv: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const row = (over: Record<string, unknown> = {}) => ({
  productId: 'p1',
  name: 'Glyphosate 41% SL, 1 L',
  sku: 'AGC-GLY-1L',
  category: 'Agrochemicals',
  baseUom: 'BOTTLE',
  locationId: 'loc-oda',
  locationName: 'Oda store',
  qtyOnHand: '4',
  packBreakdown: '',
  minLevel: '24',
  isLow: true,
  level: 'OUT_SOON',
  sellingPrice: '5500.00',
  otherStores: [{ locationName: 'Cathedral store', qtyOnHand: '31' }],
  expiredBatchCount: 0,
  nearExpiryBatchCount: 0,
  hasBlockedBatch: false,
  nearestExpiry: null,
  ...over,
});
const rows = [
  row(),
  row({
    productId: 'p2',
    name: 'Oxytetracycline 100 ml',
    sku: 'VET-OXY-100',
    qtyOnHand: '9',
    minLevel: '15',
    level: 'LOW',
    sellingPrice: '2800.00',
    otherStores: [{ locationName: 'Cathedral store', qtyOnHand: '22' }],
  }),
  row({
    productId: 'p3',
    name: 'Broiler starter 25 kg',
    sku: 'FED-BRS-25',
    qtyOnHand: '46',
    minLevel: '20',
    isLow: false,
    level: null,
    sellingPrice: '16800.00',
    otherStores: [{ locationName: 'Cathedral store', qtyOnHand: '11' }],
  }),
  row({
    productId: 'p4',
    name: 'Knapsack sprayer 16 L',
    sku: 'EQP-KNP-16',
    qtyOnHand: '0',
    minLevel: '5',
    level: 'OUT',
    sellingPrice: null,
    otherStores: [],
  }),
];
const listed = (items: object[] = rows) => ({
  items,
  page: 1,
  pageSize: 50,
  total: items.length,
  counts: { all: 412, ok: 401, low: 9, outSoon: 2 },
});
const locations = {
  'GET /locations': {
    items: [
      { id: 'loc-oda', code: 'LOC-ODA', name: 'Oda store', type: 'STORE' },
      { id: 'loc-cat', code: 'LOC-CAT', name: 'Cathedral store', type: 'STORE' },
    ],
  },
};
const ops = {
  'GET /auth/me': meOf('OPS_MANAGER'),
  'GET /approvals/pending-count': { count: 0 },
  'GET /categories': { items: [] },
  ...locations,
};
const attendant = {
  'GET /auth/me': meOf('STORE_ATTENDANT', { locationIds: ['loc-oda'] }),
  'GET /categories': { items: [] },
  ...locations,
};

describe('the status tiles', () => {
  it('count what matches the other filters, whatever status is chosen, and show which one is pressed', async () => {
    mockApi({ ...ops, 'GET /stock': listed() });
    renderAt('/inventory');
    await screen.findByRole('table');
    const tiles = within(screen.getByRole('group', { name: 'Show items by status' }));
    // templates/inventory.html: products in stock, low stock (low, out soon and out together), expiring in 30 days.
    expect(tiles.getByRole('button', { name: /Products in stock\s*412/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(tiles.getByRole('button', { name: /▲ Low stock\s*11/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(tiles.getByRole('button', { name: /Expiring in 30 days/ })).toBeInTheDocument();
  });

  it('filter the list: pressing Low asks the server for low items and presses that filter and the Low stock tile', async () => {
    const user = userEvent.setup();
    const seen: (string | null)[] = [];
    mockApi({
      ...ops,
      'GET /stock': ({ url }: { url: URL }) => {
        seen.push(url.searchParams.get('status'));
        return listed();
      },
    });
    renderAt('/inventory');
    await screen.findByRole('table');
    await user.click(screen.getByRole('button', { name: '▲ Low' }));
    await waitFor(() => expect(seen).toContain('LOW'));
    expect(screen.getByRole('button', { name: '▲ Low' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /▲ Low stock/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: /Products in stock/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(seen[0]).toBeNull();
    // Going back to "Products in stock" shows the list it already has; the tile is pressed again.
    await user.click(screen.getByRole('button', { name: /Products in stock/ }));
    expect(screen.getByRole('button', { name: /Products in stock/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('open on "everything at or below its reorder level" when the dashboard sends you there, and say so', async () => {
    const seen: (string | null)[] = [];
    mockApi({
      ...ops,
      'GET /stock': ({ url }: { url: URL }) => {
        seen.push(url.searchParams.get('status'));
        return listed();
      },
    });
    renderAt('/inventory?status=ATTENTION');
    expect(
      await screen.findByText(/Showing everything at or below its reorder level/),
    ).toBeInTheDocument();
    expect(seen[0]).toBe('ATTENTION');
    expect(screen.getByRole('button', { name: /Products in stock/ })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    // The older link still works.
    expect(screen.getByRole('button', { name: 'Show all' })).toBeInTheDocument();
  });

  it('treat the older ?lowOnly=true link as the same thing', async () => {
    const seen: (string | null)[] = [];
    mockApi({
      ...ops,
      'GET /stock': ({ url }: { url: URL }) => {
        seen.push(url.searchParams.get('status'));
        return listed();
      },
    });
    renderAt('/inventory?lowOnly=true');
    await screen.findByText(/Showing everything at or below its reorder level/);
    expect(seen[0]).toBe('ATTENTION');
  });
});

describe('the table', () => {
  it('shows a status chip with a symbol and a word for each level', async () => {
    mockApi({ ...ops, 'GET /stock': listed() });
    renderAt('/inventory');
    const table = within(await screen.findByRole('table'));
    const chip = (name: string, word: string) =>
      expect(
        within(table.getByRole('row', { name: new RegExp(name) })).getByText(word),
      ).toBeInTheDocument();
    chip('Glyphosate', 'Out soon');
    chip('Oxytetracycline', 'Low');
    chip('Broiler', 'OK');
    chip('Knapsack', 'Out');
  });

  it('has the design columns: reorder level, the other store named in its header, price and a ledger link', async () => {
    mockApi({ ...ops, 'GET /stock': listed() });
    renderAt('/inventory');
    const table = within(await screen.findByRole('table'));
    for (const name of [
      'Product',
      'Nearest expiry',
      'Status',
      'On hand',
      'Reorder at',
      'Cathedral store',
      'Price',
    ])
      expect(table.getByRole('columnheader', { name })).toBeInTheDocument();
    const first = within(table.getByRole('row', { name: /Glyphosate/ }));
    expect(first.getByText('AGC-GLY-1L')).toBeInTheDocument();
    expect(first.getByText('24')).toBeInTheDocument();
    expect(first.getByText('31')).toBeInTheDocument();
    expect(first.getByText('₦5,500.00')).toBeInTheDocument();
    expect(first.getByRole('link', { name: /Ledger/ })).toHaveAttribute(
      'href',
      '/inventory/products/p1',
    );
    const sprayer = within(table.getByRole('row', { name: /Knapsack/ }));
    expect(sprayer.getAllByText('—').length).toBeGreaterThanOrEqual(2); // no price set, nothing at the other store
  });

  it('says that stock is calculated from movements, never typed in', async () => {
    mockApi({ ...ops, 'GET /stock': listed() });
    renderAt('/inventory');
    expect(
      await screen.findByText(/stock is calculated from movements, never typed in/),
    ).toBeInTheDocument();
  });

  it('puts a lock note where cost would be for a role that does not get it, and none for one that does', async () => {
    mockApi({ ...attendant, 'GET /stock': listed() });
    const { unmount } = renderAt('/inventory');
    expect(
      await screen.findByText(/Average cost and stock value aren't sent to your role/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Average cost' })).not.toBeInTheDocument();
    unmount();
    vi.unstubAllGlobals();
    mockApi({
      ...ops,
      'GET /stock': listed(rows.map((r) => ({ ...r, avgCost: '4312.50', stockValue: '17250.00' }))),
    });
    renderAt('/inventory');
    expect(await screen.findByRole('columnheader', { name: 'Average cost' })).toBeInTheDocument();
    expect(screen.queryByText(/aren't sent to your role/)).not.toBeInTheDocument();
  });

  it('offers the header actions to those who may use them', async () => {
    mockApi({ ...ops, 'GET /stock': listed() });
    renderAt('/inventory');
    expect(await screen.findByRole('link', { name: 'Start stock count' })).toHaveAttribute(
      'href',
      '/inventory/counts/new',
    );
    // The same link is also a tab in the inventory strip.
    expect(
      screen
        .getAllByRole('link', { name: 'Receive goods' })
        .some((a) => a.getAttribute('href') === '/purchasing/receiving'),
    ).toBe(true);
  });
});

describe('selecting rows and the bulk bar', () => {
  it('shows no bar until a row is ticked, then how many are selected; select-all ticks the page; Clear empties it', async () => {
    const user = userEvent.setup();
    mockApi({ ...ops, 'GET /stock': listed() });
    renderAt('/inventory');
    await screen.findByRole('table');
    expect(screen.queryByRole('region', { name: 'Bulk actions' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Select Glyphosate 41% SL, 1 L' }));
    const bar = within(screen.getByRole('region', { name: 'Bulk actions' }));
    expect(bar.getByText('1 selected')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Select all on this page' }));
    expect(bar.getByText('4 selected')).toBeInTheDocument();
    await user.click(bar.getByRole('button', { name: 'Clear' }));
    expect(screen.queryByRole('region', { name: 'Bulk actions' })).not.toBeInTheDocument();
  });

  it('offers a manager all three actions, and a cashier only what they may do (no reorder levels)', async () => {
    const user = userEvent.setup();
    mockApi({ ...ops, 'GET /stock': listed() });
    const { unmount } = renderAt('/inventory');
    await user.click(await screen.findByRole('checkbox', { name: 'Select all on this page' }));
    for (const name of ['Draft purchase order', 'Request transfer', 'Set reorder level'])
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    unmount();
    vi.unstubAllGlobals();
    mockApi({ ...attendant, 'GET /stock': listed() });
    renderAt('/inventory');
    await user.click(await screen.findByRole('checkbox', { name: 'Select all on this page' }));
    expect(screen.getByRole('button', { name: 'Draft purchase order' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Request transfer' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set reorder level' })).not.toBeInTheDocument();
  });

  it('"Draft purchase order" opens the reorder list with just the ticked products ticked', async () => {
    const user = userEvent.setup();
    mockApi({
      ...ops,
      'GET /stock': listed(),
      'GET /inventory/reorder-list': {
        items: [
          {
            productId: 'p1',
            sku: 'AGC-GLY-1L',
            name: 'Glyphosate 41% SL, 1 L',
            baseUom: 'BOTTLE',
            locationId: 'loc-oda',
            locationName: 'Oda store',
            qtyOnHand: '4',
            minLevel: '24',
            qtyOnOpenPos: '0',
            pack: null,
            suggestion: { packs: '2', qtyBase: '24', avgDailySales: '1' },
            vendor: null,
            price: null,
          },
          {
            productId: 'p2',
            sku: 'VET-OXY-100',
            name: 'Oxytetracycline 100 ml',
            baseUom: 'BOTTLE',
            locationId: 'loc-oda',
            locationName: 'Oda store',
            qtyOnHand: '9',
            minLevel: '15',
            qtyOnOpenPos: '0',
            pack: null,
            suggestion: { packs: '1', qtyBase: '12', avgDailySales: '1' },
            vendor: null,
            price: null,
          },
        ],
      },
    });
    renderAt('/inventory');
    await user.click(
      await screen.findByRole('checkbox', { name: 'Select Glyphosate 41% SL, 1 L' }),
    );
    await user.click(screen.getByRole('checkbox', { name: 'Select Knapsack sprayer 16 L' }));
    await user.click(screen.getByRole('button', { name: 'Draft purchase order' }));
    expect(await screen.findByRole('heading', { name: 'Reorder list' })).toBeInTheDocument();
    const note = await screen.findByText(/of the 2 products you chose on the stock page/);
    expect(note).toHaveTextContent(
      '1 of the 2 products you chose on the stock page is ticked below. 1 is not at the reorder level yet, so it is not on this list.',
    );
    const boxes = await screen.findAllByRole('checkbox');
    expect(boxes.filter((b) => (b as HTMLInputElement).checked)).toHaveLength(1);
  });

  it('"Request transfer" opens the transfer form with the ticked products, asking from the other store into this one', async () => {
    const user = userEvent.setup();
    mockApi({ ...ops, 'GET /stock': listed() });
    renderAt('/inventory');
    await user.click(
      await screen.findByRole('checkbox', { name: 'Select Glyphosate 41% SL, 1 L' }),
    );
    await user.click(screen.getByRole('button', { name: 'Request transfer' }));
    expect(await screen.findByText('Glyphosate 41% SL, 1 L')).toBeInTheDocument();
    expect(screen.getByLabelText(/^From/)).toHaveValue('loc-cat'); // the other store sends
    expect(screen.getByLabelText(/^To/)).toHaveValue('loc-oda'); // into the one on screen
  });

  it('"Set reorder level" keeps the settings of other places and changes only the ticked ones', async () => {
    const user = userEvent.setup();
    const calls = mockApi({
      ...ops,
      'GET /stock': listed(),
      'GET /products/p1/reorder-settings': {
        items: [
          { locationId: 'loc-oda', minLevel: '24', reorderQty: '48', coverDays: 14 },
          { locationId: 'loc-cat', minLevel: '30', reorderQty: null, coverDays: null },
        ],
      },
      'PUT /products/p1/reorder-settings': { items: [] },
    });
    renderAt('/inventory');
    await user.click(
      await screen.findByRole('checkbox', { name: 'Select Glyphosate 41% SL, 1 L' }),
    );
    await user.click(screen.getByRole('button', { name: 'Set reorder level' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Set reorder level' }));
    await user.type(dialog.getByLabelText('Reorder level'), '36');
    await user.click(dialog.getByRole('button', { name: 'Save level' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
      settings: [
        { locationId: 'loc-cat', minLevel: '30', reorderQty: null, coverDays: null }, // untouched
        { locationId: 'loc-oda', minLevel: '36', reorderQty: '48', coverDays: 14 }, // changed, the rest kept
      ],
    });
  });
});

describe('Export', () => {
  it('saves the rows on screen, without cost columns for a role the server sent no cost', async () => {
    const user = userEvent.setup();
    mockApi({ ...attendant, 'GET /stock': listed([row()]) });
    renderAt('/inventory');
    await screen.findByRole('table');
    await user.click(screen.getByRole('button', { name: 'Export' }));
    expect(saveCsv).toHaveBeenCalledWith(
      'stock-on-hand.csv',
      ['Product', 'SKU', 'Category', 'Location', 'On hand', 'Unit', 'Reorder at', 'Nearest expiry'],
      [
        [
          'Glyphosate 41% SL, 1 L',
          'AGC-GLY-1L',
          'Agrochemicals',
          'Oda store',
          '4',
          'bottle',
          '24',
          null,
        ],
      ],
    );
  });

  it('adds average cost and value when the server sent them', async () => {
    const user = userEvent.setup();
    mockApi({
      ...ops,
      'GET /stock': listed([row({ avgCost: '4100.0000', stockValue: '16400.00' })]),
    });
    renderAt('/inventory');
    await screen.findByRole('table');
    await user.click(screen.getByRole('button', { name: 'Export' }));
    const [, head, body] = vi.mocked(saveCsv).mock.calls.at(-1)!;
    expect(head.slice(-2)).toEqual(['Average cost', 'Value']);
    expect(body[0]?.slice(-2)).toEqual(['4100.0000', '16400.00']);
  });
});
