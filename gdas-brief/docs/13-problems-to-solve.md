# 13. Problems to solve: farm costs and revenue leaks

Found in a code review on 2 Dec 2026. Each item says what is wrong today, why it matters, where it lives in the code, and
what "solved" means.

The document has five parts:

- **Part A (items 1 to 9):** farm costs and revenue leaks. No new GDAS decision is needed; they make the system do what the
  spec already says.
- **Part B (items 10 to 16):** other problems in the money and stock flows.
- **Part C:** improvements needed for the requests GDAS made on 2 Dec 2026, plus ones that close gaps found in review.
- **Part D:** decisions GDAS must make before some of this can be built.
- **Part E:** project risks that sit outside the code.

## Part A: farm costs and revenue leaks

| # | Problem                                                                                  | Effect                                                                                        |
| - | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 1 | Inputs used on farms are never charged to the farm's P&L                                 | Farm and company profit overstated                                                            |
| 2 | Unused requisitioned items cannot be returned to the store as a return                   | Farm cost is wrong; store stock is understated                                                |
| 3 | Stock losses are never expensed                                                          | Losses disappear silently; profit overstated                                                  |
| 4 | Written-off invoices still count as revenue, and no bad-debt expense is created          | Revenue and profit overstated                                                                 |
| 5 | Unpriced farm sales are invisible                                                        | Farm revenue under-reported until someone notices                                             |
| 6 | Farm sales have no payment record and no invoice                                         | Farm cash never shows in cash collected; credit buyers owe nothing on record                  |
| 7 | Farm sales recorded outside a harvest are not checked against what was harvested         | A farm can record more than it produced, or the same produce twice                            |
| 8 | Purchase price differences found at receiving are flagged but never booked as an expense | Cost understated                                                                              |
| 9 | Produce sent to a store is valued at the crop's cost so far and never re-valued          | Early harvests carry too little cost; store margins on farm produce look better than they are |

Items 1, 3 and 4 have the biggest effect: they make every profit figure the system reports too high.

---

## 1. Inputs used on farms are never charged to the farm's P&L

**Today.** A farm requisition moves stock from a store to the farm's stock location at cost (`TRANSFER_OUT` / `TRANSFER_IN`).
The farm unit P&L (`apps/api/src/finance/finance-figures.service.ts`) only counts approved expenses, payroll, and the agent fee
and transport cost of farm sales. Stock used on the farm (`FARM_USE` movements) appears only in the per-cycle cost report
(`apps/api/src/farms/cycle-cost.service.ts`), never in the farm P&L or the consolidated P&L.

Even in the cycle report, inputs are only counted when a treatment, nursery batch or soil record is logged against a crop
cycle. Items that are requisitioned but sit unused, get lost, or are used without a record never become farm cost.

**Why it matters.** Farms take inputs from the stores without paying, but the cost must sit on the farm. Today every
agro-input a farm uses is missing from its P&L and from the company result.

**Solved when:**

- The farm unit P&L has an "Inputs used" line: the cost of every `FARM_USE` movement at the farm's locations in the period,
  net of reversals, whether or not it is linked to a crop cycle.
- Stock that leaves the farm location any other way (adjustment out, waste, write-off, count shortfall) is charged to the farm
  too (see problem 3).
- The consolidated P&L includes the same cost, and its reconciliation check still passes.
- The cycle cost report keeps its current per-cycle view, and a farm-level "inputs not linked to a cycle" figure shows what
  was used without a cycle record.
- Integration test: requisition → issue → receive → treatment done → the farm P&L shows the input cost; Ops and Admin see it,
  the farm manager gets no money fields.

## 2. Return unused requisitioned items to the store

**Today.** A farm manager can create a plain `STANDARD` transfer from the farm to a store (farm locations are allowed in
`TRANSFER_LOCATION_TYPES`, `apps/api/src/inventory/transfers.service.ts`). It is not linked to the requisition it came from,
it is not marked as a return, and nothing on the requisition shows what came back.

**Why it matters.** With problem 1 solved, the farm carries the cost of what it received. What it sends back unused must come
off the farm's cost and go back on the store's shelf, or the farm is charged for goods it never used.

**Solved when:**

- A farm manager can start "Return to store" from an issued (or part-issued) requisition, choosing lines and quantities
  (and batches for batch-tracked items). The quantity cannot exceed what was issued less what was already returned or used.
- The return is a transfer of a new kind `REQUISITION_RETURN`, linked to the requisition. It follows the normal flow:
  Admin/Ops approval (setting `inventory.transferRequiresApproval`), dispatch at the farm, receipt at the store.
