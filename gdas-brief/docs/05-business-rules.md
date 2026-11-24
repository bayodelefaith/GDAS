# 05. Business rules and calculations

Every rule here becomes a pure function with unit tests. The worked examples are **test vectors**: tests must
reproduce them exactly. Settings referenced as `key` (defaults in `12-open-items.md`).

## 1. Numbers, rounding, dates

- Money: `Decimal(18,2)`. Unit cost: `Decimal(18,4)`. Quantity: `Decimal(18,3)`.
- Compute with full precision; round **half-up to 2 dp** at the line level (line totals, line costs, tax per period,
  allocations). Document totals = sum of rounded lines. Never round intermediate WAC below 4 dp.
- Allocations that must sum exactly (trip cost split, payment allocation): allocate rounded shares to all but the
  last item; the last item gets the remainder.
- **Business date** = calendar date in `Africa/Lagos` of the event. A shift's business date = date it was opened.
- Week = Monday–Sunday for reports, except the Saturday summary window (§15).

## 2. Units of measure and packs

- Every product has a `baseUom`. All stock is held and moved in base units.
- `ProductPack.unitsPerPack` converts a pack to base units. Sale/PO lines may be in packs; `qtyBase = qty × unitsPerPack`.
- Area conversions: 1 acre = 0.4046856 ha; 1 ha = 10,000 m²; plots → m² via `plotSizeM2 × number of plots`.
- Produce: base uom `KG`, `allowDecimalQty = true` (3 dp). Inputs: decimals only if `allowDecimalQty`.

Example: Product "Insecticide X 250 ml", baseUom `ML`. Packs: `BOTTLE` unitsPerPack 250 (sellable, default sale),
`CARTON` unitsPerPack 6000 (24 bottles; purchasable). PO 2 cartons → qtyBase 12,000 ml.

## 3. Stock ledger

- Stock on hand = Σ `StockMovement.qty` for (product, location). `StockBalance` caches it and is updated in the same
  transaction as the movement, after `SELECT … FOR UPDATE` on the balance row (create the row if missing, inside the lock).
- `BatchBalance` updated in the same transaction for batch-tracked products.
- Outbound movement when available qty < required → reject with `INSUFFICIENT_STOCK` unless setting
  `inventory.allowNegativeStock = true` (default **false**).
- Movements are immutable. Corrections use `REVERSAL` movements referencing `reversalOfId` (exact negation:
  same qty sign-flipped, same unit cost).
- Each movement stores `balanceAfter` and `avgCostAfter` for auditability.

## 4. Weighted average cost (WAC), per product per location

Inbound with known cost (PURCHASE_RECEIPT, TRANSFER_IN, HARVEST_IN, SUPPLY_RECEIPT, OPENING, SALE_RETURN, ADJUSTMENT_IN):
```
if qtyOnHandBefore <= 0: newAvg = inboundUnitCost
else: newAvg = (qtyOnHandBefore × avgBefore + qtyIn × inboundUnitCost) / (qtyOnHandBefore + qtyIn)   // 4 dp
```
Outbound (SALE, TRANSFER_OUT, FARM_USE, ISSUE_TO_PIGGERY, WASTE, write-offs, ADJUSTMENT_OUT, RETURN_TO_VENDOR):
`unitCost = avgBefore`; avg unchanged. `totalCost = round2(|qty| × unitCost)`.

- TRANSFER_IN uses the TRANSFER_OUT unit cost from the source location.
- SALE_RETURN uses the original `SaleLine.unitCost`.
- RETURN_TO_VENDOR uses current avg (credit note value is separate, from vendor invoice price).
- ADJUSTMENT_IN (count surplus) uses current avg (or last receipt cost if avg is 0).
- OPENING uses the unit cost in the import.

