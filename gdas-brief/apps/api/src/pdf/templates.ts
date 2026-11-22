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
