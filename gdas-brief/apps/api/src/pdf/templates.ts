/**
 * Document templates (docs/07 §4). Handlebars sources kept as TypeScript strings so they travel with the compiled code
 * (no asset copying in the build). Every value is pre-formatted by the data builders, and `{{ }}` escapes it, so a
 * customer called `<script>` prints as text. No template ever receives cost or profit figures.
 */

const COMPANY_PARTIAL = `
<header class="company">
  {{#if company.logo}}<img class="logo" src="{{company.logo}}" alt="">{{/if}}
  <div class="legal">{{company.legalName}}</div>
  {{#if company.rcNumber}}<div class="small">RC {{company.rcNumber}}</div>{{/if}}
  {{#each company.addresses}}<div class="small">{{this}}</div>{{/each}}
  {{#if company.phones.length}}<div class="small">{{#each company.phones}}{{this}}{{#unless @last}} · {{/unless}}{{/each}}</div>{{/if}}
  {{#if company.email}}<div class="small">{{company.email}}</div>{{/if}}
</header>`;

const A4_CSS = `
  @page { size: A4; margin: 15mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 12px; color: #111; margin: 0; }
  .company { text-align: left; margin-bottom: 14px; }
  .company .legal { font-size: 16px; font-weight: 700; }
  .small { font-size: 11px; color: #444; }
  h1 { font-size: 20px; margin: 0 0 10px; }
  table { width: 100%; border-collapse: collapse; margin: 10px 0; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #ddd; }
  th { background: #f3f3f3; font-size: 11px; text-transform: uppercase; letter-spacing: .03em; }
  .num { text-align: right; white-space: nowrap; }
  .meta td { border: 0; padding: 2px 8px 2px 0; }
  .totals td { border: 0; padding: 3px 8px; }
  .totals .label { text-align: right; color: #444; }
  .totals .grand td { font-weight: 700; font-size: 14px; border-top: 2px solid #111; }
  .logo { max-height: 56px; max-width: 160px; display: block; margin-bottom: 6px; }
  .note { margin-top: 18px; font-size: 11px; color: #444; white-space: pre-line; }
`;