- Stock goes back at the cost it left the store with (the same batch where batch-tracked), so the store's average cost is not
  disturbed.
- Expired or blocked batches cannot be returned to shelf stock; they go to write-off instead.
- The requisition screen shows issued, returned and net quantities per line. Quantities only for the farm manager.
- Audited (`REQUISITION_RETURN_CREATED`, dispatched, received).
- Integration tests: a full return, a part return, returning more than was issued (refused), a store attendant receiving it,
  and the farm P&L input cost falling by the returned value.

## 3. Stock losses are never expensed

**Today.** Write-offs, produce waste, expiry, damage, stock-count shortfalls and transit losses all reduce stock, but no
expense is ever created. The expense source `AUTO_STOCK` exists (`apps/api/prisma/schema.prisma`, `enum ExpenseSource`)
and is never used. `AUTO_REPAIR` is also unused.

**Why it matters.** Losses disappear silently. The stock value falls but no unit's P&L shows the loss, so profit is overstated.

**Solved when:**

- On approval of an adjustment out, waste, expiry write-off, damage write-off, count variance (shortfall) or transit loss, an
  `APPROVED` expense with source `AUTO_STOCK` is written in the location's unit, in the same transaction, at the movements'
  cost. Category by kind (for example "Stock loss: expiry", "Stock loss: waste"). Gains (adjustment in, count surplus) are a
  negative expense or a separate gain line; pick one and record the choice in `PROGRESS.md`.
- The expense links back to the document (adjustment, count, transfer).
- Exactly once per document: re-approving or retrying never doubles it.
- Unit tests for the amount; integration tests per kind.

## 4. Written-off invoices still count as revenue, and no bad-debt expense is created

**Today.** `writeOffInvoice` (`apps/api/src/receivables/receivables.service.ts`) sets the invoice to `WRITTEN_OFF`. Revenue
for supply invoices counts every status except `DRAFT` and `CANCELLED`, so a written-off invoice stays in revenue. Credit sales
at the store stay in revenue too. No bad-debt expense is created, although `docs/modules/finance.md` §2 lists bad debt as an
automatic expense.

**Why it matters.** Money that will never come in is counted as earned. Revenue and profit are both overstated.

**Solved when:**

- Writing off an invoice creates an `APPROVED` bad-debt expense for the unpaid amount in the invoice's unit, in the same
  transaction, dated the write-off date (category "Bad debt").
- Revenue stays where it was earned (the sale did happen); the loss shows as the bad-debt expense, so the P&L is right.
- Reversing a write-off (if allowed) reverses the expense.
- Integration test: issue → part payment → write-off → the unit P&L shows the bad-debt expense for the unpaid part only.

## 5. Unpriced farm sales are invisible

**Today.** A farm manager records a sale with no price (decision D12). It only counts as revenue once Admin or Ops prices it.
No dashboard card, alert or job lists sales waiting for a price (nothing in `dashboards`, `jobs` or `notifications` reads
`farmSale`).

**Why it matters.** A sale nobody prices never becomes revenue, and nobody is told.

**Solved when:**

- The Admin and Ops dashboards have an attention item "Farm sales waiting for a price" with a count and the oldest date,
  linking to a filtered list.
- A daily job notifies Admin and Ops (in-app, and email if enabled) of sales unpriced for more than N days (new setting
  `farms.unpricedSaleAlertDays`, default 2; `// TODO(GDAS)` and an entry under "Needs GDAS input").
- The weekly summary lists unpriced farm sales.

## 6. Farm sales have no payment record and no invoice

**Today.** `FarmSale` (`apps/api/prisma/schema.prisma`) has `invoiceId` but nothing ever sets it, and there is no
payment-status or amount-paid field. The invoice source `FARM_SALE` exists but is never used.

**Why it matters.** Cash from farm sales never shows in "cash collected" or the cash position. A buyer who takes produce on
credit has no invoice, so the amount owed is not in receivables and nobody chases it.

**Solved when:**

- When pricing a farm sale, Admin/Ops record what was paid at the sale (`amountPaid`, payment method).
- If anything is unpaid, an invoice with source `FARM_SALE` is raised for the balance, subject to the customer credit rules
  (approved customer, within limit), the same way pig sales work. Payments then go through receivables.
- The amount paid at the sale counts as cash collected for the farm's unit.
- Pricing again is refused once an invoice exists (as today).
- Integration tests: cash sale, part-paid sale with an invoice, credit sale refused for a customer over their limit.

## 7. Farm sales recorded outside a harvest are not checked against what was harvested

