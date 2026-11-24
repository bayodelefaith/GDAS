# Module: Sales, POS, customers and receivables

Depends on: catalogue, inventory, customers, receivables, advisory (prescriptions), notifications, pdf.
Rules: `05-business-rules.md` §8–10, §20.

## 1. Shifts

- An attendant must open a shift at a location before the first sale (opening float). One open shift per user per location.
- Multiple attendants may each have a shift at the same store at the same time; each sale belongs to the cashier's shift.
- Closing: enter counted cash; system shows expected cash, card total, transfer total, credit total, refunds, variance.
  Variance outside tolerance → CASH_VARIANCE approval. Unclosed shifts from a previous date: shown as a blocking banner;
  attendant must close before opening a new one (OPS/ADMIN can force-close with note).
- When the last shift of a store's business date closes → store day closed → end-of-day summary job runs.

## 2. Sale lifecycle

```
(create) HELD ──complete──► COMPLETED ──(returns via SaleReturn)
   │
   └──void──► VOIDED
```
- `HELD` = active or parked cart. Stock is **not** reserved while held; checked at completion.
- **Complete** (single transaction, idempotent):
  1. Re-price check (prices unchanged since lines added, or user accepted new prices).
  2. Discount approval satisfied; restricted-product confirmation satisfied (if any line is restricted).
  3. Payments: Σ payments = total. CREDIT portion requires approved customer and available credit (§9) or approved exception.
  4. Lock stock balances; FEFO allocate; post SALE movements; snapshot `unitCost` and `lineCost`.
  5. Number the receipt; set businessDate (shift's), completedAt.
  6. Create Invoice for credit portion (source STORE_CREDIT_SALE).
  7. Link prescription (if loaded) and mark prescription lines as purchased.
  8. Audit; enqueue receipt PDF render; enqueue receipt email if requested and an email exists; enqueue thank-you SMS (rules §20).
- **Void**: only HELD carts (no stock or money effect). Completed sales are corrected only by returns.

## 3. Cart rules

- Add by search/scan/favourite; default pack; qty must respect `allowDecimalQty`.
- Same product + pack added twice → increments existing line.
- Max lines per sale: 200. Max qty sanity check: warn when a line exceeds 10× the product's average sale qty.
- Produce lines: weight entry dialog; price per kg; line total rounded to 2 dp.
- Out-of-stock lines are allowed in the cart but completion fails with a clear list of short items (unless negative stock allowed).
- Customer optional for cash sales; required for credit, for prescriptions, and for email receipts.

## 4. Payments

- Methods: CASH (tendered and change shown; change not stored as payment), TRANSFER (reference required, free text),
  CARD (POS terminal; last 4 digits or reference optional), CREDIT.
- Split payments allowed. Overpayment only with CASH (change). Zero-total sales not allowed.
- Payment gateway: none in version 1 (bank transfer confirmation is the attendant's responsibility; reference recorded).

## 5. Receipts

- Number per store sequence. PDF generated asynchronously; print view is HTML (58 mm / 80 mm) available immediately.
- Email: only if customer has email (or attendant types one); stored on the customer if `saveToCustomer` ticked.
- Reprint: reason required, logged (`ReceiptReprint`), "REPRINT" watermark/line on the copy.

## 6. Returns and refunds

- From a completed sale, choose lines and quantities (≤ sold − already returned). Reason required.
- Restock yes/no per line: opened chemicals and perishables default to no (posted as damage/waste write-off).
- Refund amount = Σ (returned qty × net unit price after discounts). Method: original method or CREDIT_NOTE
  (reduces the customer's open invoice or creates unallocated credit).
- Refund > `sales.refundApprovalThreshold` → OPS/ADMIN approval. Cash refunds reduce expected cash in the current shift.
- Returns against a sale from a closed day are allowed; they are dated today (closed day remains unchanged).

## 7. Customers

- Create quickly at POS: name + phone required (phone normalised to E.164, unique), email optional, type, consent checkboxes
  (SMS, email) with the consent sentence shown. Duplicate phone → offer existing customer.
- Profile: details, consent and opt-out, credit status/limit/available (role-filtered), purchases, prescriptions,
  follow-ups, invoices and payments, statement download (ADMIN/OPS), notes.
- Merge duplicates: ADMIN only; moves all references to the surviving customer; audited.
- `isSupplyBuyer` customers appear in supply buyer lists; same credit rules apply across store and supply.

## 8. Credit control (ADMIN)

- Credit control screen: approved customers, limits, outstanding, available, overdue, paused; actions approve/change
  limit/pause/reinstate/write-off. Pending credit exception requests.
- Write-off: ADMIN only, reason, posts invoice status WRITTEN_OFF (finance shows bad-debt expense line in unit P&L).
- Reminders: daily job drafts reminders for invoices due in 3 days and overdue invoices (once per invoice per 7 days);
  ADMIN approves the batch; then email (and SMS if consent) are queued. Customer-facing text never shows anything but
  invoice numbers, amounts due and due dates.

## 9. Customer payments

- Record at store (attendant, own store, method cash/transfer/card) or by ADMIN/OPS anywhere.
- Allocate to invoices (manual or oldest-first). Cash payments recorded at the store count in the shift's expected cash.
- Payment receipt (PDF, email optional) with remaining balance.

## 10. Thank-you SMS

Default template (editable): `Thank you for shopping at GDAS {{storeName}}, {{firstName}}. We appreciate your patronage.`
Once per customer per business date, consent required, quiet hours respected (`05` §20).

## 11. Reports (sales)

Daily/weekly sales by store, cashier, category, product, payment method; top products; top customers; discounts given;
voids (held carts voided); returns and refunds; receivables aging; cash reconciliation and variances; sales by produce
source (CATHEDRAL/ODA lines whose batches came from harvest or supply source). ADMIN/OPS: profit and margin by product,
category, store, cashier.

## 12. Edge cases to handle

- Price changed between hold and resume → reprice with notice.
- Customer becomes PAUSED while cart open → credit option disabled at payment time.
- Network failure during completion → idempotency key prevents double sale; UI retries with the same key.
- Batch expires at midnight while a cart is held → completion allocates only non-expired batches.
- Attendant assigned to two stores → location switcher; sales post to the selected store's shift only.
