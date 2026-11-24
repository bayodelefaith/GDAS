# 01. Product overview

## 1. The business

Green Development and Agro-Allied Services Limited (GDAS) is a Nigerian agricultural service provider.

- **Farm and garden setup:** establishing and managing open-field farms, greenhouses and home gardens.
- **Agricultural inputs:** recommending and selling farm supplies, smart farming kits, crop growth boosters
  (for example Maxicrop), agro-chemicals, fertilizers, seeds, animal feed and veterinary drugs.
- **Irrigation and fumigation:** assessment and installation of irrigation systems, farm fumigation services.
- **Consultancy and training:** on-field and off-field technical guidance, farmer training, market linkage.

GDAS currently runs its operations on two Excel workbooks (`GDAS_RECORDS` and `GDAS_FARM_RECORD`). Both were
delivered as blank templates; their structure is the starting point for this system and is mapped to modules
throughout the docs.

## 2. Purpose of the system

One internal web application that:

1. Keeps stock for every location, shows stock levels, and emails re-order and expiry alerts.
2. Runs point-of-sale at the two stores (agro-inputs and farm produce), emails receipts, prints receipts,
   and sends a thank-you SMS to customers after a visit.
3. Recommends agro-chemical and veterinary treatments to walk-in farmers through trained staff ("Advisory"),
   linked to live stock and to the POS cart.
4. Manages vendors and purchase orders, sending POs by email (PDF) and SMS, and receiving goods.
5. Records the produce supply business (sourcing, delivery, waste, invoicing).
6. Records farm production at Akure and Ibadan (plots, crop cycles, treatments, harvest, yields, farm sales).
7. Gives Admin revenue, expenses, unit P&L, receivables and payables, with a basic piggery money record.
8. Runs monthly and weekly payroll, generates password-protected payslips and emails them.
9. Gives every user a role-specific dashboard.
10. Sends Admin a weekly sales and inventory summary every Saturday at 18:00 WAT.

## 3. Users and access model

Internal staff only, on phones, tablets and desktops. Connectivity is expected to be reliable: **no offline mode**.

Roles (full detail in `03-security-roles-permissions.md`):

| Role code | Name | Scope |
|---|---|---|
| `ADMIN` | Admin (owner / MD) | Everything |
| `OPS_MANAGER` | Operations Manager | All locations and units, with defined finance limits |
| `STORE_ATTENDANT` | Store attendant (also trained Advisor) | Assigned outlet(s) |
| `SUPPLY_OFFICER` | Supply officer | Supply unit |
| `FARM_MANAGER` | Farm manager | Own farm |

There is **no separate agronomist/vet role**. Store attendants and Admin are trained and carry the
`isAdvisor` flag. Operations Manager can also use and edit Advisory.

## 4. Units and locations (seed data)

A **unit** is a business line used for revenue and P&L. A **location** is a place that holds stock.

| Unit code | Unit name | Type | Locations (code: name) |
|---|---|---|---|
| `CATHEDRAL` | Cathedral store | STORE | `LOC-CAT`: Cathedral store |
| `ODA` | Oda store | STORE | `LOC-ODA`: Oda store |
| `SUPPLY` | Supply | SUPPLY | `LOC-SUP-HOLD`: Supply holding (temporary overnight holding only) |
| `AKURE_FARM` | Akure farm | FARM | `LOC-AKR`: Akure farm store |
| `IBADAN_FARM` | Ibadan farm | FARM | `LOC-IBD`: Ibadan farm store |
| `PIGGERY` | Piggery | PIGGERY | `LOC-PIG-RECV`: internal, hidden receiving point for POs delivered straight to the piggery (always nets to zero; items issued to the piggery are expensed on issue) |
| `HEAD_OFFICE` | Head office | HEAD_OFFICE | none (used for overhead expenses and head-office staff payroll allocation) |

Locations and units are data, so more can be added by Admin later (for example client-managed farms).

## 5. Scope

### 5.1 Version 1 (build now)

- Access, roles, scopes, two-step verification, audit log, settings
- Product catalogue, packs and conversions, prices and price history
- Inventory: stock ledger, batches and expiry (first-expiry-first-out), transfers, requisitions, stock counts,
  adjustments and write-offs, re-order and expiry alerts, valuation (weighted average cost)
- Sales and POS: inputs and produce (by weight), discounts, split payments, credit sales for approved customers,
  receipts (email PDF and thermal print), returns, voids, shifts and day close, thank-you SMS
- Customers: profiles, consent, credit status and limits, statements, aging, reminders
- Advisory: knowledge base (crops, stages, animals, problems, symptoms, active ingredients, products, protocols),
  consultation flow, ranked options, dose and quantity calculator, safety warnings, prescriptions,
  add-to-cart, follow-ups and outcomes, Excel import of knowledge base
- Purchasing: vendors, vendor price lists, purchase orders with approval threshold and manual Send,
  email PDF plus SMS to vendor, receiving with batches, returns to vendor, vendor invoices, payments
- Supply: sources (own farms and external), buyers, supply orders to external buyers and own stores,
  sourcing, weighing, delivery trips, waste, buyer acceptance, invoicing, payments
