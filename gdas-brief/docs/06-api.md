# 06. API

## 1. Conventions

- Base path `/api/v1`. JSON only (file uploads via presigned URLs). UTF-8.
- Auth: session cookie `gdas_sid` (httpOnly, Secure, SameSite=Lax) + `X-CSRF-Token` header on POST/PUT/PATCH/DELETE.
- Request validation: Zod schemas from `packages/shared/src/schemas`. Unknown fields rejected (`strict()`).
- Decimals as strings (`"1250.00"`), dates as `YYYY-MM-DD`, timestamps ISO 8601 with offset.
- Lists: `GET /things?page=1&pageSize=25&sort=-createdAt&q=search&status=X&from=YYYY-MM-DD&to=YYYY-MM-DD&locationId=…`
  → `{ items: [], page, pageSize, total }`.
- Errors: HTTP status + body `{ error: { code: "INSUFFICIENT_STOCK", message: "Human sentence", details?: {...}, requestId } }`.
  Codes used: `VALIDATION_FAILED`(400) `UNAUTHENTICATED`(401) `TWO_FACTOR_REQUIRED`(401) `FORBIDDEN`(403) `NOT_FOUND`(404)
  `VERSION_CONFLICT`(409) `INVALID_STATE`(409) `INSUFFICIENT_STOCK`(409) `CREDIT_LIMIT_EXCEEDED`(409) `APPROVAL_REQUIRED`(409)
  `THRESHOLD_EXCEEDED`(403) `DUPLICATE`(409) `RATE_LIMITED`(429) `INTERNAL`(500).
- State transitions are explicit action endpoints (`POST /purchase-orders/:id/approve`), never generic PATCH of `status`.
- Editable aggregates require `version` in the body of updates; mismatch → 409 `VERSION_CONFLICT`.
- `Idempotency-Key` header required on: sale complete, payment create, GRN post, PO send, invoice send, payroll approve,
  payslip send, transfer dispatch/receive, piggery issue.
- Field filtering applied on every response (see `03` §4). Responses never include `*Enc` or `*Hash` fields.
- Every list endpoint applies scope filters server-side (attendant sees own locations, etc.).

## 2. Endpoints

### Auth and session
```
POST   /auth/login                    {identifier, password} → {requires2fa?} | session
POST   /auth/2fa/verify               {code | recoveryCode}
POST   /auth/2fa/enrol/start          → {otpauthUrl, qrDataUrl}
POST   /auth/2fa/enrol/confirm        {code} → {recoveryCodes[]}
POST   /auth/pin/set                  {pin}
POST   /auth/pin/switch               {userIdentifier, pin}   // POS quick-switch on a shared device
POST   /auth/pin/unlock               {pin}
POST   /auth/logout
POST   /auth/password/forgot          {identifier}
POST   /auth/password/reset           {token, newPassword}
POST   /auth/password/change          {current, new}
GET    /auth/me                       → user, role, scopes, flags, ability rules (CASL packed)
GET    /auth/login-history            (own; ADMIN: ?userId=)
```

### Users, delegation, settings, audit
```
GET/POST        /users                PATCH /users/:id    POST /users/:id/deactivate|reactivate|force-password-reset|reset-2fa
PUT             /users/:id/locations  {locationIds[]}
GET/POST        /delegations          POST /delegations/:id/revoke
GET             /settings             GET /settings/:key   POST /settings/:key {value, effectiveFrom, note}
GET/POST/PATCH  /tax-rule-sets        POST /tax-rule-sets/:id/activate
GET             /audit-logs           GET /audit-logs/export
GET             /approvals?status=PENDING&type=   POST /approvals/:id/approve|reject {note, pin?}
GET             /units                GET/POST/PATCH /locations
GET             /sequences            PATCH /sequences/:key (ADMIN, guarded)
```

