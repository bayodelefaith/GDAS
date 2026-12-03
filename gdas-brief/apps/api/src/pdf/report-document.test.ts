import { describe, expect, it } from 'vitest';
import type { ReportResult } from '../reports/sales-reports';
import { renderTemplate } from './render';
import { formatCell, reportDocument } from './report-document';

const company = {
  legalName: 'Green Development and Agro-Allied Services Limited',
  addresses: [],
  phones: [],
  logo: null,
};
const printed = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, '');

const result = (over: Partial<ReportResult> = {}): ReportResult => ({
  key: 'finance.pnl',
  title: 'Profit and loss by unit',
  from: '2026-11-01',
  to: '2026-11-30',
  columns: [
    { key: 'unit', label: 'Unit', type: 'text' },
    { key: 'revenue', label: 'Revenue', type: 'money' },
    { key: 'kg', label: 'Sold', type: 'qty' },
    { key: 'margin', label: 'Margin', type: 'percent' },
  ],
  rows: [
    { unit: 'Cathedral store', revenue: '1234567.5', kg: '1250.500', margin: '23.456' },
    { unit: 'Oda store <b>', revenue: '-200', kg: null, margin: null },
  ],
  totals: { unit: null, revenue: '1234367.50', kg: '1250.5', margin: null },
  ...over,
});

describe('a report printed as a PDF', () => {
  it('formats every cell the way the screens do', () => {
    expect(formatCell('1234567.5', 'money')).toBe('₦1,234,567.50');
    expect(formatCell('-200', 'money')).toBe('-₦200.00');
    expect(formatCell('1250.500', 'qty')).toBe('1,250.5');
    expect(formatCell('3.000', 'qty')).toBe('3');
    expect(formatCell('23.456', 'percent')).toBe('23.5%');
    expect(formatCell('2026-11-19', 'date')).toBe('19 Nov 2026');
    expect(formatCell(null, 'money')).toBe('—');
    expect(formatCell('Week 47', 'text')).toBe('Week 47');
  });

  it('carries the title, the period, who prepared it, the rows and a totals row', () => {
    const d = reportDocument(result(), {
      preparedBy: 'Demo Admin',
      at: new Date('2026-12-03T10:00:00Z'),
    });
    expect(d.period).toBe('1 Nov 2026 to 30 Nov 2026');
    expect(d.preparedAt).toBe('3 Dec 2026, 11:00');
    expect(d.columns.map((c) => c.cls)).toEqual(['', 'num', 'num', 'num']);
    expect(d.rows[0]!.map((c) => c.text)).toEqual([
      'Cathedral store',
      '₦1,234,567.50',
      '1,250.5',
      '23.5%',
    ]);
    expect(d.totals!.map((c) => c.text)).toEqual(['Total', '₦1,234,367.50', '1,250.5', '—']);
    expect(d.landscape).toBe(false);
  });

  it('turns the page sideways for a wide table', () => {
    const wide = result({
      columns: Array.from({ length: 8 }, (_, i) => ({
        key: `c${i}`,
        label: `C${i}`,
        type: 'money' as const,
      })),
      rows: [],
      totals: undefined,
    });
    const d = reportDocument(wide, { preparedBy: 'A', at: new Date() });
    expect(d.landscape).toBe(true);
    expect(renderTemplate('REPORT', { ...d, company })).toContain('size: A4 landscape');
  });

  it('renders, escaping anything typed, and says so when there is nothing to show', () => {
    const d = reportDocument(result(), {
      preparedBy: 'Demo Admin',
      at: new Date(),
      filters: [{ label: 'Place', value: 'Cathedral store' }],
    });
    const html = printed(renderTemplate('REPORT', { ...d, company }));
    expect(html).toContain('Profit and loss by unit');
    expect(html).toContain('₦1,234,567.50');
    expect(html).toContain('Place');
    expect(html).toContain('Oda store &lt;b&gt;');
    expect(html).not.toContain('<b>');
    const empty = reportDocument(result({ rows: [], totals: undefined }), {
      preparedBy: 'A',
      at: new Date(),
    });
    expect(printed(renderTemplate('REPORT', { ...empty, company }))).toContain(
      'Nothing to show for this period.',
    );
  });
});

describe('a supply order printed as a PDF', () => {
  const order = (withMoney: boolean, ownStore = false) => ({
    company,
    number: 'SUP-2026-000004',
    orderedOn: '2 Dec 2026',
    destination: ownStore ? 'Cathedral store' : 'Mama Put Kitchens',
    ownStore,
    address: null,
    status: 'Delivered',
    deliveredOn: '3 Dec 2026, 10:00',
    withMoney,
    priceHead: ownStore ? 'Cost per kg' : 'Price per kg',
    amountHead: ownStore ? 'Value at cost' : 'Amount',
    lines: [
      {
        lineNo: 1,
        name: 'Tomatoes',
        ordered: '100',
        sent: '95',
        accepted: '90',
        ...(withMoney ? { perKg: '₦850.00', amount: '₦76,500.00' } : {}),
      },
    ],
    total: withMoney ? '₦76,500.00' : null,
    totals: { ordered: '100', sent: '95' },
  });

  it('shows each item, the quantities, the price and the amount to the managers', () => {
    const html = printed(renderTemplate('SUPPLY_ORDER', order(true)));
    expect(html).toContain('Tomatoes');
    expect(html).toContain('Price per kg');
    expect(html).toContain('₦76,500.00');
    expect(html).not.toContain('not a sale');
  });

  it('shows quantities only to the supply officer', () => {
    const html = printed(renderTemplate('SUPPLY_ORDER', order(false)));
    expect(html).toContain('Accepted (kg)');
    expect(html).toContain('90');
    expect(html).not.toContain('₦');
    expect(html).not.toContain('Price per kg');
  });

  it('says a delivery to our own store is at cost and not a sale', () => {
    const html = printed(renderTemplate('SUPPLY_ORDER', order(true, true)));
    expect(html).toContain('Value at cost');
    expect(html).toContain('This is not a sale and is not counted as revenue.');
  });
});
