# Module: Catalogue and inventory

Depends on: locations, settings, audit, files, notifications. Rules: `05-business-rules.md` §2–7.

## 1. Catalogue

- Product fields: see data model §3. Required: sku, name, category, type, baseUom. SKU auto-suggested
  (`{CATEGORYPREFIX}-{000001}`) but editable once before first movement.
- Packs: at least one sellable pack or base-unit selling. Exactly one `isDefaultSale` pack per product. Purchasable packs
  used in POs. `unitsPerPack > 0`. Cannot change `unitsPerPack` after the pack is used in any movement or document (create a new pack instead).
- Prices: price per pack (or per base unit). Price history kept; current = latest `effectiveFrom ≤ now`. Future-dated prices
  allowed (apply automatically). Produce daily price screen: list produce with today's price per kg; save updates in one go.
- Active ingredients: link chemicals/vet drugs to `ActiveIngredient` (required for Advisory substitutes and rotation).
- Flags: `isRestricted`, `tracksBatch` (required true for AGROCHEMICAL, VET_DRUG, VACCINE, SEED, FEED), `tracksExpiry`
  (default true for those categories).
- Reorder settings per product per location: min level, reorder qty, cover days.
- Deactivation: product disappears from POS search and Advisory options, history kept; cannot deactivate while stock > 0
  at any location (must write off/transfer/sell first) unless ADMIN confirms.

## 2. Stock views

- **Stock on hand**: product, category, location, qty (base + friendly pack breakdown, e.g. "3 cartons + 4 bottles"),
  status chips (low, near expiry, expired batches). ADMIN/OPS also see avg cost and value.
- **Product stock card**: per location balances, batches with expiry, movement history (date, type, qty, balance after,
  reference link, user). Cost columns only for ADMIN/OPS.
- Filters: location (scoped), category, low stock only, expiring within N days, search.

## 3. Movements (all created by documents, never manually)

| Document | Movement(s) |
|---|---|
| Opening balance import | OPENING (+) |
| GRN post | PURCHASE_RECEIPT (+) at the GRN location |
| Sale complete | SALE (−) per batch allocation |
| Sale return complete | SALE_RETURN (+) if restock; else SALE_RETURN (+) then DAMAGE_WRITE_OFF (−) |
| Transfer dispatch / receive | TRANSFER_OUT (−) at source on dispatch; TRANSFER_IN (+) at destination on receipt (qty received) |
| Requisition issue | implemented as a transfer of kind REQUISITION from source to the farm location |
| Piggery issue | ISSUE_TO_PIGGERY (−) at source; creates APPROVED expense in unit PIGGERY |
| Treatment done / soil application / nursery seed use | FARM_USE (−) at the farm location |
| Harvest allocation to store | HARVEST_IN (+) at the store via a transfer of kind HARVEST_TO_STORE (no TRANSFER_OUT from a farm stock location; produce enters the system at harvest) |
| Supply delivered to own store | SUPPLY_RECEIPT (+) at the store (transfer kind SUPPLY_TO_STORE) |
| Stock count approved | ADJUSTMENT_IN / ADJUSTMENT_OUT for variances |
| Adjustment / write-off approved | ADJUSTMENT_IN/OUT, WASTE, EXPIRY_WRITE_OFF, DAMAGE_WRITE_OFF |
| Vendor return complete | RETURN_TO_VENDOR (−) |
| Any correction | REVERSAL of the specific movement |

Transit discrepancy: if received qty < sent qty, the difference is recorded on the transfer as discrepancy and
an automatic `WASTE` movement is posted at the **destination** after OPS/ADMIN review (approval `TRANSFER`), with reason "transit loss".
If received > sent → reject; receiver must recount or ADMIN/OPS corrects.

## 4. Transfers