**Test vector W1:** on hand 10 @ ₦1,000.0000. Receive 20 @ ₦1,150.0000 → avg ₦1,100.0000, on hand 30.
Sell 5 → line cost ₦5,500.00, on hand 25, avg ₦1,100.0000.
**W2:** on hand 0, avg ₦1,100. Receive 12 @ ₦1,250 → avg ₦1,250.0000.
**W3:** on hand 3 @ ₦333.3333, receive 1 @ ₦500 → avg = (999.9999 + 500)/4 = 374.999975 → ₦375.0000 (4 dp, half-up).

GRN unit cost per base unit = PO line unit price per pack / unitsPerPack (or the cost Admin/Ops confirms on the GRN).
**W4:** carton of 24 × 250 ml at ₦108,000 → cost per ml = 108,000 / 6,000 = ₦18.0000.

## 5. Batch allocation (FEFO)

For batch-tracked products, outbound quantities are allocated across `BatchBalance` rows at the location:
1. Exclude batches with `isBlocked = true` or `expiryDate < businessDate` (expired cannot be sold, issued or used;
   they can only be written off or returned to vendor).
2. Order by `expiryDate` ascending (nulls last), then `receivedAt` ascending, then `batchNo`.
3. Take from each until the quantity is satisfied. If insufficient → `INSUFFICIENT_STOCK`.
Store allocations (`SaleLineBatch`, transfer lines per batch, etc.). A user with permission may override the batch
selection on a GRN-related return or write-off only.

**F1:** batches A (exp 2027-01-31, 5), B (exp 2026-12-31, 3), C (no expiry, 10). Need 6 → B 3, A 3.

## 6. Re-order alerts and suggestions

- Low-stock condition: `qtyOnHand <= minLevel` for (product, location) with a `ReorderSetting`.
- Fire alert when the condition becomes true (create `AlertState`), notify once; resolve when `qtyOnHand > minLevel`.
  Daily scan (06:00) re-checks and fires any missed alerts; it never re-sends an unresolved alert.
- Suggested order quantity (base units):
```
avgDailySales = (Σ outbound SALE + FARM_USE + ISSUE_TO_PIGGERY qty over last N days) / N     // N = inventory.reorderLookbackDays (56)
target = avgDailySales × (leadTimeDays + coverDays)       // leadTime from preferred VendorProduct (default 7), coverDays from ReorderSetting or inventory.defaultCoverDays (14)
need = target − qtyOnHand − qtyOnOpenPOs (base, not yet received)
suggested = max(need, reorderQty ?? 0)
round up to whole purchase packs; respect vendor minOrderQty; if suggested <= 0 → no suggestion
```
**R1:** sold 112 bottles in 56 days → 2/day. Lead 7, cover 14 → target 42. On hand 10, on order 0 → need 32.
Purchase pack = carton of 12 → 3 cartons (36).

## 7. Expiry alerts

Daily (06:00): batches with balance > 0 and `expiryDate` within 90 days (`inventory.expiryWarnDays1`) and within
30 days (`inventory.expiryWarnDays2`) raise one alert per threshold per batch per location; expired batches
(expiry < today) raise `EXPIRED` and are excluded from allocation automatically.

## 8. Pricing and discounts

- Line unit price = current `ProductPrice` for the pack (or base unit) at the time the line is added; cart shows it.
  Price changes while a cart is held: when resuming, reprice and show a notice.
- Attendants cannot edit price. Discounts: per line (amount or %) or whole-bill (amount or %, prorated to lines by line
  total, remainder to last line).
- Attendant limit: total discount on the sale ≤ `discountLimitPct` × subtotal (user value, else setting
  `sales.attendantDiscountLimitPct`, default 5%). Above → `ApprovalRequest(DISCOUNT)` approved by OPS/ADMIN via on-the-spot
  PIN or remote approval. Sale cannot complete while pending.
- Selling below cost: allowed only to ADMIN/OPS; for attendants a line whose net unit price < WAC is blocked with
  a message "needs manager approval" (this creates a DISCOUNT approval; cost is not revealed to the attendant).

## 9. Credit

