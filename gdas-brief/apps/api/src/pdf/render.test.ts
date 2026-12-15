import { describe, expect, it } from 'vitest';
import { renderTemplate } from './render';

const company = {
  legalName: 'Green Development and Agro-Allied Services Limited',
  rcNumber: 'RC 123456',
  addresses: ['12 Market Road, Akure'],
  phones: ['0803 000 0000', '0805 000 0000'],
  email: 'hello@gdas.example',
  logo: null,
};

/** The words on the page, without the stylesheet (which legitimately says "margin"). */
const printed = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, '');

const receipt = (over: Record<string, unknown> = {}) => ({
  width: '80',
  narrow: false,
  innerWidth: 74,
  company,
  store: 'Cathedral store',
  number: 'CAT-R-2026-000042',
  dateTime: '19 Nov 2026, 14:05',
  cashier: 'Ngozi',
  customerName: 'Ade Farmer',
  reprint: false,
  reprintNumber: null,
  lines: [
    {
      name: 'Maize seed (25 kg bag)',
      qtyText: '2',
      unitPrice: '₦2,000.00',
      discount: null,
      total: '₦4,000.00',
    },
    {
      name: 'Tomatoes',
      qtyText: '2.345',
      unitPrice: '₦850.00',
      discount: '₦50.00',
      total: '₦1,943.25',
    },
  ],
  subtotal: '₦6,043.25',
  discountTotal: null,
  total: '₦5,943.25',
  payments: [
    { label: 'Transfer', reference: 'TRF-77', amount: '₦3,000.00' },
    { label: 'Cash', reference: null, amount: '₦2,943.25' },
  ],
  change: null,
  credit: null,
  returnsPolicy: 'Please keep this receipt.',
  ...over,
});

describe('receipt template (docs/07 §4)', () => {
  it('prints everything a receipt must carry', () => {
    const html = renderTemplate('RECEIPT', receipt());
    for (const text of [
      'Green Development and Agro-Allied Services Limited',
      'RC 123456',
      '12 Market Road, Akure',
      '0803 000 0000 · 0805 000 0000',
      'Cathedral store',
      'CAT-R-2026-000042',
      '19 Nov 2026, 14:05',
      'Ngozi',
      'Ade Farmer',
      'Maize seed (25 kg bag)',
      '2 x ₦2,000.00',
      '2.345 x ₦850.00',
      '₦5,943.25',
      'Transfer (TRF-77)',
      'Thank you for shopping with us.',
      'Please keep this receipt.',
    ]) {
      expect(html, text).toContain(text);
    }
  });

  it("prints the store's own address and phone when they are set", () => {
    const html = printed(
      renderTemplate(
        'RECEIPT',
        receipt({
          store: 'Ikeja store',
          storeAddress: '5 Allen Avenue, Ikeja',
          storePhone: '0803 111 2222',
        }),
      ),
    );
    expect(html).toContain('5 Allen Avenue, Ikeja');
    expect(html).toContain('0803 111 2222');
    expect(printed(renderTemplate('RECEIPT', receipt()))).not.toContain('Allen');
  });

  it('never mentions cost, margin or profit', () => {
    expect(printed(renderTemplate('RECEIPT', receipt())).toLowerCase()).not.toMatch(
      /cost|margin|profit/,
    );
  });

  it('escapes anything a person typed, so a name cannot inject markup', () => {
    const html = renderTemplate(
      'RECEIPT',
      receipt({
        customerName: '<script>alert(1)</script>',
        lines: [
          {
            name: '"><img src=x onerror=alert(1)>',
            qtyText: '1',
            unitPrice: '₦1.00',
            discount: null,
            total: '₦1.00',
          },
        ],
      }),
    );
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;');
  });

  it('shows the discount, change and credit parts only when there are some', () => {
    const plain = renderTemplate('RECEIPT', receipt());
    expect(plain).not.toContain('Change');
    expect(plain).not.toContain('On credit');
    expect(plain).not.toContain('Subtotal'); // the subtotal and bill-discount rows appear only with a bill discount

    const full = renderTemplate(
      'RECEIPT',
      receipt({
        discountTotal: '₦50.00',
        change: '₦700.00',
        credit: { amount: '₦7,000.00', newBalance: '₦47,000.00' },
        lines: [
          { name: 'Item', qtyText: '1', unitPrice: '₦100.00', discount: '₦5.00', total: '₦95.00' },
        ],
      }),
    );
    expect(full).toContain('Change');
    expect(full).toContain('₦700.00');
    expect(full).toContain('On credit');
    expect(full).toContain('Balance owed');
    expect(full).toContain('₦47,000.00');
    expect(full).toContain('-₦5.00'); // a line discount
    expect(full).toContain('-₦50.00'); // the bill discount
    expect(full).toContain('Subtotal');
  });

  it('marks a reprint, with its number, and only a reprint', () => {
    expect(renderTemplate('RECEIPT', receipt())).not.toContain('REPRINT');
    expect(renderTemplate('RECEIPT', receipt({ reprint: true, reprintNumber: 2 }))).toContain(
      'REPRINT #2',
    );
  });

  it('sizes the paper for 58 and 80 mm printers', () => {
    expect(renderTemplate('RECEIPT', receipt({ width: '80', innerWidth: 74 }))).toContain(
      'size: 80mm auto',
    );
    const narrow = renderTemplate(
      'RECEIPT',
      receipt({ width: '58', narrow: true, innerWidth: 54 }),
    );
    expect(narrow).toContain('size: 58mm auto');
    expect(narrow).toContain('width: 54mm');
  });

  it('still renders with only the bare minimum (no customer, no logo, no policy)', () => {
    const html = renderTemplate(
      'RECEIPT',
      receipt({
        customerName: null,
        returnsPolicy: null,
        company: { ...company, rcNumber: null, addresses: [], phones: [], email: null },
      }),
    );
    expect(html).toContain('CAT-R-2026-000042');
    expect(html).not.toContain('Customer');
    expect(html).not.toContain('RC ');
  });

  it('inlines a logo when there is one', () => {
    expect(
      renderTemplate(
        'RECEIPT',
        receipt({ company: { ...company, logo: 'data:image/png;base64,AAAA' } }),
      ),
    ).toContain('src="data:image/png;base64,AAAA"');
  });
});