States: DRAFT → PENDING_APPROVAL → APPROVED → DISPATCHED → RECEIVED | RECEIVED_WITH_DISCREPANCY; CANCELLED before dispatch.
- Created by an attendant/farm manager (own location as source or destination) or OPS/ADMIN.
- Approval by OPS/ADMIN (setting `inventory.transferRequiresApproval`, default true; ADMIN/OPS-created transfers auto-approved).
- Dispatch: sender confirms qty sent per line; FEFO batch allocation; stock leaves source; status "in transit".
- Receive: receiver enters qty received per line (and confirms batches); stock enters destination at source cost.
- Transfer slips (PDF) without prices.

## 5. Requisitions (farm)

States: DRAFT → SUBMITTED → APPROVED (qty approved per line may be less) → PARTIALLY_ISSUED → ISSUED; REJECTED; CANCELLED.
- Farm manager requests items from a source location (store or central). OPS/ADMIN approve.
- Issue creates a transfer (kind REQUISITION) that follows dispatch/receive. Receipt at the farm by the farm manager.

## 6. Issue to Piggery (version 1)

States: DRAFT → PENDING_APPROVAL → ISSUED; CANCELLED.
- Recorded by attendant (own store) or OPS/ADMIN; approved by OPS/ADMIN (auto-approved if created by them).
- On issue: ISSUE_TO_PIGGERY movements (FEFO), cost at WAC, `PiggeryIssue.totalCost`, and an `Expense` in unit PIGGERY,
  source AUTO_PIGGERY_ISSUE, status APPROVED, category Feed (FEED) or Drugs and vaccines (VET_DRUG, VACCINE) or Others.
  One expense per category per issue.
- Issue slip PDF (no prices) prints withdrawal days for vet drugs from product label defaults.
- POs can deliver directly to the piggery (`deliverToPiggery = true`): the GRN posts PURCHASE_RECEIPT and ISSUE_TO_PIGGERY
  in one transaction at the internal location `LOC-PIG-RECV` (type PIGGERY, unit PIGGERY, hidden from stock screens), so
  stock nets to zero there and the cost is expensed to the piggery immediately.

## 7. Stock counts

- Start count: location, scope (full, category, selected items). Expected quantities snapshot at start (per batch for batch items).
- While a count is OPEN, sales continue; the variance uses the snapshot plus movements after the snapshot for that item
  (expectedAtSubmit = snapshot + movements since start). Show the user counted vs expected at submit.
- Enter counts on phone (search/scan; blind count option hides expected qty: setting `inventory.blindCounts` default true for attendants).
- Submit → OPS/ADMIN review variances with value (value visible only to them) → approve posts adjustments.

## 8. Adjustments and write-offs

- Kinds: ADJUSTMENT (±), WASTE (produce spoilage), EXPIRY_WRITE_OFF (only expired batches), DAMAGE_WRITE_OFF.
- Require reason, optional photos. Approval by OPS/ADMIN. Self-approval not allowed for non-ADMIN.
- Produce waste can be recorded quickly from the store dashboard ("Record spoilage").

## 9. Batches and recalls

- Batch created at GRN (batchNo + expiry), opening import, or harvest (produce batches optional: `HRV-number`).
- Block batch (recall/quality issue): blocked batches excluded from allocation; existing stock can only be returned to vendor
  or written off. Unblock with reason.

## 10. Alerts

Low stock, near expiry (90/30 days), expired: see notifications module. Each alert links to the product stock card and offers
"Create draft PO" (low stock) or "Write off / return to vendor" (expired).

## 11. Valuation (ADMIN/OPS)

Stock value = Σ qtyOnHand × avgCost by location and category, as of now or as of a past date (recompute from movements:
`balanceAfter`/`avgCostAfter` of the last movement ≤ date).

## 12. Acceptance highlights

- Two concurrent sales of the last unit: exactly one succeeds; the other gets INSUFFICIENT_STOCK.
- Stock on hand always equals Σ movements (nightly integrity check job compares and alerts ADMIN on mismatch).
- Attendant API responses for stock never contain avgCost/value fields.
