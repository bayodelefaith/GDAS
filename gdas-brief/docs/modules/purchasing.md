# Module: Vendors and purchasing

Rules: `05-business-rules.md` §4, §6, §13. Permissions: `03` (PO threshold ₦200,000).

## 1. Vendors

- Fields per data model §8. Multiple emails and phones; first of each is primary for sending.
- Vendor products: product + purchase pack + price (effective dated) + lead time + MOQ + preferred flag + rank.
  Exactly one preferred vendor per product (setting the flag clears others). Product's `preferredVendorId` mirrors it.
- Price history per vendor product; price change alert when a GRN/vendor invoice price differs from the current agreed price.
- Bank details encrypted; visible only to ADMIN/OPS.
- Vendor statement: POs, GRNs, invoices, payments, credit notes, balance.
- Deactivate (no new POs); history kept.

## 2. Purchase order lifecycle

```
DRAFT → PENDING_APPROVAL → APPROVED → SENT → CONFIRMED → PARTIALLY_RECEIVED → RECEIVED → CLOSED
   └──────────────┴────────────┴────────┴───────────┴── CANCELLED (reason; not after RECEIVED)
```
- **Create**: from reorder list (grouped by preferred vendor, one draft per vendor), from a low-stock alert, or manually.
  Attendant drafts contain items and quantities only (no prices); prices are filled from vendor price lists when ADMIN/OPS
  open the draft (visible to them only). Delivery location (store/farm) or deliver to piggery.
- **Submit**: draft → PENDING_APPROVAL (if creator cannot approve) or directly approvable by ADMIN/OPS.
- **Approve**: ADMIN; or OPS if total ≤ threshold. Runs split check (§13). Approval locks lines.
- **Send** (separate button; ADMIN; or OPS if total ≤ threshold): Send screen with preview (PDF, email subject/body, SMS
  text), editable recipients/text, confirm. Queues one email (PDF attached, Admin and sender in CC) and one SMS per selected
  number. Status SENT when the email is queued successfully; message statuses tracked separately. Resend allowed (logged).
- **Confirm**: staff record vendor confirmation and promised date (from vendor's reply email/call).
- **Amend**: after SENT, edit lines → new revision, back to APPROVED requiring Send again (re-approval if threshold crossed
  or editor lacks approval rights). Vendor receives "Revised PO" in subject.
- **Cancel**: reason required; if already SENT, offer to notify vendor by email/SMS (Send screen with cancellation template).
- **Late**: daily job flags overdue POs; dashboard + email to ADMIN/OPS.
- Approved-but-not-sent POs older than `purchasing.unsentReminderHours` (24) → reminder to users who can send them.

Default SMS to vendor: `GDAS: Purchase order {{poNumber}} has been sent to {{vendorEmail}}. Please confirm delivery date. Thank you.`

## 3. Receiving (GRN)

- Open a PO with status SENT/CONFIRMED/PARTIALLY_RECEIVED; receiving location = PO delivery location.
- Lines: qty received (packs), batch no, expiry (required for batch/expiry-tracked products), condition, note, photos.
  Over-receipt (more than ordered remaining) → blocked for attendants; ADMIN/OPS may accept with reason.
- Post: PURCHASE_RECEIPT movements (base units), batches created/updated, WAC recalculated, PO line `qtyReceivedBase`
  updated, PO status PARTIALLY_RECEIVED or RECEIVED. Unit cost = PO price / unitsPerPack (§4 W4).
- Damaged/wrong/expired lines can be received into stock and immediately returned (vendor return) or not received at all
  (qty 0 with condition and note). Shortfall stays open on the PO until closed by ADMIN/OPS ("close short").
- Cost confirmation: if the vendor invoice price differs, ADMIN/OPS edit the GRN line cost before the vendor invoice is
  matched; this posts a cost adjustment to WAC only for quantity still on hand (difference × qty on hand; the rest goes to a
  "purchase price variance" expense line). Keep it simple: implement as an ADJUSTMENT of value, not quantity
  (a movement with qty 0 is not allowed; instead store a `CostAdjustment` record: productId, locationId, amount, reason,
  and recompute avgCost = (qtyOnHand × avgCost + amount) / qtyOnHand). Add the `CostAdjustment` model:
  `{ productId, locationId, grnLineId?, amount: Money, qtyOnHandAtAdjust: Qty, avgBefore, avgAfter, reason, createdById, at }`.
- Receive without PO: ADMIN/OPS only (emergency purchases), vendor required, cost entered.
- GRN PDF: staff copy without prices.

## 4. Vendor returns

From a GRN or stock: select product/batch/qty, reason; approval OPS/ADMIN; on completion RETURN_TO_VENDOR movement and a
`VendorCreditNote` (amount = qty × invoice/PO unit price, editable by ADMIN/OPS). Credit notes offset vendor invoices.

## 5. Vendor invoices and payments

- Record vendor invoice: vendor, invoice no (unique per vendor), date, due date (default date + vendor terms), amount,
  VAT/WHT (optional fields, open item), linked PO(s) and GRN(s), file upload.
- Three-way match runs on save (§13): MATCHED / PRICE_VARIANCE / QTY_VARIANCE / UNMATCHED. Variances alert ADMIN/OPS; payment
  still allowed with acknowledgement.
- Payments: amount, date, method, reference; allocate to invoices (oldest first default) and credit notes. Status updates.
- Payables aging (current, 1–30, 31–60, 61–90, 90+). Payment-due reminders: daily job alerts ADMIN/OPS for invoices due
  within 3 days and overdue.
- Write-off of vendor balance: ADMIN only.

## 6. Reports

Open POs and expected deliveries; late deliveries; approved-not-sent; spend by vendor/category/period (ADMIN/OPS);
price changes by item; vendor performance (on-time %, fill rate = received/ordered, returns count); payables aging;
GRN history; split-flagged POs.