**Today.** A sale made by allocating a harvest as a direct sale is limited to the harvest's marketable quantity. A
stand-alone farm sale (no `harvestId`) has no quantity check at all (`apps/api/src/farms/farm-sales.service.ts`).

**Why it matters.** A farm can record more than it produced, or record the same produce twice (once through a harvest
allocation and again as a stand-alone sale), so the figures can no longer be trusted.

**Solved when:**

- Every farm sale is linked to a harvest (or a crop cycle), and the quantity sold is checked against what that harvest has left
  after store, supply, direct-sale and waste allocations.
- A stand-alone sale with no harvest is either removed or allowed only to Admin/Ops with a reason; pick one and record the
  choice in `PROGRESS.md`.
- A farm report shows harvested vs allocated vs sold vs wasted per cycle, so gaps stand out.

## 8. Purchase price differences at receiving are never expensed

**Today.** Goods receipts compare the invoice price with the order price and flag differences over the tolerance
(`purchasing.priceVariancePct`, `apps/api/src/purchasing/goods-receipts.service.ts`). Nothing is booked.
`docs/modules/finance.md` §2 lists purchase price variance as an automatic expense.

**Why it matters.** When GDAS pays more than the order price and the difference is not booked, cost is understated.

**Solved when:**

- On GRN cost confirmation, a price variance that is not absorbed into the stock's average cost is written as an `APPROVED`
  expense (source `AUTO_STOCK`, category "Purchase price variance") in the receiving location's unit. Decide and record which
  variances go to stock cost and which to expense, per `docs/05-business-rules.md`.
- Exactly once per receipt; audited.

## 9. Produce sent to a store is valued at the crop's cost so far and never re-valued

**Today.** When a harvest is allocated to a store or to supply, it is valued at the cycle's running cost per kg
(cost to date ÷ marketable quantity to date, `CycleCostService.productionCost`). Costs that arrive later in the cycle are
never applied to earlier allocations.

**Why it matters.** Early harvests carry too little cost, so the store's margin on farm produce looks better than it is, and
the farm shows less cost recovered than it really had.

**Solved when** (pick one approach and record it in `PROGRESS.md`):

- **True-up at cycle close:** when a cycle closes, work out the final cost per kg, and post the difference for everything
  allocated earlier as a cost adjustment between the farm and the receiving unit (an internal line, so it still cancels in
  the consolidated P&L); or
- **Standard cost:** use a planned cost per kg per crop, and book the difference to the farm when the cycle closes.
- Either way: unit tests from a worked example with two harvests and a late expense, and the consolidated P&L reconciliation
  still passes.

---

## Part B: other problems in the money and stock flows

| #  | Problem                                                                                        | Effect                                                                                  |
| -- | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| 10 | Customer payments are credited to the place they were taken, not the unit that earned the sale | Cash by unit is wrong; supply and farm cash shows as "unattributed"                     |
| 11 | Expenses have no "paid" status, so the cash position leaves them out                           | Cash going out is understated                                                           |
| 12 | Till cash shortages never reach the books                                                      | Cash collected and cash position overstated by every shortage                           |
| 13 | A closed month only blocks expenses and piggery records                                        | Figures in a closed month can still change after the month-end pack was sent            |
| 14 | A harvest allocation has no date of its own                                                    | Farm cost recovery can fall in a different month from the produce arriving at the store |
| 15 | Farm managers cannot enter attendance for their weekly-paid workers                            | Ops does it by hand; the spec's farm workflow is missing                                |
| 16 | A pig sale cannot be voided or corrected                                                       | A wrong pig sale stays in revenue; the only fix is a note to the Admin                  |

## 10. Customer payments are credited to the wrong unit

**Today.** "Cash collected" (`FinanceFiguresService.cashCollected`) credits a customer payment to the unit of the location
where it was taken. A payment with no location goes to "unattributed". Payments are already allocated to invoices
(`PaymentAllocation`), but that link is not used.

**Why it matters.** A supply customer who pays at the Cathedral store shows as Cathedral cash. Supply invoice payments and
(once item 6 is solved) farm invoice payments taken centrally all show as unattributed. Nobody can see what cash each unit
really brought in.

**Solved when:** cash collected follows each payment's allocations to the invoice's unit. Only the unallocated part of a
payment stays with the place it was taken (or unattributed). There is an integration test where a supply invoice is paid at
a store and the cash lands on Supply.

## 11. Expenses have no "paid" status, so the cash position leaves them out

**Today.** `Expense` has an approval status but no paid date, method or amount. The cash position counts vendor, source and
payroll payments only. `docs/modules/finance.md` §4 says to include "paid expenses where marked paid".