- Only customers with `creditStatus = APPROVED` can use payment method CREDIT.
- `outstanding` = Σ (invoice.amount − amountPaid) over invoices not CANCELLED/WRITTEN_OFF across **all sources**
  (store credit sales, supply, farm sales, piggery sales).
- `available = creditLimit − outstanding`. If credit portion of the sale > available → blocked. Attendant may request
  `CREDIT_EXCEPTION` (ADMIN approves a one-off; recorded in `CreditException`).
- Credit sale creates an `Invoice(source = STORE_CREDIT_SALE)` for the credit portion: `issueDate = businessDate`,
  `dueDate = issueDate + sales.creditTermsDays` (default 30).
- Overdue: `dueDate < today` and balance > 0 → status `OVERDUE` (daily 06:00 job).
- Auto-pause: if any invoice is overdue by more than `sales.creditPauseDaysOverdue` (default 30) → customer
  `PAUSED` (credit disabled), Admin notified. Reinstating is manual by ADMIN. Setting may disable auto-pause.
- Aging buckets by days past due: current (not yet due), 1–30, 31–60, 61–90, 90+.
- Payments: allocate to specified invoices; if none specified, oldest due date first. Unallocated remainder stays on
  the payment (`unallocated`) as customer credit and can be allocated later.

**C1:** limit ₦200,000, outstanding ₦150,000 → available ₦50,000. Credit portion ₦60,000 → blocked; exception needed.
**C2:** payment ₦70,000, invoices due 1 Oct (₦40,000 open) and 15 Oct (₦50,000 open) → ₦40,000 to first, ₦30,000 to second.

## 10. Shifts and day close

```
expectedCash = openingFloat + cashSales(paid now, method CASH) + cashCustomerPayments − cashRefunds
variance = countedCash − expectedCash
```
- |variance| ≤ `sales.cashVarianceTolerance` (default ₦500) → shift closes as CLOSED; otherwise requires
  `CASH_VARIANCE` approval (OPS/ADMIN) with a note.
- Closing the last open shift of a location for a business date marks that **store day closed**. Closed days are locked:
  no edits; corrections only through returns/adjustments dated today, or ADMIN `CLOSED_DAY_EDIT` with reason.
- **D1:** float ₦10,000; cash sales ₦150,000; cash customer payments ₦20,000; cash refunds ₦5,000 → expected
  ₦175,000. Counted ₦174,500 → variance −₦500 (within tolerance).

## 11. Advisory calculations

### 11.1 Symptom matching
For a consultation with subject, host (crop or species) and selected symptom set S:
```
candidates = problems where subject matches AND host matches (ProblemHost) AND isActive (AND NOT isDemo in production)
score(p) = Σ weight(s) for s in S ∩ symptoms(p)  /  Σ weight(s) for s in symptoms(p)
keep p if |S ∩ symptoms(p)| >= 1 ; sort by score desc, then matched count desc, then name
return top 5 with score shown as a percentage "match"
```
**M1:** Problem P: symptoms a(3), b(1), c(1). Selected {a, c} → 4/5 = 80%.

### 11.2 Dose and quantity (crop)
Inputs: farm area in ha (convert), protocol dose, knapsack litres (protocol or setting `advisory.defaultKnapsackLitres` = 15),
spray volume L/ha (protocol or setting `advisory.defaultSprayVolumeLPerHa` = 300), rounds (protocol `roundsRecommended` or 1).
```
if dosePerKnapsack:
   waterPerApplication = areaHa × sprayVolume
   knapsacks = ceil(waterPerApplication / knapsackLitres)
   qtyPerApplication = knapsacks × dosePerKnapsack            // in dose uom, convert to product base uom
elif dosePerHa:
   qtyPerApplication = areaHa × dosePerHa
total = qtyPerApplication × rounds
packsToBuy = ceil(total / unitsPerPack(default sale pack))
```
**D-C1:** 0.5 ha; 30 ml per 15 L knapsack; 300 L/ha; 3 rounds; bottle 250 ml → water 150 L → 10 knapsacks →
300 ml per application → 900 ml total → 4 bottles.
**D-C2:** 2 acres (0.809 ha after conversion 0.8093712); dose 1 L/ha; 2 rounds; pack 1 L → 0.8094 L/app →
1.6187 L total → 2 packs.