describe('payment receipt, invoice and statement', () => {
  it('payment receipt lists what it paid off and what is still owed', () => {
    const html = renderTemplate('PAYMENT_RECEIPT', {
      company,
      number: 'RCP-2026-000007',
      date: '19 Nov 2026',
      customer: { name: 'Ade Farmer' },
      method: 'Transfer',
      reference: 'TRF-9',
      amount: '₦70,000.00',
      allocations: [
        { invoice: 'INV-2026-000001', amount: '₦40,000.00' },
        { invoice: 'INV-2026-000002', amount: '₦30,000.00' },
      ],
      onAccount: '₦5,000.00',
      balance: '₦20,000.00',
    });
    for (const t of [
      'RCP-2026-000007',
      'Ade Farmer',
      'TRF-9',
      '₦70,000.00',
      'INV-2026-000001',
      'INV-2026-000002',
      'Kept on account: ₦5,000.00',
      '₦20,000.00',
    ]) {
      expect(html, t).toContain(t);
    }
  });

  it('invoice shows lines, paid and balance, and the bank details with their line breaks', () => {
    const html = renderTemplate('INVOICE', {
      company,
      number: 'INV-2026-000003',
      issueDate: '19 Nov 2026',
      dueDate: '19 Dec 2026',
      customer: { name: 'Ade Farmer', phone: '+2348031234567', address: '1 Farm Road' },
      lines: [{ name: 'Maize seed', qtyText: '5', unitPrice: '₦2,000.00', total: '₦10,000.00' }],
      amount: '₦10,000.00',
      amountPaid: '₦4,000.00',
      balance: '₦6,000.00',
      bankDetails: 'GDAS Ltd\nAccount 0123456789',
    });
    for (const t of [
      'INV-2026-000003',
      '19 Dec 2026',
      'Maize seed',
      '₦4,000.00',
      '₦6,000.00',
      'How to pay',
      'Account 0123456789',
    ]) {
      expect(html, t).toContain(t);
    }
    expect(printed(html).toLowerCase()).not.toMatch(/cost|profit|margin/);
  });

  it('statement shows opening, each line with a running balance, closing and ageing', () => {
    const html = renderTemplate('STATEMENT', {
      company,
      customer: { name: 'Ade Farmer', phone: '+2348031234567' },
      period: 'All activity',
      printed: '21 Nov 2026',
      opening: '₦0.00',
      lines: [
        {
          date: '1 Nov 2026',
          label: 'Invoice INV-1',
          debit: '₦1,000.00',
          credit: '',
          balance: '₦1,000.00',
        },
        {
          date: '5 Nov 2026',
          label: 'Payment RCP-1',
          debit: '',
          credit: '₦400.00',
          balance: '₦600.00',
        },
      ],
      closing: '₦600.00',
      aging: [
        { label: 'Not yet due', amount: '₦600.00' },
        { label: '1–30 days', amount: '₦0.00' },
      ],
    });
    for (const t of [
      'Opening balance',
      'Invoice INV-1',
      'Payment RCP-1',
      'Closing balance',
      '₦600.00',
      'Not yet due',
      '1–30 days',
    ]) {
      expect(html, t).toContain(t);
    }
  });
});