**Why it matters.** Rent, fuel, casual labour and repairs paid in cash never show as cash out, so the cash position looks
better than it is.

**Solved when:**

- Admin/Ops can mark an approved expense paid (date and method), and this is audited.
- The cash position includes paid expenses.
- Recurring and automatic expenses (piggery issues, stock losses, bad debt) are excluded, because no cash moves for them.

## 12. Till cash shortages never reach the books

**Today.** Cash collected is worked out from what the till should hold (paid now less change). The counted cash and the
approved variance at shift close (`apps/api/src/sales/shifts.service.ts`) are not used anywhere in finance, and no expense
is written.

**Why it matters.** A ₦5,000 shortage is approved and then forgotten. Cash collected, the cash position and the store's result
all ignore it.

**Solved when:**

- An approved shortage writes an `APPROVED` expense ("Cash shortage") in the store's unit, and a surplus writes the opposite.
  This happens once per shift.
- Cash collected uses counted cash for closed shifts.
- A report lists variances per attendant and per store over time, so repeat shortages stand out.

## 13. A closed month only blocks expenses and piggery records

**Today.** `ClosedPeriodService` is checked by expenses, recurring expenses and the piggery only. The following can still be
created or changed with a date inside a closed month:

- sales and returns
- farm sales and their pricing
- supply invoices
- stock documents
- payroll runs
- invoice write-offs

**Why it matters.** The month-end pack is emailed to the Admin, and then the month's figures change underneath it.

**Solved when:** every document that feeds revenue, cost of sales, expenses or payroll checks the closed month on create, edit,
price, approve and void. In a closed month only the Admin may act, and must give a reason. One integration test per document
type covers this.

## 14. A harvest allocation has no date of its own

**Today.** `HarvestAllocation` has only `createdAt`. The internal transfer at cost is dated by the harvest date
(`internalTransfers` filters on `harvest.date`), while the store receives the stock when the allocation is made.

**Why it matters.** Produce harvested on 30 Nov and sent to a store on 2 Dec reduces the farm's November cost, while the store
holds it from December. Month-by-month results for both units are off.

**Solved when:** an allocation has a business date, defaulting to today and never earlier than the harvest. Finance uses it,
and old rows are back-filled from `createdAt`.

## 15. Farm managers cannot enter attendance for their weekly-paid workers

**Today.** `docs/modules/farms.md` §6 and `docs/03` §2 say a farm manager enters days, hours and overtime for weekly-paid
staff of their own farm, without seeing pay. This is not built: payroll is Admin/Ops only (see `PROGRESS.md`, Phase 6 slices
4 and 6).

**Why it matters.** Ops must collect the farms' attendance by hand every week, and mistakes reach payroll.

**Solved when:**

- A farm manager can enter and edit unconfirmed attendance for weekly-paid employees whose unit is their farm, through a
  narrow ability.
- No rate, pay or bank field is ever returned to them.
- Ops/Admin still confirm attendance before the run.
- Integration tests cover their own farm (allowed), another farm (refused) and no money fields in responses.

## 16. A pig sale cannot be voided or corrected

**Today.** This is a version 1 assumption recorded in `PROGRESS.md` (Phase 6 slice 5): there is no void, and a mistake is a
note to the Admin.

**Why it matters.** A wrong amount stays in piggery revenue and cash for good.

**Solved when:** the Admin can void a pig sale with a reason, before any invoice payment and inside an open month. Any invoice
is cancelled with it, and the void is audited.

---

## Part C: improvements needed

These come from GDAS's requests of 2 Dec 2026 (marked **requested**) or close gaps found in review (marked **gap**).

### C1. Stock lookup includes farms (requested)

**Today.**

- The till and the stock page show what the **other stores** have, but only when the product is out at this store
  (`location: { type: 'STORE' }` in `stock.service.ts` and `catalogue.service.ts`).
- Farms are left out.
- Produce harvested but not yet allocated is not stock anywhere, so nobody can find it.

**Needed:**

- A "Where else is it?" lookup from the till, the stock page and the consultation screen. It shows quantities only, at every
  store and farm, with the nearest expiry.
- It includes harvest quantities at each farm that are still unallocated.
- It is available even when the product is in stock here.
- No cost or value fields.

### C2. Stores can request stock from another store or a farm (requested; needs decision D-3)

**Today.**

- Requisitions only go from a farm to a store (`REQUESTABLE_FROM = ['STORE', 'CENTRAL']`, and the requester must be a farm).
- A store can create a plain transfer from another store to itself, but it isn't shown as a request to the other store.
- A store cannot request from a farm.