### 11.3 Dose and quantity (animal)
```
if dosePerKgBw: perDay = animalCount × avgWeightKg × dosePerKgBw
elif dosePerHead: perDay = animalCount × dosePerHead
total = perDay × (durationDays ?? 1) ; packsToBuy = ceil(total / unitsPerPack)
earliestSaleDate (meat) = lastDoseDate + withdrawalDaysMeat (protocol, else product label default)
```
**D-A1:** 20 pigs × 40 kg × 0.1 ml/kg × 1 day = 80 ml; bottle 50 ml → 2 bottles. Withdrawal 28 days, last dose
2026-12-01 → earliest sale 2026-12-29.

### 11.4 Option ranking (deterministic)
Filter: protocol active, product active, problem matches, host matches, stage (or class) matches or protocol has none,
not demo in production. Then sort by this tuple (first difference wins):
1. stock at this location: `FULL` (on hand ≥ total needed) < `PARTIAL` < `NONE`
2. rotation conflict: false before true
3. `isFirstLine`: true first
4. `efficacyRating` desc
5. stage-specific protocol before generic (stageIds non-empty and contains stage)
6. cost per treatment asc, using **selling price** (`packsToBuy × pack selling price`)
7. product name asc
Each option returns: stock status, other locations with stock, **substitutes** (other active products with the same
set of active ingredients that are in stock here), dose result, cost per treatment (selling price), warnings.

### 11.5 Safety warnings (codes)
| Code | Rule | Severity |
|---|---|---|
| `PHI_CONFLICT` | plannedHarvestDate known and `today + phiDays > plannedHarvestDate` (crop) | WARNING |
| `MAX_APPLICATIONS` | applications of this product (or same AI) in the crop cycle / customer window ≥ `maxApplicationsPerSeason` | WARNING |
| `ROTATION_SAME_MOA` | an AI with the same (moaScheme, moaGroup) was used for this customer (prescriptions) or crop cycle (treatments) within `advisory.rotationWindowDays` (21) | WARNING |
| `DO_NOT_MIX` | two lines on the same prescription contain an AI pair in `DoNotMix` | WARNING |
| `WITHDRAWAL_PERIOD` | animal product has withdrawal days; show earliest sale/slaughter date | INFO |
| `RESTRICTED_PRODUCT` | product.isRestricted | CRITICAL → ADMIN confirmation required before issue and before sale completion |
| `NEAR_EXPIRY` | the FEFO batch that would be sold expires within 30 days | INFO |
| `OUT_OF_STOCK` | stock status NONE at this location | INFO |
| `PROTOCOL_REVIEW_OVERDUE` | `nextReviewDue < today` | INFO |
WARNING items require an explicit acknowledgement tick by the advisor (stored with user id). CRITICAL requires ADMIN.

## 12. Document numbering

`NumberSequence` keys and formats (yearly reset unless stated; padding 6):