- Farms (Akure, Ibadan): plots, crop cycles, soil and amendments, seed lots, nursery, transplanting,
  treatments (linked to inventory and Advisory), equipment and maintenance, harvest and yield,
  harvest destinations, farm sales, expense reports, requisitions, tasks and calendar
- Finance: revenue rollup by unit, expenses, unit P&L, consolidated P&L (Admin), receivables, payables,
  month-end pack, **basic piggery money record**
- Payroll: staff, monthly and weekly pay frequencies, attendance for weekly staff, PAYE and statutory deductions
  from configurable rule sets, advances, payroll runs with Admin final approval, bank payment schedule,
  password-protected PDF payslips by email
- Notifications: email, SMS, in-app, templates, scheduled jobs, delivery log, retries, consent and opt-out
- Dashboards for every role; reports and exports

### 5.2 Explicitly excluded from version 1

- WhatsApp (any purpose)
- Offline mode
- Public, farmer or vendor logins / portals
- Full piggery module (pens, breeding, weights, feed conversion, per-animal health and withdrawal tracking,
  biosecurity, batch costing). Version 2.
- Irrigation log and water use reporting (removed by decision)
- AI photo diagnosis and natural-language symptom entry (version 2; the data model must not block it)
- Payment gateway integration (Paystack/Flutterwave); bank payments are recorded manually
- Automatic bank feeds; automatic tax filing or remittance (the system produces summaries only)
- Weighing-scale hardware integration (weights are typed; hook point left for later)

### 5.3 Version 2 (do not build; keep extensible)

- Full piggery module (see `modules/finance.md` §8 for upgrade path)
- AI-assisted diagnosis, natural-language entry, AI-drafted protocols (advisor always confirms)
- Payment gateway, scale integration, ESC/POS direct printing
- Staff self-service payslip page

## 6. Mapping from the existing Excel workbooks

| Workbook / sheet | Replaced by |
|---|---|
| RECORDS / Monthly stock tracker | Inventory stock ledger and stock reports |
| RECORDS / Opening stock money value | Opening balance import + stock valuation report (Admin/Ops) |
| RECORDS / Sales record | POS sales; profit computed (Admin/Ops) |
| RECORDS / Price list | Product prices with history (cost from inventory) |
| RECORDS / Debt Sales Record | Credit sales, invoices, payments, aging |
| RECORDS / Weekly Supply tracker | Supply orders, sourcing, trips, waste; weekly supply report |
| RECORDS / Supply payment tracker | Supply invoices and payments |
| RECORDS / Revenue tracker | Finance revenue rollup (computed) |
| RECORDS / Akure Farm Record | Farm harvest, farm sales (agent fee, logistics, destination) |
| RECORDS / Ibadan Farm record (empty) | Same farm engine, configured for Ibadan |
| RECORDS / Akure Farm Expense record | Expenses (categories incl. machinery, maintenance, construction, miscellaneous) |
| RECORDS / Akure farm inventory record | Farm stock location, requisitions, usage via treatments |
| RECORDS / Staff payroll | Payroll module (all columns mapped in `modules/payroll.md`) |
| FARM RECORD / Soil condition | Soil and amendment records |
| FARM RECORD / Seed | Seed lots (batches with seed attributes) |
| FARM RECORD / Nursery | Nursery batches |
| FARM RECORD / Transplanting | Transplanting records |
| FARM RECORD / Plant management | Treatments |
| FARM RECORD / Irrigation | **Not carried over** (decision) |
| FARM RECORD / Maintenance | Equipment register and logs |
| FARM RECORD / Harvest | Harvest records, yield |
| FARM RECORD / Monthly operational expenses | Expenses by category |
| FARM RECORD / Farm income generated | Farm sales |

## 7. Glossary

| Term | Meaning |
|---|---|
| Advisor | A user with `isAdvisor = true` who may run consultations and issue prescriptions |
| Active ingredient (AI) | The chemical/drug in a product; carries a mode-of-action group |
| MoA group | Mode-of-action classification (e.g. IRAC, FRAC, HRAC codes) used for resistance rotation |
| PHI | Pre-harvest interval: days that must pass between last application and harvest |
| REI | Re-entry interval: hours before people may re-enter a treated area |
| Withdrawal period | Days after an animal drug before the animal/produce may be sold or slaughtered |
| Knapsack | Backpack sprayer; default capacity 15 L (configurable per protocol / setting) |
| FEFO | First-expiry-first-out batch allocation |
| WAC | Weighted average cost |
| PO | Purchase order sent to a vendor |
| GRN | Goods received note |
| Requisition | Internal request for stock to be issued to a farm (or the piggery) |
| Crop cycle | One crop and variety on one plot from sowing to final harvest |
| Unit | Business line for revenue and P&L (store, supply, farm, piggery, head office) |
| Location | Place holding stock |
| Day close | Store shift/day closing with cash count and variance |
| Kobo | 1/100 naira (money is stored as `Decimal(18,2)` naira, not kobo integers) |
| WAT | West Africa Time, `Africa/Lagos`, UTC+1, no daylight saving |