### Catalogue
```
GET/POST/PATCH  /categories
GET/POST        /products             GET/PATCH /products/:id   POST /products/:id/activate|deactivate
GET/POST/PATCH  /products/:id/packs
GET             /products/:id/prices  POST /products/:id/prices {packId?, sellingPrice, effectiveFrom}
POST            /prices/produce-daily {items:[{productId, pricePerKg}]}
GET/PUT         /products/:id/reorder-settings  (per location)
GET             /products/lookup?barcode=|q=     // POS search: name, sku, barcode; returns selling price + stock at caller location
GET/POST/DELETE /products/:id/ingredients
```

### Inventory
```
GET   /stock?locationId=&categoryId=&lowOnly=&q=           // on hand (+ value for ADMIN/OPS)
GET   /stock/:productId/locations                          // per location
GET   /stock/:productId/movements?locationId=&from=&to=
GET   /batches?productId=&locationId=&expiringWithinDays=&expired=
POST  /batches/:id/block|unblock {reason}
GET/POST /transfers   GET /transfers/:id   POST /transfers/:id/submit|approve|reject|dispatch|receive|cancel
GET/POST /requisitions GET /requisitions/:id POST /requisitions/:id/submit|approve|reject|issue|cancel
GET/POST /piggery-issues  POST /piggery-issues/:id/submit|approve|issue|cancel
GET/POST /stock-counts  GET /stock-counts/:id  PUT /stock-counts/:id/lines  POST /stock-counts/:id/submit|approve|reject|cancel
GET/POST /stock-adjustments  POST /stock-adjustments/:id/submit|approve|reject
GET   /inventory/reorder-list?locationId=                  // items at/below min with suggested qty and preferred vendor
POST  /inventory/reorder-list/draft-pos {items:[{productId, locationId, packId, qtyPacks, vendorId}]} → POs grouped by vendor
GET   /inventory/valuation?locationId=&asOf=               // ADMIN/OPS
GET   /alerts?type=&status=open
```

### Customers and receivables
```
GET/POST /customers   GET/PATCH /customers/:id   GET /customers/lookup?phone=|q=
POST  /customers/:id/consent {sms, email}   POST /customers/:id/opt-out {channel}
POST  /customers/:id/credit {status, creditLimit, note}        // ADMIN
POST  /customers/:id/credit/reinstate                          // ADMIN
GET   /customers/:id/statement?from=&to=   GET /customers/:id/history
GET   /invoices?customerId=&status=&source=   GET /invoices/:id   POST /invoices/:id/send|cancel|write-off
GET/POST /customer-payments   GET /customer-payments/:id   POST /customer-payments/:id/allocate {allocations[]}
GET   /receivables/aging?asOf=
GET   /reminders/drafts   POST /reminders/drafts/generate   POST /reminders/batches/:id/approve
```

### Sales and POS
```
POST  /shifts/open {locationId, openingFloat}   GET /shifts/current   POST /shifts/:id/close {countedCash, note}
POST  /shifts/:id/approve-variance {note}       GET /shifts?locationId=&businessDate=
POST  /sales                      // create cart (HELD) {locationId, customerId?, prescriptionId?}
GET   /sales/held?locationId=     GET /sales/:id
PUT   /sales/:id/lines            // full line set replace {lines:[{productId, packId?, qty, discount?}] , billDiscount?}
POST  /sales/:id/customer {customerId}
POST  /sales/:id/discount-approval {pin? | requestRemote: true}
POST  /sales/:id/complete         {payments:[{method, amount, reference?}], emailReceipt?: boolean}  (Idempotency-Key)
POST  /sales/:id/void {reason}    // only HELD or before completion
GET   /sales/:id/receipt.pdf      GET /sales/:id/receipt-print (HTML for 58/80 mm)  POST /sales/:id/receipt/email {email?}
POST  /sales/:id/reprint {reason}
GET/POST /sale-returns   POST /sale-returns/:id/submit|approve|reject|complete
GET   /sales?locationId=&from=&to=&cashierId=&customerId=&status=
```