| Document | Format example |
|---|---|
| Receipt (per store) | `CAT-R-2026-000123`, `ODA-R-2026-000045` |
| Customer invoice | `INV-2026-000001` |
| Customer payment | `RCP-2026-000001` |
| Sale return | `RTN-2026-000001` |
| Purchase order | `PO-2026-000001` (revision shown as `PO-2026-000001/R1`) |
| Goods received note | `GRN-2026-000001` |
| Vendor return | `VRN-2026-000001` |
| Vendor payment | `VPY-2026-000001` |
| Transfer | `TRF-2026-000001` |
| Requisition | `REQ-2026-000001` |
| Piggery issue | `PIG-2026-000001` |
| Stock count | `CNT-2026-000001` |
| Adjustment / write-off | `ADJ-2026-000001` |
| Consultation / prescription | `CON-2026-000001` / `RX-2026-000001` |
| Supply order / trip / source payment | `SUP-2026-000001` / `TRP-2026-000001` / `SPY-2026-000001` |
| Crop cycle / nursery / treatment / harvest / farm sale | `CC-…`, `NUR-…`, `TRT-…`, `HRV-…`, `FS-…` |
| Expense | `EXP-2026-000001` |
| Pig sale | `PGS-2026-000001` |
| Payroll run | `PAY-M-2026-11` (monthly), `PAY-W-2026-W47` (weekly) |
| Advance | `ADV-2026-000001` |

## 13. Purchasing rules

- PO total = Σ lineTotal (qtyPacks × unitPrice). No tax on PO by default.
- **Threshold:** `total > purchasing.poApprovalThreshold` (₦200,000) → only ADMIN may approve and Send.
  `total ≤ threshold` → OPS_MANAGER or ADMIN.
- **Split check** at approval: if Σ totals of non-cancelled POs to the same vendor with the same `orderDate`
  (including this one) > threshold while this PO ≤ threshold → `splitFlagged = true`, ADMIN in-app + email alert. Not blocking.
- Amendment after SENT: creates `PoRevision` snapshot, increments `revision`, returns PO to APPROVED (re-approval required
  if the new total crosses the threshold or the editor is not an approver), and must be re-sent.
- Approve and Send are separate actions; approval never sends.
- Late: `expectedDate` (or `promisedDate`) < today and status in (SENT, CONFIRMED, PARTIALLY_RECEIVED) → late alert (daily).
- Three-way match: vendor invoice lines vs GRN qty vs PO price. Price variance tolerance `purchasing.priceVariancePct`
  (default 2%); qty must match received qty. Mismatch sets `matchStatus` and alerts ADMIN/OPS; payment still allowed.

**P1:** PO A ₦150,000 approved by OPS. PO B same vendor same day ₦80,000 → combined ₦230,000 > ₦200,000 → B flagged.

## 14. Supply costing

Definitions per supply order:
- `qtyCollectedKg`: what GDAS takes from a source (and pays for, for external sources).
- `wasteAtPickupKg`: sorted out at pickup (already paid for). Good qty from a sourcing = collected − pickup waste.
- `purchaseCost` (external) = qtyCollectedKg × purchasePricePerKg. (Own farm) = qtyCollectedKg × farm production cost per kg (§16).
- `deliveryCost` = trip cost allocated to the order: by dispatched weight (default), equally, or manually.
- `totalCost` = Σ purchaseCost + allocated delivery cost.
- `qtyAccepted` = delivered − rejected (buyer acceptance).
- `costPerKgAccepted` (sheet "T. COST PRICE (CSP)") = totalCost / qtyAccepted.
- External: `revenue` = Σ qtyAcceptedKg × pricePerKg ("TOTAL SUPPLY PRICE"); `profit` = revenue − totalCost.
- Own store: no revenue. Stock received at the store at unit cost = costPerKgAccepted (internal, at cost).
- Waste total = pickup + transit + delivery rejects (+ holding). Waste % = waste total / Σ qtyCollected.

**S1:** Order 100 kg tomatoes (external buyer, ₦600/kg). Source A (external) collected 60 kg @ ₦400 = ₦24,000, pickup waste 5.
Own farm collected 45 kg at farm cost ₦250/kg = ₦11,250. Dispatched 100 kg. Transit waste 2 → delivered 98, rejected 3 →
accepted 95. Trip ₦6,000 shared with another order dispatching 50 kg → allocated 100/150 × 6,000 = ₦4,000.
Total cost ₦39,250. Revenue 95 × 600 = ₦57,000. Profit ₦17,750. Cost per kg accepted ₦413.16. Waste 10 kg / 105 kg = 9.52%.