**Needed:**

- From the lookup in C1, "Request from …" raises a request to the chosen store or farm, pre-filled with the product and
  quantity.
- The source location sees it in its queue and Ops/Admin approve it.
- It then moves through the normal dispatch and receive steps.
- For produce at a farm, the request becomes a harvest allocation to that store.
- How cost moves follows the existing rules (at cost, decision D15).

### C3. Refer a customer to another location (requested)

**Needed:**

- When a product is out here, the attendant can record "Referred to Oda / Akure farm" on the sale or consultation.
- Optionally, they can put a hold on the quantity at the other location for a set time (setting, default 24 hours) so it is
  still there when the customer arrives.
- A report of referrals shows lost sales and where stock should be moved.

### C4. Show the store's stock when a farm manager makes a requisition (gap)

**Today.** The farm manager picks a store to ask without seeing what that store has (`RequisitionPages.tsx`), because their
stock scope is their own farm.

**Needed:** the requisition form shows the quantity available at each possible source for each line (quantities only), and
warns when a line asks for more than the source holds.

### C5. Prompt farms to return unused inputs (gap)

**Needed:** this builds on item 2. A weekly list for each farm shows requisitioned items with no use recorded for N days
(setting) and items nearing expiry at the farm. Each line has a "Return to store" button, so stock does not expire unused at
a farm.

### C6. Admin view of where money is made and spent (requested)

**Today.** The consolidated P&L and each unit's P&L exist. Nothing shows the flows between units together with each unit's
outside revenue and costs.

**Needed:** an Admin-only "Money flow" page for a chosen period with:

- per unit: outside revenue, cost of sales, expenses, payroll and result
- inputs sent from stores to farms (at cost)
- produce sent from farms to stores and supply (at cost)
- supply sent to stores (at cost)
- returns back to stores
- stock losses per unit
- bad debt per unit
- drill-down to the documents behind each figure

Admin only, enforced on the server (new field class or `FINANCE_CONSOLIDATED`). Whether the Operations Manager also sees it
depends on decision D-2.

### C7. Farm input budgets (gap, optional)

**Needed:** an optional budget per crop cycle (or per farm per month) for inputs. Requisitions show the budget used so far to
the approver, and a warning appears when approving would go over. Farm managers see quantities only.

### C8. Harvest-to-sale reconciliation report (gap)

**Needed:** per farm and crop cycle, show harvested, sent to store, sent to supply, sold directly, wasted and still
unallocated, with the difference highlighted. This supports item 7 and lets the Admin spot produce that disappears between
harvest and sale.

---

## Part D: decisions GDAS must make

Each one changes the decisions log (`docs/11-decisions-log.md`) and needs a new entry approved by GDAS before it is built.

| #   | Question                                                                                                                                        | Affects             | Today                                                             |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | ----------------------------------------------------------------- |
| D-1 | Should farm managers enter prices for their own farm sales?                                                                                     | D12                 | Farm managers record quantity and buyer; Admin/Ops price the sale |
|     |                                                                                                                                                 |                     |                                                                   |
| D-3 | Can a store request stock from a farm, and who approves: Ops/Admin, or the farm manager first?                                                  | inventory §4–5    | Stores can only ask other stores, through a plain transfer        |
| D-4 | How should stock gains (count surplus) and write-off reversals be booked: negative expense or a separate gain line? Confirm with the accountant | finance §2         | Not booked at all (item 3)                                        |
| D-5 | How should early harvests be re-valued: true-up at cycle close, or a standard cost per crop?                                                    | business rules §16 | Running cost at allocation (item 9)                               |

---

## Part E: project risks (not code)

From `docs/PROGRESS.md` as of 2 Dec 2026:

- **No phase has been accepted by GDAS.** Phases 1 to 6 are built and tested locally, but nobody at GDAS has tried them. Fixes
  from acceptance may change some of the items above.
- **CI has never run.** The working workflow is the Azure deploy at the repository root. `gdas-brief/.github/workflows/ci.yml`
  is ignored by GitHub.
- **The test site is down.** The Azure for Students subscription is disabled, so nothing can be deployed for GDAS to try.
- **Tax rules are unsigned.** The accountant must confirm PAYE bands, pension, NHF, NHIS, NSITF and rent relief before any
  real payroll.
- **Dashboards and P&Ls are calculated on every request.** They may slow down with a year of real data. The 15-minute summary
  refresh in the spec is the fix if they do.
- **No end-to-end browser tests cover Phase 6** (finance, payroll, piggery screens). Phase 4 and 5 screens have not been seen in
  a browser.