### Advisory
```
GET/POST/PATCH /advisory/crops, /advisory/crops/:id/stages, /advisory/species, /advisory/species/:id/classes
GET/POST/PATCH /advisory/problems, /advisory/symptoms, /advisory/active-ingredients, /advisory/do-not-mix
GET/POST/PATCH /advisory/protocols    GET /advisory/protocols/:id/revisions   POST /advisory/protocols/:id/review
GET/POST       /advisory/flags        POST /advisory/flags/:id/resolve|dismiss
POST  /advisory/consultations          {customerId?, locationId, subject, ...}
PATCH /advisory/consultations/:id
POST  /advisory/consultations/:id/match-problems   → ranked problems with % match
POST  /advisory/consultations/:id/confirm-problem  {problemId}
POST  /advisory/consultations/:id/options          → ranked options (dose, stock, substitutes, cost per treatment, warnings)
POST  /advisory/consultations/:id/prescription     {lines:[{protocolId, productId, packId?, rounds?, instructions?}], followUpDate?, acknowledgements[]}
POST  /advisory/prescriptions/:id/confirm-restricted   // ADMIN
POST  /advisory/prescriptions/:id/issue | cancel
POST  /advisory/prescriptions/:id/email      GET /advisory/prescriptions/:id/pdf
POST  /advisory/prescriptions/:id/to-cart    → {saleId}
GET   /advisory/follow-ups?due=week&locationId=   POST /advisory/follow-ups/:id/record {outcome, notes}
POST  /advisory/calc/dose                    // stateless dose calculator for any protocol/inputs
```

### Purchasing
```
GET/POST/PATCH /vendors   GET /vendors/:id/statement
GET/POST/PATCH /vendors/:id/products   (prices with effectiveFrom)
GET/POST /purchase-orders   GET/PATCH /purchase-orders/:id
POST /purchase-orders/:id/submit|approve|cancel|confirm {promisedDate?}
GET  /purchase-orders/:id/send-preview  → {email:{to, subject, body}, sms:{to, body}, pdfUrl}
POST /purchase-orders/:id/send {emailTo[], smsTo[], subject?, body?, smsBody?}   (Idempotency-Key)
POST /purchase-orders/:id/amend {lines, reason}
GET/POST /goods-receipts   GET /goods-receipts/:id   POST /goods-receipts/:id/post   POST /goods-receipts/:id/confirm-cost
GET/POST /vendor-returns   POST /vendor-returns/:id/submit|approve|complete
GET/POST/PATCH /vendor-invoices   POST /vendor-invoices/:id/match
GET/POST /vendor-payments   POST /vendor-payments/:id/allocate
GET  /payables/aging
```

### Supply
```
GET/POST/PATCH /supply/sources
GET/POST /supply/orders   GET/PATCH /supply/orders/:id   POST /supply/orders/:id/cancel
POST /supply/orders/:id/sourcing {lineId, sourceId, harvestId?, qtyCollectedKg, qtyWeighedKg, grade?, wasteAtPickupKg, photos}
PATCH /supply/sourcing/:id/price {purchasePricePerKg}               // ADMIN/OPS
GET/POST /supply/trips   PATCH /supply/trips/:id   POST /supply/trips/:id/dispatch|arrive   PATCH /supply/trips/:id/cost {cost, allocationBasis, manual?}
POST /supply/orders/:id/waste {stage, qtyKg, reason, photos}
POST /supply/orders/:id/deliver {lines:[{lineId, qtyDeliveredKg, qtyAcceptedKg, qtyRejectedKg}], receivedByName, signature?}
PATCH /supply/orders/:id/prices {lines:[{lineId, pricePerKg}]}      // ADMIN/OPS, external only
POST /supply/orders/:id/invoice   → Invoice (DRAFT)   then /invoices/:id/send
GET/POST /supply/source-payments
GET  /supply/weekly-tracker?weekStart=                 // money columns only for ADMIN/OPS
```