## 15. Saturday weekly summary window

Runs Saturday 18:00 WAT (`reports.weeklySummaryCron` = `0 18 * * 6`), to ADMIN only (recipients setting).
Window = all business dates **not included in any previous summary** for which every store shift is closed, up to now.
Business dates with an open shift are excluded and picked up next run. The PDF/email states the dates covered
("as of Saturday 18:00"). Admin can trigger "re-send now" which recomputes with the same rules.

## 16. Internal transfers and production cost (valued at cost)

- Supply → own store: at supply cost per kg accepted (§14).
- Farm harvest → store or supply: at the farm's running production cost per kg at allocation time:
```
cycleCostToDate = Σ approved expenses assigned to the crop cycle (and to its plot within the cycle dates)
                + Σ FARM_USE movement costs for the cycle
productionCostPerKg = cycleCostToDate / Σ marketable qty harvested in the cycle to date (including this harvest)
```
  If cycleCostToDate = 0 → unit cost 0 and flag `costPending`; ADMIN/OPS may override the unit cost on the allocation
  before the transfer is received. No retroactive revaluation.
- Internal movements are **excluded from consolidated revenue**. Unit P&L shows them as "internal transfers out at cost"
  (a cost recovery line for the sending unit) and as inventory cost for the receiving unit, so consolidated profit is not
  double counted (§17).

## 17. Revenue recognition and P&L

| Unit | Revenue recognised | Cost of sales |
|---|---|---|
| Store | sale COMPLETED (cash and credit both; cash collected reported separately) minus returns | Σ SaleLine.lineCost minus returned cost |
| Supply (external) | supply order DELIVERED and priced (invoice issued) | totalCost of the order (§14) |
| Supply (own store) | none | none (cost moves into store inventory) |
| Farm | FarmSale PRICED | none directly (farm costs are expenses) |
| Piggery | PigSale recorded | none (feed/drugs expensed on issue) |

