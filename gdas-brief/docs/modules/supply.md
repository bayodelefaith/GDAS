# Module: Supply (produce trading)

GDAS sources vegetables from its own farms and external suppliers and delivers them to external buyers (invoiced) or to its
own stores (internal transfer at cost). **The supply officer sees quantities and activities only; ADMIN/OPS own every money
field.** Rules: `05-business-rules.md` §14, §16, §17.

## 1. Master data

- **Sources** (`SupplySource`): OWN_FARM (linked to Akure/Ibadan unit, created by seed) or EXTERNAL (farmers, aggregators,
  markets) with contact, location, produce supplied, bank details (ADMIN/OPS only).
- **Buyers**: `Customer` with `isSupplyBuyer = true` (hotels, restaurants, schools, traders). Credit rules as stores.
- **Produce products**: catalogue products of type PRODUCE (base uom KG).

## 2. Supply order lifecycle

External buyer: `ORDERED → SOURCED → DISPATCHED → DELIVERED → INVOICED → PAID` (CANCELLED before DISPATCHED).
Own store: `ORDERED → SOURCED → DISPATCHED → DELIVERED` (no invoice).

| Step | Who | What happens |
|---|---|---|
| Create order | Supply officer / OPS / ADMIN | destination type; buyer (EXTERNAL) or store (OWN_STORE); required date; lines (produce, kg requested); instructions |
| Credit check | system | EXTERNAL buyer on credit must be APPROVED and have available credit for the estimated value (estimate uses last price per kg for that buyer, else current store price; shown only to ADMIN/OPS; the supply officer sees "Credit OK" / "Credit hold – ask Admin") |
| Sourcing | Supply officer | per line: add collections from sources (kg collected, kg weighed, grade, pickup waste, photos, optional link to a farm Harvest allocation). Status SOURCED when Σ good qty ≥ requested or officer marks "sourcing complete" |
| Purchase prices | ADMIN/OPS | enter price per kg for EXTERNAL sourcings (pre-filled from last price for that source+product); OWN_FARM uses farm production cost (§16) automatically |
| Trip | Supply officer | create/assign trip (vehicle, driver, route), dispatch time → status DISPATCHED; dispatched kg per line |
| Trip cost | ADMIN/OPS | enter trip cost from receipt photos uploaded by the officer; allocation basis (weight/equal/manual) |
| Waste | Supply officer | record at any stage: PICKUP, TRANSIT, DELIVERY_REJECT, HOLDING (qty, reason, photo) |
| Delivery and acceptance | Supply officer | delivered kg, accepted kg, rejected kg per line; receiver name/phone; signature; delivery note PDF (no prices). Status DELIVERED |
| Own store receipt | Store attendant (destination) | confirms qty received (as a transfer of kind SUPPLY_TO_STORE); SUPPLY_RECEIPT movement at cost per kg accepted |
| Supply prices and invoice | ADMIN/OPS | price per kg per line for EXTERNAL; invoice (source SUPPLY) DRAFT → Send (manual button, email PDF) → status INVOICED |
| Payment | ADMIN/OPS | customer payments allocated to the supply invoice → PAID |
| Source payments | ADMIN/OPS | pay external sources; allocate to sourcings; payables per source |

## 3. Temporary holding

If produce is kept overnight, the officer moves good qty into `LOC-SUP-HOLD` (SUPPLY_RECEIPT at supply cost) and out again
on dispatch (TRANSFER_OUT to the trip). Holding waste recorded as stage HOLDING (posts WASTE at the holding location).
Holding is optional; direct pickup-to-delivery creates no stock movements for EXTERNAL orders.

## 4. Harvest to supply

A farm Harvest allocation with destination SUPPLY creates (or links to) a sourcing record from the OWN_FARM source with the
allocated kg, unit cost = farm production cost per kg at allocation (§16). The supply officer sees it under "Available from
farms" and assigns it to an order line.

## 5. Weekly supply tracker (replaces the sheet)

Report `supply.weekly-tracker` with week selector:
- Header (ADMIN/OPS): week ending, total supply (revenue), total profit, total expenses (purchase + delivery), waste (kg and value).
- Header (supply officer): week ending, total kg supplied (accepted), number of orders, waste kg and %.
- Table: date, source, description, vegetable, kg, destination; ADMIN/OPS add purchase price/kg, total purchase price,
  delivery cost, cost per kg (CSP), supply price/kg, total supply price, profit.

## 6. Notifications

- Supply officer: deliveries due today/tomorrow (daily 07:00), orders not yet sourced for tomorrow.
- ADMIN/OPS: sourcings missing purchase prices, trips missing cost, delivered orders not yet invoiced (daily), waste above
  `supply.wasteAlertPct` (10%) on an order, overdue supply invoices (via receivables).

## 7. Reports

Volume by vegetable/source/destination/week (all); waste by source/route/stage (all, kg); deliveries on time vs late (all);
ADMIN/OPS: cost, revenue, profit by order/vegetable/source/buyer/week; source payables; best/worst sources on price and waste.

## 8. Edge cases

- Partial delivery: undelivered kg can be cancelled (reason) or delivered on a later trip (order remains DISPATCHED).
- Buyer rejects everything → qtyAccepted 0 → invoice not allowed; costs remain as a loss on the order.
- Price per kg missing at invoicing → blocked with "Enter supply prices first".
- An order linked to several trips → costs allocated from each trip.