### Farms
```
GET/POST/PATCH /farms, /farms/:id/plots
GET/POST /crop-cycles   GET/PATCH /crop-cycles/:id   POST /crop-cycles/:id/status {status}
GET/POST /soil-records (with applications[])
GET/POST /nursery-batches   PATCH /nursery-batches/:id
GET/POST /transplantings
GET/POST /treatments   POST /treatments/:id/complete|cancel    // planned → done posts FARM_USE movement
GET/POST/PATCH /equipment   GET/POST /equipment/:id/logs
GET/POST /harvests   POST /harvests/:id/allocate {allocations:[{destination, qty, locationId?, supplyOrderLineId?, unitCostOverride?}]}
GET/POST /farm-sales   PATCH /farm-sales/:id/price {unitPrice, agentFee, logisticsCost, customerId?}   // ADMIN/OPS
GET/POST/PATCH /farm-tasks   POST /farm-tasks/:id/complete
GET  /farms/:id/calendar?from=&to=
GET  /crop-cycles/:id/summary        // production for all; money for ADMIN/OPS
GET  /crop-cycles/:id/traceability   // harvest → seed lot, treatments
```

### Finance and piggery
```
GET/POST /expenses   GET/PATCH /expenses/:id   POST /expenses/:id/confirm {amount, categoryId, cropCycleId?} | query {note} | approve | reject
GET/POST/PATCH /expense-categories   GET/POST/PATCH /recurring-expenses
GET  /finance/revenue?period=week|month&from=&to=&unitId=
GET  /finance/pnl/units?from=&to=        // ADMIN/OPS
GET  /finance/pnl/consolidated?from=&to= // ADMIN
GET  /finance/month-end-pack?month=      // ADMIN
GET  /finance/cash-position?from=&to=    // ADMIN
GET/POST /piggery/sales   GET/PUT /piggery/headcount/:month
```

### Payroll
```
GET/POST/PATCH /employees   PUT /employees/:id/bank   GET/POST /employees/:id/components
GET/POST /attendance?periodStart=&frequency=WEEKLY   POST /attendance/:id/confirm
GET/POST /advances   POST /advances/:id/approve|cancel
GET/POST /payroll-runs {frequency, periodStart, periodEnd, payDate}
GET  /payroll-runs/:id   POST /payroll-runs/:id/recalculate
PATCH /payroll-runs/:id/lines/:lineId   POST /payroll-runs/:id/adjustments
POST /payroll-runs/:id/submit|approve|reject|cancel|lock
GET  /payroll-runs/:id/bank-schedule?format=   POST /payroll-runs/:id/payments {items:[{employeeId, amount, reference}]}
POST /payroll-runs/:id/payslips/generate   POST /payroll-runs/:id/payslips/send   POST /payslips/:id/resend
GET  /payroll/remittance-summary?month=
```

### Notifications, files, imports, reports, dashboards, jobs
```
GET  /notifications/in-app?unread=   POST /notifications/in-app/:id/read   POST /notifications/in-app/read-all
GET/PUT /notifications/preferences
GET/POST /notification-templates   POST /notification-templates/:key/preview
GET  /messages?status=&channel=&entityType=&entityId=   POST /messages/:id/resend
GET  /messages/sms-balance
GET  /sms-settings                PUT /sms-settings {provider, senderId, apiKey?, baseUrl?}     (Admin; the key is never returned)
DELETE /sms-settings/active       POST /sms-settings/test {phone}
GET  /system/exports              POST /system/exports              POST /system/exports/:id/download   (Admin; D46)
POST /files/presign {purpose, mimeType, size} → {uploadUrl, fileId}   GET /files/:id/url
GET  /imports/templates/:type.xlsx   POST /imports {type, fileId}   GET /imports/:id   POST /imports/:id/commit
GET  /reports                         // list of reports the caller may run
GET  /reports/:key?params…&format=json|xlsx|pdf
GET  /dashboards/me?from=&to=&locationId=
GET  /jobs/status (ADMIN)             POST /jobs/:name/run-now (ADMIN; e.g. weekly-summary)
GET  /health                          // no auth: db, redis, queue lag
```