Unit P&L for a period:
```
revenue − costOfSales − approvedExpenses(unit, date in period) − payrollCost(unit, run payDate in period)
+ internalTransfersOutAtCost (farm/supply sending units)     // cost recovery
= unit operating result
payrollCost = gross + pensionEmployer + nsitfEmployer for employees whose unit = this unit
```
Consolidated P&L = Σ units − Σ internal transfer cost recoveries + (cost of internally transferred stock is already in the
receiving store's cost of sales) → i.e. internal lines cancel. Provide a reconciliation test that consolidated profit equals
external revenue − external costs.

## 18. Payroll calculations

Tax rule set (active by `effectiveFrom ≤ periodEnd`). Seed values (Nigeria Tax Act 2025, effective 1 Jan 2026;
**must be confirmed by GDAS's accountant before first live run**):
- Annual bands: first ₦800,000 @ 0%; next to ₦3,000,000 @ 15%; next to ₦10,000,000 @ 18%; next to ₦25,000,000 @ 21%;
  next to ₦50,000,000 @ 23%; above ₦50,000,000 @ 25% (verify the two top bands).
- Rent relief 20% of annual rent paid, cap ₦500,000, only with evidence on file.
- Pension employee 8%, employer 10% (base configurable; default `GROSS`). NHF 2.5% (opt-in per employee; base default `GROSS`).
- NSITF employer 1% of gross. Minimum wage annual ₦840,000; exempt from PAYE if annualised gross ≤ this.
- Weekly method default `ANNUALISE_52`.

Per employee per run:
```
FIXED: periodGross = Σ fixed components for the period (BASIC, HOUSING, TRANSPORT, OTHER_ALLOWANCE)
DAILY: periodGross = daysWorked × DAILY_RATE ; HOURLY: hoursWorked × HOURLY_RATE
+ overtime (overtimeHours × OVERTIME_RATE, or PayrollAdjustment OVERTIME_AMOUNT) + bonus/commission/allowance adjustments
− absenceDeduction (monthly FIXED: (Σ fixed components / payroll.workingDaysPerMonth(22)) × absenceDays)
periodsPerYear = 12 (monthly) or 52 (weekly)
annualGross = periodGross × periodsPerYear
pensionEmployee(period) = pensionApplies ? pct × base(period) : 0 ; pensionEmployer likewise
nhf(period) = nhfOptIn ? nhfPct × base(period) : 0 ; nhis(period) = employee.nhisAmount ?? 0
rentRelief(annual) = evidence ? min(rentReliefPct × annualRentPaid, rentReliefCap) : 0
chargeable = max(0, annualGross − (pensionEmployee + nhf + nhis) × periodsPerYear − rentRelief)
annualTax = progressive(chargeable, bands) ; if exemptAtOrBelowMinimumWage and annualGross <= minimumWageAnnual → 0
paye(period) = round2(annualTax / periodsPerYear)
advanceRecovery = min(scheduled instalment (or full balance for LUMP_SUM), advance balance, netBeforeAdvance) per active advance, oldest first
netPay = periodGross − paye − pensionEmployee − nhf − nhis − otherDeductions − advanceRecovery      // never < 0
salaryDue = netPay + broughtForward
balanceRetained = salaryDue − amountPaid   // carried to next run as broughtForward
```
**PR1 (monthly):** basic ₦150,000 + housing ₦90,000 + transport ₦60,000 = gross ₦300,000; rent ₦600,000 with evidence;
NHF opt-in (base GROSS); pension base GROSS.
Pension ₦24,000; NHF ₦7,500; annual gross ₦3,600,000; rent relief ₦120,000;
chargeable = 3,600,000 − 288,000 − 90,000 − 120,000 = ₦3,102,000;
annual tax = 0 + 2,200,000 × 15% + 102,000 × 18% = 330,000 + 18,360 = ₦348,360; PAYE ₦29,030.00;
net = 300,000 − 29,030 − 24,000 − 7,500 = **₦239,470.00**. Employer pension ₦30,000; NSITF ₦3,000.
**PR2 (weekly, daily rate):** 5 days × ₦4,000 = ₦20,000; pension applies; no NHF/rent.
Annual gross ₦1,040,000; pension ₦1,600/week (₦83,200/yr); chargeable ₦956,800; annual tax 156,800 × 15% = ₦23,520;
PAYE 23,520/52 = ₦452.31; net = 20,000 − 452.31 − 1,600 = **₦17,947.69**.
**PR3 (exemption):** monthly gross ₦70,000 → annual ₦840,000 ≤ minimum wage → PAYE ₦0.
**PR4 (advance):** advance ₦50,000, instalments 5 × ₦10,000. Net before advance ₦8,000 → recovery ₦8,000, balance ₦42,000.

## 19. Expenses

- Manager-submitted expense reports have no amount until ADMIN/OPS confirms it (status SUBMITTED → CONFIRMED).
- Approval: amount ≤ `finance.expenseApprovalThreshold` → OPS or ADMIN; above → ADMIN. Only APPROVED expenses count in P&L.
- Automatic expenses are created APPROVED: piggery issues (source AUTO_PIGGERY_ISSUE, category Feed or Drugs and vaccines
  by product category, amount = issue cost), payroll (AUTO_PAYROLL per unit per run, on approval), recurring rules.
- FARM_USE stock is not an expense row; it is included in crop cycle cost and farm P&L directly from movements.

## 20. Messaging rules

- Customer SMS only between `notifications.quietHoursStart` 07:00 and `quietHoursEnd` 20:00 WAT; otherwise scheduled
  for next 07:00.
- Thank-you SMS: on sale completion if customer has phone, `consentSms`, not opted out, and no `ThankYouLog` for
  (customer, businessDate). Insert the log row first (unique) to guarantee once per day.
- Re-order alerts: once per open `AlertState`.
- Every outbound message renders from a template version and is stored in `OutboundMessage`.