export const RECEIPT_TEMPLATE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Receipt {{number}}</title>
<style>
  @page { size: {{width}}mm auto; margin: 2mm; }
  * { box-sizing: border-box; }
  body { font-family: "Courier New", monospace; font-size: {{#if narrow}}10px{{else}}11px{{/if}}; color: #000; margin: 0 auto; width: {{innerWidth}}mm; }
  .center { text-align: center; }
  .legal { font-weight: 700; font-size: 1.15em; }
  .small { font-size: .9em; }
  .logo { max-width: 60%; max-height: 40px; }
  hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
  .row { display: flex; justify-content: space-between; gap: 6px; }
  .item { margin: 3px 0; }
  .item .name { font-weight: 700; }
  .item .detail { display: flex; justify-content: space-between; }
  .total { font-weight: 700; font-size: 1.2em; }
  .reprint { text-align: center; font-weight: 700; border: 1px solid #000; padding: 2px; margin: 4px 0; letter-spacing: .1em; }
  .policy { font-size: .85em; margin-top: 6px; }
</style></head>
<body>
  <div class="center">
    {{#if company.logo}}<img class="logo" src="{{company.logo}}" alt=""><br>{{/if}}
    <div class="legal">{{company.legalName}}</div>
    {{#if company.rcNumber}}<div class="small">RC {{company.rcNumber}}</div>{{/if}}
    {{#each company.addresses}}<div class="small">{{this}}</div>{{/each}}
    {{#if company.phones.length}}<div class="small">{{#each company.phones}}{{this}}{{#unless @last}} · {{/unless}}{{/each}}</div>{{/if}}
    <div>{{store}}</div>
    {{#if storeAddress}}<div class="small">{{storeAddress}}</div>{{/if}}
    {{#if storePhone}}<div class="small">{{storePhone}}</div>{{/if}}
  </div>
  {{#if reprint}}<div class="reprint">REPRINT{{#if reprintNumber}} #{{reprintNumber}}{{/if}}</div>{{/if}}
  <hr>
  <div class="row"><span>Receipt</span><span>{{number}}</span></div>
  <div class="row"><span>Date</span><span>{{dateTime}}</span></div>
  <div class="row"><span>Cashier</span><span>{{cashier}}</span></div>
  {{#if customerName}}<div class="row"><span>Customer</span><span>{{customerName}}</span></div>{{/if}}
  <hr>
  {{#each lines}}
  <div class="item">
    <div class="name">{{name}}</div>
    <div class="detail"><span>{{qtyText}} x {{unitPrice}}</span><span>{{total}}</span></div>
    {{#if discount}}<div class="detail small"><span>Discount</span><span>-{{discount}}</span></div>{{/if}}
  </div>
  {{/each}}
  <hr>
  {{#if discountTotal}}
  <div class="row"><span>Subtotal</span><span>{{subtotal}}</span></div>
  <div class="row"><span>Discount</span><span>-{{discountTotal}}</span></div>
  {{/if}}
  <div class="row total"><span>TOTAL</span><span>{{total}}</span></div>
  {{#each payments}}<div class="row"><span>{{label}}{{#if reference}} ({{reference}}){{/if}}</span><span>{{amount}}</span></div>{{/each}}
  {{#if change}}<div class="row"><span>Change</span><span>{{change}}</span></div>{{/if}}
  {{#if credit}}
  <hr>
  <div class="row"><span>On credit</span><span>{{credit.amount}}</span></div>
  <div class="row"><span>Balance owed</span><span>{{credit.newBalance}}</span></div>
  {{/if}}
  <hr>
  <div class="center">Thank you for shopping with us.</div>
  {{#if returnsPolicy}}<div class="center policy">{{returnsPolicy}}</div>{{/if}}
</body></html>`;

export const PAYMENT_RECEIPT_TEMPLATE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Payment {{number}}</title><style>${A4_CSS}</style></head>
<body>
  ${COMPANY_PARTIAL}
  <h1>Payment receipt</h1>
  <table class="meta">
    <tr><td>Receipt no.</td><td><strong>{{number}}</strong></td></tr>
    <tr><td>Date</td><td>{{date}}</td></tr>
    <tr><td>Received from</td><td>{{customer.name}}</td></tr>
    <tr><td>Method</td><td>{{method}}{{#if reference}} · {{reference}}{{/if}}</td></tr>
  </table>
  <table class="totals"><tr class="grand"><td class="label">Amount received</td><td class="num">{{amount}}</td></tr></table>
  {{#if allocations.length}}
  <table>
    <thead><tr><th>Applied to invoice</th><th class="num">Amount</th></tr></thead>
    <tbody>{{#each allocations}}<tr><td>{{invoice}}</td><td class="num">{{amount}}</td></tr>{{/each}}</tbody>
  </table>
  {{/if}}
  {{#if onAccount}}<p class="small">Kept on account: {{onAccount}}</p>{{/if}}
  <table class="totals"><tr><td class="label">Balance still owed</td><td class="num"><strong>{{balance}}</strong></td></tr></table>
  <p class="note">Thank you for your payment.</p>
</body></html>`;

export const INVOICE_TEMPLATE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Invoice {{number}}</title><style>${A4_CSS}</style></head>
<body>
  ${COMPANY_PARTIAL}
  <h1>Invoice</h1>
  <table class="meta">
    <tr><td>Invoice no.</td><td><strong>{{number}}</strong></td></tr>
    <tr><td>Issued</td><td>{{issueDate}}</td></tr>
    <tr><td>Due</td><td>{{dueDate}}</td></tr>
    <tr><td>Customer</td><td>{{customer.name}}{{#if customer.phone}} · {{customer.phone}}{{/if}}</td></tr>
    {{#if customer.address}}<tr><td></td><td>{{customer.address}}</td></tr>{{/if}}
  </table>
  {{#if lines.length}}
  <table>
    <thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Total</th></tr></thead>
    <tbody>{{#each lines}}<tr><td>{{name}}</td><td class="num">{{qtyText}}</td><td class="num">{{unitPrice}}</td><td class="num">{{total}}</td></tr>{{/each}}</tbody>
  </table>
  {{/if}}
  <table class="totals">
    <tr><td class="label">Invoice amount</td><td class="num">{{amount}}</td></tr>
    <tr><td class="label">Paid so far</td><td class="num">{{amountPaid}}</td></tr>
    <tr class="grand"><td class="label">Balance due</td><td class="num">{{balance}}</td></tr>
  </table>
  {{#if bankDetails}}<p class="note"><strong>How to pay</strong>
{{bankDetails}}</p>{{/if}}
</body></html>`;

export const STATEMENT_TEMPLATE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Statement {{customer.name}}</title><style>${A4_CSS}</style></head>
<body>
  ${COMPANY_PARTIAL}
  <h1>Customer statement</h1>
  <table class="meta">
    <tr><td>Customer</td><td><strong>{{customer.name}}</strong></td></tr>
    {{#if customer.phone}}<tr><td>Phone</td><td>{{customer.phone}}</td></tr>{{/if}}
    <tr><td>Period</td><td>{{period}}</td></tr>
    <tr><td>Printed</td><td>{{printed}}</td></tr>
  </table>
  <table>
    <thead><tr><th>Date</th><th>Details</th><th class="num">Charges</th><th class="num">Payments</th><th class="num">Balance</th></tr></thead>
    <tbody>
      <tr><td></td><td>Opening balance</td><td></td><td></td><td class="num">{{opening}}</td></tr>
      {{#each lines}}<tr><td>{{date}}</td><td>{{label}}</td><td class="num">{{debit}}</td><td class="num">{{credit}}</td><td class="num">{{balance}}</td></tr>{{/each}}
    </tbody>
  </table>
  <table class="totals"><tr class="grand"><td class="label">Closing balance</td><td class="num">{{closing}}</td></tr></table>
  {{#if aging.length}}
  <h2 style="font-size:14px">Overdue by age</h2>
  <table>
    <thead><tr>{{#each aging}}<th class="num">{{label}}</th>{{/each}}</tr></thead>
    <tbody><tr>{{#each aging}}<td class="num">{{amount}}</td>{{/each}}</tr></tbody>
  </table>
  {{/if}}
</body></html>`;

/**
 * The order a vendor receives. It carries the agreed prices, because the vendor needs them; it is only ever made for
 * Admin and Operations Manager, and the copy staff see at the store (the goods received note) has no prices.
 */
export const PURCHASE_ORDER_TEMPLATE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Purchase order {{number}}</title><style>${A4_CSS}</style></head>
<body>
  ${COMPANY_PARTIAL}
  <h1>Purchase order</h1>
  <table class="meta">
    <tr><td>Order no.</td><td><strong>{{number}}</strong>{{#if revised}} (revised){{/if}}</td></tr>
    <tr><td>Date</td><td>{{orderDate}}</td></tr>
    <tr><td>Vendor</td><td>{{vendor.name}}</td></tr>
    {{#if vendor.address}}<tr><td></td><td>{{vendor.address}}</td></tr>{{/if}}
    {{#if vendor.contact}}<tr><td>Attention</td><td>{{vendor.contact}}</td></tr>{{/if}}
    <tr><td>Deliver to</td><td>{{deliverTo}}</td></tr>
    {{#if expectedDate}}<tr><td>Delivery wanted by</td><td>{{expectedDate}}</td></tr>{{/if}}
    {{#if paymentTerms}}<tr><td>Payment terms</td><td>{{paymentTerms}}</td></tr>{{/if}}
  </table>
  <table>
    <thead><tr><th>#</th><th>Item</th><th>Pack</th><th class="num">Qty</th><th class="num">Price per pack</th><th class="num">Total</th></tr></thead>
    <tbody>{{#each lines}}<tr><td>{{lineNo}}</td><td>{{name}}{{#if note}}<div class="small">{{note}}</div>{{/if}}</td><td>{{pack}}</td><td class="num">{{qty}}</td><td class="num">{{unitPrice}}</td><td class="num">{{total}}</td></tr>{{/each}}</tbody>
  </table>
  <table class="totals"><tr class="grand"><td class="label">Order total</td><td class="num">{{total}}</td></tr></table>
  {{#if notes}}<p class="note"><strong>Notes</strong>
{{notes}}</p>{{/if}}
  <p class="small">Authorised by {{approvedBy}}{{#if approvedOn}} on {{approvedOn}}{{/if}}. Please quote the order number on your delivery note and invoice.</p>
</body></html>`;

/**
 * The goods received note kept at the store: what arrived, in what condition. It never shows a price or a cost, so the
 * copy a storekeeper prints or files is safe for anyone to read (docs/07 §4).
 */
export const GOODS_RECEIVED_TEMPLATE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Goods received {{number}}</title><style>${A4_CSS}</style></head>
<body>
  ${COMPANY_PARTIAL}
  <h1>Goods received note</h1>
  <table class="meta">
    <tr><td>Note no.</td><td><strong>{{number}}</strong></td></tr>
    <tr><td>Received</td><td>{{receivedOn}}</td></tr>
    <tr><td>Received at</td><td>{{receivedAt}}</td></tr>
    <tr><td>Vendor</td><td>{{vendor}}</td></tr>
    {{#if order}}<tr><td>Purchase order</td><td>{{order}}</td></tr>{{/if}}
    {{#if deliveryNoteNo}}<tr><td>Delivery note</td><td>{{deliveryNoteNo}}</td></tr>{{/if}}
    {{#if vendorInvoiceNo}}<tr><td>Vendor invoice</td><td>{{vendorInvoiceNo}}</td></tr>{{/if}}
    <tr><td>Received by</td><td>{{receivedBy}}</td></tr>
  </table>
  <table>
    <thead><tr><th>#</th><th>Item</th><th>Pack</th><th class="num">Qty</th><th>Batch</th><th>Expiry</th><th>Condition</th></tr></thead>
    <tbody>{{#each lines}}<tr><td>{{lineNo}}</td><td>{{name}}{{#if note}}<div class="small">{{note}}</div>{{/if}}</td><td>{{pack}}</td><td class="num">{{qty}}</td><td>{{batchNo}}</td><td>{{expiry}}</td><td>{{condition}}</td></tr>{{/each}}</tbody>
  </table>
  {{#if notes}}<p class="note"><strong>Notes</strong>
{{notes}}</p>{{/if}}
  {{#if overReceiptReason}}<p class="note"><strong>More than ordered was accepted:</strong> {{overReceiptReason}}</p>{{/if}}
</body></html>`;

export const DELIVERY_NOTE_TEMPLATE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Delivery note {{number}}</title><style>${A4_CSS}
  .sign { margin-top: 40px; }
  .sign td { border: none; padding-top: 28px; border-top: 1px solid #333; width: 45%; }
</style></head>
<body>
  ${COMPANY_PARTIAL}
  <h1>Delivery note</h1>
  <table class="meta">
    <tr><td>Order</td><td><strong>{{number}}</strong></td></tr>
    <tr><td>Delivered to</td><td>{{buyer}}</td></tr>
    {{#if address}}<tr><td>Address</td><td>{{address}}</td></tr>{{/if}}
    <tr><td>Delivered</td><td>{{deliveredOn}}</td></tr>
    {{#if vehicle}}<tr><td>Vehicle</td><td>{{vehicle}}{{#if driver}}, driver {{driver}}{{/if}}</td></tr>{{/if}}
  </table>
  <table>
    <thead><tr><th>#</th><th>Produce</th><th class="num">Delivered (kg)</th><th class="num">Turned away (kg)</th><th class="num">Accepted (kg)</th></tr></thead>
    <tbody>{{#each lines}}<tr><td>{{lineNo}}</td><td>{{name}}</td><td class="num">{{delivered}}</td><td class="num">{{rejected}}</td><td class="num">{{accepted}}</td></tr>{{/each}}</tbody>
  </table>
  {{#if notes}}<p class="note"><strong>Notes</strong>
{{notes}}</p>{{/if}}
  <p>Received by <strong>{{receivedBy}}</strong>{{#if receivedByPhone}} ({{receivedByPhone}}){{/if}}</p>
  <table class="sign"><tr><td>Signature of receiver</td><td>Signature for GDAS</td></tr></table>
</body></html>`;

export const PRESCRIPTION_TEMPLATE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Prescription {{number}}</title><style>${A4_CSS}
  .demo { border: 2px solid #b00020; color: #b00020; font-weight: 700; text-align: center; padding: 6px; margin: 0 0 12px; letter-spacing: .06em; }
  .rx { border: 1px solid #ccc; border-radius: 4px; padding: 8px 12px; margin: 10px 0; page-break-inside: avoid; }
  .rx h3 { margin: 0 0 4px; font-size: 14px; }
  .rx ul { margin: 4px 0 4px 18px; padding: 0; }
  .rx li { margin: 2px 0; }
  .warn { color: #8a4b00; }
  .safety { border-top: 2px solid #111; margin-top: 16px; padding-top: 8px; font-weight: 700; }
</style></head>
<body>
  ${COMPANY_PARTIAL}
  {{#if demo}}<div class="demo">DEMO – NOT FOR USE</div>{{/if}}
  <h1>Prescription</h1>
  <table class="meta">
    <tr><td>Prescription no.</td><td><strong>{{number}}</strong></td></tr>
    <tr><td>Date</td><td>{{issuedOn}}</td></tr>
    <tr><td>Store</td><td>{{store}}</td></tr>
    <tr><td>Customer</td><td>{{customer}}</td></tr>
    <tr><td>Advised by</td><td>{{advisor}}</td></tr>
    {{#each details}}<tr><td>{{label}}</td><td>{{value}}</td></tr>{{/each}}
    <tr><td>Problem</td><td><strong>{{problem}}</strong></td></tr>
  </table>
  {{#each lines}}
  <div class="rx">
    <h3>{{no}}. {{name}}</h3>
    <ul>{{#each doseText}}<li>{{this}}</li>{{/each}}</ul>
    {{#if instructions}}<div><strong>Instructions:</strong> {{instructions}}</div>{{/if}}
    {{#each cautions}}<div class="small warn">{{this}}</div>{{/each}}
  </div>
  {{/each}}
  {{#if followUp}}<p><strong>Please come back on {{followUp}}</strong> to tell us how it went.</p>{{/if}}
  {{#if notes}}<p class="note"><strong>Notes</strong>
{{notes}}</p>{{/if}}
  <div class="safety">{{safetyStatement}}{{#if animalSafetyStatement}}<br>{{animalSafetyStatement}}{{/if}}</div>
</body></html>`;

/**
 * A payslip (docs/modules/payroll.md section 8). The PDF is encrypted with the employee's payslip password, so it is for the
 * employee only. Every figure arrives formatted from `DocumentDataService.payslip`.
 */
export const PAYSLIP_TEMPLATE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Payslip {{period}}</title><style>${A4_CSS}</style></head>
<body>
  ${COMPANY_PARTIAL}
  <h1>Payslip</h1>
  <table class="meta">
    <tr><td>Period</td><td><strong>{{period}}</strong></td></tr>
    <tr><td>Pay date</td><td>{{payDate}}</td></tr>
    <tr><td>Employee</td><td>{{employee.fullName}}</td></tr>
    <tr><td>Staff code</td><td>{{employee.staffCode}}</td></tr>
    <tr><td>Designation</td><td>{{employee.designation}}</td></tr>
    <tr><td>Unit</td><td>{{employee.unit}}</td></tr>
  </table>
  <table>
    <thead><tr><th>Earnings</th><th class="num">Amount</th></tr></thead>
    <tbody>{{#each earnings}}<tr><td>{{label}}</td><td class="num">{{amount}}</td></tr>{{/each}}
    <tr><td><strong>Gross pay</strong></td><td class="num"><strong>{{gross}}</strong></td></tr></tbody>
  </table>
  <table>
    <thead><tr><th>Deductions</th><th class="num">Amount</th></tr></thead>
    <tbody>{{#each deductions}}<tr><td>{{label}}{{#if note}}<div class="small">{{note}}</div>{{/if}}</td><td class="num">{{amount}}</td></tr>{{/each}}
    <tr><td><strong>Total deductions</strong></td><td class="num"><strong>{{totalDeductions}}</strong></td></tr></tbody>
  </table>
  <table class="totals">
    <tr class="grand"><td class="label">Net pay</td><td class="num">{{netPay}}</td></tr>
    {{#if hasBroughtForward}}<tr><td class="label">Brought forward</td><td class="num">{{broughtForward}}</td></tr>{{/if}}
    <tr><td class="label">Salary due</td><td class="num">{{salaryDue}}</td></tr>
    <tr><td class="label">Amount paid</td><td class="num">{{amountPaid}}</td></tr>
    <tr><td class="label">Balance retained</td><td class="num">{{balanceRetained}}</td></tr>
  </table>
  {{#if advanceBalance}}<p class="small">Advance still to be repaid: {{advanceBalance}}</p>{{/if}}
  <table>
    <thead><tr><th colspan="2">Year to date ({{year}})</th></tr></thead>
    <tbody>
      <tr><td>Gross pay</td><td class="num">{{ytd.gross}}</td></tr>
      <tr><td>PAYE</td><td class="num">{{ytd.paye}}</td></tr>
      <tr><td>Pension (employee)</td><td class="num">{{ytd.pension}}</td></tr>
    </tbody>
  </table>
  <p class="note">This payslip is confidential.</p>
</body></html>`;

/**
 * The weekly summary and the month-end pack: a title and a list of tables, each already formatted for print by
 * `DocumentDataService.summaryPack`. Both are for the Admin, so they carry cost, profit and payroll.
 */
export const SUMMARY_PACK_TEMPLATE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>{{title}}</title><style>${A4_CSS}
  h2 { font-size: 14px; margin: 18px 0 4px; }
  .highlights { display: flex; gap: 12px; flex-wrap: wrap; margin: 8px 0 4px; }
  .highlights div { border: 1px solid #ddd; border-radius: 6px; padding: 6px 10px; }
  .highlights .v { font-size: 15px; font-weight: 700; }
  tr.total td { font-weight: 700; border-top: 2px solid #111; }
</style></head>
<body>
  ${COMPANY_PARTIAL}
  <h1>{{title}}</h1>
  <div class="small">{{subtitle}}</div>
  <div class="highlights">{{#each highlights}}<div><div class="small">{{label}}</div><div class="v">{{value}}</div></div>{{/each}}</div>
  {{#each sections}}
  <h2>{{title}}</h2>
  {{#if rows.length}}
  <table>
    <thead><tr>{{#each columns}}<th{{#if right}} class="num"{{/if}}>{{label}}</th>{{/each}}</tr></thead>
    <tbody>
      {{#each rows}}<tr>{{#each cells}}<td{{#if right}} class="num"{{/if}}>{{text}}</td>{{/each}}</tr>{{/each}}
      {{#if totals}}<tr class="total">{{#each totals}}<td{{#if right}} class="num"{{/if}}>{{text}}</td>{{/each}}</tr>{{/if}}
    </tbody>
  </table>
  {{else}}<p class="small">Nothing to show for this period.</p>{{/if}}
  {{#if note}}<p class="small">{{note}}</p>{{/if}}
  {{/each}}
  <p class="note">Confidential: for the Admin.</p>
</body></html>`;

/**
 * Any report from the Reports screen as a PDF (`DocumentDataService` is not involved: `reportDocument` formats the
 * report result). It prints whatever the report gave the person who asked, which the report has already limited by role,
 * so for the Admin and Operations Manager it may carry revenue and profit.
 */
export const REPORT_TEMPLATE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>{{title}}</title><style>${A4_CSS}
  {{#if landscape}}@page { size: A4 landscape; margin: 12mm; }{{/if}}
  .report th, .report td { padding: 5px 6px; font-size: 11px; }
  .report thead { display: table-header-group; }
  .report tr { page-break-inside: avoid; }
  .report tfoot td { font-weight: 700; border-top: 2px solid #111; border-bottom: 0; }
  .company { display: flex; gap: 12px; align-items: center; }
  .company .logo { margin: 0; max-height: 44px; }
</style></head>
<body>
  ${COMPANY_PARTIAL}
  <h1>{{title}}</h1>
  <table class="meta">
    {{#if period}}<tr><td>Period</td><td><strong>{{period}}</strong></td></tr>{{/if}}
    {{#each filters}}<tr><td>{{label}}</td><td>{{value}}</td></tr>{{/each}}
    <tr><td>Prepared</td><td>{{preparedAt}} WAT, by {{preparedBy}}</td></tr>
  </table>
  {{#if rows.length}}
  <table class="report">
    <thead><tr>{{#each columns}}<th class="{{cls}}">{{label}}</th>{{/each}}</tr></thead>
    <tbody>{{#each rows}}<tr>{{#each this}}<td class="{{cls}}">{{text}}</td>{{/each}}</tr>{{/each}}</tbody>
    {{#if totals}}<tfoot><tr>{{#each totals}}<td class="{{cls}}">{{text}}</td>{{/each}}</tr></tfoot>{{/if}}
  </table>
  {{else}}
  <p>Nothing to show for this period.</p>
  {{/if}}
  {{#if note}}<p class="note">{{note}}</p>{{/if}}
</body></html>`;

/**
 * A supply order (GDAS feedback, 3 Dec 2026): items, quantities ordered, sent and accepted. Prices and amounts are printed
 * only when the data builder was told the person may see them (the Admin and Operations Manager, docs/11 D13); to one of
 * our own stores they are the value at cost, not a sale (D15).
 */
export const SUPPLY_ORDER_TEMPLATE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Supply order {{number}}</title><style>${A4_CSS}
  tfoot td { font-weight: 700; border-top: 2px solid #111; border-bottom: 0; }
</style></head>
<body>
  ${COMPANY_PARTIAL}
  <h1>Supply order</h1>
  <table class="meta">
    <tr><td>Order</td><td><strong>{{number}}</strong></td></tr>
    <tr><td>Ordered</td><td>{{orderedOn}}</td></tr>
    <tr><td>{{#if ownStore}}To our store{{else}}Buyer{{/if}}</td><td>{{destination}}</td></tr>
    {{#if address}}<tr><td>Address</td><td>{{address}}</td></tr>{{/if}}
    <tr><td>Status</td><td>{{status}}</td></tr>
    {{#if deliveredOn}}<tr><td>Delivered</td><td>{{deliveredOn}}</td></tr>{{/if}}
  </table>
  <table>
    <thead><tr><th>#</th><th>Item</th><th class="num">Ordered (kg)</th><th class="num">Sent (kg)</th><th class="num">Accepted (kg)</th>{{#if withMoney}}<th class="num">{{priceHead}}</th><th class="num">{{amountHead}}</th>{{/if}}</tr></thead>
    <tbody>{{#each lines}}<tr><td>{{lineNo}}</td><td>{{name}}</td><td class="num">{{ordered}}</td><td class="num">{{sent}}</td><td class="num">{{accepted}}</td>{{#if ../withMoney}}<td class="num">{{perKg}}</td><td class="num">{{amount}}</td>{{/if}}</tr>{{/each}}</tbody>
    <tfoot><tr><td></td><td>Total</td><td class="num">{{totals.ordered}}</td><td class="num">{{totals.sent}}</td><td></td>{{#if withMoney}}<td></td><td class="num">{{total}}</td>{{/if}}</tr></tfoot>
  </table>
  {{#if withMoney}}{{#if ownStore}}<p class="note">Moved to our own store at cost. This is not a sale and is not counted as revenue.</p>{{/if}}{{/if}}
</body></html>`;
