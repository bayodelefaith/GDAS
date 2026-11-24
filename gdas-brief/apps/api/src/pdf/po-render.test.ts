import { describe, expect, it } from 'vitest';
import { renderTemplate } from './render';

const order = (over: Record<string, unknown> = {}) => ({
  company: {
    legalName: 'Green Development and Agro-Allied Services Limited',
    rcNumber: null,
    addresses: ['Ibadan'],
    phones: [],
    email: null,
    logo: null,
  },
  number: 'PO-2026-000007',
  revised: false,
  orderDate: '24 Nov 2026',
  expectedDate: '1 Dec 2026',
  vendor: { name: 'Agro Supplies Ltd', address: '12 Market Road, Ibadan', contact: 'Mr Okoro' },
  deliverTo: 'Cathedral store',
  paymentTerms: '30 days',
  lines: [
    {
      lineNo: 1,
      name: 'Insecticide X 250 ml',
      pack: 'carton',
      qty: '3',
      unitPrice: '₦108,000.00',
      total: '₦324,000.00',
      note: 'Please include the leaflets',
    },
  ],
  total: '₦324,000.00',
  notes: 'Deliver before noon',
  approvedBy: 'Ada Okafor',
  approvedOn: '24 Nov 2026',
  ...over,
});

describe('purchase order PDF (docs/07 §4)', () => {
  it('prints what a vendor needs: number, vendor, where to deliver, the lines with prices, the total and who authorised it', () => {
    const html = renderTemplate('PURCHASE_ORDER', order());
    for (const text of [
      'PO-2026-000007',
      'Agro Supplies Ltd',
      '12 Market Road, Ibadan',
      'Mr Okoro',
      'Cathedral store',
      '1 Dec 2026',
      '30 days',
      'Insecticide X 250 ml',
      'carton',
      '₦108,000.00',
      '₦324,000.00',
      'Please include the leaflets',
      'Deliver before noon',
      'Authorised by Ada Okafor on 24 Nov 2026',
    ])
      expect(html, text).toContain(text);
  });

  it('a revised order says so', () => {
    expect(
      renderTemplate('PURCHASE_ORDER', order({ revised: true, number: 'PO-2026-000007/R1' })),
    ).toContain('(revised)');
    expect(renderTemplate('PURCHASE_ORDER', order())).not.toContain('(revised)');
  });

  it('leaves out parts it does not have, without printing blanks or the word undefined', () => {
    const html = renderTemplate(
      'PURCHASE_ORDER',
      order({
        expectedDate: null,
        paymentTerms: null,
        notes: null,
        vendor: { name: 'Plain Co', address: null, contact: null },
        approvedOn: null,
      }),
    );
    expect(html).not.toMatch(/undefined|null/);
    expect(html).not.toContain('Delivery wanted by');
    expect(html).not.toContain('Payment terms');
    expect(html).not.toContain('Attention');
    expect(html).toContain('Plain Co');
  });

  it('escapes anything typed by a person, so a vendor called with markup prints as text', () => {
    const html = renderTemplate(
      'PURCHASE_ORDER',
      order({
        vendor: { name: '<script>alert(1)</script>', address: null, contact: null },
        notes: '<b>bold</b>',
      }),
    );
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<b>bold</b>');
  });

  it('never carries what the goods cost the business, only what the vendor charges', () => {
    const text = renderTemplate('PURCHASE_ORDER', order()).replace(/<style[\s\S]*?<\/style>/g, '');
    expect(text).not.toMatch(/margin|profit|average cost|selling price/i);
  });
});
